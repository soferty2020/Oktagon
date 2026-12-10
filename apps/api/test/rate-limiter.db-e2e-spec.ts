import Redis from 'ioredis';

import { RateLimiterService } from '../src/modules/auth/rate-limiter.service';

/**
 * Rate limiter на настоящем Redis (#175).
 *
 * Шаг окна — Lua-скрипт: проверяем, что он считает попытки, ставит TTL ровно
 * один раз за окно и лечит ключ без TTL, оставшийся от прежней неатомарной
 * реализации (раньше такой ключ блокировал IP или email навсегда).
 *
 * Живёт среди db-e2e: этому набору в CI и локально доступен Redis.
 */
describe('RateLimiterService (Redis e2e)', () => {
  let redis: Redis;
  let service: RateLimiterService;
  const prefix = `e2e-${Date.now()}`;

  beforeAll(() => {
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    service = new RateLimiterService({ client: undefined } as never, redis);
  });

  afterAll(async () => {
    const keys = await redis.keys(`ratelimit:${prefix}:*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    await redis.quit();
  });

  it('считает попытки и отказывает сверх лимита', async () => {
    const key = `${prefix}:count`;

    const results = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      results.push(await service.consume(key, 3, 60));
    }

    expect(results.map((result) => result.allowed)).toEqual([true, true, true, false]);
    expect(results[3].remaining).toBe(0);
  });

  it('ставит TTL на первой попытке и не продлевает окно', async () => {
    const key = `${prefix}:ttl`;

    await service.consume(key, 10, 60);
    await redis.expire(`ratelimit:${key}`, 30); // окно «прошло наполовину»
    const second = await service.consume(key, 10, 60);

    expect(second.retryAfterSeconds).toBeLessThanOrEqual(30);
    expect(await redis.ttl(`ratelimit:${key}`)).toBeLessThanOrEqual(30);
  });

  it('ключ без TTL получает окно, а не остаётся вечной блокировкой', async () => {
    const key = `${prefix}:stuck`;
    await redis.set(`ratelimit:${key}`, '50'); // след сбоя между INCR и EXPIRE

    const result = await service.consume(key, 10, 60);

    expect(result.allowed).toBe(false);
    const ttl = await redis.ttl(`ratelimit:${key}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('параллельные попытки считаются без потерь', async () => {
    const key = `${prefix}:parallel`;

    await Promise.all(Array.from({ length: 20 }, () => service.consume(key, 100, 60)));

    expect(await redis.get(`ratelimit:${key}`)).toBe('20');
    expect(await redis.ttl(`ratelimit:${key}`)).toBeGreaterThan(0);
  });
});
