/**
 * Отправка ошибок админки в мониторинг (#252, ADR-0026).
 *
 * Чистая логика без браузера и Next: из чего состоит отчёт, какие ошибки не
 * слать повторно и сколько слать в минуту. Сам транспорт (fetch в прокси или
 * прямо в API с сервера) передаётся зависимостью.
 */

/** Отчёт в формате `POST /client-errors`. */
export interface ClientErrorReport {
  source: 'ADMIN';
  name?: string;
  message: string;
  stack?: string;
  url?: string;
  release?: string;
  platform?: string;
  context?: Record<string, string>;
}

export interface ReportExtra {
  /** Адрес страницы: query и hash отбрасываются ещё здесь, до отправки. */
  url?: string | null;
  release?: string;
  /** `browser` или `server`. */
  platform?: string;
  context?: Record<string, string | null | undefined>;
}

/** Путь без query и hash: в query бывают токены (сброс пароля) и ФИО (поиск). */
export function pathOnly(url: string | null | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return new URL(url, 'http://local').pathname;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
}

/** Приводит что угодно, что бросили, к отчёту. */
export function buildReport(error: unknown, extra: ReportExtra = {}): ClientErrorReport {
  const isError = error instanceof Error;
  const message = isError ? error.message : typeof error === 'string' ? error : safeJson(error);

  const context: Record<string, string> = {};
  for (const [key, value] of Object.entries(extra.context ?? {})) {
    if (typeof value === 'string' && value.length > 0) {
      context[key] = value.slice(0, 500);
    }
  }
  // Next прячет текст серверной ошибки в production и оставляет только digest:
  // по нему ошибку браузера можно сопоставить с серверной.
  const digest = isError ? (error as Error & { digest?: unknown }).digest : undefined;
  if (typeof digest === 'string') {
    context.digest = digest;
  }

  return {
    source: 'ADMIN',
    name: (isError ? error.name : typeof error).slice(0, 200) || 'Error',
    message: (message || '(без сообщения)').slice(0, 10_000),
    ...(isError && error.stack ? { stack: error.stack.slice(0, 60_000) } : {}),
    ...(pathOnly(extra.url) ? { url: pathOnly(extra.url) } : {}),
    ...(extra.release ? { release: extra.release } : {}),
    ...(extra.platform ? { platform: extra.platform } : {}),
    ...(Object.keys(context).length > 0 ? { context } : {}),
  };
}

export interface ReporterOptions {
  send(report: ClientErrorReport): Promise<unknown>;
  now?: () => number;
  /** Не больше стольких отчётов в минуту: цикл ошибок не должен заваливать API. */
  maxPerMinute?: number;
  /** Одна и та же ошибка на той же странице не шлётся чаще раза в этот интервал. */
  dedupeMs?: number;
}

/**
 * Отправитель с дедупликацией и лимитом.
 *
 * Ошибка в рендере повторяется на каждый перерисованный кадр, и без этих
 * ограничений одна поломка давала бы сотни одинаковых запросов. Сбой отправки
 * глотается: отчёт об ошибке не должен порождать новую ошибку.
 */
export function createReporter(options: ReporterOptions) {
  const now = options.now ?? Date.now;
  const maxPerMinute = options.maxPerMinute ?? 10;
  const dedupeMs = options.dedupeMs ?? 60_000;
  const recent = new Map<string, number>();
  let windowStart = 0;
  let sentInWindow = 0;

  return async function report(error: unknown, extra: ReportExtra = {}): Promise<boolean> {
    const payload = buildReport(error, extra);
    const key = `${payload.name}\n${payload.message}\n${payload.url ?? ''}`;
    const at = now();

    const last = recent.get(key);
    if (last !== undefined && at - last < dedupeMs) {
      return false;
    }
    if (at - windowStart >= 60_000) {
      windowStart = at;
      sentInWindow = 0;
    }
    if (sentInWindow >= maxPerMinute) {
      return false;
    }

    recent.set(key, at);
    sentInWindow += 1;
    if (recent.size > 200) {
      // Память не растёт бесконечно на долгоживущей вкладке.
      for (const [storedKey, storedAt] of recent) {
        if (at - storedAt >= dedupeMs) {
          recent.delete(storedKey);
        }
      }
    }

    try {
      await options.send(payload);
      return true;
    } catch {
      return false;
    }
  };
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
