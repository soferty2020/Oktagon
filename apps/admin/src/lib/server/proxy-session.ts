/**
 * Вызов backend с продлением сессии — логика прокси админки (#171).
 *
 * Вынесена из Route Handler, чтобы её можно было проверить без Next.js:
 * cookie, обновление токена и сам запрос приходят зависимостями.
 *
 * Cookie access-токена живёт ровно столько, сколько сам токен (900 с). Когда
 * он истекает, браузер перестаёт присылать cookie, и прокси видит только
 * refresh-токен. Раньше прокси продлевал сессию лишь после 401 *с* access-
 * токеном, а без него отправлял запрос анонимно и отдавал 401 «Сессия
 * истекла», хотя refresh ещё действовал. Middleware этот случай не закрывает:
 * на `/api/*` он не запускается.
 */

export interface SessionTokens {
  accessToken?: string;
  refreshToken?: string;
}

export interface ProxySessionDeps {
  readTokens(): Promise<SessionTokens>;
  /** Новый access-токен либо null, если продлить сессию нельзя. */
  refresh(): Promise<string | null>;
  /** Запрос к backend; сетевой сбой — исключение, его обрабатывает вызывающий. */
  call(accessToken?: string): Promise<Response>;
}

export type ProxySessionResult =
  { kind: 'response'; response: Response } | { kind: 'unauthenticated' };

export async function callWithSession(deps: ProxySessionDeps): Promise<ProxySessionResult> {
  const tokens = await deps.readTokens();
  let accessToken = tokens.accessToken;
  let renewed = false;

  // Access-cookie истекла, refresh есть: продлеваем до запроса, а не после
  // заведомого 401.
  if (!accessToken && tokens.refreshToken) {
    const fresh = await deps.refresh();
    if (!fresh) {
      return { kind: 'unauthenticated' };
    }
    accessToken = fresh;
    renewed = true;
  }

  const response = await deps.call(accessToken);

  // Access-токен был, но backend его не принял (истёк в пути, отозван):
  // одна попытка продления. Если только что продлили — второй раз не пробуем.
  if (response.status === 401 && accessToken && !renewed) {
    const fresh = await deps.refresh();
    if (!fresh) {
      return { kind: 'unauthenticated' };
    }
    return { kind: 'response', response: await deps.call(fresh) };
  }

  return { kind: 'response', response };
}
