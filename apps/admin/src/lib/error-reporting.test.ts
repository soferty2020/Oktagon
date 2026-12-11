import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildReport,
  createReporter,
  pathOnly,
  type ClientErrorReport,
} from './error-reporting.ts';

describe('buildReport', () => {
  it('ошибка → класс, сообщение, стек, путь без query, digest в контексте', () => {
    const error = Object.assign(new TypeError('x is undefined'), { digest: '123' });
    const report = buildReport(error, {
      url: 'https://admin.example.com/reset-password?token=secret#top',
      release: '0.1.0',
      platform: 'browser',
      context: { userAgent: 'Firefox', empty: '', missing: undefined },
    });

    assert.equal(report.source, 'ADMIN');
    assert.equal(report.name, 'TypeError');
    assert.equal(report.message, 'x is undefined');
    assert.ok(report.stack?.includes('TypeError'));
    assert.equal(report.url, '/reset-password');
    assert.deepEqual(report.context, { userAgent: 'Firefox', digest: '123' });
  });

  it('брошенная строка и объект тоже становятся отчётом', () => {
    assert.equal(buildReport('boom').message, 'boom');
    assert.equal(buildReport('boom').name, 'string');
    assert.equal(buildReport({ a: 1 }).message, '{"a":1}');
    assert.equal(buildReport('').message, '(без сообщения)');
  });

  it('pathOnly принимает и путь, и абсолютный адрес', () => {
    assert.equal(pathOnly('/athletes?q=Иванов'), '/athletes');
    assert.equal(pathOnly(null), undefined);
  });
});

describe('createReporter', () => {
  it('не шлёт одну и ту же ошибку чаще раза в минуту', async () => {
    const sent: ClientErrorReport[] = [];
    let clock = 0;
    const report = createReporter({ send: async (r) => sent.push(r), now: () => clock });

    assert.equal(await report(new Error('a'), { url: '/x' }), true);
    assert.equal(await report(new Error('a'), { url: '/x?y=1' }), false);
    assert.equal(await report(new Error('a'), { url: '/other' }), true);
    clock = 61_000;
    assert.equal(await report(new Error('a'), { url: '/x' }), true);
    assert.equal(sent.length, 3);
  });

  it('не больше N отчётов в минуту', async () => {
    let clock = 0;
    let count = 0;
    const report = createReporter({
      send: async () => {
        count += 1;
      },
      now: () => clock,
      maxPerMinute: 2,
    });

    await report(new Error('1'));
    await report(new Error('2'));
    assert.equal(await report(new Error('3')), false);
    clock = 60_000;
    assert.equal(await report(new Error('4')), true);
    assert.equal(count, 3);
  });

  it('сбой отправки не пробрасывается', async () => {
    const report = createReporter({ send: () => Promise.reject(new Error('offline')) });
    assert.equal(await report(new Error('x')), false);
  });
});
