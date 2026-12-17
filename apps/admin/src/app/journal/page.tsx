import Link from 'next/link';
import { redirect } from 'next/navigation';

import { AppShell, Notice, PageHeader } from '@/components/app-shell';
import { EmptyState } from '@/components/empty-state';
import { JournalTabs } from '@/components/journal-tabs';
import { fieldClass, labelClass, primaryButtonClass } from '@/components/ui';
import { apiFetch, describeError } from '@/lib/api/client';
import { auditActionLabel, auditEntityLabel } from '@/lib/audit-labels';
import { formatClubDateTime } from '@/lib/datetime';
import { type JournalParams, actorName, journalHref, journalQuery } from '@/lib/journal';
import { getCurrentUser, readTokens } from '@/lib/server/session';
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, type AuditRecordPage } from '@octagon/contracts';

export const metadata = {
  title: 'Журнал действий — OCTAGON',
};

const PAGE_SIZE = 50;

/**
 * Вкладка «Действия» раздела «Журнал» (K6, docs/26-admin-settings.md, #277):
 * кто, что и когда сделал в админке и в приложении.
 *
 * Только чтение: кнопок изменения и удаления нет, и на backend таких эндпоинтов
 * тоже нет — журнал, который можно править, журналом не является.
 *
 * Доступ проверяет backend по роли. Страница дополнительно скрывает содержимое от
 * не-суперадминистратора, чтобы не показывать пустую таблицу вместо причины.
 */
export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<JournalParams>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const isSuperAdmin = user.role === 'SUPERADMIN';
  const params = await searchParams;
  const { accessToken } = await readTokens();

  const result = isSuperAdmin
    ? await apiFetch<AuditRecordPage>(`/audit?${journalQuery(params, PAGE_SIZE).toString()}`, {
        accessToken,
      })
    : null;

  // Имя выбранного пользователя берётся из его же записей: отдельный запрос к
  // пользователям ради подписи фильтра не нужен.
  const selectedActor =
    params.actorUserId && result?.ok
      ? (result.data.items.find((record) => record.actor?.id === params.actorUserId)?.actor ?? null)
      : null;

  return (
    <AppShell user={user}>
      <PageHeader
        title="Журнал"
        description="Кто, что и когда сделал в админке и в приложении. Записи не редактируются и не удаляются."
      />

      {!isSuperAdmin ? (
        <Notice tone="error">
          Раздел доступен только руководителю клуба: право просмотра журнала не делегируется.
        </Notice>
      ) : (
        <>
          <JournalTabs active="actions" />

          <form
            method="GET"
            className="mb-4 grid gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto]"
          >
            {params.actorUserId ? (
              <input type="hidden" name="actorUserId" value={params.actorUserId} />
            ) : null}

            <label className={labelClass}>
              Действие
              <select name="action" defaultValue={params.action ?? ''} className={fieldClass}>
                <option value="">Любое</option>
                {AUDIT_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {auditActionLabel(action)}
                  </option>
                ))}
              </select>
            </label>

            <label className={labelClass}>
              Объект
              <select
                name="entityType"
                defaultValue={params.entityType ?? ''}
                className={fieldClass}
              >
                <option value="">Любой</option>
                {AUDIT_ENTITY_TYPES.map((entity) => (
                  <option key={entity} value={entity}>
                    {auditEntityLabel(entity)}
                  </option>
                ))}
              </select>
            </label>

            <label className={labelClass}>
              С даты
              <input
                type="date"
                name="from"
                defaultValue={params.from?.slice(0, 10) ?? ''}
                className={fieldClass}
              />
            </label>

            <label className={labelClass}>
              По дату
              <input
                type="date"
                name="to"
                defaultValue={params.to?.slice(0, 10) ?? ''}
                className={fieldClass}
              />
            </label>

            <div className="flex items-end gap-2">
              <button type="submit" className={primaryButtonClass}>
                Показать
              </button>
              <Link href="/journal" className="px-2 py-2 text-sm text-muted hover:text-ink">
                Сбросить
              </Link>
            </div>
          </form>

          {params.actorUserId ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">Действия пользователя:</span>
              <span className="rounded-full bg-accent-soft px-3 py-1 font-medium text-accent-text">
                {selectedActor ? actorName(selectedActor) : 'выбранный пользователь'}
              </span>
              <Link
                href={journalHref(params, { actorUserId: undefined })}
                className="text-muted hover:text-ink"
              >
                × все пользователи
              </Link>
            </div>
          ) : null}

          {!result?.ok ? (
            <Notice tone="error">
              {result ? describeError(result.error) : 'Не удалось загрузить журнал.'}
            </Notice>
          ) : result.data.items.length === 0 ? (
            <div className="rounded-card border border-line bg-surface">
              <EmptyState
                icon="alert"
                title="Записей нет"
                description="Попробуйте другой период, действие или пользователя."
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-card border border-line bg-surface">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Время</th>
                      <th>Кто</th>
                      <th>Действие</th>
                      <th>Объект</th>
                      <th>IP</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.items.map((record) => (
                      <tr key={record.id}>
                        <td className="whitespace-nowrap text-muted">
                          {formatClubDateTime(record.createdAt)}
                        </td>
                        <td className="whitespace-nowrap">
                          {record.actor ? (
                            <Link
                              href={journalHref(params, { actorUserId: record.actor.id })}
                              title="Показать все действия пользователя"
                              className="text-ink hover:text-accent-text hover:underline"
                            >
                              {actorName(record.actor)}
                            </Link>
                          ) : (
                            <span className="text-muted">{actorName(null)}</span>
                          )}
                        </td>
                        <td>
                          <Link
                            href={journalHref(params, { action: record.action })}
                            title="Показать только такие действия"
                            className="rounded-full bg-canvas px-2 py-0.5 text-xs hover:text-accent-text"
                          >
                            {auditActionLabel(record.action)}
                          </Link>
                        </td>
                        <td className="text-muted">
                          {auditEntityLabel(record.entityType)}
                          {record.entityId ? (
                            <span className="font-mono text-[11px]" title={record.entityId}>
                              {` · ${record.entityId.slice(0, 8)}…`}
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap text-muted">{record.ipAddress ?? '—'}</td>
                        <td>
                          {record.before != null || record.after != null ? (
                            <details>
                              <summary className="cursor-pointer text-xs text-accent-text">
                                до/после
                              </summary>
                              <div className="mt-2 grid gap-2 text-xs">
                                <div>
                                  <p className="mb-1 font-medium text-muted">Было</p>
                                  <pre className="max-w-md overflow-x-auto rounded bg-canvas p-2">
                                    {formatJson(record.before)}
                                  </pre>
                                </div>
                                <div>
                                  <p className="mb-1 font-medium text-muted">Стало</p>
                                  <pre className="max-w-md overflow-x-auto rounded bg-canvas p-2">
                                    {formatJson(record.after)}
                                  </pre>
                                </div>
                              </div>
                            </details>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between text-sm text-muted">
                <span>Всего записей: {result.data.total}</span>
                {result.data.nextCursor ? (
                  <Link
                    href={journalHref(params, { cursor: result.data.nextCursor })}
                    className="text-accent-text hover:underline"
                  >
                    Следующая страница →
                  </Link>
                ) : null}
              </div>
            </>
          )}
        </>
      )}
    </AppShell>
  );
}

/** Значения приходят уже с маской; форматируем только для читаемости. */
function formatJson(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  return JSON.stringify(value, null, 2);
}
