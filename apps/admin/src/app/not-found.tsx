import Link from 'next/link';

export const metadata = {
  title: 'Страница не найдена — OCTAGON',
};

/**
 * 404: неизвестный адрес или карточка, которой нет или которая вне доступа.
 *
 * Next.js показывает эту страницу в обоих случаях, поэтому текст покрывает оба
 * (#220): раньше на любой опечатке в адресе было «Запись не найдена… архивирована».
 */
export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="flex w-full max-w-md flex-col gap-4 rounded-card bg-surface p-8 shadow-sm">
        <h1 className="text-lg font-semibold text-ink">Страница не найдена</h1>
        <p className="text-sm text-muted">
          Проверьте адрес. Если вы открыли карточку по ссылке, запись могла быть архивирована
          или находиться вне вашей зоны доступа.
        </p>
        <Link
          href="/"
          className="self-start rounded-md bg-accent-fill px-4 py-2 text-sm font-medium text-white"
        >
          На главную
        </Link>
      </div>
    </main>
  );
}
