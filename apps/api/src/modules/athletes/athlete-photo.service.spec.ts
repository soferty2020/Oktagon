import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '@octagon/config';

import type { AuditService } from '../audit/audit.service';
import type { UploadedImage } from '../news/news-images.service';
import { AthletePhotoService } from './athlete-photo.service';
import type {
  AthleteProfileRecord,
  AthleteProfileRepository,
} from './athlete-profile.repository';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const ATHLETE = '11111111-1111-4111-8111-111111111111';

function upload(overrides: Partial<UploadedImage> = {}): UploadedImage {
  return {
    originalname: 'kid.jpg',
    mimetype: 'image/jpeg',
    size: JPEG.length,
    buffer: JPEG,
    ...overrides,
  };
}

const profile: AthleteProfileRecord = {
  id: ATHLETE,
  firstName: 'Али',
  lastName: 'Серик',
  middleName: null,
  birthDate: new Date('2016-05-10T00:00:00.000Z'),
  status: 'ACTIVE',
  beltGrade: 'BLUE',
  rank: 'kyu-8',
  beltAwardedAt: new Date('2026-06-01T00:00:00.000Z'),
  photoPath: 'athletes/22222222-2222-4222-8222-222222222222.jpg',
  group: { id: 'group-1', name: 'Дети 7–9' },
  hall: { id: 'hall-1', name: 'Центр' },
  trainers: [{ id: 'trainer-1', userId: 'user-t', displayName: 'Иван Петров', isPrimary: true }],
  startedOn: new Date('2025-09-01T00:00:00.000Z'),
  activeFreeze: null,
};

describe('AthletePhotoService (ADR-0027)', () => {
  let dir: string;
  let repository: jest.Mocked<AthleteProfileRepository>;
  let audit: { recordSafely: jest.Mock };
  let service: AthletePhotoService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'athlete-photo-'));
    repository = {
      isLinked: jest.fn().mockResolvedValue(true),
      findPhotoPath: jest.fn().mockResolvedValue(null),
      replacePhotoPath: jest.fn().mockResolvedValue(null),
      findProfile: jest.fn().mockResolvedValue(profile),
    } as unknown as jest.Mocked<AthleteProfileRepository>;
    audit = { recordSafely: jest.fn().mockResolvedValue(null) };
    const config = { get: jest.fn().mockReturnValue(dir) };

    service = new AthletePhotoService(
      repository,
      audit as unknown as AuditService,
      config as unknown as ConfigService<AppEnvironment, true>,
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  describe('профиль', () => {
    it('отдаёт родителю группу, тренеров, ступень и адрес фото', async () => {
      const view = await service.getProfile('parent-1', ATHLETE);

      expect(repository.isLinked).toHaveBeenCalledWith('parent-1', ATHLETE);
      expect(view).toMatchObject({
        rankLabel: '8 кю',
        birthDate: '2016-05-10',
        startedOn: '2025-09-01',
        group: { name: 'Дети 7–9' },
        trainers: [{ userId: 'user-t', isPrimary: true }],
        photoUrl: `/athletes/${ATHLETE}/photo?v=22222222-2222-4222-8222-222222222222`,
        activeFreeze: null,
      });
      expect(view).not.toHaveProperty('notes');
    });

    it('чужой ребёнок — 404, а не 403', async () => {
      repository.isLinked.mockResolvedValue(false);

      await expect(service.getProfile('stranger', ATHLETE)).rejects.toMatchObject({
        code: 'ATHLETE_NOT_FOUND',
      });
      expect(repository.findProfile).not.toHaveBeenCalled();
    });

    it('показывает действующую заморозку', async () => {
      repository.findProfile.mockResolvedValue({
        ...profile,
        activeFreeze: { startedOn: new Date('2026-12-01T00:00:00.000Z'), endedOn: null },
      });

      const view = await service.getProfile('parent-1', ATHLETE);

      expect(view.activeFreeze).toEqual({ startedOn: '2026-12-01', endedOn: null });
    });
  });

  describe('загрузка', () => {
    it('сохраняет файл, пишет путь и аудит', async () => {
      const view = await service.upload('parent-1', ATHLETE, upload());

      const files = await readdir(join(dir, 'athletes'));
      expect(files).toHaveLength(1);
      expect(repository.replacePhotoPath).toHaveBeenCalledWith(ATHLETE, `athletes/${files[0]}`);
      expect(view.photoUrl).toMatch(new RegExp(`^/athletes/${ATHLETE}/photo\\?v=[0-9a-f-]{36}$`));
      expect(audit.recordSafely).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'athlete.photo_updated', entityId: ATHLETE }),
      );
    });

    it('удаляет прежний файл при замене', async () => {
      const first = await service.upload('parent-1', ATHLETE, upload());
      const firstFile = `athletes/${first.photoUrl?.split('v=')[1]}.jpg`;
      repository.replacePhotoPath.mockResolvedValue(firstFile);

      await service.upload('parent-1', ATHLETE, upload());

      const files = await readdir(join(dir, 'athletes'));
      expect(files).toHaveLength(1);
      expect(`athletes/${files[0]}`).not.toBe(firstFile);
    });

    it('не даёт менять фото чужого ребёнка — в том числе администратору', async () => {
      repository.isLinked.mockResolvedValue(false);

      await expect(service.upload('admin-1', ATHLETE, upload())).rejects.toMatchObject({
        code: 'ATHLETE_NOT_FOUND',
      });
      expect(repository.replacePhotoPath).not.toHaveBeenCalled();
    });

    it('проверяет тип по содержимому, а не по mimetype', async () => {
      await expect(
        service.upload('parent-1', ATHLETE, upload({ buffer: Buffer.from('%PDF-1.7') })),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(repository.replacePhotoPath).not.toHaveBeenCalled();
    });

    it('убирает файл, если запись в базу не удалась', async () => {
      repository.replacePhotoPath.mockRejectedValue(new Error('db down'));

      await expect(service.upload('parent-1', ATHLETE, upload())).rejects.toThrow('db down');
      expect(await readdir(join(dir, 'athletes'))).toHaveLength(0);
    });
  });

  describe('удаление и чтение', () => {
    it('удаляет фото и файл', async () => {
      const { photoUrl } = await service.upload('parent-1', ATHLETE, upload());
      repository.replacePhotoPath.mockResolvedValue(`athletes/${photoUrl?.split('v=')[1]}.jpg`);

      await service.remove('parent-1', ATHLETE);

      expect(repository.replacePhotoPath).toHaveBeenLastCalledWith(ATHLETE, null);
      expect(await readdir(join(dir, 'athletes'))).toHaveLength(0);
      expect(audit.recordSafely).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: 'athlete.photo_removed' }),
      );
    });

    it('отдаёт файл с типом по расширению', async () => {
      const { photoUrl } = await service.upload('parent-1', ATHLETE, upload());
      repository.findPhotoPath.mockResolvedValue(`athletes/${photoUrl?.split('v=')[1]}.jpg`);

      const file = await service.read(ATHLETE);

      expect(file.contentType).toBe('image/jpeg');
      expect(file.body.equals(JPEG)).toBe(true);
    });

    it('не читает путь вне каталога фото', async () => {
      repository.findPhotoPath.mockResolvedValue('../../etc/passwd');

      await expect(service.read(ATHLETE)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('нет фото — 404', async () => {
      await expect(service.read(ATHLETE)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });
});
