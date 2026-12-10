import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ApiErrorCode, PermissionCode } from '@octagon/contracts';

import { AuditService } from '../audit/audit.service';
import { IdentityService } from '../identity/identity.service';
import { NewsRepository } from './news.repository';
import { NewsImagesService, detectImageType, type UploadedImage } from './news-images.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

function upload(overrides: Partial<UploadedImage> = {}): UploadedImage {
  return {
    originalname: 'photo.jpg',
    mimetype: 'image/jpeg',
    size: 1024,
    buffer: JPEG,
    ...overrides,
  };
}

describe('NewsImagesService (#70)', () => {
  let service: NewsImagesService;
  let uploadDir: string;

  const news = {
    findById: jest.fn(),
    countImages: jest.fn(),
    addImage: jest.fn(),
    findImage: jest.fn(),
    deleteImage: jest.fn(),
    inTransaction: jest.fn((fn: () => Promise<unknown>) => fn()),
    lockPost: jest.fn().mockResolvedValue(undefined),
  };
  const identity = { getProfile: jest.fn() };
  const audit = { recordSafely: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    uploadDir = await mkdtemp(join(tmpdir(), 'octagon-news-'));

    config.get.mockReturnValue(uploadDir);
    news.findById.mockResolvedValue({ id: 'post-1', authorId: 'author-1' });
    news.countImages.mockResolvedValue(0);
    news.addImage.mockResolvedValue({
      id: 'image-1',
      path: 'news/abc.jpg',
      width: null,
      height: null,
      position: 0,
    });
    identity.getProfile.mockResolvedValue({
      permissions: { codes: [PermissionCode.NewsEdit] },
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        NewsImagesService,
        { provide: NewsRepository, useValue: news },
        { provide: IdentityService, useValue: identity },
        { provide: AuditService, useValue: audit },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = moduleRef.get(NewsImagesService);
  });

  afterEach(async () => {
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('автор загружает фотографию: путь относительный, файл записан', async () => {
    const result = await service.addImage('author-1', 'post-1', upload());

    expect(result.url).toBe('/media/news/abc.jpg');
    expect(news.addImage).toHaveBeenCalledWith(
      expect.objectContaining({ postId: 'post-1', position: 0 }),
    );
  });

  it('четвёртая фотография отклоняется, записанный файл удаляется', async () => {
    news.countImages.mockResolvedValue(3);

    await expect(service.addImage('author-1', 'post-1', upload())).rejects.toMatchObject({
      code: ApiErrorCode.VALIDATION_FAILED,
    });
    expect(news.addImage).not.toHaveBeenCalled();
    expect(await readdir(join(uploadDir, 'news'))).toEqual([]);
  });

  it('лимит считается в транзакции под блокировкой новости (#176)', async () => {
    const order: string[] = [];
    news.inTransaction.mockImplementation(async (fn: () => Promise<unknown>) => {
      order.push('begin');
      const result = await fn();
      order.push('commit');
      return result;
    });
    news.lockPost.mockImplementation(async () => order.push('lock'));
    news.countImages.mockImplementation(async () => {
      order.push('count');
      return 0;
    });
    news.addImage.mockImplementation(async () => {
      order.push('insert');
      return { id: 'image-1', path: 'news/abc.jpg', width: null, height: null, position: 0 };
    });

    await service.addImage('author-1', 'post-1', upload());

    expect(news.lockPost).toHaveBeenCalledWith('post-1');
    expect(order).toEqual(['begin', 'lock', 'count', 'insert', 'commit']);
  });

  it('файл с подписью image/jpeg, но не картинка, отклоняется (#176)', async () => {
    await expect(
      service.addImage('author-1', 'post-1', upload({ buffer: Buffer.from('<?php echo 1;') })),
    ).rejects.toMatchObject({ code: ApiErrorCode.VALIDATION_FAILED });
    expect(news.addImage).not.toHaveBeenCalled();
  });

  it('объявленный тип не совпадает с содержимым — отказ (#176)', async () => {
    await expect(
      service.addImage('author-1', 'post-1', upload({ mimetype: 'image/png' })),
    ).rejects.toMatchObject({ code: ApiErrorCode.VALIDATION_FAILED });
  });

  it('расширение файла берётся из настоящего типа (#176)', async () => {
    await service.addImage(
      'author-1',
      'post-1',
      upload({ originalname: 'photo.html', mimetype: 'image/webp', buffer: WEBP }),
    );

    expect(news.addImage).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/^news\/[0-9a-f-]+\.webp$/) }),
    );
  });

  it('не-картинка отклоняется по MIME', async () => {
    await expect(
      service.addImage('author-1', 'post-1', upload({ mimetype: 'application/pdf' })),
    ).rejects.toMatchObject({ code: ApiErrorCode.VALIDATION_FAILED });
  });

  it('чужую новость правит только с правом news.edit', async () => {
    identity.getProfile.mockResolvedValue({ permissions: { codes: [] } });

    await expect(service.addImage('other-1', 'post-1', upload())).rejects.toMatchObject({
      code: ApiErrorCode.FORBIDDEN,
    });
  });

  it('фото другой новости не удаляется: NOT_FOUND (#176)', async () => {
    news.findImage.mockResolvedValue({
      id: 'image-1',
      postId: 'post-2',
      path: 'news/abc.jpg',
      width: null,
      height: null,
      position: 0,
    });

    await expect(service.removeImage('author-1', 'post-1', 'image-1')).rejects.toMatchObject({
      code: ApiErrorCode.NOT_FOUND,
    });
    expect(news.deleteImage).not.toHaveBeenCalled();
  });

  it('удаление убирает запись и файл', async () => {
    news.findImage.mockResolvedValue({
      id: 'image-1',
      postId: 'post-1',
      path: 'news/abc.jpg',
      width: null,
      height: null,
      position: 0,
    });

    await service.removeImage('author-1', 'post-1', 'image-1');

    expect(news.deleteImage).toHaveBeenCalledWith('image-1');
    expect(audit.recordSafely).toHaveBeenCalled();
  });
});

describe('detectImageType (#176)', () => {
  it('узнаёт JPEG, PNG и WebP по сигнатуре', () => {
    expect(detectImageType(JPEG)).toBe('image/jpeg');
    expect(detectImageType(PNG)).toBe('image/png');
    expect(detectImageType(WEBP)).toBe('image/webp');
  });

  it('прочее и обрезанные файлы — null', () => {
    expect(detectImageType(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageType(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(
      detectImageType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])),
    ).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});
