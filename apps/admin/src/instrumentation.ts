import type { Instrumentation } from 'next';

import { createReporter } from '@/lib/error-reporting';
import packageJson from '../package.json';

/**
 * Серверные ошибки админки → мониторинг (#252, ADR-0026).
 *
 * Next вызывает `onRequestError` для ошибок рендера, route handlers и server
 * actions. Отчёт уходит прямо в API: это сервер, прокси здесь не нужен. Место —
 * шаблон маршрута (`/athletes/[id]`), а не конкретный путь: так одна поломка
 * карточки остаётся одной группой. В браузер Next отдаёт только digest, поэтому
 * `error.tsx` такие ошибки повторно не шлёт.
 */
const report = createReporter({
  send: (payload) =>
    fetch(`${process.env.API_BASE_URL ?? 'http://localhost:3000/api/v1'}/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    }),
  maxPerMinute: 30,
});

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  await report(error, {
    url: context.routePath,
    release: packageJson.version,
    platform: 'server',
    context: {
      method: request.method,
      routeType: context.routeType,
      renderSource: context.renderSource,
    },
  });
};
