import Link from 'next/link';
import { redirect } from 'next/navigation';

import { AppShell, Notice, PageHeader } from '@/components/app-shell';
import { Icon } from '@/components/icons';
import { StatusBadge } from '@/components/status-badge';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatClubDateTime } from '@/lib/datetime';
import { errorSourceLabel } from '@/lib/error-labels';
import { getCurrentUser, readTokens } from '@/lib/server/session';
import type { ErrorEventView, ErrorGroupDetails } from '@octagon/contracts';

import { ErrorStatusButtons } from '../forms';

export const metadata = {
  title: 'Ошибка — OCTAGON',
};

/** Карточка группы ошибок (#252): сводка, статус и последние события со стеком. */
export default async function ErrorGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const { id } = await params;
  const isSuperAdmin = user.role === 'SUPERADMIN';
  const { accessToken } = await readTokens();
  const result = isSuperAdmin
    ? await apiFetch<ErrorGroupDetails>(`/errors/${encodeURIComponent(id)}`, { accessToken })
    : null;

  return (
    <AppShell user={user}>
      <div className="mb-4">
        <Link
          href="/errors"
          className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-ink"
        >
          <Icon name="chevron" size={14} className="rotate-180" />
          Все ошибки
        </Link>
      </div>

      {!isSuperAdmin ? (
        <Notice tone="error">Раздел доступен только руководителю клуба.</Notice>
      ) : !result?.ok ? (
        <Notice tone="error">
          {result ? describeError(result.error) : 'Не удалось загрузить ошибку.'}
        </Notice>
      ) : (
        <ErrorGroupView group={result.data} />
      )}
    </AppShell>
  );
}

function ErrorGroupView({ group }: { group: ErrorGroupDetails }) {
  const facts: [string, string][] = [
    ['Источник', errorSourceLabel(group.source)],
    ['Где', group.location ?? '—'],
    ['Повторов', String(group.occurrences)],
    ['Впервые', formatClubDateTime(group.firstSeenAt)],
    ['Последний раз', formatClubDateTime(group.lastSeenAt)],
    ['Версия', group.lastRelease ?? '—'],
  ];
  if (group.resolvedAt) {
    facts.push(['Решена', formatClubDateTime(group.resolvedAt)]);
  }

  return (
    <>
      <PageHeader
        title={group.name}
        description={group.message}
        actions={<ErrorStatusButtons id={group.id} status={group.status} />}
      />

      <div className="mb-5 rounded-card border border-line bg-surface p-4">
        <div className="mb-3">
          <StatusBadge value={group.status} />
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="mt-0.5 break-words text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        {group.status === 'RESOLVED' ? (
          <p className="mt-3 text-xs text-muted">
            Если ошибка повторится, она сама вернётся в открытые.
          </p>
        ) : null}
      </div>

      <h2 className="mb-3 text-base font-semibold text-ink">
        Последние события{' '}
        <span className="font-normal text-muted">
          ({group.events.length}
          {group.occurrences > group.events.length ? ` из ${group.occurrences}` : ''})
        </span>
      </h2>

      <div className="space-y-3">
        {group.events.map((event, index) => (
          <EventCard key={event.id} event={event} open={index === 0} />
        ))}
      </div>
    </>
  );
}

function EventCard({ event, open }: { event: ErrorEventView; open: boolean }) {
  const who = event.user
    ? `${event.user.firstName} ${event.user.lastName}`.trim() || event.user.email
    : 'не вошёл в систему';
  const details: [string, string | null][] = [
    ['Запрос', event.method && event.path ? `${event.method} ${event.path}` : event.path],
    ['HTTP', event.httpStatus ? String(event.httpStatus) : null],
    ['Request ID', event.requestId],
    ['Версия', event.release],
    ['Платформа', event.platform],
    ['Браузер / устройство', event.userAgent],
    ...Object.entries(event.context ?? {}).map(([key, value]): [string, string] => [key, value]),
  ];

  return (
    <details open={open} className="rounded-card border border-line bg-surface">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
        <span className="font-medium text-ink">{formatClubDateTime(event.occurredAt)}</span>
        <span className="min-w-0 truncate text-muted">{who}</span>
      </summary>
      <div className="border-t border-line px-4 py-3">
        {event.message ? (
          <p className="mb-3 break-words text-sm text-ink">{event.message}</p>
        ) : null}
        <dl className="mb-3 grid gap-2 text-xs sm:grid-cols-2">
          {details
            .filter((entry): entry is [string, string] => Boolean(entry[1]))
            .map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-muted">{label}</dt>
                <dd className="break-words font-mono text-ink">{value}</dd>
              </div>
            ))}
        </dl>
        {event.stack ? (
          <pre className="max-h-96 overflow-auto rounded-control bg-canvas p-3 text-[11px] leading-relaxed text-ink">
            {event.stack}
          </pre>
        ) : (
          <p className="text-xs text-muted">Стек не передан.</p>
        )}
      </div>
    </details>
  );
}
