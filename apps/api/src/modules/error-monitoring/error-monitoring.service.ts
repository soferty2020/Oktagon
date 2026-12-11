import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '@octagon/config';
import {
  AuditAction,
  AuditEntityType,
  ERROR_REPORT_LIMITS,
  ErrorGroupStatus,
  type ClientErrorReportInput,
  type ErrorEventView,
  type ErrorGroupDetails,
  type ErrorGroupPage,
  type ErrorGroupView,
  type ErrorSource,
  type ErrorSummary,
} from '@octagon/contracts';

import { Prisma, type ErrorEvent, type ErrorGroup } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { RateLimiterService } from '../auth/rate-limiter.service';
import { MailService } from '../mail/mail.service';
import {
  fingerprint,
  normalizePath,
  routeLocation,
  sanitizeContext,
  sanitizePath,
  truncate,
} from './error-fingerprint';

/** Сколько последних событий хранится на группу: остальные удаляются. */
export const EVENTS_PER_GROUP = 50;

/** Оповещение по одной группе — не чаще раза в 10 минут. */
export const ALERT_COOLDOWN_MS = 10 * 60 * 1000;

/** Лимит приёма клиентских ошибок: 30 отчётов в минуту с одного IP. */
export const CLIENT_RATE_MAX = 30;
export const CLIENT_RATE_WINDOW_SECONDS = 60;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** Ошибка API, пойманная `ApiExceptionFilter`. */
export interface ApiErrorCapture {
  error: unknown;
  method: string;
  /** Шаблон маршрута Express (`/api/v1/athletes/:id`), если роутинг успел. */
  routePath: string | null;
  /** Фактический путь запроса; query отбрасывается. */
  path: string;
  httpStatus: number;
  requestId: string | null;
  userId: string | null;
  userAgent: string | null;
}

/** Нормализованное событие перед записью. */
interface CaptureEvent {
  source: ErrorSource;
  name: string;
  message: string;
  stack: string | null;
  location: string | null;
  method: string | null;
  path: string | null;
  httpStatus: number | null;
  requestId: string | null;
  userId: string | null;
  release: string | null;
  platform: string | null;
  userAgent: string | null;
  context: Record<string, string> | null;
}

export interface ErrorGroupListQuery {
  status?: ErrorGroupStatus;
  source?: ErrorSource;
  q?: string;
  limit?: number;
  cursor?: string;
}

/**
 * Мониторинг ошибок (#252, ADR-0026).
 *
 * Пишет ошибки API и клиентов в свою БД, группирует по отпечатку и отдаёт их
 * разделу «Ошибки» админки. Запись ошибки никогда не бросает исключение наружу:
 * сбой мониторинга не должен превращать один 500 в другой.
 */
@Injectable()
export class ErrorMonitoringService {
  private readonly logger = new Logger(ErrorMonitoringService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rateLimiter: RateLimiterService,
    private readonly mail: MailService,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  /** Ошибка API (5xx). Вызывается из фильтра исключений; не бросает. */
  async captureApiError(capture: ApiErrorCapture): Promise<void> {
    const error = capture.error;
    const name = error instanceof Error ? error.name || 'Error' : typeof error;
    const message = error instanceof Error ? error.message : safeString(error);
    const path = sanitizePath(capture.path);

    await this.captureSafely({
      source: 'API',
      name: truncate(name, ERROR_REPORT_LIMITS.name) ?? 'Error',
      message: truncate(message, ERROR_REPORT_LIMITS.message) ?? '(без сообщения)',
      stack: truncate(
        error instanceof Error ? (error.stack ?? null) : null,
        ERROR_REPORT_LIMITS.stack,
      ),
      location: routeLocation(capture.method, capture.routePath, path),
      method: capture.method.toUpperCase().slice(0, 10),
      path,
      httpStatus: capture.httpStatus,
      requestId: truncate(capture.requestId, 100),
      userId: capture.userId,
      release: truncate(
        process.env.APP_VERSION ?? process.env.npm_package_version ?? null,
        ERROR_REPORT_LIMITS.release,
      ),
      platform: 'node',
      userAgent: truncate(capture.userAgent, ERROR_REPORT_LIMITS.userAgent),
      context: null,
    });
  }

  /**
   * Отчёт клиента (`POST /client-errors`).
   *
   * Лимит по IP — до записи: эндпоинт открыт без входа, и без лимита его можно
   * было бы использовать, чтобы забить таблицу мусором.
   */
  async captureClientError(
    input: ClientErrorReportInput,
    meta: { ip: string | null; userId: string | null; userAgent: string | null },
  ): Promise<void> {
    if (meta.ip) {
      const limit = await this.rateLimiter.consume(
        `client-errors:ip:${meta.ip}`,
        CLIENT_RATE_MAX,
        CLIENT_RATE_WINDOW_SECONDS,
      );
      if (!limit.allowed) {
        throw new ApiException('RATE_LIMITED', 'Слишком много отчётов об ошибках, повторите позже');
      }
    }

    const path = sanitizePath(input.url, ERROR_REPORT_LIMITS.url);
    await this.captureSafely({
      source: input.source,
      name: truncate(input.name, ERROR_REPORT_LIMITS.name) ?? 'Error',
      message: truncate(input.message, ERROR_REPORT_LIMITS.message) ?? '(без сообщения)',
      stack: truncate(input.stack, ERROR_REPORT_LIMITS.stack),
      // Место клиентской ошибки — страница или экран: одна и та же ошибка на
      // разных экранах обычно означает разные причины. Id в пути заменяются,
      // иначе каждая карточка спортсмена давала бы свою группу.
      location: path ? normalizePath(path) : null,
      method: null,
      path,
      httpStatus: null,
      requestId: null,
      userId: meta.userId,
      release: truncate(input.release, ERROR_REPORT_LIMITS.release),
      platform: truncate(input.platform, ERROR_REPORT_LIMITS.platform),
      userAgent: truncate(meta.userAgent, ERROR_REPORT_LIMITS.userAgent),
      context: sanitizeContext(
        input.context,
        ERROR_REPORT_LIMITS.contextKeys,
        ERROR_REPORT_LIMITS.contextValue,
      ),
    });
  }

  private async captureSafely(event: CaptureEvent): Promise<void> {
    try {
      await this.capture(event);
    } catch (error) {
      // Только лог: мониторинг не должен ломать основной ответ.
      this.logger.error(
        `Не удалось записать ошибку ${event.source} ${event.name}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** Запись события: группа (новая, повтор или регрессия), событие, чистка, оповещение. */
  async capture(
    event: CaptureEvent,
    now = new Date(),
  ): Promise<{ group: ErrorGroup; kind: 'new' | 'repeat' | 'regression' }> {
    const print = fingerprint(event);
    const { group, kind } = await this.upsertGroup(print, event, now);

    await this.prisma.db.errorEvent.create({
      data: {
        groupId: group.id,
        occurredAt: now,
        message: event.message,
        stack: event.stack,
        method: event.method,
        path: event.path,
        httpStatus: event.httpStatus,
        requestId: event.requestId,
        userId: event.userId,
        release: event.release,
        platform: event.platform,
        userAgent: event.userAgent,
        contextJson: event.context ?? Prisma.DbNull,
      },
    });

    if (group.occurrences > EVENTS_PER_GROUP) {
      await this.prune(group.id);
    }

    if (kind !== 'repeat') {
      await this.alert(group, kind, now);
    }

    return { group, kind };
  }

  private async upsertGroup(
    print: string,
    event: CaptureEvent,
    now: Date,
  ): Promise<{ group: ErrorGroup; kind: 'new' | 'repeat' | 'regression' }> {
    const existing = await this.prisma.db.errorGroup.findUnique({ where: { fingerprint: print } });

    if (!existing) {
      try {
        const group = await this.prisma.db.errorGroup.create({
          data: {
            fingerprint: print,
            source: event.source,
            name: event.name,
            message: event.message,
            location: truncate(event.location, 500),
            firstSeenAt: now,
            lastSeenAt: now,
            lastRelease: event.release,
          },
        });
        return { group, kind: 'new' };
      } catch (error) {
        // Две одинаковые ошибки одновременно: вторая проиграла гонку за
        // уникальный отпечаток — считаем её повтором.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
      }
    }

    const current =
      existing ??
      (await this.prisma.db.errorGroup.findUniqueOrThrow({ where: { fingerprint: print } }));
    const regression = current.status === ErrorGroupStatus.RESOLVED;

    const group = await this.prisma.db.errorGroup.update({
      where: { id: current.id },
      data: {
        occurrences: { increment: 1 },
        lastSeenAt: now,
        // Последнее сообщение полезнее первого: в нём актуальные подробности.
        message: event.message,
        ...(event.release ? { lastRelease: event.release } : {}),
        ...(regression
          ? { status: ErrorGroupStatus.OPEN, resolvedAt: null, resolvedById: null }
          : {}),
      },
    });

    return { group, kind: regression ? 'regression' : 'repeat' };
  }

  /** Оставляет последние `EVENTS_PER_GROUP` событий группы. */
  private async prune(groupId: string): Promise<void> {
    await this.prisma.db.$executeRaw`
      DELETE FROM error_events
      WHERE group_id = ${groupId}::uuid
        AND id NOT IN (
          SELECT id FROM error_events
          WHERE group_id = ${groupId}::uuid
          ORDER BY occurred_at DESC
          LIMIT ${EVENTS_PER_GROUP}
        )`;
  }

  /**
   * Письмо о новой ошибке или регрессии.
   *
   * Не чаще раза в `ALERT_COOLDOWN_MS` на группу: ошибка, которая то решается, то
   * возвращается, не должна заваливать почту. Без SMTP или адресатов — ничего.
   */
  private async alert(group: ErrorGroup, kind: 'new' | 'regression', now: Date): Promise<void> {
    const recipients = this.config.get('ERROR_ALERT_EMAILS', { infer: true }) ?? [];
    if (recipients.length === 0 || !this.mail.enabled) {
      return;
    }
    if (group.alertedAt && now.getTime() - group.alertedAt.getTime() < ALERT_COOLDOWN_MS) {
      return;
    }

    await this.prisma.db.errorGroup.update({ where: { id: group.id }, data: { alertedAt: now } });

    const adminUrl = this.config.get('PUBLIC_ADMIN_URL', { infer: true });
    const link = adminUrl ? `${adminUrl}/errors/${group.id}` : `/errors/${group.id}`;
    const title = kind === 'new' ? 'Новая ошибка' : 'Ошибка вернулась';
    const text = [
      `${title} (${group.source}): ${group.name}`,
      group.message,
      group.location ? `Где: ${group.location}` : null,
      `Повторов: ${group.occurrences}`,
      '',
      `Разобрать: ${link}`,
    ]
      .filter((line) => line !== null)
      .join('\n');

    for (const to of recipients) {
      // Отправка не ждётся: SMTP может отвечать секундами, а ответ на запрос,
      // в котором случилась ошибка, и так уже задержан.
      void this.mail.send({ to, subject: `[OCTAGON] ${title}: ${group.name}`.slice(0, 200), text });
    }
  }

  async list(query: ErrorGroupListQuery): Promise<ErrorGroupPage> {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const search = query.q?.trim();
    const where: Prisma.ErrorGroupWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(search
        ? {
            OR: [
              { message: { contains: search, mode: 'insensitive' } },
              { name: { contains: search, mode: 'insensitive' } },
              { location: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.db.errorGroup.findMany({
        where,
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      }),
      this.prisma.db.errorGroup.count({ where }),
    ]);

    const items = rows.slice(0, limit);
    return {
      items: items.map(toGroupView),
      nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null,
      total,
    };
  }

  async summary(now = new Date()): Promise<ErrorSummary> {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [open, openLast24h, eventsLast24h] = await Promise.all([
      this.prisma.db.errorGroup.count({ where: { status: ErrorGroupStatus.OPEN } }),
      this.prisma.db.errorGroup.count({
        where: { status: ErrorGroupStatus.OPEN, lastSeenAt: { gte: since } },
      }),
      this.prisma.db.errorEvent.count({ where: { occurredAt: { gte: since } } }),
    ]);
    return { open, openLast24h, eventsLast24h };
  }

  async get(id: string): Promise<ErrorGroupDetails> {
    const group = await this.prisma.db.errorGroup.findUnique({
      where: { id },
      include: { events: { orderBy: { occurredAt: 'desc' }, take: EVENTS_PER_GROUP } },
    });
    if (!group) {
      throw new ApiException('NOT_FOUND', 'Ошибка не найдена');
    }

    const userIds = [
      ...new Set(group.events.map((event) => event.userId).filter((id) => id !== null)),
    ];
    const users = userIds.length
      ? await this.prisma.db.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, email: true, firstName: true, lastName: true },
        })
      : [];
    const byId = new Map(users.map((user) => [user.id, user]));

    return {
      ...toGroupView(group),
      events: group.events.map((event) => toEventView(event, byId)),
    };
  }

  /** Смена статуса администратором; пишется в аудит. */
  async updateStatus(
    id: string,
    status: ErrorGroupStatus,
    actorUserId: string,
  ): Promise<ErrorGroupView> {
    return this.prisma.transaction(async () => {
      const before = await this.prisma.db.errorGroup.findUnique({ where: { id } });
      if (!before) {
        throw new ApiException('NOT_FOUND', 'Ошибка не найдена');
      }

      const resolved = status === ErrorGroupStatus.RESOLVED;
      const after = await this.prisma.db.errorGroup.update({
        where: { id },
        data: {
          status,
          resolvedAt: resolved ? new Date() : null,
          resolvedById: status === ErrorGroupStatus.OPEN ? null : actorUserId,
        },
      });

      // Внутри transaction() аудит попадает в ту же транзакцию сам (#170).
      await this.audit.record({
        action: AuditAction.ERROR_GROUP_STATUS_CHANGED,
        entityType: AuditEntityType.ERROR_GROUP,
        entityId: id,
        actorUserId,
        before: { status: before.status },
        after: { status: after.status },
      });

      return toGroupView(after);
    });
  }
}

function safeString(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function toGroupView(group: ErrorGroup): ErrorGroupView {
  return {
    id: group.id,
    source: group.source,
    status: group.status,
    name: group.name,
    message: group.message,
    location: group.location,
    occurrences: group.occurrences,
    firstSeenAt: group.firstSeenAt.toISOString(),
    lastSeenAt: group.lastSeenAt.toISOString(),
    lastRelease: group.lastRelease,
    resolvedAt: group.resolvedAt?.toISOString() ?? null,
  };
}

function toEventView(
  event: ErrorEvent,
  users: Map<string, { id: string; email: string; firstName: string; lastName: string }>,
): ErrorEventView {
  return {
    id: event.id,
    occurredAt: event.occurredAt.toISOString(),
    message: event.message,
    stack: event.stack,
    method: event.method,
    path: event.path,
    httpStatus: event.httpStatus,
    requestId: event.requestId,
    release: event.release,
    platform: event.platform,
    userAgent: event.userAgent,
    user: event.userId ? (users.get(event.userId) ?? null) : null,
    context: (event.contextJson as Record<string, string> | null) ?? null,
  };
}
