/**
 * Активен ли пункт навигации для текущего адреса.
 *
 * `alsoActiveOn` — дополнительные префиксы раздела: «Журнал» (#277) живёт на
 * `/journal`, но вкладка «Ошибки» осталась на `/errors`, чтобы не ломать
 * ссылки на конкретные ошибки. Пункт подсвечивается на обоих адресах.
 */
export function isNavActive(
  pathname: string,
  href: string,
  alsoActiveOn: readonly string[] = [],
): boolean {
  if (href === '/') {
    return pathname === '/';
  }
  return [href, ...alsoActiveOn].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
