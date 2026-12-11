import { describePermission } from '@/lib/permissions';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { AppShell, Notice, PageHeader } from '@/components/app-shell';
import { ScheduleWeek } from '@/components/schedule-week';
import { ScheduleFilters } from '@/components/schedule-filters';
import { apiFetch, describeError } from '@/lib/api/client';
import {
  addDays,
  type CalendarEvent,
  clubDate,
  clubTime,
  expandTemplateSlots,
  groupColor,
  monthRange,
  startOfWeek,
  type TemplateForCalendar,
  todayInClub,
  WEEKDAY_LABELS,
  type WeekdayName,
} from '@/lib/schedule/calendar';
import { getCurrentUser, readTokens } from '@/lib/server/session';
import { ScheduleCreatePanel } from './schedule-create-panel';

export const metadata = {
  title: 'Расписание — OCTAGON',
};

interface HallView {
  id: string;
  name: string;
  address: string | null;
  isActive: boolean;
}

interface GroupView {
  id: string;
  name: string;
  description: string | null;
  hallId: string | null;
  hallName: string | null;
  isActive: boolean;
}

interface TrainerView {
  id: string;
  displayName: string;
  isActive: boolean;
}

interface TemplateSlotView {
  id: string;
  weekday: string;
  startTime: string;
  endTime: string;
  hallId: string | null;
  hallName: string | null;
  trainerId: string | null;
  trainerName: string | null;
}

interface ScheduleTemplateView extends TemplateForCalendar {
  year: number;
  quarter: number;
  slots: TemplateSlotView[];
}

interface SessionView {
  id: string;
  groupId: string;
  groupName: string;
  hallId: string | null;
  hallName: string | null;
  trainerName: string | null;
  startsAt: string;
  endsAt: string;
  status: string;
  fromTemplate: boolean;
}

/** Текущий квартал: подставляется в форму создания по умолчанию. */
function currentQuarter(): { year: number; quarter: number } {
  const now = new Date();
  return { year: now.getFullYear(), quarter: Math.floor(now.getMonth() / 3) + 1 };
}

/**
 * Расписание: календарь регулярных занятий и квартальные шаблоны (#75).
 *
 * Экран собран по макету: KPI-карточки, панель создания расписания, фильтры,
 * сетка месяца и блок «Расписание по залам». Календарь показывает регулярность
 * из слотов, а не материализованные занятия: слот повторяется каждую неделю, и
 * именно он отвечает на вопрос «как выглядит расписание группы».
 */
export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    anchor?: string;
    hallId?: string;
    trainerId?: string;
    groupId?: string;
  }>;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.anchor ?? '')
    ? (params.anchor as string)
    : todayInClub();
  const hallFilter = params.hallId;
  const trainerFilter = params.trainerId;
  const groupFilter = params.groupId;

  // Диапазон покрывает месяц целиком (для обзора) и содержит неделю якоря:
  // недельный режим фильтрует этот же набор на клиенте, второй запрос не нужен.
  const from = startOfWeek(monthRange(...anchorMonth(anchor)).from);
  const to = addDays(from, 41);

  const { accessToken } = await readTokens();
  const canEdit = user.permissions.includes('schedule.edit');

  const [templates, groups, halls, trainers, sessions] = await Promise.all([
    apiFetch<ScheduleTemplateView[]>('/schedule-templates', { accessToken }),
    apiFetch<GroupView[]>('/groups', { accessToken }),
    apiFetch<HallView[]>('/halls', { accessToken }),
    apiFetch<TrainerView[]>('/trainers?isActive=true', { accessToken }),
    apiFetch<SessionView[]>(
      // Фильтры зала, группы и тренера считает API, а не клиент: иначе в сетке
      // оставались бы занятия других залов и тренеров (#UAT п.2).
      `/training-sessions?from=${from}T00:00:00.000Z&to=${addDays(to, 1)}T00:00:00.000Z${hallFilter ? `&hallId=${hallFilter}` : ''}${groupFilter ? `&groupId=${groupFilter}` : ''}${trainerFilter ? `&trainerId=${trainerFilter}` : ''}`,
      { accessToken },
    ),
  ]);

  const { year, quarter } = currentQuarter();
  const hallList = halls.ok ? halls.data.filter((hall) => hall.isActive) : [];
  const groupList = groups.ok ? groups.data.filter((group) => group.isActive) : [];
  const templateList = templates.ok ? templates.data : [];
  const activeGroupIds = new Set(groupList.map((group) => group.id));

  const groupOptions = groupList.map((group) => ({
    id: group.id,
    name: group.name,
    hallName: group.hallName,
  }));

  // Фильтры применяются к слотам: группа и зал слота, либо тренер слота.
  const visibleTemplates = templateList.filter((template) => {
    if (!activeGroupIds.has(template.groupId)) return false;
    if (groupFilter && template.groupId !== groupFilter) return false;
    if (!hallFilter && !trainerFilter) return true;

    return template.slots.some(
      (slot) =>
        (!hallFilter || slot.hallId === hallFilter) &&
        (!trainerFilter || slot.trainerId === trainerFilter),
    );
  });

  const events: CalendarEvent[] = expandTemplateSlots(visibleTemplates, from, to).filter(
    (event) =>
      (!hallFilter || event.hallId === hallFilter) &&
      (!trainerFilter || event.trainerId === trainerFilter),
  );

  // Разовые занятия (задним числом) тоже видны: они не входят в регулярность.
  if (sessions.ok) {
    for (const session of sessions.data) {
      if (session.status === 'CANCELLED' || session.fromTemplate) continue;
      if (!activeGroupIds.has(session.groupId)) continue;
      if (groupFilter && session.groupId !== groupFilter) continue;
      if (hallFilter && session.hallId !== hallFilter) continue;

      events.push({
        id: session.id,
        kind: 'session',
        date: clubDate(session.startsAt),
        startTime: clubTime(session.startsAt),
        endTime: clubTime(session.endsAt),
        title: session.groupName,
        groupId: session.groupId,
        hallId: session.hallId,
        hallName: session.hallName,
        trainerId: null,
        trainerName: session.trainerName,
        status: null,
        href: `/schedule/sessions/${session.id}/attendance`,
      });
    }
  }

  // Группы, у которых в показанном периоде есть занятия из расписания. Шаблон
  // «опубликован», а занятий нет — так группа пропадала из календаря и у
  // родителей без единого предупреждения (#245).
  const groupsWithSessions = new Set(
    (sessions.ok ? sessions.data : [])
      .filter((session) => session.fromTemplate && session.status !== 'CANCELLED')
      .map((session) => session.groupId),
  );

  // KPI считаются по тому же набору, что сетка: шаблонные слоты и разовые
  // занятия (#219). Раньше учитывались только шаблоны, и при занятиях без
  // квартального расписания карточки показывали «0», а сетка — 14 занятий.
  // Неделя — та, что открыта в недельном режиме (неделя якоря).
  const weekStart = startOfWeek(anchor);
  const weekEnd = addDays(weekStart, 6);
  const weekEvents = events.filter((event) => event.date >= weekStart && event.date <= weekEnd);
  const weekGroups = new Set(weekEvents.map((event) => event.groupId)).size;

  return (
    <AppShell user={user}>
      <PageHeader
        title="Расписание"
        description="Календарь занятий и управление квартальными шаблонами"
        actions={
          canEdit ? (
            <ScheduleCreatePanel
              groups={groupOptions}
              defaultQuarter={quarter}
              defaultYear={year}
            />
          ) : null
        }
      />

      {/* KPI только на десктопе: на телефоне первым идёт календарь (#UAT п.3). */}
      <div className="hidden gap-4 md:grid md:grid-cols-3">
        <KpiCard icon="halls" label="Залы" value={hallList.length} />
        <KpiCard icon="groups" label="Групп с занятиями на неделе" value={weekGroups} />
        <KpiCard icon="calendar" label="Занятий на неделе" value={weekEvents.length} />
      </div>

      {!canEdit ? (
        <Notice>
          Раздел доступен только для просмотра: нет права {describePermission('schedule.edit')}.
        </Notice>
      ) : null}

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <ScheduleFilters
          groups={groupList.map((group) => ({
            id: group.id,
            name: group.name,
            hallId: group.hallId,
            hallName: group.hallName,
          }))}
          halls={hallList.map((hall) => ({ id: hall.id, name: hall.name }))}
          trainers={(trainers.ok ? trainers.data : []).map((trainer) => ({
            id: trainer.id,
            name: trainer.displayName,
          }))}
          value={{ hallId: hallFilter, trainerId: trainerFilter, groupId: groupFilter }}
        />
      </div>

      <div className="mt-4">
        <ScheduleWeek
          anchor={anchor}
          today={todayInClub()}
          halls={hallList.map((hall) => ({ id: hall.id, name: hall.name }))}
          events={sessions.ok ? sessions.data : []}
        />
      </div>

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Расписание по залам</h2>
            <p className="mt-1 text-sm text-muted">
              Группы и регулярные занятия в каждом зале
            </p>
          </div>
          <Link className="text-sm text-muted hover:text-ink" href="/halls">
            Все залы →
          </Link>
        </div>

        <div className="mt-4 flex flex-col gap-4">
          {hallList.length === 0 ? (
            <Notice>
              {halls.ok ? 'Залов пока нет: создайте зал в разделе «Залы».' : describeError(halls.error)}
            </Notice>
          ) : (
            hallList.map((hall) => (
              <HallCard
                groups={groupList.filter((group) => group.hallId === hall.id)}
                hall={hall}
                key={hall.id}
                groupsWithSessions={groupsWithSessions}
                quarter={{ year, quarter }}
                templates={templateList.filter((template) =>
                  groupList.some(
                    (group) => group.id === template.groupId && group.hallId === hall.id,
                  ),
                )}
              />
            ))
          )}
        </div>
      </section>

      {!sessions.ok ? <Notice tone="error">{describeError(sessions.error)}</Notice> : null}
    </AppShell>
  );
}

/** KPI-карточка в шапке экрана. */
function KpiCard({
  icon,
  label,
  value,
}: {
  icon: 'halls' | 'groups' | 'calendar';
  label: string;
  value: number;
}) {
  const paths = {
    halls: 'M4 21V7l8-4 8 4v14M9 21v-6h6v6',
    groups: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-1a4 4 0 0 0-3-3.9M16.5 4.1a3.5 3.5 0 0 1 0 6.8',
    calendar: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4',
  } as const;

  return (
    <div className="flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
        <svg
          aria-hidden
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          viewBox="0 0 24 24"
        >
          <path d={paths[icon]} />
        </svg>
      </span>
      <div>
        <p className="text-xl font-semibold leading-none text-ink">{value}</p>
        <p className="mt-1 text-xs text-muted">{label}</p>
      </div>
    </div>
  );
}

/** Карточка зала: адрес и группы с их регулярными занятиями. */
function HallCard({
  hall,
  groups,
  templates,
  groupsWithSessions,
  quarter,
}: {
  hall: HallView;
  groups: GroupView[];
  templates: ScheduleTemplateView[];
  groupsWithSessions: ReadonlySet<string>;
  quarter: { year: number; quarter: number };
}) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <div>
          <div className="mb-3 flex h-24 items-center justify-center rounded-lg bg-gradient-to-br from-warm-edge to-accent-warm text-warm-muted">
            <svg
              aria-hidden
              className="h-9 w-9"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.4}
              viewBox="0 0 24 24"
            >
              <path d="M4 21V7l8-4 8 4v14M9 21v-6h6v6" />
            </svg>
          </div>
          <h3 className="text-sm font-semibold text-ink">{hall.name}</h3>
          {hall.address ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-muted">
              <svg
                aria-hidden
                className="h-3 w-3"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                viewBox="0 0 24 24"
              >
                <path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" />
                <circle cx="12" cy="10" r="2.5" />
              </svg>
              {hall.address}
            </p>
          ) : null}
          <span className="mt-2 inline-flex rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent-text">
            {groups.length} {groups.length === 1 ? 'группа' : 'групп'}
          </span>
        </div>

        <div className="flex flex-col divide-y divide-line">
          {groups.length === 0 ? (
            <p className="py-2 text-sm text-muted">В зале пока нет групп</p>
          ) : (
            groups.map((group) => {
              // Шаблон текущего квартала; если его нет — любой шаблон группы.
              const ownTemplates = templates.filter((item) => item.groupId === group.id);
              const template =
                ownTemplates.find(
                  (item) => item.year === quarter.year && item.quarter === quarter.quarter,
                ) ?? ownTemplates[0];
              const isCurrent =
                template?.year === quarter.year && template?.quarter === quarter.quarter;
              const status = !template?.publishedAt
                ? { label: 'Черновик', tone: 'bg-amber-50 text-amber-700' }
                : isCurrent && !groupsWithSessions.has(group.id)
                  ? { label: 'Занятия не созданы', tone: 'bg-red-50 text-red-700' }
                  : { label: 'Активно', tone: 'bg-emerald-50 text-emerald-700' };
              const color = groupColor(group.id);

              return (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                  key={group.id}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span
                      className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: color.dot }}
                    />
                    <div className="min-w-0">
                      <Link
                        className="text-sm font-medium text-ink underline decoration-transparent hover:decoration-line"
                        href={template ? `/schedule/${template.id}` : `/groups/${group.id}`}
                      >
                        {group.name}
                      </Link>
                      <p className="truncate text-xs text-muted">
                        {group.description ?? 'Без описания'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-muted">
                    <span className="text-ink">{slotSummary(template?.slots ?? [])}</span>
                    <span>{template?.slots[0]?.trainerName ?? 'тренер не назначен'}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${status.tone}`}>
                      {status.label}
                    </span>
                    <Link
                      className="rounded-md border border-line px-2 py-1 text-xs text-muted hover:bg-canvas"
                      href={`/schedule/sessions?groupId=${group.id}`}
                    >
                      Занятия
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Дни и время группы одной строкой: «Пн, Ср, Пт · 18:30–19:30».
 *
 * Если время у слотов разное, перечисляем по дням: «Пн 18:30–19:30, Сб 10:00».
 */
function slotSummary(slots: TemplateSlotView[]): string {
  if (slots.length === 0) {
    return 'расписание не задано';
  }

  const byRange = new Map<string, string[]>();
  for (const slot of slots) {
    const range = `${slot.startTime.slice(0, 5)}–${slot.endTime.slice(0, 5)}`;
    const days = byRange.get(range) ?? [];
    days.push(WEEKDAY_LABELS[slot.weekday as WeekdayName] ?? slot.weekday);
    byRange.set(range, days);
  }

  return [...byRange.entries()]
    .map(([range, days]) => `${days.join(', ')} · ${range}`)
    .join('; ');
}

/** Год и месяц из `YYYY-MM-DD` — для `monthRange`. */
function anchorMonth(anchor: string): [number, number] {
  const [year, month] = anchor.split('-').map(Number);
  return [year ?? 2026, month ?? 1];
}
