import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

import { AccessTokenVerifier } from './access-token.verifier';
import { PermissionResolver } from './permissions.guard';

/**
 * Аутентифицированный пользователь запроса.
 *
 * `role` приходит из access-токена, но решения о доступе принимаются по
 * эффективным правам из IdentityService (ADR-0006): токен используется только
 * для идентификации.
 */
export interface AuthenticatedUser {
  id: string;
  email?: string;
  role?: string;
}

type RequestWithUser = Request & { user?: AuthenticatedUser };

/** Проверяет access-токен из заголовка `Authorization: Bearer <token>`. */
@Injectable()
export class AuthGuard implements CanActivate {
  private resolver?: PermissionResolver;

  constructor(
    private readonly verifier: AccessTokenVerifier,
    private readonly moduleRef: ModuleRef,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const header = request.headers.authorization;

    if (!header?.toLowerCase().startsWith('bearer ')) {
      throw new UnauthorizedException('Требуется access-токен');
    }

    const token = header.slice('bearer '.length).trim();
    const payload = await this.verifier.verify(token);
    if (!payload) {
      throw new UnauthorizedException('Access-токен недействителен или истек');
    }

    // Статус и роль — из базы, а не из токена (#174). Access-токен живёт до 15
    // минут: без этой проверки заблокированный пользователь продолжал работать
    // на маршрутах без `@RequirePermissions` (чаты, новости, `me/*`), пока
    // токен не истечёт. `getRole` бросает USER_BLOCKED для заблокированного.
    const role = await this.permissionResolver().getRole(payload.sub);

    request.user = { id: payload.sub, email: payload.email, role };
    return true;
  }

  /**
   * Источник прав живёт в IdentityModule, а AuthGuard — в глобальном
   * TokenModule: прямая зависимость дала бы цикл модулей, поэтому резолвер
   * берётся из контейнера при первом запросе.
   */
  private permissionResolver(): PermissionResolver {
    this.resolver ??= this.moduleRef.get(PermissionResolver, { strict: false });
    return this.resolver;
  }
}

/** Достает аутентифицированного пользователя из запроса. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new UnauthorizedException('Пользователь не аутентифицирован');
    }
    return request.user;
  },
);
