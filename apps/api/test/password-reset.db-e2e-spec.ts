import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { MailService, type MailMessage } from '../src/modules/mail';
import { PasswordService } from '../src/modules/auth/password.service';
import { RefreshTokenService } from '../src/modules/auth/refresh-token.service';
import { PrismaService } from '../src/prisma';
import { ApiExceptionFilter } from '../src/shared';

/**
 * Восстановление пароля по email (#240, ADR-0024): запрос → письмо → новый
 * пароль → вход. Почта подменена: письмо перехватывается, ссылка берётся из него.
 */
describe('Восстановление пароля (db e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  let refreshTokens: RefreshTokenService;
  const sent: MailMessage[] = [];

  const stamp = Date.now();
  const email = `reset-${stamp}@example.com`;
  const oldPassword = 'Old-Password-2026!';
  const newPassword = 'New-Password-2026!';

  const fakeMail = {
    enabled: true,
    send: async (message: MailMessage) => {
      sent.push(message);
      return true;
    },
  };

  /** Ждёт письма: оно уходит в фоне, после ответа API. */
  async function nextLetter(count: number): Promise<MailMessage> {
    for (let i = 0; i < 50 && sent.length < count; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const letter = sent[count - 1];
    if (!letter) {
      throw new Error('письмо не отправлено');
    }
    return letter;
  }

  function tokenFrom(letter: MailMessage): string {
    return /token=([0-9a-f]+)/.exec(letter.text)?.[1] ?? '';
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(fakeMail)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    prisma = moduleRef.get(PrismaService);
    refreshTokens = moduleRef.get(RefreshTokenService);
    const user = await prisma.db.user.create({
      data: {
        email,
        firstName: 'Reset',
        lastName: 'E2E',
        role: 'MEMBER',
        status: 'ACTIVE',
        passwordHash: await new PasswordService().hash(oldPassword),
      },
      select: { id: true },
    });
    userId = user.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.db.user.deleteMany({ where: { id: userId } });
    await app.close();
  });

  it('на неизвестный адрес отвечает так же, как на существующий, и письма не шлёт', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/password/forgot')
      .send({ email: `nobody-${stamp}@example.com` })
      .expect(204);

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(0);
  });

  it('ссылка из письма меняет пароль один раз и завершает прежние сессии', async () => {
    // Сессия выпускается напрямую, а не через /auth/login: лимит входов по IP
    // общий для всех db-e2e наборов (127.0.0.1), лишние входы здесь
    // отнимали бы его у соседних наборов.
    const oldRefresh = (await refreshTokens.issue(userId)).token;

    await request(app.getHttpServer())
      .post('/api/v1/auth/password/forgot')
      .send({ email: email.toUpperCase() })
      .expect(204);
    const letter = await nextLetter(1);
    expect(letter.to).toBe(email);
    const token = tokenFrom(letter);

    // В БД только хеш.
    const stored = await prisma.db.passwordResetToken.findMany({ where: { userId } });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).not.toBe(token);

    await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token, password: newPassword })
      .expect(204);

    // Повторно та же ссылка не работает.
    const again = await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'Another-Password-1' })
      .expect(400);
    expect(again.body.code).toBe('PASSWORD_RESET_INVALID');

    // Старая сессия отозвана, в БД — хеш нового пароля, старый не подходит.
    const active = await prisma.db.refreshToken.count({ where: { userId, revokedAt: null } });
    expect(active).toBe(0);
    await expect(refreshTokens.rotate(oldRefresh)).rejects.toThrow();
    const { passwordHash } = await prisma.db.user.findUniqueOrThrow({ where: { id: userId } });
    const passwords = new PasswordService();
    await expect(passwords.verify(newPassword, passwordHash)).resolves.toBe(true);
    await expect(passwords.verify(oldPassword, passwordHash)).resolves.toBe(false);
  });

  it('новый запрос гасит прежнюю ссылку, истёкшая ссылка не работает', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/password/forgot').send({ email });
    const first = tokenFrom(await nextLetter(2));
    await request(app.getHttpServer()).post('/api/v1/auth/password/forgot').send({ email });
    const second = tokenFrom(await nextLetter(3));

    const stale = await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token: first, password: newPassword })
      .expect(400);
    expect(stale.body.code).toBe('PASSWORD_RESET_INVALID');

    await prisma.db.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/password/reset')
      .send({ token: second, password: newPassword })
      .expect(400);
  });
});
