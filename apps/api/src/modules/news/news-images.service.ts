import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  PermissionCode,
  type NewsImageView,
} from '@octagon/contracts';

import type { AppEnvironment } from '@octagon/config';
import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { IdentityService } from '../identity/identity.service';
import { NewsRepository } from './news.repository';

/** Больше трёх фотографий на новость не нужно: список и карточка не резиновые. */
const MAX_IMAGES = 3;

/** 5 МБ: фото с телефона проходит, тяжёлый RAW — нет. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Файл, как его отдаёт multer в памяти. */
export interface UploadedImage {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const EXTENSIONS: Record<(typeof IMAGE_MIME_TYPES)[number], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/**
 * Фотографии новостей (#70).
 *
 * Хранение — на диске сервера: том `uploads`, наружу отдаётся по `/media/`.
 * Отдельный сервис, а не метод `NewsService`: загрузка файлов — операция с
 * файловой системой, и её ошибки не должны попадать в логику публикации.
 */
@Injectable()
export class NewsImagesService {
  private readonly logger = new Logger(NewsImagesService.name);

  constructor(
    private readonly news: NewsRepository,
    private readonly identity: IdentityService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  /** Загружает фотографию: проверяет права, лимит и тип, пишет файл. */
  async addImage(
    callerUserId: string,
    postId: string,
    file: UploadedImage,
  ): Promise<NewsImageView> {
    const post = await this.news.findById(postId);

    if (!post) {
      throw new ApiException('NOT_FOUND' satisfies ApiErrorCode, 'Новость не найдена');
    }

    await this.assertCanEdit(callerUserId, post.authorId);

    // Тип определяется по содержимому (#176): `mimetype` присылает клиент, и
    // без проверки в хранилище мог лечь любой файл с подписью «image/jpeg».
    const detected = detectImageType(file.buffer);
    if (detected === null || detected !== file.mimetype) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Поддерживаются только JPEG, PNG и WebP',
      );
    }

    const filename = `${randomUUID()}${EXTENSIONS[detected]}`;
    const relativePath = `news/${filename}`;
    const directory = join(this.uploadDir(), 'news');
    const absolutePath = join(directory, filename);

    // Файл пишется до записи в БД: запись без файла показала бы битую
    // картинку, а файл без записи убирается ниже, если вставка не удалась.
    await mkdir(directory, { recursive: true });
    await writeFile(absolutePath, file.buffer);

    let image: Awaited<ReturnType<NewsRepository['addImage']>>;
    try {
      image = await this.news.inTransaction(async () => {
        // Под блокировкой новости: две параллельные загрузки не превысят лимит.
        await this.news.lockPost(postId);

        const count = await this.news.countImages(postId);
        if (count >= MAX_IMAGES) {
          throw new ApiException(
            'VALIDATION_FAILED' satisfies ApiErrorCode,
            `К новости можно добавить не больше ${MAX_IMAGES} фотографий`,
          );
        }

        return this.news.addImage({ postId, path: relativePath, position: count });
      });
    } catch (error) {
      await unlink(absolutePath).catch((unlinkError: unknown) => {
        this.logger.warn(`Файл ${relativePath} не удалён: ${String(unlinkError)}`);
      });
      throw error;
    }

    await this.audit.recordSafely({
      action: AuditAction.NEWS_IMAGE_ADDED,
      entityType: AuditEntityType.NEWS_POST,
      entityId: postId,
      after: { path: relativePath, size: file.size },
    });

    return toImageView(image);
  }

  /** Удаляет фотографию и её файл: осиротевшие файлы занимают диск. */
  async removeImage(callerUserId: string, postId: string, imageId: string): Promise<void> {
    const post = await this.news.findById(postId);

    if (!post) {
      throw new ApiException('NOT_FOUND' satisfies ApiErrorCode, 'Новость не найдена');
    }

    await this.assertCanEdit(callerUserId, post.authorId);

    const image = await this.news.findImage(imageId);

    // Фото другой новости — тоже «не найдено»: право править эту новость не
    // даёт права удалять фотографии чужой (#176).
    if (!image || image.postId !== postId) {
      throw new ApiException('NOT_FOUND' satisfies ApiErrorCode, 'Фотография не найдена');
    }

    await this.news.deleteImage(imageId);

    // Ошибку удаления файла не пробрасываем: запись уже удалена, и повтор
    // оставил бы пользователя с ошибкой при визуально пустой галерее.
    try {
      await unlink(join(this.uploadDir(), image.path));
    } catch (error) {
      this.logger.warn(`Файл ${image.path} не удалён: ${String(error)}`);
    }

    await this.audit.recordSafely({
      action: AuditAction.NEWS_IMAGE_REMOVED,
      entityType: AuditEntityType.NEWS_POST,
      entityId: postId,
      before: { path: image.path },
    });
  }

  private uploadDir(): string {
    return this.config.get('UPLOAD_DIR', { infer: true }) ?? './uploads';
  }

  /** Править фотографии может автор новости или тот, у кого есть `news.edit`. */
  private async assertCanEdit(callerUserId: string, authorId: string): Promise<void> {
    if (callerUserId === authorId) {
      return;
    }

    const profile = await this.identity.getProfile(callerUserId);

    if (!profile.permissions.codes.includes(PermissionCode.NewsEdit)) {
      throw new ApiException(
        'FORBIDDEN' satisfies ApiErrorCode,
        'Нет права на редактирование новости',
      );
    }
  }
}

/**
 * Тип картинки по сигнатуре (magic bytes); `null`, если это не JPEG, PNG или WebP.
 *
 * - JPEG: `FF D8 FF`;
 * - PNG: `89 50 4E 47 0D 0A 1A 0A`;
 * - WebP: `RIFF`, 4 байта размера, `WEBP`.
 */
export function detectImageType(buffer: Buffer): (typeof IMAGE_MIME_TYPES)[number] | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function toImageView(image: {
  id: string;
  path: string;
  width: number | null;
  height: number | null;
  position: number;
}): NewsImageView {
  return {
    id: image.id,
    url: `/media/${image.path}`,
    width: image.width,
    height: image.height,
    position: image.position,
  };
}
