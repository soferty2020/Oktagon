import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { RedisService } from '../../redis';

/** DI-токен клиента Redis: упрощает подмену в тестах. */
export const RATE_LIMIT_REDIS = 'RATE_LIMIT_REDIS';

export interface RateLimitResult {
  allowed: boolean;
  /** Сколько запросов осталось в текущем окне. */
  remaining: number;
  /** Через сколько секунд окно сбросится. */
  retryAfterSeconds: number;
}

/**
 * Атомарный шаг окна (#175): счётчик + TTL одной операцией.
 *
 * TTL ставится на первой попытке окна — иначе окно продлевалось бы каждым
 * запросом и никогда не закрывалось. Ключ без TTL (`TTL == -1`), оставшийся от
 * прежней неатомарной реализации, получает TTL здесь же и перестаёт быть
 * вечной блокировкой.
 */
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return { count, redis.call('TTL', KEYS[1]) }
`;

/**
 * Счетчик запросов в фиксированном окне на Redis.
 *
 * Реализует требование docs/15-security.md (rate limiting auth-эндпоинтов).
 * Фиксированное окно выбрано для MVP. Шаг окна (`INCR` + `EXPIRE`) выполняется
 * одним Lua-скриптом: так он атомарен и стоит один запрос к Redis (#175).
 *
 * Ключ строится по назначению и субъекту, например `ratelimit:auth:ip:<ip>`.
 */
@Injectable()
export class RateLimiterService {
  constructor(
    private readonly redis: RedisService,
    @Inject(RATE_LIMIT_REDIS) private readonly clientOverride?: Redis,
  ) {}

  /**
   * Проверяет окно, не расходуя попытку (#49, SEC-28).
   *
   * Нужен для лимита по email: считать нужно только неудачные входы, иначе
   * десять попыток постороннего блокируют вход владельцу аккаунта.
   */
  async peek(key: string, max: number, windowSeconds: number): Promise<RateLimitResult> {
    const client = this.clientOverride ?? this.redis.client;
    const redisKey = `ratelimit:${key}`;

    const raw = await client.get(redisKey);
    const count = raw === null ? 0 : Number(raw);
    const ttl = await client.ttl(redisKey);

    return {
      allowed: count < max,
      remaining: Math.max(0, max - count),
      retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
    };
  }

  /**
   * Учитывает попытку и сообщает, разрешена ли она.
   *
   * @param key уникальный ключ окна (назначение + субъект).
   * @param max сколько попыток допускается в окне.
   * @param windowSeconds длина окна в секундах.
   */
  async consume(key: string, max: number, windowSeconds: number): Promise<RateLimitResult> {
    const client = this.clientOverride ?? this.redis.client;
    const redisKey = `ratelimit:${key}`;

    // INCR и EXPIRE — одним Lua-скриптом (#175): Redis выполняет его атомарно.
    // Раньше это были две команды, и сбой между ними оставлял ключ без TTL —
    // IP или email оказывался заблокирован навсегда.
    const [count, ttl] = (await client.eval(CONSUME_SCRIPT, 1, redisKey, windowSeconds)) as [
      number,
      number,
    ];

    const allowed = count <= max;

    return {
      allowed,
      remaining: Math.max(0, max - count),
      retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
    };
  }
}
