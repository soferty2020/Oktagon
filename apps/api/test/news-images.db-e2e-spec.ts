import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma';
import { NewsImagesService } from '../src/modules/news/news-images.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

/**
 * Лимит «не больше трёх фото на новость» под конкуренцией (#176).
 *
 * Подсчёт и вставка идут в транзакции под блокировкой строки новости. Без
 * неё параллельные загрузки видели одно и то же «0 фото» и вставляли больше
 * трёх.
 */
describe('Фото новостей: атомарный лимит (db e2e)', () => {
  let prisma: PrismaService;
  let images: NewsImagesService;
  let uploadDir: string;

  let authorId: string;
  let postId: string;
  const stamp = Date.now();

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'octagon-news-e2e-'));

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    images = moduleRef.get(NewsImagesService);

    const config = moduleRef.get(ConfigService);
    const original = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation(((key: string, ...rest: unknown[]) =>
        key === 'UPLOAD_DIR' ? uploadDir : original(key, ...(rest as []))) as typeof config.get);

    const author = await prisma.db.user.create({
      data: {
        email: `news-images-${stamp}@example.com`,
        firstName: 'E2E',
        lastName: 'News',
        role: 'SUPERADMIN',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    authorId = author.id;

    const post = await prisma.db.newsPost.create({
      data: { title: 'Конкуренция', body: 'Фото', authorId },
      select: { id: true },
    });
    postId = post.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.db.newsPost.deleteMany({ where: { id: postId } });
    await prisma.db.auditLog.deleteMany({ where: { entityId: postId } });
    await prisma.db.user.deleteMany({ where: { id: authorId } });
    await prisma.onModuleDestroy();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('шесть параллельных загрузок: в новости ровно три фото и три файла', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) =>
        images.addImage(authorId, postId, {
          originalname: `photo-${index}.jpg`,
          mimetype: 'image/jpeg',
          size: JPEG.length,
          buffer: JPEG,
        }),
      ),
    );

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(3);
    for (const result of rejected) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({ code: 'VALIDATION_FAILED' });
    }

    const rows = await prisma.db.newsImage.findMany({
      where: { postId },
      orderBy: { position: 'asc' },
      select: { position: true },
    });
    expect(rows.map((row) => row.position)).toEqual([0, 1, 2]);

    // Отклонённые загрузки не оставляют файлов на диске.
    expect(await readdir(join(uploadDir, 'news'))).toHaveLength(3);
  });
});
