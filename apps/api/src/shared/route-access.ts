import { type CustomDecorator, SetMetadata } from '@nestjs/common';

/**
 * Явные пометки доступа маршрута (#174).
 *
 * `PermissionsGuard` пропускает маршрут без `@RequirePermissions`, а проверка
 * «своё/чужое» в таких маршрутах живёт в сервисе. Это законно (чаты, новости,
 * `me/*`), но новый маршрут легко оставить открытым для любого вошедшего
 * пользователя по забывчивости. Поэтому у каждого маршрута должно быть одно из:
 *
 * - `@RequirePermissions(...)` или `SuperadminGuard`;
 * - `@AuthenticatedOnly('почему')` — достаточно входа, доступ проверяет сервис;
 * - `@Public('почему')` — без входа (вход, приглашения, health, форма заявки).
 *
 * Тест `route-access.spec.ts` обходит все контроллеры и падает, если у
 * маршрута нет ни права, ни пометки.
 */
export const ROUTE_ACCESS = 'route_access';

export type RouteAccess = { kind: 'public' | 'authenticated'; reason: string };

/** Маршрут без аутентификации. `reason` — для ревью: почему это безопасно. */
export const Public = (reason: string): CustomDecorator =>
  SetMetadata(ROUTE_ACCESS, { kind: 'public', reason } satisfies RouteAccess);

/**
 * Маршрут для любого вошедшего пользователя; доступ к данным проверяет сервис.
 * `reason` — где именно проверяется доступ.
 */
export const AuthenticatedOnly = (reason: string): CustomDecorator =>
  SetMetadata(ROUTE_ACCESS, { kind: 'authenticated', reason } satisfies RouteAccess);
