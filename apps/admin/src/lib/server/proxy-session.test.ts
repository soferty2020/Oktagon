import assert from 'node:assert/strict';
import { test } from 'node:test';

import { callWithSession, type ProxySessionDeps, type SessionTokens } from './proxy-session.ts';

/**
 * Продление сессии в прокси админки (#171).
 *
 * Главный сценарий: access-cookie уже истекла и не пришла, refresh действует —
 * запрос должен пройти, а не вернуть «Сессия истекла».
 */
function deps(
  tokens: SessionTokens,
  options: { refreshTo?: string | null; statuses?: Record<string, number> } = {},
) {
  const calls: (string | undefined)[] = [];
  let refreshes = 0;
  const statuses = options.statuses ?? {};
  const value: ProxySessionDeps = {
    readTokens: async () => tokens,
    refresh: async () => {
      refreshes += 1;
      return options.refreshTo === undefined ? 'fresh-access' : options.refreshTo;
    },
    call: async (accessToken) => {
      calls.push(accessToken);
      const status = accessToken ? (statuses[accessToken] ?? 200) : 401;
      return new Response(null, { status });
    },
  };
  return { value, calls, refreshes: () => refreshes };
}

test('без access-cookie, но с refresh — продлевает до запроса', async () => {
  const d = deps({ refreshToken: 'refresh' });

  const result = await callWithSession(d.value);

  assert.equal(result.kind, 'response');
  assert.equal(result.kind === 'response' && result.response.status, 200);
  assert.deepEqual(d.calls, ['fresh-access']);
  assert.equal(d.refreshes(), 1);
});

test('без access-cookie и без возможности продлить — сессия завершена', async () => {
  const d = deps({ refreshToken: 'refresh' }, { refreshTo: null });

  const result = await callWithSession(d.value);

  assert.equal(result.kind, 'unauthenticated');
  assert.deepEqual(d.calls, []);
});

test('без обоих токенов — запрос уходит анонимно, без продления', async () => {
  const d = deps({});

  const result = await callWithSession(d.value);

  assert.equal(result.kind === 'response' && result.response.status, 401);
  assert.equal(d.refreshes(), 0);
});

test('действующий access — без продления', async () => {
  const d = deps({ accessToken: 'access', refreshToken: 'refresh' });

  const result = await callWithSession(d.value);

  assert.equal(result.kind === 'response' && result.response.status, 200);
  assert.deepEqual(d.calls, ['access']);
  assert.equal(d.refreshes(), 0);
});

test('401 с access — одно продление и повтор', async () => {
  const d = deps({ accessToken: 'stale', refreshToken: 'refresh' }, { statuses: { stale: 401 } });

  const result = await callWithSession(d.value);

  assert.equal(result.kind === 'response' && result.response.status, 200);
  assert.deepEqual(d.calls, ['stale', 'fresh-access']);
  assert.equal(d.refreshes(), 1);
});

test('401 сразу после продления — второй раз не продлевает', async () => {
  const d = deps({ refreshToken: 'refresh' }, { statuses: { 'fresh-access': 401 } });

  const result = await callWithSession(d.value);

  assert.equal(result.kind === 'response' && result.response.status, 401);
  assert.equal(d.refreshes(), 1);
});
