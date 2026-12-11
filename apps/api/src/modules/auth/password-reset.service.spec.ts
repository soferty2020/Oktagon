import type { ConfigService } from '@nestjs/config';
import { ApiException } from '../../shared/api-exception';
import type { AuditService } from '../audit/audit.service';
import type { MailService } from '../mail/mail.service';
import type { AuthRepository, AuthUserRecord } from './auth.repository';
import type { PasswordResetRepository } from './password-reset.repository';
import {
  PasswordResetService,
  RESET_EMAILS_PER_HOUR,
  hashPasswordResetToken,
} from './password-reset.service';
import type { PasswordService } from './password.service';
import type { RateLimiterService } from './rate-limiter.service';
import type { RefreshTokenService } from './refresh-token.service';

const activeUser: AuthUserRecord = {
  id: 'user-1',
  email: 'parent@example.com',
  passwordHash: '$argon2id$old',
  role: 'MEMBER',
  status: 'ACTIVE',
} as AuthUserRecord;

/** Даёт отработать письму, отправленному в фоне. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('PasswordResetService', () => {
  let users: { findUserForAuth: jest.Mock };
  let resets: { issue: jest.Mock; consume: jest.Mock };
  let refreshTokens: { revokeAllForUser: jest.Mock };
  let rateLimiter: { consume: jest.Mock };
  let mail: { enabled: boolean; send: jest.Mock };
  let audit: { recordSafely: jest.Mock };
  let configValues: Record<string, unknown>;
  let service: PasswordResetService;

  beforeEach(() => {
    users = { findUserForAuth: jest.fn().mockResolvedValue(activeUser) };
    resets = { issue: jest.fn().mockResolvedValue(undefined), consume: jest.fn() };
    refreshTokens = { revokeAllForUser: jest.fn().mockResolvedValue(2) };
    rateLimiter = { consume: jest.fn().mockResolvedValue({ allowed: true }) };
    mail = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    audit = { recordSafely: jest.fn().mockResolvedValue(null) };
    configValues = {
      NODE_ENV: 'production',
      PASSWORD_RESET_TTL_MINUTES: 60,
      PUBLIC_ADMIN_URL: 'https://admin.example.com',
      AUTH_RATE_LIMIT_MAX: 10,
      AUTH_RATE_LIMIT_TTL_SECONDS: 60,
    };
    const config = { get: (key: string) => configValues[key] } as unknown as ConfigService<
      never,
      true
    >;
    service = new PasswordResetService(
      users as unknown as AuthRepository,
      resets as unknown as PasswordResetRepository,
      { hash: jest.fn().mockResolvedValue('$argon2id$new') } as unknown as PasswordService,
      refreshTokens as unknown as RefreshTokenService,
      rateLimiter as unknown as RateLimiterService,
      mail as unknown as MailService,
      audit as unknown as AuditService,
      config,
    );
  });

  describe('requestReset', () => {
    it('выпускает токен и отправляет ссылку на адрес аккаунта', async () => {
      await service.requestReset('  Parent@Example.com ', '10.0.0.1');
      await flush();

      expect(users.findUserForAuth).toHaveBeenCalledWith('parent@example.com');
      const [{ userId, tokenHash, expiresAt }] = resets.issue.mock.calls[0];
      expect(userId).toBe('user-1');
      expect(tokenHash).toHaveLength(64);
      expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);

      const [letter] = mail.send.mock.calls[0];
      expect(letter.to).toBe('parent@example.com');
      const token = /token=([0-9a-f]+)/.exec(letter.text)?.[1] ?? '';
      expect(letter.text).toContain('https://admin.example.com/reset-password?token=');
      // В БД хеш, в письме сам токен.
      expect(hashPasswordResetToken(token)).toBe(tokenHash);
    });

    it.each([
      ['неизвестный адрес', null],
      ['приглашённый без пароля', { ...activeUser, status: 'INVITED' }],
      ['заблокированный', { ...activeUser, status: 'BLOCKED' }],
    ])('%s: молча ничего не делает', async (_name, user) => {
      users.findUserForAuth.mockResolvedValue(user);

      await expect(service.requestReset('x@example.com', '10.0.0.1')).resolves.toBeUndefined();
      await flush();

      expect(resets.issue).not.toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });

    it(`больше ${RESET_EMAILS_PER_HOUR} писем в час на адрес не отправляет, но и не сообщает об этом`, async () => {
      rateLimiter.consume.mockImplementation(async (key: string) => ({
        allowed: !key.includes(':email:'),
      }));

      await expect(service.requestReset('parent@example.com', '10.0.0.1')).resolves.toBeUndefined();
      expect(resets.issue).not.toHaveBeenCalled();
    });

    it('лимит по IP отвечает RATE_LIMITED', async () => {
      rateLimiter.consume.mockResolvedValue({ allowed: false });

      await expect(service.requestReset('parent@example.com', '10.0.0.1')).rejects.toMatchObject({
        code: 'RATE_LIMITED',
      });
    });

    it('без почты в production письмо не отправляется, токен всё равно выпускается', async () => {
      mail.enabled = false;

      await service.requestReset('parent@example.com', '10.0.0.1');
      await flush();

      expect(resets.issue).toHaveBeenCalled();
      expect(mail.send).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('меняет пароль, отзывает все сессии и пишет аудит', async () => {
      resets.consume.mockResolvedValue({ userId: 'user-1' });

      await service.resetPassword('a'.repeat(64), 'New-Password-2026', '10.0.0.1');

      expect(resets.consume).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenHash: hashPasswordResetToken('a'.repeat(64)),
          passwordHash: '$argon2id$new',
        }),
      );
      expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(audit.recordSafely).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'auth.password_reset_completed',
          entityId: 'user-1',
          after: { revokedSessions: 2 },
        }),
      );
    });

    it('недействительная ссылка — PASSWORD_RESET_INVALID, сессии не трогаются', async () => {
      resets.consume.mockResolvedValue(null);

      const error = await service
        .resetPassword('b'.repeat(64), 'New-Password-2026', '10.0.0.1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiException);
      expect(error).toMatchObject({ code: 'PASSWORD_RESET_INVALID' });
      expect(refreshTokens.revokeAllForUser).not.toHaveBeenCalled();
    });
  });
});
