import Link from 'next/link';
import { redirect } from 'next/navigation';

import { AppShell, Notice, PageHeader } from '@/components/app-shell';
import { EmptyState } from '@/components/empty-state';
import { JournalTabs } from '@/components/journal-tabs';
import { StatusBadge } from '@/components/status-badge';
import { fieldClass, primaryButtonClass } from '@/components/ui';
import { KpiCard, KpiGrid } from '@/components/ui/kpi-card';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatClubDateTime } from '@/lib/datetime';
import {
  ERROR_SOURCE_LABELS,
  ERROR_STATUS_TABS,
  type ErrorListParams,
  errorListHref,
  errorListQuery,
  errorSourceLabel,
} from '@/lib/error-labels';
import { getCurrentUser, readTokens } from '@/lib/server/session';
import type { ErrorGroupPage, ErrorSummary } from '@octagon/contracts';

export const metadata = {
  title: 'Ошибки — OCTAGON',
};

const PAGE_SIZE = 50;

/**
 * Вкладка «Ошибки» раздела «Журнал» (#252, ADR-0026, #277): ошибки API, админки и мобильного
 * приложения, сгруппированные по отпечатку.
 *
 * Только суперадминистратор — как журнал действий. Страница не показывает
 * таблицу остальным, чтобы вместо пустого списка была причина.
 */
export default async function ErrorsPage({
  searchParams,
}: {
  searchParams: Promise<ErrorListParams>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const status = params.status ?? 'OPEN';
  const isSuperAdmin = user.role === 'SUPERADMIN';
  const { accessToken } = await readTokens();

  const [result, summary] = isSuperAdmin
    ? await Promise.all([
        apiFetch<ErrorGroupPage>(`/errors?${errorListQuery(params, PAGE_SIZE).toString()}`, {
          accessToken,
        }),
        apiFetch<ErrorSummary>('/errors/summary', { accessToken }),
      ])
    : [null, null];

  return (
    <AppShell user={user}>
      <PageHeader
        title="Журнал"
        description="Сбои API, админки и приложения. Одинаковые ошибки собраны в одну строку со счётчиком."
      />

      {isSuperAdmin ? <JournalTabs active="errors" /> : null}

      {!isSuperAdmin ? (
        <Notice tone="error">Раздел доступен только руководителю клуба.</Notice>
      ) : (
        <>
          {summary?.ok ? (
            <div className="mb-5">
              <KpiGrid>
                <KpiCard value={summary.data.open} label="Открытых ошибок" />
                <KpiCard value={summary.data.openLast24h} label="Открытых, были за сутки" />
                <KpiCard value={summary.data.eventsLast24h} label="Срабатываний за сутки" />
              </KpiGrid>
            </div>
          ) : null}

          <nav
            aria-label="Статус ошибок"
            className="mb-4 flex gap-5 overflow-x-auto border-b border-line"
          >
            {ERROR_STATUS_TABS.map((tab) => {
              const active = status === tab.value;
              return (
                <Link
                  key={tab.value}
                  href={errorListHref(params, { status: tab.value })}
                  aria-current={active ? 'page' : undefined}
                  className={
                    active
                      ? 'flex-none border-b-2 border-accent py-2.5 text-[13px] font-medium text-ink'
                      : 'flex-none border-b-2 border-transparent py-2.5 text-[13px] text-muted hover:text-ink'
                  }
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>

          <form
            method="GET"
            className="mb-4 flex flex-col gap-2.5 rounded-card border border-line bg-surface p-3 sm:flex-row sm:items-center"
          >
            {status !== 'OPEN' ? <input type="hidden" name="status" value={status} /> : null}
            <input
              type="search"
              name="q"
              defaultValue={params.q ?? ''}
              placeholder="Поиск по тексту, классу или адресу"
              aria-label="Поиск"
              className={`${fieldClass} sm:flex-1`}
            />
            <select
              name="source"
              defaultValue={params.source ?? ''}
              aria-label="Источник"
              className={`${fieldClass} sm:w-48`}
            >
              <option value="">Все источники</option>
              {Object.entries(ERROR_SOURCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button type="submit" className={primaryButtonClass}>
              Показать
            </button>
          </form>

          {!result?.ok ? (
            <Notice tone="error">
              {result ? describeError(result.error) : 'Не удалось загрузить ошибки.'}
            </Notice>
          ) : result.data.items.length === 0 ? (
            <div className="rounded-card border border-line bg-surface">
              <EmptyState
                icon="alert"
                title={status === 'OPEN' ? 'Открытых ошибок нет' : 'Ничего не найдено'}
                description={
                  status === 'OPEN'
                    ? 'Новые сбои API, админки и приложения появятся здесь автоматически.'
                    : 'Попробуйте другой статус, источник или поисковый запрос.'
                }
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-card border border-line bg-surface">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Ошибка</th>
                      <th>Источник</th>
                      <th className="text-right">Повторов</th>
                      <th>Последний раз</th>
                      <th>Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.data.items.map((group) => (
                      <tr key={group.id}>
                        <td className="max-w-xl">
                          <Link
                            href={`/errors/${group.id}`}
                            className="font-medium text-ink hover:text-accent-text"
                          >
                            {group.name}
                          </Link>
                          <p className="mt-0.5 line-clamp-2 text-xs text-muted">{group.message}</p>
                          {group.location ? (
                            <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                              {group.location}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap text-muted">
                          {errorSourceLabel(group.source)}
                        </td>
                        <td className="text-right tabular-nums">{group.occurrences}</td>
                        <td className="whitespace-nowrap text-muted">
                          {formatClubDateTime(group.lastSeenAt)}
                        </td>
                        <td>
                          <StatusBadge value={group.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between text-sm text-muted">
                <span>Всего: {result.data.total}</span>
                {result.data.nextCursor ? (
                  <Link
                    href={errorListHref(params, { cursor: result.data.nextCursor })}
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
