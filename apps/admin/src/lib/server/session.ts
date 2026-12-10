import { cookies } from 'next/headers';

import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE_SECONDS,
  apiBaseUrl,
  type AuthTokens,
  REFRESH_COOKIE,
  REFRESH_MAX_AGE_SECONDS,
  requestRefresh,
  sessionCookieOptions,
} from './session-refresh';

/**
 * Сессия админки.
 *
 * Токены хранятся в httpOnly-cookie и не доступны JavaScript страницы: браузер
 * обращается к backend только через прокси-маршрут админки
 * (`/api/proxy/...`). Это снимает CORS и убирает риск кражи токена XSS-скриптом
 * (docs/15-security.md).
 */

export type { AuthTokens };
export { apiBaseUrl };

export async function readTokens(): Promise<Partial<AuthTokens>> {
  const store = await cookies();
  const accessToken = store.get(ACCESS_COOKIE)?.value;
  const refreshToken = store.get(REFRESH_COOKIE)?.value;

  return {
    ...(accessToken ? { accessToken } : {}),
    ...(refreshToken ? { refreshToken } : {}),
  };
}

export async function saveTokens(tokens: AuthTokens): Promise<void> {
  const store = await cookies();
  store.set(ACCESS_COOKIE, tokens.accessToken, sessionCookieOptions(ACCESS_MAX_AGE_SECONDS));
  // Refresh-cookie живет дольше access-токена: иначе сессию нельзя продлить,
  // когда access истек.
  store.set(REFRESH_COOKIE, tokens.refreshToken, sessionCookieOptions(REFRESH_MAX_AGE_SECONDS));
}

export async function clearTokens(): Promise<void> {
  const store = await cookies();
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}

/** Обновляет access-токен и возвращает его; при неудаче очищает сессию. */
export async function refreshAccessToken(): Promise<string | null> {
  const { refreshToken } = await readTokens();
  if (!refreshToken) {
    return null;
  }

  const outcome = await requestRefresh(refreshToken);
  if (outcome.kind === 'unavailable') {
    // Сеть или 5xx: это не отозванная сессия, поэтому cookie не трогаем —
    // иначе кратковременный сбой API разлогинивал бы пользователя.
    return null;
  }
  if (outcome.kind === 'rejected') {
    // Refresh-токен истек или отозван: продлевать нечего, сессия завершена.
    await clearTokens();
    return null;
  }

  await saveTokens(outcome.tokens);
  return outcome.tokens.accessToken;
}

export interface CurrentUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  permissions: string[];
}

/** Профиль текущего пользователя либо null, если сессии нет. */
export async function fetchCurrentUser(accessToken: string): Promise<CurrentUser | null> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}/me`, {
      headers: { authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
  } catch {
    // Недоступный backend не должен превращаться в 500 на странице: считаем,
    // что пользователь не подтвержден, и показываем экран входа.
    return null;
  }

  if (!response.ok) {
    return null;
  }

  const profile = (await response.json()) as {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    role: string;
    permissions?: { codes?: string[] };
  };

  return {
    id: profile.id,
    email: profile.email,
    firstName: profile.firstName,
    lastName: profile.lastName,
    role: profile.role,
    permissions: profile.permissions?.codes ?? [],
  };
}

/**
 * Текущий пользователь для серверных страниц.
 *
 * Если access-токен истек, но есть действующий refresh-токен, сессия молча
 * продлевается: админка — обычный web-клиент, и разлогинивать пользователя
 * каждые 15 минут недопустимо.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const { accessToken, refreshToken } = await readTokens();

  if (!accessToken && !refreshToken) {
    return null;
  }

  if (accessToken) {
    const user = await fetchCurrentUser(accessToken);
    if (user) {
      return user;
    }
  }

  // Access истёк: продлеваем. В Server Component запись cookie запрещена, и
  // `saveTokens` может бросить — тогда просто не подтверждаем сессию, но не
  // роняем страницу 500. Обычно access уже продлён middleware или прокси.
  let renewed: string | null = null;
  try {
    renewed = await refreshAccessToken();
  } catch {
    return null;
  }
  if (!renewed) {
    return null;
  }
  return fetchCurrentUser(renewed);
}

/** Права текущего пользователя: используются для скрытия разделов в навигации. */
export async function hasPermission(user: CurrentUser | null, code: string): Promise<boolean> {
  return user?.permissions.includes(code) ?? false;
}
