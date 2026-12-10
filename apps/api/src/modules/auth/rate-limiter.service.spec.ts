import type { Redis } from 'ioredis';

import { RateLimiterService } from './rate-limiter.service';

/**
 * docs/15-security.md: rate limiting auth-эндпоинтов.
 * Фиксированное окно на Redis: шаг окна — один атомарный Lua-скрипт (#175),
 * поэтому здесь мокается `eval`, а поведение скрипта на настоящем Redis
 * проверяет `test/rate-limiter.db-e2e-spec.ts`.
 */
describe('RateLimiterService', () => {
  let client: jest.Mocked<Pick<Redis, 'eval'>>;
  let service: RateLimiterService;

  /** Ответ скрипта: [счётчик, TTL]. */
  function step(count: number, ttl = 60): void {
    client.eval.mockResolvedValueOnce([count, ttl]);
  }

  beforeEach(() => {
    client = { eval: jest.fn() } as unknown as jest.Mocked<Pick<Redis, 'eval'>>;
    service = new RateLimiterService({ client: undefined } as never, client as unknown as Redis);
  });

  it('пропускает попытки в пределах лимита', async () => {
    step(3);

    const result = await service.consume('auth:ip:1.2.3.4', 10, 60);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(7);
    expect(result.retryAfterSeconds).toBe(60);
  });

  it('выполняет шаг окна одним скриптом с ключом и длиной окна', async () => {
    step(1);

    await service.consume('auth:ip:1.2.3.4', 10, 60);

    expect(client.eval).toHaveBeenCalledTimes(1);
    expect(client.eval).toHaveBeenCalledWith(
      expect.stringContaining('EXPIRE'),
      1,
      'ratelimit:auth:ip:1.2.3.4',
      60,
    );
  });

  it('блокирует попытку сверх лимита и сообщает остаток времени', async () => {
    step(11, 42);

    const result = await service.consume('auth:email:a@b.c', 10, 60);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBe(42);
  });

  it('не отдает отрицательный остаток', async () => {
    step(99);

    const result = await service.consume('auth:email:a@b.c', 10, 60);

    expect(result.remaining).toBe(0);
  });

  it('подставляет длину окна, если TTL неопределен', async () => {
    step(5, -1);

    const result = await service.consume('auth:ip:1.2.3.4', 10, 60);

    expect(result.retryAfterSeconds).toBe(60);
  });
});
