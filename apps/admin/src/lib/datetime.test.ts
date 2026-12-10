import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatClubDate, formatClubDateTime, formatClubLong, formatClubTime } from './datetime.ts';

/**
 * Время в поясе клуба, а не процесса (#215).
 *
 * Тест запускается в CI, где TZ процесса — UTC, как у контейнера админки в
 * production. Пояс клуба по умолчанию — Asia/Almaty (UTC+5).
 */
test('момент UTC показывается во времени клуба', () => {
  assert.equal(formatClubDateTime('2026-12-10T06:31:00.000Z'), '10.12.2026 11:31');
  assert.equal(formatClubTime('2026-12-10T12:00:00.000Z'), '17:00');
});

test('дата относится к суткам клуба, а не UTC', () => {
  // 20:30 UTC 10 декабря — уже 11 декабря в Алматы.
  assert.equal(formatClubDate('2026-12-10T20:30:00.000Z'), '11.12.2026');
  assert.equal(
    formatClubLong('2026-12-10T20:30:00.000Z', { day: 'numeric', month: 'long' }),
    '11 декабря',
  );
});

test('дата без времени не сдвигается на соседний день', () => {
  assert.equal(formatClubDate('2015-04-12'), '12.04.2015');
});

test('пустое и нераспознанное значение', () => {
  assert.equal(formatClubDateTime(null), '—');
  assert.equal(formatClubDateTime('не дата'), 'не дата');
});
