/**
 * Подписи раздела «Ошибки» (#252, ADR-0026).
 *
 * Отдельный модуль без React: подписи и сборку ссылок фильтров проверяют тесты.
 */

export const ERROR_SOURCE_LABELS: Record<string, string> = {
  API: 'API',
  ADMIN: 'Админка',
  MOBILE: 'Приложение',
};

export const ERROR_STATUS_TABS: readonly { value: string; label: string }[] = [
  { value: 'OPEN', label: 'Открытые' },
  { value: 'RESOLVED', label: 'Решённые' },
  { value: 'IGNORED', label: 'Игнорируемые' },
  { value: 'ALL', label: 'Все' },
];

export function errorSourceLabel(source: string): string {
  return ERROR_SOURCE_LABELS[source] ?? source;
}

export interface ErrorListParams {
  status?: string;
  source?: string;
  q?: string;
  cursor?: string;
}

/**
 * Фильтры страницы → запрос к API.
 *
 * Без статуса показываются открытые: раздел открывают, чтобы разобрать новое, а
 * не листать решённое. `ALL` — явный выбор «все статусы».
 */
export function errorListQuery(params: ErrorListParams, limit: number): URLSearchParams {
  const query = new URLSearchParams({ limit: String(limit) });
  const status = params.status ?? 'OPEN';
  if (status !== 'ALL') query.set('status', status);
  if (params.source) query.set('source', params.source);
  if (params.q?.trim()) query.set('q', params.q.trim());
  if (params.cursor) query.set('cursor', params.cursor);
  return query;
}

/** Ссылка на страницу списка с изменёнными фильтрами; курсор сбрасывается. */
export function errorListHref(params: ErrorListParams, change: ErrorListParams): string {
  const next = { ...params, cursor: undefined, ...change };
  const query = new URLSearchParams();
  if (next.status && next.status !== 'OPEN') query.set('status', next.status);
  if (next.source) query.set('source', next.source);
  if (next.q?.trim()) query.set('q', next.q.trim());
  if (next.cursor) query.set('cursor', next.cursor);
  const text = query.toString();
  return text ? `/errors?${text}` : '/errors';
}
