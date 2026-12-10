import { NextResponse, type NextRequest } from 'next/server';

import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE_SECONDS,
  needsRenewal,
  REFRESH_COOKIE,
  REFRESH_MAX_AGE_SECONDS,
  requestRefresh,
  sessionCookieOptions,
} from './lib/server/session-refresh';

/**
 * Продление сессии до рендера страницы.
 *
 * Access-токен живёт 15 минут. Без этого middleware страница после истечения
 * токена показывала экран входа, хотя refresh-cookie ещё действовала: серверный
 * `getCurrentUser()` читает cookie, а записать обновлённую из Server Component
 * нельзя. Middleware правит cookie до рендера — единственное место, где это
 * безопасно.
 *
 * Если backend недоступен, запрос пропускается без изменений: временный сбой
 * API не должен разлогинивать. Решение о продлении — в `session-refresh.ts`
 * (там же тесты, #179).
 */

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const tokens = {
    accessToken: request.cookies.get(ACCESS_COOKIE)?.value,
    refreshToken: request.cookies.get(REFRESH_COOKIE)?.value,
  };

  if (!tokens.refreshToken || !needsRenewal(tokens)) {
    return NextResponse.next();
  }

  const outcome = await requestRefresh(tokens.refreshToken);

  if (outcome.kind === 'unavailable') {
    // Сеть или 5xx: сессия может быть жива, cookie не трогаем.
    return NextResponse.next();
  }

  const next = NextResponse.next();
  if (outcome.kind === 'rejected') {
    next.cookies.delete(ACCESS_COOKIE);
    next.cookies.delete(REFRESH_COOKIE);
    return next;
  }

  next.cookies.set(
    ACCESS_COOKIE,
    outcome.tokens.accessToken,
    sessionCookieOptions(ACCESS_MAX_AGE_SECONDS),
  );
  next.cookies.set(
    REFRESH_COOKIE,
    outcome.tokens.refreshToken,
    sessionCookieOptions(REFRESH_MAX_AGE_SECONDS),
  );
  return next;
}

export const config = {
  // Прокси и статика продлеваются сами: прокси — Route Handler, статике
  // сессия не нужна.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
