import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  athletePhotoUrl,
  rankLabel,
  type AthletePhotoView,
  type MyAthleteProfile,
} from '@octagon/contracts';

import type { AppEnvironment } from '@octagon/config';
import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { IMAGE_MIME_TYPES, detectImageType, type UploadedImage } from '../news/news-images.service';
import { AthleteProfileRepository } from './athlete-profile.repository';

const EXTENSIONS: Record<(typeof IMAGE_MIME_TYPES)[number], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Путь, который мог записать только этот сервис: каталог, UUID, расширение. */
const PHOTO_PATH = /^athletes\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

/** Файл фото для отдачи клиенту. */
export interface AthletePhotoFile {
  body: Buffer;
  contentType: string;
}

/**
 * Профиль ребёнка для родителя и фото спортсмена (ADR-0027).
 *
 * Правила:
 * - профиль видит только связанный аккаунт (родитель или сам взрослый спортсмен);
 * - фото ставит и удаляет только связанный аккаунт — администратор и тренер не
 *   меняют фото ребёнка (решение владельца клуба);
 * - фото видит любой вошедший активный пользователь: файл отдаётся через
 *   авторизованный маршрут, а не через публичный `/media`.
 */
@Injectable()
export class AthletePhotoService {
  private readonly logger = new Logger(AthletePhotoService.name);

  constructor(
    private readonly repository: AthleteProfileRepository,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  /** Профиль ребёнка: только для связанного аккаунта. */
  async getProfile(
    callerUserId: string,
    athleteId: string,
    now: Date = new Date(),
  ): Promise<MyAthleteProfile> {
    await this.assertLinked(callerUserId, athleteId);

    const today = new Date(now.toISOString().slice(0, 10));
    const record = await this.repository.findProfile(athleteId, today);
    if (!record) {
      throw new ApiException('ATHLETE_NOT_FOUND' satisfies ApiErrorCode, 'Спортсмен не найден');
    }

    return {
      id: record.id,
      firstName: record.firstName,
      lastName: record.lastName,
      middleName: record.middleName,
      birthDate: toDate(record.birthDate),
      status: record.status,
      beltGrade: record.beltGrade,
      rank: record.rank,
      rankLabel: rankLabel(record.rank),
      beltAwardedAt: toDate(record.beltAwardedAt),
      photoUrl: athletePhotoUrl(record.id, record.photoPath),
      group: record.group,
      hall: record.hall,
      trainers: record.trainers,
      startedOn: toDate(record.startedOn),
      activeFreeze: record.activeFreeze
        ? {
            startedOn: toDate(record.activeFreeze.startedOn) ?? '',
            endedOn: toDate(record.activeFreeze.endedOn),
          }
        : null,
    };
  }

  /** Ставит или заменяет фото. Прежний файл удаляется. */
  async upload(
    callerUserId: string,
    athleteId: string,
    file: UploadedImage,
  ): Promise<AthletePhotoView> {
    await this.assertLinked(callerUserId, athleteId);

    // Тип — по содержимому, а не по присланному `mimetype` (#176).
    const detected = detectImageType(file.buffer);
    if (detected === null || detected !== file.mimetype) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Поддерживаются только JPEG, PNG и WebP',
      );
    }

    const filename = `${randomUUID()}${EXTENSIONS[detected]}`;
    const relativePath = `athletes/${filename}`;
    const directory = join(this.uploadDir(), 'athletes');
    const absolutePath = join(directory, filename);

    // Файл пишется до записи в БД: запись без файла показала бы битое фото.
    await mkdir(directory, { recursive: true });
    await writeFile(absolutePath, file.buffer);

    let previous: string | null;
    try {
      previous = await this.repository.replacePhotoPath(athleteId, relativePath);
    } catch (error) {
      await this.removeFile(relativePath);
      throw error;
    }

    if (previous) {
      await this.removeFile(previous);
    }

    await this.audit.recordSafely({
      action: AuditAction.ATHLETE_PHOTO_UPDATED,
      entityType: AuditEntityType.ATHLETE,
      entityId: athleteId,
      // Кто поставил фото, видно по актору записи; сам файл в журнал не пишем.
      after: { replaced: previous !== null, size: file.size },
    });

    return { photoUrl: athletePhotoUrl(athleteId, relativePath) };
  }

  /** Удаляет фото. Повторное удаление — не ошибка. */
  async remove(callerUserId: string, athleteId: string): Promise<void> {
    await this.assertLinked(callerUserId, athleteId);

    const previous = await this.repository.replacePhotoPath(athleteId, null);
    if (!previous) {
      return;
    }

    await this.removeFile(previous);
    await this.audit.recordSafely({
      action: AuditAction.ATHLETE_PHOTO_REMOVED,
      entityType: AuditEntityType.ATHLETE,
      entityId: athleteId,
      before: { hadPhoto: true },
    });
  }

  /**
   * Файл фото для любого вошедшего пользователя.
   *
   * Блокированный аккаунт сюда не доходит: его отсекает AuthGuard.
   */
  async read(athleteId: string): Promise<AthletePhotoFile> {
    const path = await this.repository.findPhotoPath(athleteId);
    if (!path || !PHOTO_PATH.test(path)) {
      throw new ApiException('NOT_FOUND' satisfies ApiErrorCode, 'Фото не найдено');
    }

    const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
    try {
      const body = await readFile(join(this.uploadDir(), path));
      return { body, contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream' };
    } catch {
      throw new ApiException('NOT_FOUND' satisfies ApiErrorCode, 'Фото не найдено');
    }
  }

  /** Удаляет файл фото; используется и при удалении персональных данных. */
  async removeFile(relativePath: string): Promise<void> {
    if (!PHOTO_PATH.test(relativePath)) {
      return;
    }
    try {
      await unlink(join(this.uploadDir(), relativePath));
    } catch (error) {
      // Запись уже обновлена: ошибка удаления файла не должна ломать ответ.
      this.logger.warn(`Файл ${relativePath} не удалён: ${String(error)}`);
    }
  }

  /**
   * Чужой ребёнок — «не найден», а не «запрещено»: ответ не должен
   * подтверждать, что такой спортсмен существует.
   */
  private async assertLinked(callerUserId: string, athleteId: string): Promise<void> {
    if (!(await this.repository.isLinked(callerUserId, athleteId))) {
      throw new ApiException('ATHLETE_NOT_FOUND' satisfies ApiErrorCode, 'Спортсмен не найден');
    }
  }

  private uploadDir(): string {
    return this.config.get('UPLOAD_DIR', { infer: true }) ?? './uploads';
  }
}

function toDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}
