/**
 * Фильтры вкладки «Действия» раздела «Журнал» (#277).
 *
 * Вынесены из страницы, чтобы проверить тестом: ссылка на следующую страницу и
 * клик по имени пользователя должны сохранять остальные фильтры.
 */
export interface JournalParams {
  actorUserId?: string;
  action?: string;
  entityType?: string;
  from?: string;
  to?: string;
  cursor?: string;
}

const FILTER_KEYS = ['actorUserId', 'action', 'entityType', 'from', 'to'] as const;

/** Запрос к `GET /audit`. Конец периода включительно: API ждёт исключающую границу. */
export function journalQuery(params: JournalParams, limit: number): URLSearchParams {
  const query = new URLSearchParams({ limit: String(limit) });
  for (const key of FILTER_KEYS) {
    const value = params[key]?.trim();
    if (!value) continue;
    query.set(key, key === 'to' ? nextDay(value) : value);
  }
  if (params.cursor) query.set('cursor', params.cursor);
  return query;
}

/**
 * Ссылка на журнал с изменёнными фильтрами.
 *
 * Любая смена фильтра сбрасывает курсор: курсор относится к прежней выборке.
 */
export function journalHref(params: JournalParams, patch: Partial<JournalParams>): string {
  const merged: JournalParams = { ...params, cursor: undefined, ...patch };
  const query = new URLSearchParams();
  for (const key of [...FILTER_KEYS, 'cursor'] as const) {
    const value = merged[key];
    if (value) query.set(key, value);
  }
  const text = query.toString();
  return text ? `/journal?${text}` : '/journal';
}

/** Имя автора для таблицы; записи без автора — вход до идентификации или фоновые задачи. */
export function actorName(
  actor: { firstName: string; lastName: string; email: string } | null,
): string {
  if (!actor) return 'система';
  return `${actor.firstName} ${actor.lastName}`.trim() || actor.email;
}

/**
 * «По дату» в форме — день включительно, а API принимает `to` как исключающую
 * границу. Без сдвига записи последнего дня периода не попадали в выборку.
 */
function nextDay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1));
  return date.toISOString().slice(0, 10);
}
