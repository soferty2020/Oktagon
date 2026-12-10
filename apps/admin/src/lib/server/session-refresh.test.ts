import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  apiBaseUrl,
  isJwtExpired,
  needsRenewal,
  requestRefresh,
  sessionCookieOptions,
} from './session-refresh.ts';

/**
 * Продление сессии админки (#179): решение, которое используют middleware и
 * серверная сессия.
 */

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

function jwt(exp?: number): string {
  const payload = Buffer.from(JSON.stringify(exp === undefined ? {} : { exp })).toString(
    'base64url',
  );
  return `header.${payload}.signature`;
}

function fakeFetch(respond: () => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: { url: string; body: unknown }[];
} {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
    return respond();
  }) as typeof fetch;
  return { fetchImpl, calls };
}

test('isJwtExpired: действующий токен не истёк', () => {
  assert.equal(isJwtExpired(jwt(NOW / 1000 + 600), NOW), false);
});

test('isJwtExpired: истёкший и истекающий через секунду считаются истёкшими', () => {
  assert.equal(isJwtExpired(jwt(NOW / 1000 - 1), NOW), true);
  assert.equal(isJwtExpired(jwt(NOW / 1000 + 1), NOW), true);
});

test('isJwtExpired: нечитаемый токен и токен без exp — истёкшие', () => {
  assert.equal(isJwtExpired('garbage', NOW), true);
  assert.equal(isJwtExpired('a.!!!.c', NOW), true);
  assert.equal(isJwtExpired(jwt(), NOW), true);
});

test('needsRenewal: без refresh продлевать нечем', () => {
  assert.equal(needsRenewal({ accessToken: jwt(NOW / 1000 - 10) }, NOW), false);
  assert.equal(needsRenewal({}, NOW), false);
});

test('needsRenewal: access нет или он истёк — продлеваем; действующий — нет', () => {
  assert.equal(needsRenewal({ refreshToken: 'r' }, NOW), true);
  assert.equal(needsRenewal({ refreshToken: 'r', accessToken: jwt(NOW / 1000 - 10) }, NOW), true);
  assert.equal(needsRenewal({ refreshToken: 'r', accessToken: jwt(NOW / 1000 + 600) }, NOW), false);
});

test('requestRefresh: 200 с парой токенов — renewed, refresh уходит в теле', async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    Response.json({ accessToken: 'a2', refreshToken: 'r2' }),
  );

  const outcome = await requestRefresh('r1', fetchImpl, 'http://api/v1');

  assert.deepEqual(outcome, { kind: 'renewed', tokens: { accessToken: 'a2', refreshToken: 'r2' } });
  assert.deepEqual(calls, [{ url: 'http://api/v1/auth/refresh', body: { refreshToken: 'r1' } }]);
});

test('requestRefresh: 401 — rejected, сессию нужно стереть', async () => {
  const { fetchImpl } = fakeFetch(() => new Response(null, { status: 401 }));
  assert.deepEqual(await requestRefresh('r1', fetchImpl, 'http://api'), { kind: 'rejected' });
});

test('requestRefresh: 5xx и сетевой сбой — unavailable, cookie не трогать', async () => {
  const server = fakeFetch(() => new Response(null, { status: 503 }));
  assert.deepEqual(await requestRefresh('r1', server.fetchImpl, 'http://api'), {
    kind: 'unavailable',
  });

  const network = fakeFetch(() => {
    throw new TypeError('fetch failed');
  });
  assert.deepEqual(await requestRefresh('r1', network.fetchImpl, 'http://api'), {
    kind: 'unavailable',
  });
});

test('requestRefresh: 200 без токенов — rejected', async () => {
  const { fetchImpl } = fakeFetch(() => Response.json({ accessToken: 'a2' }));
  assert.deepEqual(await requestRefresh('r1', fetchImpl, 'http://api'), { kind: 'rejected' });
});

test('requestRefresh: 200 с нечитаемым телом — unavailable', async () => {
  const { fetchImpl } = fakeFetch(() => new Response('<html>', { status: 200 }));
  assert.deepEqual(await requestRefresh('r1', fetchImpl, 'http://api'), { kind: 'unavailable' });
});

test('sessionCookieOptions: httpOnly всегда, secure только в production', () => {
  assert.deepEqual(sessionCookieOptions(900, { NODE_ENV: 'production' }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: true,
    path: '/',
    maxAge: 900,
  });
  assert.equal(sessionCookieOptions(900, { NODE_ENV: 'development' }).secure, false);
});

test('apiBaseUrl: из окружения или локальный по умолчанию', () => {
  assert.equal(
    apiBaseUrl({ API_BASE_URL: 'https://api.example/api/v1' }),
    'https://api.example/api/v1',
  );
  assert.equal(apiBaseUrl({}), 'http://localhost:3000/api/v1');
});
