import { createHash, randomBytes } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiErrorCode, AuditAction, AuditEntityType, type UserStatus } from '@octagon/contracts';
import { type AppEnvironment, NodeEnv } from '@octagon/config';

import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { AuthRepository } from './auth.repository';
import { PasswordResetRepository } from './password-reset.repository';
import { PasswordService } from './password.service';
import { RateLimiterService } from './rate-limiter.service';
import { RefreshTokenService } from './refresh-token.service';

/** Длина токена в байтах (в ссылке — hex, вдвое длиннее). */
const TOKEN_BYTES = 32;

/**
 * Сколько писем в час можно запросить на один адрес.
 *
 * Без лимита форма сброса превращается в способ засыпать чужой ящик письмами.
 * Три в час хватает человеку, который не дождался письма и нажал ещё раз.
 */
export const RESET_EMAILS_PER_HOUR = 3;
const HOUR_SECONDS = 60 * 60;

/** Адрес админки для local, если `PUBLIC_ADMIN_URL` не задан. */
const LOCAL_ADMIN_URL = 'http://localhost:3001';

export function hashPasswordResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Восстановление пароля по email (#240, ADR-0024).
 *
 * Ответ на запрос ссылки одинаковый для любого адреса: иначе форма стала бы
 * способом проверить, есть ли у человека аккаунт в клубе. Письмо уходит
 * в фоне, чтобы и время ответа не отличалось.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly users: AuthRepository,
    private readonly resets: PasswordResetRepository,
    private readonly passwords: PasswordService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly rateLimiter: RateLimiterService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  /** Запрос ссылки. Ничего не сообщает о том, существует ли адрес. */
  async requestReset(rawEmail: string, ip: string | null): Promise<void> {
    await this.enforceIpLimit(`auth:password-reset:ip:${ip}`, ip);

    const email = rawEmail.trim().toLowerCase();
    const byEmail = await this.rateLimiter.consume(
      `auth:password-reset:email:${email}`,
      RESET_EMAILS_PER_HOUR,
      HOUR_SECONDS,
    );
    if (!byEmail.allowed) {
      // Ответ тот же, что при успехе: ошибка здесь подтвердила бы, что
      // на адрес уже уходили письма.
      this.logger.warn('Превышен лимит писем сброса пароля на один адрес');
      return;
    }

    const user = await this.users.findUserForAuth(email);
    // Приглашённый ещё не задавал пароль — ему нужна ссылка приглашения,
    // заблокированному сброс не поможет.
    if (!user || user.status !== ('ACTIVE' satisfies UserStatus)) {
      return;
    }

    const token = randomBytes(TOKEN_BYTES).toString('hex');
    const ttlMinutes = this.config.get('PASSWORD_RESET_TTL_MINUTES', { infer: true }) ?? 60;
    await this.resets.issue({
      userId: user.id,
      tokenHash: hashPasswordResetToken(token),
      expiresAt: new Date(Date.now() + ttlMinutes * 60_000),
    });

    await this.audit.recordSafely({
      action: AuditAction.AUTH_PASSWORD_RESET_REQUESTED,
      entityType: AuditEntityType.USER,
      entityId: user.id,
      actorUserId: user.id,
    });

    void this.deliver(user.email, this.resetLink(token), ttlMinutes);
  }

  /** Смена пароля по ссылке. Все сессии пользователя после этого отзываются. */
  async resetPassword(token: string, password: string, ip: string | null): Promise<void> {
    await this.enforceIpLimit(`auth:password-reset-confirm:ip:${ip}`, ip);

    const passwordHash = await this.passwords.hash(password);
    const consumed = await this.resets.consume({
      tokenHash: hashPasswordResetToken(token.trim()),
      passwordHash,
      now: new Date(),
    });

    if (!consumed) {
      throw new ApiException(
        'PASSWORD_RESET_INVALID' satisfies ApiErrorCode,
        'Ссылка недействительна: возможно, она устарела или уже использована. Запросите новую.',
      );
    }

    // Пароль меняют, когда старый забыт или украден: в обоих случаях
    // открытые сессии больше не должны работать.
    const revoked = await this.refreshTokens.revokeAllForUser(consumed.userId);

    await this.audit.recordSafely({
      action: AuditAction.AUTH_PASSWORD_RESET_COMPLETED,
      entityType: AuditEntityType.USER,
      entityId: consumed.userId,
      actorUserId: consumed.userId,
      after: { revokedSessions: revoked },
    });
  }

  private resetLink(token: string): string {
    const base = this.config.get('PUBLIC_ADMIN_URL', { infer: true }) ?? LOCAL_ADMIN_URL;
    return `${base}/reset-password?token=${token}`;
  }

  private async deliver(to: string, link: string, ttlMinutes: number): Promise<void> {
    if (!this.mail.enabled) {
      const env = this.config.get('NODE_ENV', { infer: true });
      if (env === NodeEnv.LOCAL || env === NodeEnv.TEST) {
        // Только локально: без почты иначе не пройти сценарий целиком.
        this.logger.log(`Почта не настроена (SMTP_URL). Ссылка сброса пароля: ${link}`);
      } else {
        this.logger.warn('Почта не настроена (SMTP_URL): письмо сброса пароля не отправлено');
      }
      return;
    }

    await this.mail.send({
      to,
      subject: 'OCTAGON: восстановление пароля',
      text: [
        'Здравствуйте!',
        '',
        'Кто-то, возможно вы, запросил восстановление пароля в приложении клуба OCTAGON.',
        `Чтобы задать новый пароль, откройте ссылку (действует ${ttlMinutes} мин.):`,
        link,
        '',
        'Если вы не запрашивали восстановление, просто проигнорируйте это письмо: пароль останется прежним.',
      ].join('\n'),
      html: [
        '<p>Здравствуйте!</p>',
        '<p>Кто-то, возможно вы, запросил восстановление пароля в приложении клуба OCTAGON.</p>',
        `<p><a href="${link}">Задать новый пароль</a> — ссылка действует ${ttlMinutes} мин.</p>`,
        '<p>Если вы не запрашивали восстановление, просто проигнорируйте это письмо: пароль останется прежним.</p>',
      ].join(''),
    });
  }

  /** Лимит по IP из того же конфига, что у входа (docs/15-security.md). */
  private async enforceIpLimit(key: string, ip: string | null): Promise<void> {
    if (!ip) {
      return;
    }
    const result = await this.rateLimiter.consume(
      key,
      this.config.get('AUTH_RATE_LIMIT_MAX', { infer: true }),
      this.config.get('AUTH_RATE_LIMIT_TTL_SECONDS', { infer: true }),
    );
    if (!result.allowed) {
      this.logger.warn(`Превышен лимит запросов сброса пароля по IP ${ip}`);
      throw new ApiException(
        'RATE_LIMITED' satisfies ApiErrorCode,
        'Слишком много попыток, попробуйте позже',
      );
    }
  }
}
