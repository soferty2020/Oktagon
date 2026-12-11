/**
 * Карточка экранов без входа: восстановление пароля (#240).
 *
 * Вне `AppShell`: разделы админки без входа недоступны, и навигация по ним
 * здесь была бы обманом (как на странице приглашения).
 */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-card bg-surface p-8 shadow-sm">
        <div>
          <h1 className="text-xl font-semibold text-ink">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
        </div>
        {children}
      </div>
    </main>
  );
}

export const authInputClass =
  'rounded-md border border-line bg-surface px-3 py-2 text-ink outline-none focus:border-accent';

export function AuthError({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-danger-edge bg-danger-soft px-3 py-2 text-sm text-danger-text"
    >
      {children}
    </p>
  );
}
