import assert from 'node:assert/strict';
import { test } from 'node:test';

import { calendarRows } from './rows.ts';

/**
 * Недельная сетка расписания: занятие не должно пропадать, если его зала нет
 * среди активных залов клуба.
 */
test('занятия без зала и в выключенном зале получают свою строку сетки', () => {
  const rows = calendarRows(
    [{ id: 'h1', name: 'Проезд Энергетиков' }],
    [
      { hallId: 'h1', hallName: 'Проезд Энергетиков' },
      { hallId: null, hallName: null },
      { hallId: 'old', hallName: 'Старый зал' },
      { hallId: null, hallName: null },
    ],
  );
  assert.deepEqual(rows, [
    { id: 'h1', name: 'Проезд Энергетиков' },
    { id: 'none', name: 'Без зала' },
    { id: 'old', name: 'Старый зал' },
  ]);
});

test('без залов и занятий сетка показывает одну строку «Без зала»', () => {
  assert.deepEqual(calendarRows([], []), [{ id: 'none', name: 'Без зала' }]);
});
