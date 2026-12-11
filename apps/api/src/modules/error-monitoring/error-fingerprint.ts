import { createHash } from 'node:crypto';

/**
 * Отпечаток и санитизация ошибок (#252, ADR-0026).
 *
 * Чистые функции без зависимостей: группировка — сердце мониторинга, и её проще
 * всего проверять тестами в отрыве от базы.
 */

/** Обрезает строку до `max` символов; пустая строка → `null`. */
export function truncate(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/**
 * Сообщение без переменных частей.
 *
 * «Athlete 3f2a… not found» и «Athlete 9c1b… not found» — одна и та же ошибка.
 * Без нормализации каждый id давал бы новую группу, и список превращался бы в
 * свалку одинаковых строк.
 */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b/g, '<date>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<n>')
    .replace(/(['"])(?:(?!\1).){1,200}\1/g, '$1<s>$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

/**
 * Первая строка стека, указывающая на наш код, без номеров строки и колонки.
 *
 * Нужна, когда у ошибки нет маршрута (клиентская ошибка без URL): две ошибки
 * с одним сообщением из разных мест — разные группы. Номер колонки отбрасывается,
 * потому что минификация сдвигает его от сборки к сборке.
 */
export function topFrame(stack: string | null | undefined): string | null {
  if (!stack) {
    return null;
  }
  for (const raw of stack.split('\n').slice(1, 30)) {
    const line = raw.trim();
    if (line.length === 0 || /node_modules|node:internal|<anonymous>/.test(line)) {
      continue;
    }
    // Номер колонки сдвигает минификация, номер строки — правка соседнего кода:
    // в обоих случаях та же ошибка не должна становиться новой группой.
    return line
      .replace(/:\d+:\d+\)?$/, '')
      .replace(/:\d+\)?$/, '')
      .replace(/\?[^\s)]*/g, '')
      .slice(0, 300);
  }
  return null;
}

export interface FingerprintInput {
  source: string;
  name: string;
  message: string;
  location: string | null;
  stack: string | null;
}

/** SHA-256 от источника, класса, нормализованного сообщения и места. */
export function fingerprint(input: FingerprintInput): string {
  const place = input.location ?? topFrame(input.stack) ?? '';
  return createHash('sha256')
    .update([input.source, input.name, normalizeMessage(input.message), place].join('\n'))
    .digest('hex');
}

/**
 * Путь без query и hash.
 *
 * В query бывают токены (ссылка сброса пароля, приглашение) и поисковые строки с
 * ФИО — хранить их в журнале ошибок нельзя. Принимает и абсолютный URL, и путь.
 */
export function sanitizePath(value: string | null | undefined, max = 500): string | null {
  if (!value) {
    return null;
  }
  let path = value.trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
      path = new URL(path).pathname;
    }
  } catch {
    // Невалидный URL сохраняем как есть, но без query ниже.
  }
  path = path.split(/[?#]/, 1)[0] ?? '';
  return truncate(path, max);
}

/**
 * Шаблон маршрута вместо конкретного пути: `/athletes/:id`, а не
 * `/athletes/3f2a…`. Если шаблона нет (ошибка до роутинга), id в пути
 * заменяются заглушками.
 */
export function routeLocation(
  method: string,
  routePath: string | null,
  path: string | null,
): string {
  const place = routePath ?? (path ? normalizePath(path) : '?');
  return `${method.toUpperCase()} ${place}`;
}

/** Идентификаторы в пути — заглушками: `/errors/3f2a…` → `/errors/:id`. */
export function normalizePath(path: string): string {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:n');
}

/**
 * Контекст клиента: только строковые пары, не больше `maxKeys` ключей, значения
 * обрезаны. Остальное отбрасывается молча: отчёт об ошибке не должен падать из-за
 * лишнего поля.
 */
export function sanitizeContext(
  context: Record<string, unknown> | null | undefined,
  maxKeys: number,
  maxValue: number,
): Record<string, string> | null {
  if (!context || typeof context !== 'object') {
    return null;
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(context).slice(0, maxKeys)) {
    if (typeof value !== 'string' || key.length > 50) {
      continue;
    }
    const cut = truncate(value, maxValue);
    if (cut !== null) {
      result[key] = cut;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}
