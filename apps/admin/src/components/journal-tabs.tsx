import Link from 'next/link';

/**
 * Вкладки раздела «Журнал» (#277): действия пользователей и ошибки.
 *
 * Обе вкладки — только для суперадминистратора, поэтому показываются вместе:
 * кто видит раздел, видит и обе вкладки.
 */
const TABS = [
  { value: 'actions', href: '/journal', label: 'Действия' },
  { value: 'errors', href: '/errors', label: 'Ошибки' },
] as const;

export function JournalTabs({ active }: { active: (typeof TABS)[number]['value'] }) {
  return (
    <nav
      aria-label="Журнал"
      className="mb-5 flex gap-1 rounded-control border border-line bg-surface p-1 sm:w-fit"
    >
      {TABS.map((tab) => {
        const isActive = tab.value === active;
        return (
          <Link
            key={tab.value}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={
              isActive
                ? 'flex-1 rounded-control bg-accent-fill px-4 py-1.5 text-center text-[13px] font-medium text-white sm:flex-none'
                : 'flex-1 rounded-control px-4 py-1.5 text-center text-[13px] text-muted transition-colors hover:text-ink sm:flex-none'
            }
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
