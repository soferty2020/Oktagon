/**
 * Даты и время для людей — в часовом поясе клуба (#215).
 *
 * API отдает моменты в UTC, а админка рендерится на сервере, чей часовой пояс
 * не совпадает с клубным: контейнер в production работает в UTC. Раньше часть
 * экранов форматировала через `getHours()` и `toLocale*String()` без пояса, и
 * новость, опубликованная в 11:31 по Алматы, была подписана «06:31». Все экраны
 * берут функции отсюда; пояс задается явно и не зависит от процесса.
 */

/** Тот же пояс, что `CLUB_TIMEZONE` в `lib/schedule/calendar.ts`. */
const CLUB_TIMEZONE = process.env.CLUB_TIMEZONE ?? 'Asia/Almaty';

type Input = string | Date | null | undefined;

const NUMERIC = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLUB_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function toDate(value: Input): Date | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parts(date: Date): Record<'year' | 'month' | 'day' | 'hour' | 'minute', string> {
  const result = { year: '', month: '', day: '', hour: '', minute: '' };
  for (const part of NUMERIC.formatToParts(date)) {
    if (part.type in result) {
      result[part.type as keyof typeof result] = part.value;
    }
  }
  return result;
}

/** «10.12.2026 11:31». Пустое значение — «—», нераспознанное — как есть. */
export function formatClubDateTime(value: Input): string {
  const date = toDate(value);
  if (!date) {
    return value ? String(value) : '—';
  }
  const { year, month, day, hour, minute } = parts(date);
  return `${day}.${month}.${year} ${hour}:${minute}`;
}

/** «10.12.2026». */
export function formatClubDate(value: Input): string {
  const date = toDate(value);
  if (!date) {
    return value ? String(value) : '—';
  }
  const { year, month, day } = parts(date);
  return `${day}.${month}.${year}`;
}

/** «11:31». */
export function formatClubTime(value: Input): string {
  const date = toDate(value);
  if (!date) {
    return value ? String(value) : '—';
  }
  const { hour, minute } = parts(date);
  return `${hour}:${minute}`;
}

/**
 * Дата словами через `Intl` по-русски: «10 декабря 2026», «10 декабря в 11:31».
 * Набор полей передается как в `Intl.DateTimeFormat`; пояс подставляется сам.
 */
export function formatClubLong(value: Input, options: Intl.DateTimeFormatOptions): string {
  const date = toDate(value);
  if (!date) {
    return value ? String(value) : '—';
  }
  return new Intl.DateTimeFormat('ru-RU', { ...options, timeZone: CLUB_TIMEZONE }).format(date);
}
