'use client';

import { useEffect } from 'react';

import { reportClientError } from '@/components/error-reporter';

import './globals.css';

/**
 * Последний рубеж: ошибка в корневом layout, где `error.tsx` уже не работает.
 *
 * Заменяет весь документ, поэтому рисует свои `<html>` и `<body>`. Ошибка
 * уходит в мониторинг (#252) по тем же правилам, что и в `error.tsx`.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (!error.digest) {
      reportClientError(error);
    }
  }, [error]);

  return (
    <html lang="ru">
      <body className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
        <div className="flex w-full max-w-md flex-col gap-4 rounded-card bg-surface p-8 shadow-sm">
          <h1 className="text-lg font-semibold">Админка не открылась</h1>
          <p className="text-sm text-muted">
            Ошибка уже передана администратору. Обновите страницу или повторите позже.
          </p>
          {error.digest ? <p className="text-xs text-muted">Код ошибки: {error.digest}</p> : null}
          <button
            type="button"
            onClick={reset}
            className="self-start rounded-md bg-accent-fill px-4 py-2 text-sm font-medium text-white"
          >
            Повторить
          </button>
        </div>
      </body>
    </html>
  );
}
