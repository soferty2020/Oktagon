import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { AuthGuard } from './auth-stub';
import { REQUIRED_PERMISSIONS } from './permissions.guard';
import { ROUTE_ACCESS, type RouteAccess } from './route-access';
import { SuperadminGuard } from './superadmin.guard';

/**
 * Каждый маршрут API защищён явно (#174).
 *
 * Обходит все `*.controller.ts` и проверяет каждый обработчик:
 * - `@Public` — без аутентификации, и AuthGuard на нём быть не должно;
 * - иначе на маршруте есть AuthGuard и одно из: `@RequirePermissions`,
 *   `SuperadminGuard` или `@AuthenticatedOnly`.
 *
 * Если тест упал на новом маршруте — решите, какое право он требует, а не
 * добавляйте пометку автоматически.
 */
function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return controllerFiles(path);
    }
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

type Route = {
  name: string;
  guards: unknown[];
  permissions: unknown[] | undefined;
  access: RouteAccess | undefined;
};

function collectRoutes(): Route[] {
  const root = join(__dirname, '..');
  const routes: Route[] = [];

  for (const file of controllerFiles(root)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const exported = require(file) as Record<string, unknown>;
    for (const candidate of Object.values(exported)) {
      if (typeof candidate !== 'function' || !Reflect.hasMetadata(PATH_METADATA, candidate)) {
        continue;
      }
      const controller = candidate as new (...args: never[]) => unknown;
      const classGuards = (Reflect.getMetadata(GUARDS_METADATA, controller) ?? []) as unknown[];
      const classPermissions = Reflect.getMetadata(REQUIRED_PERMISSIONS, controller) as
        unknown[] | undefined;
      const classAccess = Reflect.getMetadata(ROUTE_ACCESS, controller) as RouteAccess | undefined;

      for (const key of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, unknown>)[key];
        if (
          key === 'constructor' ||
          typeof handler !== 'function' ||
          Reflect.getMetadata(METHOD_METADATA, handler) === undefined
        ) {
          continue;
        }
        routes.push({
          name: `${controller.name}.${key}`,
          guards: [
            ...classGuards,
            ...((Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as unknown[]),
          ],
          permissions:
            (Reflect.getMetadata(REQUIRED_PERMISSIONS, handler) as unknown[] | undefined) ??
            classPermissions,
          access:
            (Reflect.getMetadata(ROUTE_ACCESS, handler) as RouteAccess | undefined) ?? classAccess,
        });
      }
    }
  }

  return routes;
}

describe('Доступ к маршрутам API (#174)', () => {
  const routes = collectRoutes();

  it('находит маршруты', () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it('у каждого маршрута есть право, SuperadminGuard или явная пометка', () => {
    const unmarked = routes
      .filter(
        (route) =>
          !route.access &&
          !(route.permissions && route.permissions.length > 0) &&
          !route.guards.includes(SuperadminGuard),
      )
      .map((route) => route.name);

    expect(unmarked).toEqual([]);
  });

  it('непубличные маршруты требуют аутентификации', () => {
    const withoutAuth = routes
      .filter((route) => route.access?.kind !== 'public' && !route.guards.includes(AuthGuard))
      .map((route) => route.name);

    expect(withoutAuth).toEqual([]);
  });

  it('публичные маршруты не требуют аутентификации', () => {
    const contradictory = routes
      .filter((route) => route.access?.kind === 'public' && route.guards.includes(AuthGuard))
      .map((route) => route.name);

    expect(contradictory).toEqual([]);
  });

  it('у каждой пометки есть объяснение', () => {
    const silent = routes
      .filter((route) => route.access && route.access.reason.trim().length < 10)
      .map((route) => route.name);

    expect(silent).toEqual([]);
  });
});
