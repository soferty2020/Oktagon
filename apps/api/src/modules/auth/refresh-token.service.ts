import { createHash, randomUUID } from 'node:crypto';

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import type { AppEnvironment } from '@octagon/config';
import { PrismaService } from '../../prisma';

/** DI-токен: упрощает подмену в тестах. */
export const REFRESH_TOKEN_SERVICE = 'REFRESH_TOKEN_SERVICE';

interface RefreshTokenPayload {
  sub: string;
  /** идентификатор записи RefreshToken */
  jti: string;
}

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

/** Подпись refresh-токена: секрет и TTL берутся из конфигурации. */
@Injectable()
export class RefreshTokenSigner {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  async sign(payload: RefreshTokenPayload): Promise<string> {
    return this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
      expiresIn: this.config.get('JWT_REFRESH_TTL_SECONDS', { infer: true }),
    });
  }

  async verify(token: string): Promise<RefreshTokenPayload> {
    return this.jwt.verifyAsync<RefreshTokenPayload>(token, {
      secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
    });
  }

  ttlSeconds(): number {
    return this.config.get('JWT_REFRESH_TTL_SECONDS', { infer: true });
  }
}

/** Считает хеш токена для хранения: сам токен в БД не попадает. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Льготное окно повтора refresh-токена (#169).
 *
 * Клиент с истёкшим access-токеном может отправить несколько обновлений
 * одновременно: параллельные запросы страницы админки, prefetch ссылок,
 * несколько вкладок. Все они несут один и тот же refresh-токен. Первый запрос
 * его ротирует, а остальные раньше считались повторным использованием
 * украденного токена и отзывали все сессии пользователя на всех устройствах.
 *
 * В течение этого окна повтор токена, который был *ротирован*, выдаёт ещё одну
 * пару и ничего не отзывает. Окно короткое: украденный токен, предъявленный
 * позже, по-прежнему отзывает всё. Тот же приём — «reuse interval» у Auth0 и
 * Okta.
 */
export const REFRESH_REUSE_GRACE_MS = 30_000;

type StoredRefreshToken = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
};

const STORED_SELECT = {
  id: true,
  userId: true,
  tokenHash: true,
  expiresAt: true,
  revokedAt: true,
  replacedById: true,
} as const;

/**
 * Refresh-токены с ротацией (docs/15-security.md: refresh token rotation
 * recommended).
 *
 * В БД хранится только SHA-256-хеш токена. При предъявлении уже
 * использованного токена отзываются все активные токены пользователя: это
 * стандартная реакция на возможную кражу refresh-токена. Исключение —
 * параллельные обновления одного клиента сразу после ротации
 * (`REFRESH_REUSE_GRACE_MS`).
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly signer: RefreshTokenSigner,
  ) {}

  /**
   * Выдает новую пару: запись в БД + подписанный токен.
   *
   * `id` можно задать заранее: при ротации он записывается в `replacedById`
   * старого токена до того, как создаётся новый.
   */
  async issue(userId: string, id: string = randomUUID()): Promise<IssuedRefreshToken> {
    const expiresAt = new Date(Date.now() + this.signer.ttlSeconds() * 1000);
    const token = await this.signer.sign({ sub: userId, jti: id });

    await this.prisma.db.refreshToken.create({
      data: {
        id,
        userId,
        tokenHash: hashRefreshToken(token),
        expiresAt,
      },
    });

    return { token, expiresAt };
  }

  /**
   * Ротирует токен: старый отзывается, выдается новый.
   *
   * @throws UnauthorizedException если токен недействителен, отозван, истек
   * либо не найден.
   */
  async rotate(token: string): Promise<{ userId: string; refresh: IssuedRefreshToken }> {
    let payload: RefreshTokenPayload;
    try {
      payload = await this.signer.verify(token);
    } catch {
      throw new UnauthorizedException('Refresh-токен недействителен');
    }

    const stored = await this.prisma.db.refreshToken.findUnique({
      where: { id: payload.jti },
      select: STORED_SELECT,
    });

    if (!stored || stored.tokenHash !== hashRefreshToken(token) || stored.userId !== payload.sub) {
      throw new UnauthorizedException('Refresh-токен не найден');
    }

    if (stored.revokedAt) {
      return this.handleRevoked(stored, 'повторное использование');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh-токен истек');
    }

    // Гасим токен условным апдейтом (#49, SEC-05): из двух параллельных
    // запросов с одним refresh успевает ровно один. Безусловный update
    // пропускал оба, и у атакующего оставалась действующая пара.
    const nextId = randomUUID();
    const revoked = await this.prisma.db.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedById: nextId },
    });

    if (revoked.count === 0) {
      // Пока шла проверка, токен погасил другой запрос. Если это была ротация
      // того же клиента — льготное окно; если выход или массовый отзыв — кража.
      const current = await this.prisma.db.refreshToken.findUnique({
        where: { id: stored.id },
        select: STORED_SELECT,
      });
      return this.handleRevoked(current ?? stored, 'гонка ротации');
    }

    const refresh = await this.issue(stored.userId, nextId);
    return { userId: stored.userId, refresh };
  }

  /**
   * Предъявлен уже отозванный токен.
   *
   * Внутри льготного окна после ротации выдаётся ещё одна пара. Во всех
   * остальных случаях — признак компрометации: отзываются все токены.
   */
  private async handleRevoked(
    stored: StoredRefreshToken,
    reason: string,
  ): Promise<{ userId: string; refresh: IssuedRefreshToken }> {
    if (await this.isWithinReuseGrace(stored)) {
      this.logger.log(
        `Повтор refresh-токена пользователя ${stored.userId} в льготном окне (${reason}): выдана новая пара`,
      );
      const refresh = await this.issue(stored.userId);
      return { userId: stored.userId, refresh };
    }

    await this.revokeAllForUser(stored.userId);
    this.logger.warn(
      `Обнаружено ${reason} refresh-токена пользователя ${stored.userId}: все токены отозваны`,
    );
    throw new UnauthorizedException('Refresh-токен отозван');
  }

  /**
   * Повтор допустим, только если токен был ротирован недавно и цепочка после
   * него жива.
   *
   * Второе условие закрывает обход отзыва: если после ротации пользователь
   * вышел, его заблокировали или сработал массовый отзыв, токен-замена отозван
   * без собственной замены, и старый токен не должен воскрешать сессию.
   */
  private async isWithinReuseGrace(stored: StoredRefreshToken): Promise<boolean> {
    if (!stored.revokedAt || !stored.replacedById) {
      return false;
    }
    if (Date.now() - stored.revokedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
      return false;
    }
    if (stored.expiresAt.getTime() <= Date.now()) {
      return false;
    }

    const replacement = await this.prisma.db.refreshToken.findUnique({
      where: { id: stored.replacedById },
      select: { revokedAt: true, replacedById: true },
    });

    if (!replacement) {
      // Замена ещё создаётся параллельным запросом: id записан, строки пока нет.
      return true;
    }
    return replacement.revokedAt === null || replacement.replacedById !== null;
  }

  /** Отзывает один токен (выход из системы). */
  async revoke(token: string): Promise<string | null> {
    try {
      const payload = await this.signer.verify(token);
      await this.prisma.db.refreshToken.updateMany({
        where: { id: payload.jti, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      // Владелец токена нужен журналу (#277): выход идёт без access-токена,
      // и иначе в журнале не видно, кто вышел.
      return payload.sub;
    } catch {
      // Выход с невалидным токеном не является ошибкой: цель уже достигнута.
      return null;
    }
  }

  /** Отзывает все активные токены пользователя. */
  async revokeAllForUser(userId: string): Promise<number> {
    const result = await this.prisma.db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }
}
