import { redirect } from 'next/navigation';

import { AppShell, PageHeader } from '@/components/app-shell';
import { KpiCard, KpiGrid } from '@/components/ui/kpi-card';
import { apiFetch, describeError } from '@/lib/api/client';
import { getCurrentUser, readTokens } from '@/lib/server/session';
import { AthletesBoard, type AthleteRow } from './athletes-board';

export const metadata = { title: 'Спортсмены — OCTAGON' };

interface Page {
  items: AthleteRow[];
  total: number;
  page: number;
  limit: number;
}

interface GroupView {
  id: string;
  name: string;
  hallId: string | null;
  isActive: boolean;
}

interface HallView {
  id: string;
  name: string;
  isActive: boolean;
}

const SORTS = ['lastName', 'birthDate', 'status'] as const;
type SortBy = (typeof SORTS)[number];

/**
 * Реестр спортсменов (#81): серверные поиск, фильтры, сортировка и пагинация.
 *
 * Сортировка считается в базе, а не в браузере: иначе на страницу 2 попадали
 * бы не те строки. URL — источник состояния, ссылка на карточку возвращает
 * в список с теми же параметрами.
 */
export default async function AthletesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const params = await searchParams;
  const page = Math.max(1, Number(params.page ?? 1) || 1);
  const sortBy: SortBy = SORTS.includes((params.sortBy ?? '') as SortBy)
    ? ((params.sortBy ?? 'lastName') as SortBy)
    : 'lastName';
  const sortOrder = params.sortOrder === 'desc' ? 'desc' : 'asc';
  const search = (params.search ?? '').trim();
  const { accessToken } = await readTokens();

  const query = new URLSearchParams({
    page: String(page),
    limit: '20',
    sortBy,
    sortOrder,
    ...(search ? { search } : {}),
    ...(params.hallId ? { hallId: params.hallId } : {}),
    ...(params.groupId ? { groupId: params.groupId } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.hasAccounts && params.hasAccounts !== 'all'
      ? { hasAccounts: params.hasAccounts }
      : {}),
  });

  const [result, all, groups, halls] = await Promise.all([
    apiFetch<Page>(`/athletes?${query.toString()}`, { accessToken }),
    apiFetch<AthleteRow[]>('/athletes', { accessToken }),
    apiFetch<GroupView[]>('/groups', { accessToken }),
    apiFetch<HallView[]>('/halls', { accessToken }),
  ]);

  const everyone = all.ok ? all.data : [];
  const groupList = (groups.ok ? groups.data : []).filter((group) => group.isActive);
  const hallList = (halls.ok ? halls.data : []).filter((hall) => hall.isActive);

  const active = everyone.filter((athlete) => athlete.status === 'ACTIVE').length;
  const archived = everyone.length - active;
  const withoutGroup = everyone.filter((athlete) => !athlete.groupName).length;

  return (
    <AppShell user={user}>
      <PageHeader
        title="Спортсмены"
        description="Реестр спортсменов клуба: поиск, фильтры и карточки."
      />

      <KpiGrid>
        <KpiCard label="Всего спортсменов" value={everyone.length} />
        <KpiCard label="Активных" value={active} />
        <KpiCard label="Архивных" value={archived} />
        <KpiCard label="Без группы" value={withoutGroup} />
      </KpiGrid>

      {!result.ok ? (
        <p
          className="mt-4 rounded-card border border-line bg-surface px-4 py-3 text-sm text-danger-text"
          role="alert"
        >
          {describeError(result.error)}
        </p>
      ) : null}

      <AthletesBoard
        data={result.ok ? result.data : { items: [], total: 0, page: 1, limit: 20 }}
        groups={groupList.map((group) => ({ id: group.id, name: group.name, hallId: group.hallId }))}
        halls={hallList.map((hall) => ({ id: hall.id, name: hall.name }))}
        params={{
          search,
          hallId: params.hallId ?? '',
          groupId: params.groupId ?? '',
          status: params.status ?? '',
          hasAccounts: params.hasAccounts ?? 'all',
        }}
        sortBy={sortBy}
        sortOrder={sortOrder}
        canEdit={user?.permissions.includes('athletes.edit') ?? false}
      />
    </AppShell>
  );
}
