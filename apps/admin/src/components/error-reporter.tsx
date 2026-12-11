'use client';

import { useEffect } from 'react';

import { createReporter, type ReportExtra } from '@/lib/error-reporting';
import packageJson from '../../package.json';

/**
 * Ошибки браузера → мониторинг (#252, ADR-0026).
 *
 * Отчёт идёт через прокси админки: он подставит токен из cookie, и в разделе
 * «Ошибки» будет видно, у кого случилась ошибка. `keepalive` — чтобы отчёт ушёл
 * и тогда, когда вкладку уже закрывают.
 */
const report = createReporter({
  send: (payload) =>
    fetch('/api/proxy/client-errors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }),
});

/** Сообщить об ошибке из клиентского кода. Никогда не бросает. */
export function reportClientError(error: unknown, extra: ReportExtra = {}): void {
  void report(error, {
    url: typeof window === 'undefined' ? undefined : window.location.href,
    release: packageJson.version,
    platform: 'browser',
    ...extra,
    context: {
      userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
      ...extra.context,
    },
  });
}

/**
 * Слушает необработанные ошибки страницы. Ничего не рисует; подключён в корневом
 * layout, поэтому работает на всех страницах, включая вход.
 */
export function ErrorReporter() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      // Ошибка загрузки ресурса (картинки) приходит без error: это не сбой кода.
      if (event.error) {
        reportClientError(event.error);
      }
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportClientError(event.reason);
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
