/**
 * Мониторинг ошибок (#252, ADR-0026).
 *
 * Ошибки API и клиентов складываются в собственную БД и разбираются в разделе
 * админки «Ошибки». Одинаковые ошибки объединяются в группу по отпечатку, чтобы
 * сотня одинаковых падений была одной строкой со счётчиком, а не сотней строк.
 */

/** Откуда пришла ошибка. */
export const ErrorSource = {
  API: 'API',
  ADMIN: 'ADMIN',
  MOBILE: 'MOBILE',
} as const;

export type ErrorSource = (typeof ErrorSource)[keyof typeof ErrorSource];

export const ERROR_SOURCES: readonly ErrorSource[] = Object.values(ErrorSource);

/** Источники, которые присылают ошибки через `POST /client-errors`. */
export const CLIENT_ERROR_SOURCES: readonly ErrorSource[] = [ErrorSource.ADMIN, ErrorSource.MOBILE];

/**
 * Статус группы.
 *
 * - `OPEN` — новая или вернувшаяся ошибка, её надо разобрать;
 * - `RESOLVED` — исправлена; если повторится, группа снова станет `OPEN` (регрессия);
 * - `IGNORED` — известна и неважна: счётчик растёт, но статус не меняется.
 */
export const ErrorGroupStatus = {
  OPEN: 'OPEN',
  RESOLVED: 'RESOLVED',
  IGNORED: 'IGNORED',
} as const;

export type ErrorGroupStatus = (typeof ErrorGroupStatus)[keyof typeof ErrorGroupStatus];

export const ERROR_GROUP_STATUSES: readonly ErrorGroupStatus[] = Object.values(ErrorGroupStatus);

/** Пределы размеров полей отчёта: больше — обрезается, а не отвергается. */
export const ERROR_REPORT_LIMITS = {
  name: 200,
  message: 2000,
  stack: 16000,
  url: 500,
  release: 100,
  platform: 100,
  userAgent: 500,
  contextKeys: 20,
  contextValue: 500,
} as const;

/** Отчёт клиента об ошибке (`POST /client-errors`). */
export interface ClientErrorReportInput {
  source: 'ADMIN' | 'MOBILE';
  /** Класс ошибки: `TypeError`, `FlutterError`. */
  name?: string | null;
  message: string;
  stack?: string | null;
  /** Страница или экран, где случилась ошибка. Query и hash отбрасываются. */
  url?: string | null;
  /** Версия клиента. */
  release?: string | null;
  /** Платформа: `web`, `android`, `ios`, браузер. */
  platform?: string | null;
  /** Произвольные короткие метки: `digest`, `screen`. Только строки. */
  context?: Record<string, string> | null;
}

/** Группа одинаковых ошибок в списке. */
export interface ErrorGroupView {
  id: string;
  source: ErrorSource;
  status: ErrorGroupStatus;
  name: string;
  message: string;
  /** Где: метод и шаблон маршрута API или путь страницы клиента. */
  location: string | null;
  /** Сколько раз ошибка случилась за всё время (события сверх лимита хранения тоже считаются). */
  occurrences: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastRelease: string | null;
  resolvedAt: string | null;
}

/** Одно появление ошибки. */
export interface ErrorEventView {
  id: string;
  occurredAt: string;
  message: string;
  stack: string | null;
  method: string | null;
  path: string | null;
  httpStatus: number | null;
  requestId: string | null;
  release: string | null;
  platform: string | null;
  userAgent: string | null;
  user: { id: string; email: string; firstName: string; lastName: string } | null;
  context: Record<string, string> | null;
}

export interface ErrorGroupPage {
  items: ErrorGroupView[];
  nextCursor: string | null;
  total: number;
}

/** Сводка для заголовка раздела и счётчиков фильтра. */
export interface ErrorSummary {
  open: number;
  /** Открытые группы, которые появлялись за последние 24 часа. */
  openLast24h: number;
  eventsLast24h: number;
}

export interface ErrorGroupDetails extends ErrorGroupView {
  events: ErrorEventView[];
}

export interface UpdateErrorGroupInput {
  status: ErrorGroupStatus;
}
