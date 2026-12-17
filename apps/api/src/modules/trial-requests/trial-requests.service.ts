import { Injectable, Logger } from '@nestjs/common';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  isFinalTrialStatus,
  type CreateTrialRequestInput,
  type TrialRequestStatus,
  type TrialRequestView,
} from '@octagon/contracts';

import { ApiException } from '../../shared/api-exception';
import { AuditService } from '../audit/audit.service';
import { RateLimiterService } from '../auth/rate-limiter.service';
import { TrialRequestsRepository, toTrialRequestView } from './trial-requests.repository';

/**
 * Редакция согласия на обработку ПДн (#56, SEC-15).
 *
 * Меняем при изменении текста: старые заявки остаются привязаны к той версии,
 * под которой их собирали.
 */
export const CONSENT_VERSION = '2026-11';

/**
 * Заявки на пробную тренировку (ADR-0021).
 *
 * Публичная форма — единственный пишущий эндпоинт без токена, поэтому здесь
 * honeypot и лимит по IP, а не в контроллере: правило относится к бизнес-смыслу
 * («заявка от человека»), а не к разбору HTTP.
 */
@Injectable()
export class TrialRequestsService {
  private readonly logger = new Logger(TrialRequestsService.name);

  /** Лимит на IP: 5 заявок в час. Больше — уже не человек, а скрипт. */
  private static readonly RATE_MAX = 5;
  private static readonly RATE_WINDOW_SECONDS = 3600;

  constructor(
    private readonly repository: TrialRequestsRepository,
    private readonly rateLimiter: RateLimiterService,
    private readonly audit: AuditService,
  ) {}

  async list(status?: TrialRequestStatus): Promise<TrialRequestView[]> {
    return (await this.repository.list(status)).map(toTrialRequestView);
  }

  /**
   * Публичная заявка.
   *
   * Если honeypot заполнен, возвращаем «успех» и ничего не создаём: бот не должен
   * понять, что его отсеяли, иначе начнёт перебирать поля.
   */
  async submit(
    input: CreateTrialRequestInput,
    ip: string | null,
  ): Promise<TrialRequestView | null> {
    if (input.website && input.website.trim().length > 0) {
      this.logger.warn(`Заявка отклонена honeypot (ip ${ip ?? 'unknown'})`);
      return null;
    }

    if (ip) {
      const limit = await this.rateLimiter.consume(
        `trial:ip:${ip}`,
        TrialRequestsService.RATE_MAX,
        TrialRequestsService.RATE_WINDOW_SECONDS,
      );

      if (!limit.allowed) {
        throw new ApiException(
          'RATE_LIMITED' satisfies ApiErrorCode,
          'Слишком много заявок. Попробуйте через час или позвоните в клуб',
        );
      }
    }

    // Согласие — не формальность: без него обрабатывать данные ребёнка нечем
    // (#56, SEC-15). DTO уже требует consent=true, здесь страховка на случай
    // вызова сервиса в обход контроллера.
    if (input.consent !== true) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Нужно согласие на обработку персональных данных',
      );
    }

    const record = await this.repository.create({
      name: input.name.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim() || null,
      childName: input.childName?.trim() || null,
      childAge: input.childAge ?? null,
      comment: input.comment?.trim() || null,
      source: input.source?.trim() || null,
      // Версия фиксируется вместе с датой: если текст согласия изменится,
      // будет видно, под какой редакцией собирали данные.
      consentAcceptedAt: new Date(),
      consentVersion: CONSENT_VERSION,
    });

    this.logger.log(`Заявка ${record.id}: создана`);

    // Журнал (#277): в записи нет имени и телефона — они есть в самой заявке,
    // а журнал не должен размножать персональные данные. Сбой аудита не
    // отменяет уже принятую заявку.
    await this.audit.recordSafely({
      action: AuditAction.TRIAL_REQUEST_CREATED,
      entityType: AuditEntityType.TRIAL_REQUEST,
      entityId: record.id,
      after: { status: record.status, source: record.source },
    });

    return toTrialRequestView(record);
  }

  /** Смена статуса: из финального не возвращаемся — иначе врёт конверсия. */
  async updateStatus(
    callerId: string,
    id: string,
    status: TrialRequestStatus,
  ): Promise<TrialRequestView> {
    const existing = await this.repository.findById(id);
    if (!existing) {
      throw ApiException.notFound('Заявка не найдена');
    }

    if (isFinalTrialStatus(existing.status) && existing.status !== status) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        `Заявка уже в финальном статусе «${existing.status}» и не возвращается в работу`,
      );
    }

    const record = await this.repository.updateStatus(id, status, callerId);

    if (existing.status !== record.status) {
      await this.audit.recordSafely({
        action: AuditAction.TRIAL_REQUEST_STATUS_CHANGED,
        entityType: AuditEntityType.TRIAL_REQUEST,
        entityId: id,
        actorUserId: callerId,
        before: { status: existing.status },
        after: { status: record.status },
      });
    }

    return toTrialRequestView(record);
  }
}
