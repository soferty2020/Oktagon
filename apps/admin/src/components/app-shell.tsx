import Image from 'next/image';
import { logoutAction } from '@/app/actions';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { Icon, type IconName } from '@/components/icons';
import { MobileNav } from '@/components/mobile-nav';
import { NavLink } from '@/components/nav-link';
import { ThemeSwitcher } from '@/components/theme-switcher';
import type { CurrentUser } from '@/lib/server/session';
import { getThemePreference } from '@/lib/server/theme';
import packageJson from '../../package.json';

/** Версия из package.json админки, а не зашитая строка (#220). */
const APP_VERSION = packageJson.version;

/**
 * Разделы навигации.
 *
 * `requiredPermissions` — права, хотя бы одно из которых открывает раздел. Это
 * только удобство: окончательная проверка всегда на backend (ADR-0006), но
 * ссылка на закрытый раздел заставляла бы тренера искать причину отказа.
 *
 * Подписи — по канону макета (dashboard): «Обзор», «Спортсмены», «Финансы».
 * Раньше в коде были «Главная», «Ученики», «Оплаты» — расхождение с макетом и
 * между разделами.
 */
const NAVIGATION: readonly {
  href: string;
  label: string;
  icon: IconName;
  /** Другие адреса того же раздела, на которых пункт тоже подсвечен. */
  alsoActiveOn?: readonly string[];
  requiredPermissions?: readonly string[];
  /** Только суперадминистратор: по роли, а не по праву (как журнал действий). */
  superadminOnly?: boolean;
}[] = [
  { href: '/', label: 'Обзор', icon: 'home' },
  { href: '/athletes', label: 'Спортсмены', icon: 'athletes' },
  // Заявки — работа администратора: тренер их не видит (ADR-0021).
  {
    href: '/trial-requests',
    label: 'Заявки',
    icon: 'gift',
    requiredPermissions: ['trial-requests.view'],
  },
  { href: '/groups', label: 'Группы', icon: 'groups' },
  // Тренеры: карточка правится `branches.manage`, привязка аккаунта — `users.manage`.
  // Ссылка показывается тем, кто видит группы: без этого список тренеров не нужен.
  { href: '/trainers', label: 'Тренеры', icon: 'trainers', requiredPermissions: ['groups.view'] },
  { href: '/halls', label: 'Залы', icon: 'halls' },
  { href: '/schedule', label: 'Расписание', icon: 'schedule' },
  // Посещаемость: сводка по группе за период. Отдельный раздел, потому что это
  // отчет для тренера и администратора, а не разметка конкретного занятия.
  {
    href: '/attendance',
    label: 'Посещаемость',
    icon: 'attendance',
    requiredPermissions: ['attendance.view'],
  },
  // Аттестации и соревнования: экзамены и турниры. Отдельные разделы, потому что
  // это события с участниками и результатами, а не свойство карточки спортсмена.
  {
    href: '/attestations',
    label: 'Аттестации',
    icon: 'belt',
    requiredPermissions: ['attestations.view'],
  },
  {
    href: '/competitions',
    label: 'Соревнования',
    icon: 'shield',
    requiredPermissions: ['competitions.view'],
  },
  {
    href: '/finance',
    label: 'Финансы',
    icon: 'finance',
    requiredPermissions: ['payments.view', 'freezes.view'],
  },
  // Новости без `requiredPermissions`: BR-011 — новости и комментарии видны всем
  // пользователям клуба, поэтому раздел не скрывается ни от кого (ADR-0011).
  // Отчёты — агрегатор без новых API: сводка по деньгам и спортивным итогам.
  {
    href: '/reports',
    label: 'Отчёты',
    icon: 'sliders',
    requiredPermissions: ['payments.view', 'attestations.view'],
  },
  { href: '/news', label: 'Новости', icon: 'news' },
  // Чаты требуют `chat.use`: это разрешение на функцию. Конкретная переписка
  // доступна только участникам, и решает это backend (ADR-0011).
  { href: '/chats', label: 'Чаты', icon: 'chats', requiredPermissions: ['chat.use'] },
  { href: '/users', label: 'Пользователи', icon: 'users' },
  // Журнал (#277): действия пользователей (K6) и ошибки API, админки и
  // приложения (#252, ADR-0026). Кто что изменил, стеки и пользователи в
  // событиях — только для суперадминистратора.
  {
    href: '/journal',
    label: 'Журнал',
    icon: 'alert',
    alsoActiveOn: ['/errors'],
    superadminOnly: true,
  },
  // Настройки: хаб со ссылками на существующие разделы и, позже, собственные
  // экраны (docs/26-admin-settings.md). Показывается тем, кому есть что там
  // делать: управление филиалами, сотрудниками или правами. Аудит и финансовые
  // правила внутри дополнительно закрыты ролью SUPERADMIN.
  {
    href: '/settings',
    label: 'Настройки',
    icon: 'settings',
    requiredPermissions: ['branches.manage', 'users.manage', 'permissions.manage'],
  },
];

/**
 * Каркас админки по макету: тёмный сайдбар с разделами и светлая шапка с
 * пользователем.
 *
 * Сайдбар тёмный, чтобы рабочий интерфейс отличался от клиентского приложения.
 * Пункты с иконками: в макете их нет, но владелец клуба решил их оставить
 * (10.12.2026, #220) — по иконке раздел находится быстрее. Ширина 248px — по макету.
 */
export async function AppShell({
  user,
  children,
}: {
  user: CurrentUser;
  children: React.ReactNode;
}) {
  const themePreference = await getThemePreference();
  const navigation = NAVIGATION.filter(
    (item) =>
      (!item.superadminOnly || user.role === 'SUPERADMIN') &&
      (!item.requiredPermissions ||
        item.requiredPermissions.some((code) => user.permissions.includes(code))),
  );

  const displayName = `${user.firstName} ${user.lastName}`.trim() || user.email;
  const roleLabel =
    user.role === 'SUPERADMIN'
      ? 'Руководитель клуба'
      : user.role === 'STAFF'
        ? 'Сотрудник'
        : 'Участник';
  const initial = (user.firstName || user.email).slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-canvas">
      <aside className="fixed inset-y-0 left-0 hidden w-[206px] flex-col bg-nav md:flex xl:w-[248px]">
        <div className="px-5 py-5">
          {/* Оригинальный логотип клуба: PNG с прозрачным фоном, вписывается по высоте.
              Раньше здесь была текстовая надпись, потому что оригинального ассета не было. */}
          <Image
            src="/brand/octagon-logo.png"
            alt="OCTAGON — каратэ-клуб"
            width={1100}
            height={307}
            className="h-12 w-auto"
          />
        </div>

        <nav className="flex-1 space-y-1 px-3 pb-6">
          {navigation.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              alsoActiveOn={item.alsoActiveOn}
            />
          ))}
        </nav>

        <div className="px-6 py-4 text-[11px] text-white/60">Версия {APP_VERSION}</div>
      </aside>

      <div className="md:pl-[206px] xl:pl-[248px]">
        <header className="sticky top-0 z-10 border-b border-line bg-surface">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <MobileNav items={navigation} />
              <div className="hidden sm:block">
                <Breadcrumbs />
              </div>
            </div>

            <div className="flex items-center gap-3 sm:gap-4">
              <ThemeSwitcher initial={themePreference} />
              <div className="hidden items-center gap-3 sm:flex">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-text">
                  {initial}
                </span>
                <div className="leading-tight">
                  <p className="text-sm font-medium text-ink">{displayName}</p>
                  <p className="text-xs text-muted">{roleLabel}</p>
                </div>
              </div>

              <form action={logoutAction}>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-control border border-line px-3 py-1.5 text-sm text-ink transition hover:bg-canvas"
                >
                  <Icon name="logout" size={15} />
                  <span className="hidden sm:inline">Выйти</span>
                </button>
              </form>
            </div>
          </div>
        </header>

        <main className="px-4 py-4 sm:px-6 sm:py-6">{children}</main>
      </div>
    </div>
  );
}

/** Заголовок раздела с необязательным описанием и действиями. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[26px] font-bold tracking-[-0.01em] text-ink">{title}</h1>
        {description ? <p className="mt-1 text-[13px] text-muted">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}

/** Сообщение об ошибке или пустом состоянии. */
export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error';
  children: React.ReactNode;
}) {
  const classes =
    tone === 'error'
      ? 'border-danger/25 bg-danger/5 text-danger-text'
      : 'border-line bg-surface text-muted';

  return (
    <div className={`rounded-card border px-4 py-3 text-sm ${classes}`} role="status">
      {children}
    </div>
  );
}
