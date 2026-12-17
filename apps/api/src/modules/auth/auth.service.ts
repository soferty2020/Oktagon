import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  type AuthSession,
  type UserRole,
  type UserStatus,
} from '@octagon/contracts';
import type { AppEnvironment } from '@octagon/config';

import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { IdentityService } from '../identity/identity.service';
import { AuthRepository } from './auth.repository';
import { PasswordService } from './password.service';
import { RateLimiterService } from './rate-limiter.service';
import { RefreshTokenService } from './refresh-token.service';
import { TokenService } from './token.service';

export interface LoginInput {
  email: string;
  password: string;
  /** IP клиента: используется для лимита попыток (docs/15-security.md). */
  ip?: string | null;
}

const REGISTER_RATE_LIMIT_MESSAGE = 'Слишком много попыток регистрации, попробуйте позже';

/**
 * Сколько раз в сутки с одного IP можно попасть в занятый адрес (ADR-0019).
 *
 * Семья регистрирует несколько адресов с одного домашнего IP и иногда
 * ошибается, поэтому лимит не единица; для перебора базы пять в сутки — ничто.
 */
const REGISTER_TAKEN_MAX_PER_DAY = 5;
const REGISTER_TAKEN_WINDOW_SECONDS = 24 * 60 * 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly repository: AuthRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly rateLimiter: RateLimiterService,
    private readonly identity: IdentityService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  /**
   * Вход по email и паролю.
   *
   * Лимиты считаются отдельно по IP и отдельно по email: распределенная атака
   * обходит лимит по IP, а медленный перебор одного аккаунта — общий лимит
   * (docs/15-security.md).
   */
  async login(input: LoginInput): Promise<AuthSession> {
    const email = input.email.trim().toLowerCase();

    await this.enforceLimits(email, input.ip ?? null);

    const user = await this.repository.findUserForAuth(email);
    const passwordOk = await this.passwords.verify(input.password, user?.passwordHash ?? null);

    if (!user || !passwordOk) {
      // В лимит по email считаются только неудачи: успешный вход не должен
      // приближать блокировку аккаунта (#49, SEC-28).
      await this.rateLimiter.consume(
        `auth:email:${email}`,
        this.config.get('AUTH_RATE_LIMIT_MAX', { infer: true }),
        this.config.get('AUTH_RATE_LIMIT_TTL_SECONDS', { infer: true }),
      );

      await this.audit.recordSafely({
        action: AuditAction.AUTH_LOGIN_FAILED,
        entityType: AuditEntityType.USER,
        entityId: user?.id ?? null,
        after: { email, reason: user ? 'bad_password' : 'unknown_user' },
      });
      // Одинаковое сообщение для неизвестного email и неверного пароля:
      // не раскрываем существование аккаунта.
      throw new ApiException(
        'INVALID_CREDENTIALS' satisfies ApiErrorCode,
        'Неверный email или пароль',
      );
    }

    if (user.status === ('BLOCKED' satisfies UserStatus)) {
      await this.audit.recordSafely({
        action: AuditAction.AUTH_LOGIN_FAILED,
        entityType: AuditEntityType.USER,
        entityId: user.id,
        after: { email, reason: 'blocked' },
      });
      throw new ApiException('USER_BLOCKED' satisfies ApiErrorCode, 'Учетная запись заблокирована');
    }

    // Приглашенный пользователь еще не задал пароль — вход невозможен.
    if (user.status === ('INVITED' satisfies UserStatus) || !user.passwordHash) {
      await this.audit.recordSafely({
        action: AuditAction.AUTH_LOGIN_FAILED,
        entityType: AuditEntityType.USER,
        entityId: user.id,
        after: { email, reason: 'invite_not_accepted' },
      });
      throw new ApiException(
        'INVITE_INVALID' satisfies ApiErrorCode,
        'Приглашение не принято: задайте пароль',
      );
    }

    await this.repository.markLogin(user.id);

    const session = await this.issueSession(user.id, user.email, user.role);

    await this.audit.recordSafely({
      action: AuditAction.AUTH_LOGIN_SUCCEEDED,
      entityType: AuditEntityType.USER,
      entityId: user.id,
      // Маршрут входа без guard'а: контекст запроса ещё не знает пользователя.
      // Без явного автора журнал показывал вход от «системы» (#277).
      actorUserId: user.id,
    });

    return session;
  }

  /**
   * Обновление сессии по refresh-токену с ротацией.
   *
   * Недействительный или уже использованный токен трактуется как возможная
   * компрометация: RefreshTokenService отзывает все токены пользователя,
   * событие попадает в аудит.
   *
   * Попытки ограничиваются по IP: refresh-токен — секрет, и без лимита его можно
   * перебирать, а каждая попытка еще и отзывает токены владельца при совпадении
   * (docs/15-security.md: rate limiting auth endpoints).
   */
  async refresh(refreshToken: string, ip: string | null = null): Promise<AuthSession> {
    await this.enforceRefreshRateLimit(ip);

    let rotated: Awaited<ReturnType<RefreshTokenService['rotate']>>;
    try {
      rotated = await this.refreshTokens.rotate(refreshToken);
    } catch (error) {
      await this.audit.recordSafely({
        action: AuditAction.AUTH_TOKEN_REUSE_DETECTED,
        entityType: AuditEntityType.REFRESH_TOKEN,
        after: { reason: 'invalid_or_revoked' },
      });
      throw error;
    }

    // Ротация вернула идентификатор владельца токена, поэтому ищем по id,
    // а не по email (findUserForAuth ждет email).
    const user = await this.repository.findUserById(rotated.userId);
    if (!user) {
      throw new ApiException('UNAUTHENTICATED' satisfies ApiErrorCode, 'Пользователь не найден');
    }
    if (user.status === ('BLOCKED' satisfies UserStatus)) {
      throw new ApiException('USER_BLOCKED' satisfies ApiErrorCode, 'Учетная запись заблокирована');
    }

    const access = await this.tokens.issueAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    await this.audit.recordSafely({
      action: AuditAction.AUTH_TOKEN_REFRESHED,
      entityType: AuditEntityType.REFRESH_TOKEN,
      entityId: user.id,
      // Автор указывается явно: маршрут `/auth/refresh` не защищен guard'ом
      // (refresh-токен приходит в теле), поэтому контекст запроса не знает
      // пользователя. Без этого обновление сессии попадало в журнал без
      // действующего лица.
      actorUserId: user.id,
    });

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: rotated.refresh.token,
      refreshExpiresAt: rotated.refresh.expiresAt.toISOString(),
      user: await this.identity.getProfile(user.id),
    };
  }

  /** Выход: отзывает конкретный refresh-токен. */
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) {
      return;
    }
    const userId = await this.refreshTokens.revoke(refreshToken);
    await this.audit.recordSafely({
      action: AuditAction.AUTH_LOGOUT,
      entityType: AuditEntityType.REFRESH_TOKEN,
      ...(userId ? { entityId: userId, actorUserId: userId } : {}),
    });
  }

  /**
   * Лимит на попытки подбора токена приглашения.
   *
   * Считается только по IP: лимит по email здесь не нужен (приглашающий и
   * принимающий — разные люди), а токен является секретом.
   */
  async enforceInviteRateLimit(ip: string | null): Promise<void> {
    await this.enforceRateLimit(`invite-accept:ip:${ip ?? 'unknown'}`, ip, {
      // Приглашение принимает другой человек, поэтому сообщение нейтральное.
      log: `Превышен лимит попыток принятия приглашения по IP ${ip}`,
      message: 'Слишком много попыток, попробуйте позже',
    });
  }

  /**
   * Самостоятельная регистрация родителя (ADR-0015).
   *
   * Аккаунт создаётся активным и без детей: доступ к данным ребёнка появляется
   * только после привязки по коду или подтверждённой заявке. Регистрация не
   * выдаёт прав — роль всегда MEMBER.
   *
   * Лимит по IP обязателен: без него регистрацию можно использовать для
   * массового создания аккаунтов.
   */
  async register(input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
    ip?: string | null;
  }): Promise<AuthSession> {
    const ip = input.ip ?? null;
    await this.enforceRateLimit(`auth:register:ip:${ip ?? 'unknown'}`, ip, {
      log: `Превышен лимит регистраций по IP ${ip}`,
      message: REGISTER_RATE_LIMIT_MESSAGE,
    });

    // ADR-0019 (#177): регистрация сразу выдаёт сессию, поэтому успех и отказ
    // «адрес занят» различимы при любом коде ошибки. Перебор адресов
    // ограничивается суточным лимитом таких отказов с одного IP. Проверка — до
    // поиска пользователя и с тем же ответом, что у обычного лимита: иначе
    // RATE_LIMITED только на занятых адресах сам стал бы подсказкой.
    const takenKey = `auth:register:taken:ip:${ip}`;
    if (ip) {
      const taken = await this.rateLimiter.peek(
        takenKey,
        REGISTER_TAKEN_MAX_PER_DAY,
        REGISTER_TAKEN_WINDOW_SECONDS,
      );
      if (!taken.allowed) {
        this.logger.warn(`Превышен суточный лимит регистраций на занятые адреса по IP ${ip}`);
        throw new ApiException('RATE_LIMITED' satisfies ApiErrorCode, REGISTER_RATE_LIMIT_MESSAGE);
      }
    }

    const email = input.email.trim().toLowerCase();
    const existing = await this.repository.findUserForAuth(email);

    if (existing) {
      if (ip) {
        await this.rateLimiter.consume(
          takenKey,
          REGISTER_TAKEN_MAX_PER_DAY,
          REGISTER_TAKEN_WINDOW_SECONDS,
        );
      }
      // Текст нейтральный. Код оставлен: смена кода ничего бы не скрыла,
      // успешная регистрация сразу отдаёт сессию (ADR-0019).
      throw new ApiException(
        'EMAIL_ALREADY_EXISTS' satisfies ApiErrorCode,
        'Не удалось создать аккаунт с этим адресом',
      );
    }

    const user = await this.repository.register({
      email,
      passwordHash: await this.passwords.hash(input.password),
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone ?? null,
    });

    await this.audit.recordSafely({
      action: AuditAction.AUTH_REGISTERED,
      entityType: AuditEntityType.USER,
      entityId: user.id,
      actorUserId: user.id,
      after: { email, role: user.role },
    });

    return this.issueSession(user.id, user.email, user.role);
  }

  /** Ограничивает перебор refresh-токенов по IP. */
  private async enforceRefreshRateLimit(ip: string | null): Promise<void> {
    await this.enforceRateLimit(`auth:refresh:ip:${ip ?? 'unknown'}`, ip, {
      log: `Превышен лимит обновлений сессии по IP ${ip}`,
      message: 'Слишком много попыток обновления сессии, попробуйте позже',
    });
  }

  /**
   * Общий механизм лимитов auth-эндпоинтов.
   *
   * Лимиты берутся из валидированного конфига, а не из `process.env`: значение
   * должно быть проверено при старте, иначе опечатка в переменной молча
   * превращалась бы в `NaN` и снимала защиту.
   */
  private async enforceRateLimit(
    key: string,
    ip: string | null,
    messages: { log: string; message: string },
  ): Promise<void> {
    if (!ip) {
      return;
    }

    const result = await this.rateLimiter.consume(
      key,
      this.config.get('AUTH_RATE_LIMIT_MAX', { infer: true }),
      this.config.get('AUTH_RATE_LIMIT_TTL_SECONDS', { infer: true }),
    );

    if (!result.allowed) {
      this.logger.warn(messages.log);
      throw new ApiException('RATE_LIMITED' satisfies ApiErrorCode, messages.message);
    }
  }

  private async issueSession(userId: string, email: string, role: UserRole): Promise<AuthSession> {
    const access = await this.tokens.issueAccessToken({ sub: userId, email, role });
    const refresh = await this.refreshTokens.issue(userId);

    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt.toISOString(),
      user: await this.identity.getProfile(userId),
    };
  }

  /**
   * Ограничивает попытки входа: по IP и по email отдельно.
   *
   * Два ключа, потому что перебор с одного адреса и перебор одного аккаунта с
   * разных адресов — разные атаки. Лимиты берутся из валидированного конфига:
   * иначе опечатка в переменной окружения молча сняла бы защиту (`NaN`).
   */
  private async enforceLimits(email: string, ip: string | null): Promise<void> {
    const max = this.config.get('AUTH_RATE_LIMIT_MAX', { infer: true });
    const windowSeconds = this.config.get('AUTH_RATE_LIMIT_TTL_SECONDS', { infer: true });

    if (ip) {
      const byIp = await this.rateLimiter.consume(`auth:ip:${ip}`, max, windowSeconds);
      if (!byIp.allowed) {
        this.logger.warn(`Превышен лимит попыток входа по IP ${ip}`);
        throw new ApiException(
          'RATE_LIMITED' satisfies ApiErrorCode,
          'Слишком много попыток входа, попробуйте позже',
        );
      }
    }

    // По email только проверяем: попытку расходует неудачный вход
    // (см. login), иначе десять запросов постороннего блокируют владельца.
    const byEmail = await this.rateLimiter.peek(`auth:email:${email}`, max, windowSeconds);
    if (!byEmail.allowed) {
      this.logger.warn('Превышен лимит попыток входа по email');
      throw new ApiException(
        'RATE_LIMITED' satisfies ApiErrorCode,
        'Слишком много попыток входа, попробуйте позже',
      );
    }
  }
}
