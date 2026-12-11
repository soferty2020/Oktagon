import {
  fingerprint,
  normalizeMessage,
  routeLocation,
  sanitizeContext,
  sanitizePath,
  topFrame,
  truncate,
} from './error-fingerprint';

/** Группировка ошибок (#252, ADR-0026): от неё зависит, будет ли список читаемым. */
describe('error-fingerprint', () => {
  it('нормализует id, числа, даты и строки в кавычках', () => {
    expect(
      normalizeMessage(
        'Athlete 3f2a1b4c-1111-2222-3333-444455556666 not found at 2026-12-11T10:00:00Z, retry 3 of "Иванов"',
      ),
    ).toBe('Athlete <uuid> not found at <date>, retry <n> of "<s>"');
  });

  it('одинаковые ошибки с разными id дают один отпечаток, разные места — разные', () => {
    const base = {
      source: 'API',
      name: 'Error',
      stack: null,
      location: 'GET /api/v1/athletes/:id',
    };
    const a = fingerprint({
      ...base,
      message: 'Athlete 3f2a1b4c-1111-2222-3333-444455556666 missing',
    });
    const b = fingerprint({
      ...base,
      message: 'Athlete 9c1b1b4c-1111-2222-3333-444455556666 missing',
    });
    const c = fingerprint({
      ...base,
      location: 'GET /api/v1/groups/:id',
      message: 'Athlete 9c1b1b4c-1111-2222-3333-444455556666 missing',
    });

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('без места группирует по первому кадру стека без номеров строки и колонки', () => {
    const stack = [
      'TypeError: x is undefined',
      '    at node_modules/react-dom/index.js:1:2',
      '    at Page (https://admin.example.com/_next/static/chunks/page.js?v=1:10:20)',
    ].join('\n');

    expect(topFrame(stack)).toBe('at Page (https://admin.example.com/_next/static/chunks/page.js');
    expect(topFrame(null)).toBeNull();
    expect(topFrame('Error: only message')).toBeNull();

    const one = fingerprint({
      source: 'ADMIN',
      name: 'TypeError',
      message: 'x',
      location: null,
      stack,
    });
    const moved = fingerprint({
      source: 'ADMIN',
      name: 'TypeError',
      message: 'x',
      location: null,
      stack: stack.replace(':10:20', ':11:5'),
    });
    expect(one).toBe(moved);
  });

  it('путь без query и hash: токены и поиск не попадают в журнал', () => {
    expect(sanitizePath('https://admin.example.com/reset-password?token=secret#x')).toBe(
      '/reset-password',
    );
    expect(sanitizePath('/athletes?q=Иванов')).toBe('/athletes');
    expect(sanitizePath('')).toBeNull();
    expect(sanitizePath(undefined)).toBeNull();
  });

  it('место API — шаблон маршрута, без него id в пути заменяются', () => {
    expect(routeLocation('get', '/api/v1/athletes/:id', '/api/v1/athletes/1')).toBe(
      'GET /api/v1/athletes/:id',
    );
    expect(
      routeLocation('post', null, '/api/v1/athletes/3f2a1b4c-1111-2222-3333-444455556666/files/12'),
    ).toBe('POST /api/v1/athletes/:id/files/:n');
    expect(routeLocation('get', null, null)).toBe('GET ?');
  });

  it('обрезает длинные строки и превращает пустые в null', () => {
    expect(truncate('  abc  ', 10)).toBe('abc');
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('   ', 4)).toBeNull();
    expect(truncate(null, 4)).toBeNull();
  });

  it('контекст: только строки, ограничение ключей и длины', () => {
    expect(
      sanitizeContext({ digest: '123', n: 5 as unknown as string, empty: ' ' }, 20, 10),
    ).toEqual({
      digest: '123',
    });
    expect(sanitizeContext({ a: '1', b: '2', c: '3' }, 2, 10)).toEqual({ a: '1', b: '2' });
    expect(sanitizeContext({ long: 'x'.repeat(20) }, 5, 5)).toEqual({ long: 'xxxx…' });
    expect(sanitizeContext(null, 5, 5)).toBeNull();
    expect(sanitizeContext({ [`${'k'.repeat(60)}`]: 'v' }, 5, 5)).toBeNull();
  });
});
