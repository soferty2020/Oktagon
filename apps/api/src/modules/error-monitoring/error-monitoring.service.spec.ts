import type { ConfigService } from '@nestjs/config';

import { Prisma } from '../../../generated/prisma';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import type { RateLimiterService } from '../auth/rate-limiter.service';
import type { MailService } from '../mail/mail.service';
import {
  ALERT_COOLDOWN_MS,
  ErrorMonitoringService,
  EVENTS_PER_GROUP,
} from './error-monitoring.service';

/**
 * Мониторинг ошибок (#252, ADR-0026): группировка, регрессия, лимиты и то, что
 * сбой мониторинга не ломает основной запрос.
 */
describe('ErrorMonitoringService', () => {
  const now = new Date('2026-12-11T15:00:00.000Z');

  const group = (overrides: Record<string, unknown> = {}) => ({
    id: 'group-1',
    fingerprint: 'f',
    source: 'API',
    status: 'OPEN',
    name: 'Error',
    message: 'boom',
    location: 'GET /api/v1/x',
    occurrences: 1,
    firstSeenAt: now,
    lastSeenAt: now,
    lastRelease: null,
    resolvedAt: null,
    resolvedById: null,
    alertedAt: null,
    ...overrides,
  });

  let db: {
    errorGroup: Record<string, jest.Mock>;
    errorEvent: Record<string, jest.Mock>;
    user: { findMany: jest.Mock };
    $executeRaw: jest.Mock;
  };
  let audit: { record: jest.Mock };
  let rateLimiter: { consume: jest.Mock };
  let mail: { enabled: boolean; send: jest.Mock };
  let configValues: Record<string, unknown>;
  let service: ErrorMonitoringService;

  beforeEach(() => {
    db = {
      errorGroup: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve(group(data))),
        update: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(group({ ...data, occurrences: 2 }))),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      errorEvent: {
        create: jest.fn().mockResolvedValue({}),
        count: jest.fn().mockResolvedValue(0),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    const prisma = {
      db,
      transaction: (fn: () => Promise<unknown>) => fn(),
    } as unknown as PrismaService;
    audit = { record: jest.fn().mockResolvedValue({}) };
    rateLimiter = {
      consume: jest.fn().mockResolvedValue({ allowed: true, remaining: 29, retryAfterSeconds: 60 }),
    };
    mail = { enabled: true, send: jest.fn().mockResolvedValue(true) };
    configValues = {
      ERROR_ALERT_EMAILS: ['ops@example.com'],
      PUBLIC_ADMIN_URL: 'https://admin.example.com',
    };
    const config = { get: (key: string) => configValues[key] } as unknown as ConfigService;

    service = new ErrorMonitoringService(
      prisma,
      audit as unknown as AuditService,
      rateLimiter as unknown as RateLimiterService,
      mail as unknown as MailService,
      config as never,
    );
  });

  const event = (overrides: Record<string, unknown> = {}) => ({
    source: 'API' as const,
    name: 'Error',
    message: 'boom',
    stack: null,
    location: 'GET /api/v1/x',
    method: 'GET',
    path: '/api/v1/x',
    httpStatus: 500,
    requestId: 'req-1',
    userId: null,
    release: '1.0.0',
    platform: 'node',
    userAgent: null,
    context: null,
    ...overrides,
  });

  it('новая ошибка создаёт группу, событие и письмо со ссылкой в админку', async () => {
    const result = await service.capture(event(), now);

    expect(result.kind).toBe('new');
    expect(db.errorGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ source: 'API', name: 'Error', lastRelease: '1.0.0' }),
    });
    expect(db.errorEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ groupId: 'group-1', httpStatus: 500, requestId: 'req-1' }),
    });
    expect(db.errorGroup.update).toHaveBeenCalledWith({
      where: { id: 'group-1' },
      data: { alertedAt: now },
    });
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ops@example.com',
        subject: '[OCTAGON] Новая ошибка: Error',
        text: expect.stringContaining('https://admin.example.com/errors/group-1'),
      }),
    );
  });

  it('повтор увеличивает счётчик и не шлёт письмо', async () => {
    db.errorGroup.findUnique.mockResolvedValue(group());

    const result = await service.capture(event({ message: 'boom again' }), now);

    expect(result.kind).toBe('repeat');
    expect(db.errorGroup.update).toHaveBeenCalledWith({
      where: { id: 'group-1' },
      data: expect.objectContaining({ occurrences: { increment: 1 }, message: 'boom again' }),
    });
    expect(db.errorGroup.update.mock.calls[0][0].data.status).toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('решённая ошибка при повторе возвращается в открытые (регрессия)', async () => {
    db.errorGroup.findUnique.mockResolvedValue(group({ status: 'RESOLVED', resolvedAt: now }));

    const result = await service.capture(event(), now);

    expect(result.kind).toBe('regression');
    expect(db.errorGroup.update.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ status: 'OPEN', resolvedAt: null, resolvedById: null }),
    );
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: '[OCTAGON] Ошибка вернулась: Error' }),
    );
  });

  it('игнорируемая ошибка остаётся игнорируемой', async () => {
    db.errorGroup.findUnique.mockResolvedValue(group({ status: 'IGNORED' }));

    const result = await service.capture(event(), now);

    expect(result.kind).toBe('repeat');
    expect(db.errorGroup.update.mock.calls[0][0].data.status).toBeUndefined();
  });

  it('гонка за отпечаток: вторая запись становится повтором', async () => {
    db.errorGroup.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' }),
    );
    db.errorGroup.findUniqueOrThrow.mockResolvedValue(group());

    const result = await service.capture(event(), now);

    expect(result.kind).toBe('repeat');
  });

  it('оповещение не чаще раза в 10 минут на группу и только при настроенной почте', async () => {
    const recent = new Date(now.getTime() - ALERT_COOLDOWN_MS + 1000);
    db.errorGroup.findUnique.mockResolvedValue(group({ status: 'RESOLVED', alertedAt: recent }));
    db.errorGroup.update.mockResolvedValueOnce(group({ status: 'OPEN', alertedAt: recent }));
    await service.capture(event(), now);
    expect(mail.send).not.toHaveBeenCalled();

    mail.enabled = false;
    db.errorGroup.findUnique.mockResolvedValue(null);
    await service.capture(event(), now);
    expect(mail.send).not.toHaveBeenCalled();

    mail.enabled = true;
    configValues.ERROR_ALERT_EMAILS = [];
    await service.capture(event(), now);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('хранит не больше последних событий на группу', async () => {
    db.errorGroup.findUnique.mockResolvedValue(group({ occurrences: EVENTS_PER_GROUP }));
    db.errorGroup.update.mockResolvedValue(group({ occurrences: EVENTS_PER_GROUP + 1 }));

    await service.capture(event(), now);

    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('ошибка API: шаблон маршрута как место, сбой записи не выходит наружу', async () => {
    db.errorGroup.findUnique.mockRejectedValue(new Error('db down'));

    await expect(
      service.captureApiError({
        error: new TypeError('x is undefined'),
        method: 'get',
        routePath: '/api/v1/athletes/:id',
        path: '/api/v1/athletes/1?q=secret',
        httpStatus: 500,
        requestId: 'r',
        userId: 'u',
        userAgent: 'jest',
      }),
    ).resolves.toBeUndefined();

    db.errorGroup.findUnique.mockResolvedValue(null);
    await service.captureApiError({
      error: 'string thrown',
      method: 'post',
      routePath: null,
      path: '/api/v1/x?token=t',
      httpStatus: 500,
      requestId: null,
      userId: null,
      userAgent: null,
    });
    expect(db.errorGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'string',
        message: 'string thrown',
        location: 'POST /api/v1/x',
      }),
    });
    expect(db.errorEvent.create.mock.calls[0][0].data.path).toBe('/api/v1/x');
  });

  it('клиентская ошибка: лимит по IP, путь без query, контекст очищен', async () => {
    await service.captureClientError(
      {
        source: 'ADMIN',
        name: 'TypeError',
        message: 'boom',
        url: 'https://admin.example.com/reset-password?token=secret',
        context: { digest: '42', bad: 1 as unknown as string },
      },
      { ip: '1.2.3.4', userId: 'user-1', userAgent: 'Firefox' },
    );

    expect(rateLimiter.consume).toHaveBeenCalledWith('client-errors:ip:1.2.3.4', 30, 60);
    expect(db.errorGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ source: 'ADMIN', location: '/reset-password' }),
    });
    expect(db.errorEvent.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        userId: 'user-1',
        contextJson: { digest: '42' },
        userAgent: 'Firefox',
      }),
    );

    await service.captureClientError(
      {
        source: 'ADMIN',
        message: 'card',
        url: '/athletes/3f2a1b4c-1111-2222-3333-444455556666/edit',
      },
      { ip: null, userId: null, userAgent: null },
    );
    expect(db.errorGroup.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ location: '/athletes/:id/edit' }),
    });
    expect(db.errorEvent.create.mock.calls[1][0].data.path).toBe(
      '/athletes/3f2a1b4c-1111-2222-3333-444455556666/edit',
    );

    rateLimiter.consume.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
    await expect(
      service.captureClientError(
        { source: 'MOBILE', message: 'x' },
        { ip: '1.2.3.4', userId: null, userAgent: null },
      ),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('список: фильтры, поиск и курсор следующей страницы', async () => {
    db.errorGroup.findMany.mockResolvedValue([
      group({ id: 'a' }),
      group({ id: 'b' }),
      group({ id: 'c' }),
    ]);
    db.errorGroup.count.mockResolvedValue(3);

    const page = await service.list({ status: 'OPEN', source: 'API', q: ' boom ', limit: 2 });

    expect(page.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(page.nextCursor).toBe('b');
    expect(page.total).toBe(3);
    const where = db.errorGroup.findMany.mock.calls[0][0].where;
    expect(where).toEqual(
      expect.objectContaining({ status: 'OPEN', source: 'API', OR: expect.any(Array) }),
    );
    expect(where.OR[0]).toEqual({ message: { contains: 'boom', mode: 'insensitive' } });
  });

  it('сводка за сутки', async () => {
    db.errorGroup.count.mockResolvedValueOnce(5).mockResolvedValueOnce(2);
    db.errorEvent.count.mockResolvedValue(17);

    await expect(service.summary(now)).resolves.toEqual({
      open: 5,
      openLast24h: 2,
      eventsLast24h: 17,
    });
  });

  it('карточка: события с пользователями, неизвестная группа — 404', async () => {
    db.errorGroup.findUnique.mockResolvedValueOnce({
      ...group(),
      events: [
        {
          id: 'e1',
          groupId: 'group-1',
          occurredAt: now,
          message: 'boom',
          stack: 'Error: boom',
          method: 'GET',
          path: '/x',
          httpStatus: 500,
          requestId: 'r',
          userId: 'u1',
          release: null,
          platform: null,
          userAgent: null,
          contextJson: null,
        },
      ],
    });
    db.user.findMany.mockResolvedValue([
      { id: 'u1', email: 'a@b.c', firstName: 'А', lastName: 'Б' },
    ]);

    const details = await service.get('group-1');
    expect(details.events[0]?.user?.email).toBe('a@b.c');
    expect(details.firstSeenAt).toBe(now.toISOString());

    db.errorGroup.findUnique.mockResolvedValueOnce(null);
    await expect(service.get('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('смена статуса пишется в аудит; повторное открытие снимает «кто решил»', async () => {
    db.errorGroup.findUnique.mockResolvedValue(group());
    db.errorGroup.update.mockImplementation(({ data }) => Promise.resolve(group(data)));

    const resolved = await service.updateStatus('group-1', 'RESOLVED', 'admin-1');
    expect(resolved.status).toBe('RESOLVED');
    expect(db.errorGroup.update.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        status: 'RESOLVED',
        resolvedById: 'admin-1',
        resolvedAt: expect.any(Date),
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'error_group.status_changed',
        entityType: 'ErrorGroup',
        entityId: 'group-1',
        before: { status: 'OPEN' },
        after: { status: 'RESOLVED' },
      }),
    );

    await service.updateStatus('group-1', 'OPEN', 'admin-1');
    expect(db.errorGroup.update.mock.calls[1][0].data).toEqual({
      status: 'OPEN',
      resolvedAt: null,
      resolvedById: null,
    });

    db.errorGroup.findUnique.mockResolvedValue(null);
    await expect(service.updateStatus('x', 'IGNORED', 'admin-1')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
