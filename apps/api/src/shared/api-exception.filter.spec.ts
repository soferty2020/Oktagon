import { type ArgumentsHost, NotFoundException } from '@nestjs/common';

import { ApiException } from './api-exception';
import { type ApiErrorReport, ApiExceptionFilter } from './api-exception.filter';

/** Фильтр передаёт в мониторинг только 5xx и без тела/query запроса (#252). */
describe('ApiExceptionFilter → мониторинг ошибок', () => {
  const host = (request: Record<string, unknown>) => {
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    return {
      response,
      host: {
        switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
      } as unknown as ArgumentsHost,
    };
  };

  const request = {
    method: 'GET',
    originalUrl: '/api/v1/athletes/1?q=Иванов',
    baseUrl: '',
    route: { path: '/api/v1/athletes/:id' },
    requestId: 'req-1',
    user: { id: 'user-1' },
    headers: { 'user-agent': 'jest' },
    body: { password: 'secret' },
  };

  it('500 уходит в мониторинг с шаблоном маршрута и пользователем', async () => {
    const reports: ApiErrorReport[] = [];
    const filter = new ApiExceptionFilter({
      captureApiError: async (report) => {
        reports.push(report);
      },
    });
    const { host: h, response } = host(request);
    const error = new Error('boom');

    filter.catch(error, h);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(reports).toEqual([
      {
        error,
        method: 'GET',
        routePath: '/api/v1/athletes/:id',
        path: '/api/v1/athletes/1?q=Иванов',
        httpStatus: 500,
        requestId: 'req-1',
        userId: 'user-1',
        userAgent: 'jest',
      },
    ]);
    expect(JSON.stringify(reports)).not.toContain('secret');
  });

  it('4xx не считаются ошибками системы', () => {
    const capture = jest.fn().mockResolvedValue(undefined);
    const filter = new ApiExceptionFilter({ captureApiError: capture });

    filter.catch(new NotFoundException(), host(request).host);
    filter.catch(new ApiException('FORBIDDEN', 'нет'), host(request).host);

    expect(capture).not.toHaveBeenCalled();
  });

  it('сбой мониторинга не ломает ответ; без получателя фильтр работает как раньше', async () => {
    const filter = new ApiExceptionFilter({
      captureApiError: () => Promise.reject(new Error('db down')),
    });
    const { host: h, response } = host({ ...request, route: undefined, user: undefined });

    expect(() => filter.catch(new Error('boom'), h)).not.toThrow();
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INTERNAL_ERROR', requestId: 'req-1' }),
    );
    await new Promise((resolve) => setImmediate(resolve));

    const plain = host(request);
    new ApiExceptionFilter().catch(new Error('boom'), plain.host);
    expect(plain.response.status).toHaveBeenCalledWith(500);
  });
});
