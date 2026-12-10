import { UserStatus } from '../generated/prisma';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { AuditService } from '../src/modules/audit/audit.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthRepository, PrismaAuthRepository } from '../src/modules/auth/auth.repository';
import { InviteRepository, PrismaInviteRepository } from '../src/modules/auth/invite.repository';
import { InviteService } from '../src/modules/auth/invite.service';
import { PasswordService } from '../src/modules/auth/password.service';
import { IdentityService } from '../src/modules/identity/identity.service';

/**
 * Полный цикл приглашения на реальной БД (B3):
 * выдача токена -> принятие -> активация -> запрет повторного использования.
 *
 * Каждый тест работает со своим email: тесты активируют пользователей, и общий
 * адрес ломал бы последующие сценарии.
 *
 * Требует примененной миграции в octagon_test (см. docs/27-local-development.md).
 */
describe('InviteService (db e2e, требуется PostgreSQL)', () => {
  let prisma: PrismaService;
  let service: InviteService;
  let adminId: string;
  let adminEmail: string;
  const createdEmails: string[] = [];

  const config = {
    get: (key: string) => (key === 'INVITE_TTL_HOURS' ? 72 : undefined),
  } as unknown as ConfigService<never, true>;

  /** Уникальный email для одного теста. */
  const nextEmail = (prefix: string): string => {
    const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.com`;
    createdEmails.push(email);
    return email;
  };

  const acceptInput = (email: string, password = 'Correct-Horse-Battery') => ({
    email,
    password,
    firstName: 'Алия',
    lastName: 'Нурлан',
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        PrismaService,
        PrismaAuthRepository,
        { provide: AuthRepository, useExisting: PrismaAuthRepository },
        PrismaInviteRepository,
        { provide: InviteRepository, useExisting: PrismaInviteRepository },
        PasswordService,
        { provide: ConfigService, useValue: config },
        { provide: AuditService, useValue: { recordSafely: async () => null } },
        // Роль актора читается из БД (ADR-0006); в e2e актор — SUPERADMIN.
        {
          provide: IdentityService,
          useValue: { getProfile: async () => ({ role: 'SUPERADMIN' }) },
        },
        InviteService,
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(InviteService);

    // createdBy — UUID-ссылка на автора приглашения, поэтому нужен реальный
    // пользователь-администратор.
    adminEmail = nextEmail('invite-admin');
    const admin = await prisma.db.user.create({
      data: {
        email: adminEmail,
        firstName: 'Admin',
        lastName: 'E2E',
        role: 'SUPERADMIN',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    adminId = admin.id;
  });

  afterAll(async () => {
    await prisma.db.userInvite.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.db.user.deleteMany({ where: { email: { in: createdEmails } } });
    await prisma.onModuleDestroy();
  });

  it('хранит хеш токена, а не сам токен', async () => {
    const email = nextEmail('invite-hash');
    const created = await service.create({ email, role: 'STAFF', createdBy: adminId });

    const stored = await prisma.db.userInvite.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.tokenHash).toHaveLength(64);
    expect(stored.tokenHash).not.toBe(created.token);
    expect(stored.usedAt).toBeNull();
  });

  it('активирует пользователя и гасит приглашение', async () => {
    const email = nextEmail('invite-accept');
    const created = await service.create({ email, role: 'STAFF', createdBy: adminId });

    const accepted = await service.accept({ token: created.token, ...acceptInput(email) });

    expect(accepted.role).toBe('STAFF');

    const user = await prisma.db.user.findUniqueOrThrow({ where: { email } });
    expect(user.status).toBe(UserStatus.ACTIVE);
    expect(user.role).toBe('STAFF');
    expect(user.passwordHash?.startsWith('$argon2id$')).toBe(true);

    const stored = await prisma.db.userInvite.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.usedAt).not.toBeNull();
    expect(stored.usedBy).toBe(user.id);
  });

  it('запрещает повторное использование токена', async () => {
    const email = nextEmail('invite-reuse');
    const created = await service.create({ email, role: 'MEMBER', createdBy: adminId });

    await service.accept({ token: created.token, ...acceptInput(email) });

    await expect(
      service.accept({ token: created.token, ...acceptInput(email, 'Another-Password-1') }),
    ).rejects.toMatchObject({ code: 'INVITE_ALREADY_USED' });
  });

  it('отказывает, если email не совпадает с приглашением', async () => {
    const invited = nextEmail('invite-foreign');
    const stranger = nextEmail('invite-stranger');
    const created = await service.create({ email: invited, role: 'MEMBER', createdBy: adminId });

    await expect(
      service.accept({ token: created.token, ...acceptInput(stranger) }),
    ).rejects.toMatchObject({ code: 'INVITE_EMAIL_MISMATCH' });
  });

  it('отказывает по истекшему приглашению', async () => {
    const email = nextEmail('invite-expired');
    const created = await service.create({ email, role: 'MEMBER', createdBy: adminId });
    await prisma.db.userInvite.update({
      where: { id: created.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(
      service.accept({ token: created.token, ...acceptInput(email) }),
    ).rejects.toMatchObject({ code: 'INVITE_EXPIRED' });
  });

  it('перевыпуск гасит предыдущее приглашение', async () => {
    const email = nextEmail('invite-resend');
    const first = await service.create({ email, role: 'STAFF', createdBy: adminId });
    const second = await service.create({ email, role: 'STAFF', createdBy: adminId });

    const firstStored = await prisma.db.userInvite.findUniqueOrThrow({ where: { id: first.id } });
    expect(firstStored.usedAt).not.toBeNull();

    const pending = await service.listPending(email);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).toBe(second.id);
  });

  it('отказывает повторно пригласить активного пользователя', async () => {
    const email = nextEmail('invite-active');
    const created = await service.create({ email, role: 'STAFF', createdBy: adminId });
    await service.accept({ token: created.token, ...acceptInput(email) });

    await expect(
      service.create({ email, role: 'STAFF', createdBy: adminId }),
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_EXISTS' });
  });
});
