export interface CalendarRow {
  id: string;
  name: string;
}

/**
 * Строки недельной сетки «зал × день».
 *
 * Строки — активные залы клуба. Но занятие может оказаться вне этого списка:
 * зал не указан (группа без зала, слот без зала) или зал выключен. Раньше такие
 * занятия молча пропадали из сетки, хотя родитель видел их в приложении.
 * Теперь для них добавляется строка: зал по названию из занятия либо «Без зала».
 */
export function calendarRows(
  halls: readonly CalendarRow[],
  events: readonly { hallId: string | null; hallName: string | null }[],
): CalendarRow[] {
  const rows = [...halls];
  const known = new Set(halls.map((hall) => hall.id));

  for (const event of events) {
    const id = event.hallId ?? 'none';
    if (known.has(id)) {
      continue;
    }
    known.add(id);
    rows.push({ id, name: event.hallId ? (event.hallName ?? 'Зал') : 'Без зала' });
  }

  if (rows.length === 0) {
    rows.push({ id: 'none', name: 'Без зала' });
  }
  return rows;
}
