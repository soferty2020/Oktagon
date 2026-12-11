import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import type { ApiErrorBody, ApiErrorCode } from '@octagon/contracts';

import { ApiException } from './api-exception';

/** Ошибка API для мониторинга (#252, ADR-0026). */
export interface ApiErrorReport {
  error: unknown;
  method: string;
  routePath: string | null;
  path: string;
  httpStatus: number;
  requestId: string | null;
  userId: string | null;
  userAgent: string | null;
}

/**
 * Куда фильтр сообщает о 5xx. Интерфейс, а не сервис: фильтр создаётся в
 * `main.ts` и тестах вне DI, и без получателя он работает как раньше.
 */
export interface ApiErrorReporter {
  captureApiError(report: ApiErrorReport): Promise<void>;
}

/**
 * Приводит все ошибки к единому формату { code, message, details } (docs/09-api.md)
 * и сохраняет различие 401/403 (docs/23-api-contract-plan.md).
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(private readonly reporter?: ApiErrorReporter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = (request as Request & { requestId?: string }).requestId;

    const { status, body } = this.toResponse(exception);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.originalUrl} -> ${status} ${body.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
      this.report(exception, request, status, requestId);
    } else {
      this.logger.debug(`${request.method} ${request.originalUrl} -> ${status} ${body.code}`);
    }

    response.status(status).json({ ...body, ...(requestId ? { requestId } : {}) });
  }

  /**
   * 5xx уходят в мониторинг. Запись не ждётся и не бросает: ответ клиенту не
   * должен зависеть от того, удалось ли сохранить ошибку. Тело и query запроса
   * не передаются — в них бывают ПДн и токены.
   */
  private report(exception: unknown, request: Request, status: number, requestId?: string): void {
    if (!this.reporter) {
      return;
    }
    const route = (request as Request & { route?: { path?: unknown } }).route;
    const user = (request as Request & { user?: { id?: string } }).user;
    const routePath =
      typeof route?.path === 'string' ? `${request.baseUrl ?? ''}${route.path}` : null;

    this.reporter
      .captureApiError({
        error: exception,
        method: request.method,
        routePath,
        path: request.originalUrl ?? request.url,
        httpStatus: status,
        requestId: requestId ?? null,
        userId: user?.id ?? null,
        userAgent: request.headers?.['user-agent'] ?? null,
      })
      .catch((error: unknown) => {
        this.logger.error('Не удалось передать ошибку в мониторинг', String(error));
      });
  }

  private toResponse(exception: unknown): { status: number; body: ApiErrorBody } {
    if (exception instanceof ApiException) {
      return {
        status: exception.status,
        body: { code: exception.code, message: exception.message, details: exception.details },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      const message =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: string | string[] }).message ?? exception.message);
      return {
        status,
        body: {
          code: this.codeForStatus(status),
          message: Array.isArray(message) ? message.join('; ') : message,
          details:
            typeof payload === 'object' && payload !== null
              ? ((payload as { details?: Record<string, unknown> }).details ?? {})
              : {},
        },
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
    };
  }

  private codeForStatus(status: number): ApiErrorCode {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'VALIDATION_FAILED';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHENTICATED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'RATE_LIMITED';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'SERVICE_UNAVAILABLE';
      default:
        return 'INTERNAL_ERROR';
    }
  }
}
