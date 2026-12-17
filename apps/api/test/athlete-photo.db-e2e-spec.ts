import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/shared';
import { TokenService } from '../src/modules/auth/token.service';
import { PrismaService } from '../src/prisma';
import { AthletePhotoService } from '../src/modules/athletes/athlete-photo.service';
import { IdentityService } from '../src/modules/identity/identity.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function jpeg() {
  return { originalname: 'kid.jpg', mimetype: 'image/jpeg', size: JPEG.length, buffer: JPEG };
}

/**
 * Профиль ребёнка и фото на настоящей базе (ADR-0027).
 *
 * Проверяет то, что не видно в unit-тестах: выборку группы, тренеров, даты
 * начала и заморозки, замену пути под блокировкой и адрес фото в `/me/athletes`.
 */
describe('Профиль ребёнка и фото (db e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let parentToken: string;
  let adminToken: string;
  let photos: AthletePhotoService;
  let identity: IdentityService;
  let uploadDir: string;

  const stamp = Date.now();
  let parentId: string;
  let adminId: string;
  let trainerUserId: string;
  let athleteId: string;
  let groupId: string;
  let hallId: string;
  let trainerProfileId: string;

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'octagon-athlete-photo-e2e-'));

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    prisma = moduleRef.get(PrismaService);
    photos = moduleRef.get(AthletePhotoService);
    identity = moduleRef.get(IdentityService);

    const config = moduleRef.get(ConfigService);
    const original = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation(((key: string, ...rest: unknown[]) =>
        key === 'UPLOAD_DIR' ? uploadDir : original(key, ...(rest as []))) as typeof config.get);

    const user = (role: 'MEMBER' | 'SUPERADMIN' | 'STAFF', name: string) =>
      prisma.db.user.create({
        data: {
          email: `athlete-photo-${name}-${stamp}@example.com`,
          firstName: 'E2E',
          lastName: name,
          role,
          status: 'ACTIVE',
        },
        select: { id: true },
      });

    parentId = (await user('MEMBER', 'parent')).id;
    adminId = (await user('SUPERADMIN', 'admin')).id;
    trainerUserId = (await user('STAFF', 'trainer')).id;

    hallId = (await prisma.db.hall.create({ data: { name: `Зал ${stamp}` } })).id;
    groupId = (await prisma.db.group.create({ data: { name: `Дети ${stamp}`, hallId } })).id;
    trainerProfileId = (
      await prisma.db.trainerProfile.create({
        data: { userId: trainerUserId, displayName: 'Иван Петров' },
      })
    ).id;
    await prisma.db.groupTrainer.create({
      data: { groupId, trainerProfileId, isPrimary: true },
    });

    athleteId = (
      await prisma.db.athlete.create({
        data: {
          firstName: 'Али',
          lastName: `Серик ${stamp}`,
          rank: 'kyu-8',
          beltGrade: 'BLUE',
          notes: 'заметка клуба',
        },
      })
    ).id;
    await prisma.db.groupMembership.create({
      data: { groupId, athleteId, joinedAt: new Date('2025-09-01') },
    });
    await prisma.db.freezePeriod.create({
      data: { athleteId, startedOn: new Date('2020-01-01'), endedOn: null, reason: 'Травма' },
    });
    await prisma.db.userAthlete.create({
      data: { userId: parentId, athleteId, relation: 'PARENT', isPrimary: true },
    });

    // Токены выпускаются напрямую: вход по паролю упирается в лимит попыток с
    // одного IP, общий для всех тестов прогона.
    const tokens = moduleRef.get(TokenService);
    const issue = async (sub: string, name: string, role: string) =>
      (
        await tokens.issueAccessToken({
          sub,
          email: `athlete-photo-${name}-${stamp}@example.com`,
          role,
        })
      ).token;
    parentToken = await issue(parentId, 'parent', 'MEMBER');
    adminToken = await issue(adminId, 'admin', 'SUPERADMIN');
  }, 60_000);

  afterAll(async () => {
    await prisma.db.freezePeriod.deleteMany({ where: { athleteId } });
    await prisma.db.userAthlete.deleteMany({ where: { athleteId } });
    await prisma.db.groupMembership.deleteMany({ where: { athleteId } });
    await prisma.db.athlete.deleteMany({ where: { id: athleteId } });
    await prisma.db.groupTrainer.deleteMany({ where: { groupId } });
    await prisma.db.trainerProfile.deleteMany({ where: { id: trainerProfileId } });
    await prisma.db.group.deleteMany({ where: { id: groupId } });
    await prisma.db.hall.deleteMany({ where: { id: hallId } });
    await prisma.db.auditLog.deleteMany({ where: { entityId: { in: [athleteId, parentId] } } });
    await prisma.db.user.deleteMany({ where: { id: { in: [parentId, adminId, trainerUserId] } } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('родитель видит профиль: группа, зал, тренер, начало занятий, заморозка', async () => {
    const profile = await photos.getProfile(parentId, athleteId);

    expect(profile).toMatchObject({
      rankLabel: '8 кю',
      group: { id: groupId },
      hall: { id: hallId },
      trainers: [{ userId: trainerUserId, displayName: 'Иван Петров', isPrimary: true }],
      startedOn: '2025-09-01',
      activeFreeze: { startedOn: '2020-01-01', endedOn: null },
      photoUrl: null,
    });
    expect(profile).not.toHaveProperty('notes');
  });

  it('администратор не видит профиль и не меняет фото', async () => {
    await expect(photos.getProfile(adminId, athleteId)).rejects.toMatchObject({
      code: 'ATHLETE_NOT_FOUND',
    });
    await expect(photos.upload(adminId, athleteId, jpeg())).rejects.toMatchObject({
      code: 'ATHLETE_NOT_FOUND',
    });
  });

  it('родитель ставит и меняет фото: старый файл удаляется, адрес есть в /me/athletes', async () => {
    const first = await photos.upload(parentId, athleteId, jpeg());
    const second = await photos.upload(parentId, athleteId, jpeg());

    expect(second.photoUrl).not.toBe(first.photoUrl);
    expect(await readdir(join(uploadDir, 'athletes'))).toHaveLength(1);

    const linked = await identity.listLinkedAthletes(parentId);
    expect(linked.find((athlete) => athlete.id === athleteId)?.photoUrl).toBe(second.photoUrl);

    const file = await photos.read(athleteId);
    expect(file.contentType).toBe('image/jpeg');
  });

  it('HTTP: родитель загружает фото, любой вошедший его видит, без входа — 401', async () => {
    const uploaded = await request(app.getHttpServer())
      .post(`/api/v1/me/athletes/${athleteId}/photo`)
      .set('Authorization', `Bearer ${parentToken}`)
      .attach('file', JPEG, { filename: 'kid.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const url = uploaded.body.photoUrl as string;
    expect(url).toMatch(/^\/athletes\/.+\/photo\?v=/);

    const photo = await request(app.getHttpServer())
      .get(`/api/v1${url}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(photo.headers['content-type']).toBe('image/jpeg');
    expect(photo.headers['cache-control']).toContain('private');
    expect((photo.body as Buffer).equals(JPEG)).toBe(true);

    await request(app.getHttpServer()).get(`/api/v1${url}`).expect(401);

    await request(app.getHttpServer())
      .post(`/api/v1/me/athletes/${athleteId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', JPEG, { filename: 'kid.jpg', contentType: 'image/jpeg' })
      .expect(404);

    const profile = await request(app.getHttpServer())
      .get(`/api/v1/me/athletes/${athleteId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(profile.body.photoUrl).toBe(url);
    expect(profile.body.notes).toBeUndefined();
  });

  it('родитель удаляет фото', async () => {
    await photos.remove(parentId, athleteId);

    expect(await readdir(join(uploadDir, 'athletes'))).toHaveLength(0);
    await expect(photos.read(athleteId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
