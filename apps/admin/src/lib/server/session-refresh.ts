/**
 * Продление сессии админки: общий код middleware и серверной сессии (#179).
 *
 * Раньше одна и та же логика жила в `middleware.ts` и `session.ts` отдельно и
 * не проверялась тестами: `next/server` и `next/headers` не запускаются вне
 * Next.js. Здесь только решение, без cookie: что делать с сессией после
 * обращения к `/auth/refresh`. Запись cookie остаётся у вызывающего.
 */

export const ACCESS_COOKIE = 'octagon_access';
export const REFRESH_COOKIE = 'octagon_refresh';
/** Время жизни access-токена: совпадает с JWT_ACCESS_TTL_SECONDS по умолчанию. */
export const ACCESS_MAX_AGE_SECONDS = 900;
/** Время жизни refresh-токена: совпадает с JWT_REFRESH_TTL_SECONDS. */
export const REFRESH_MAX_AGE_SECONDS = 1_209_600;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

/**
 * Итог попытки продления.
 *
 * - `renewed` — новая пара токенов, её нужно записать в cookie;
 * - `rejected` — backend отказал (refresh истёк или отозван): сессию стереть;
 * - `unavailable` — сеть или 5xx: сессия может быть жива, cookie не трогать,
 *   иначе кратковременный сбой API разлогинивал бы пользователя.
 */
export type RefreshOutcome =
  { kind: 'renewed'; tokens: AuthTokens } | { kind: 'rejected' } | { kind: 'unavailable' };

export function apiBaseUrl(env: Record<string, string | undefined> = process.env): string {
  return env.API_BASE_URL ?? 'http://localhost:3000/api/v1';
}

/** Обменивает refresh-токен на новую пару. */
export async function requestRefresh(
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
  baseUrl: string = apiBaseUrl(),
): Promise<RefreshOutcome> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
  } catch {
    return { kind: 'unavailable' };
  }

  if (!response.ok) {
    return response.status >= 500 ? { kind: 'unavailable' } : { kind: 'rejected' };
  }

  let session: Partial<AuthTokens>;
  try {
    session = (await response.json()) as Partial<AuthTokens>;
  } catch {
    return { kind: 'unavailable' };
  }
  if (!session.accessToken || !session.refreshToken) {
    // 200 без токенов — ответ, которому нельзя доверять: продлевать нечем.
    return { kind: 'rejected' };
  }
  return {
    kind: 'renewed',
    tokens: { accessToken: session.accessToken, refreshToken: session.refreshToken },
  };
}

/**
 * Истёк ли JWT (или истечёт в ближайшие `skewMs`).
 *
 * Подпись не проверяется: решение только о том, продлевать ли сессию заранее.
 * Нечитаемый токен считается истёкшим.
 */
export function isJwtExpired(token: string, now: number = Date.now(), skewMs = 5_000): boolean {
  const payload = token.split('.')[1];
  if (!payload) {
    return true;
  }
  try {
    const json = JSON.parse(
      Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    ) as { exp?: number };
    if (typeof json.exp !== 'number') {
      return true;
    }
    return json.exp * 1000 <= now + skewMs;
  } catch {
    return true;
  }
}

/** Нужно ли middleware продлевать сессию до рендера страницы. */
export function needsRenewal(
  tokens: { accessToken?: string; refreshToken?: string },
  now: number = Date.now(),
): boolean {
  if (!tokens.refreshToken) {
    return false;
  }
  return !tokens.accessToken || isJwtExpired(tokens.accessToken, now);
}

/** Параметры cookie сессии: httpOnly, `secure` только в production. */
export function sessionCookieOptions(
  maxAge: number,
  env: Record<string, string | undefined> = process.env,
) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}
