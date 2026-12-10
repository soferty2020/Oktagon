import { Injectable, Logger } from '@nestjs/common';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  PaymentKind,
  type MembershipPeriodView,
  type RecordPaymentInput,
  type RefundPaymentInput,
  type UpdatePaymentInput,
} from '@octagon/contracts';

import { PaymentMethod as PrismaPaymentMethod } from '../../../generated/prisma';
import { ApiException } from '../../shared/api-exception';
import { addMoney, compareMoney, sumMoney } from '../../shared/money';
import { AuditService } from '../audit/audit.service';
import { ResourceScopeService } from '../identity/resource-scope.service';
import { FinanceRepository } from './finance.repository';
import { toPeriodView } from './finance.helpers';
import { FinancePeriodsService } from './finance-periods.service';

/**
 * Движения средств: оплаты и возвраты (BR-002, ADR-0010).
 *
 * Каждая операция идёт в транзакции под блокировкой периода вместе с
 * пересчётом итогов и аудитом (#170).
 */
@Injectable()
export class FinancePaymentsService {
  private readonly logger = new Logger(FinancePaymentsService.name);

  constructor(
    private readonly finance: FinanceRepository,
    private readonly scope: ResourceScopeService,
    private readonly audit: AuditService,
    private readonly periods: FinancePeriodsService,
  ) {}

  // --- Оплаты --------------------------------------------------------------

  /**
   * Вносит оплату.
   *
   * Сумма произвольная (BR-002): для спортсмена, пришедшего в середине месяца,
   * она может быть любой. При наличии ключа идемпотентности повторная отправка
   * возвращает уже созданную оплату, а не создает вторую.
   */
  async recordPayment(
    callerUserId: string,
    periodId: string,
    input: RecordPaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const period = await this.periods.lockPeriod(periodId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      if (!(input.amount > 0)) {
        throw new ApiException(
          'PAYMENT_AMOUNT_INVALID' satisfies ApiErrorCode,
          'Сумма оплаты должна быть больше нуля',
        );
      }

      if (input.idempotencyKey) {
        const existing = await this.finance.findPaymentByIdempotencyKey(input.idempotencyKey);
        if (existing) {
          // Повторная отправка: возвращаем текущее состояние периода.
          return toPeriodView(await this.periods.recalculate(period));
        }
      }

      const payment = await this.finance.createPayment({
        periodId,
        athleteId: period.athleteId,
        amount: input.amount,
        method: (input.method ?? 'CASH') as PrismaPaymentMethod,
        paidAt: input.paidAt ? new Date(input.paidAt) : new Date(),
        comment: input.comment ?? null,
        createdById: callerUserId,
        idempotencyKey: input.idempotencyKey ?? null,
      });

      const recalculated = await this.periods.recalculate(period);

      await this.audit.record({
        action: AuditAction.PAYMENT_RECORDED,
        entityType: AuditEntityType.PAYMENT_TRANSACTION,
        entityId: payment.id,
        after: {
          periodId,
          athleteId: period.athleteId,
          amount: payment.amount,
          method: payment.method,
        },
      });

      this.logger.log(
        `Оплата ${payment.amount} по периоду ${periodId} (${period.year}-${period.month})`,
      );

      return toPeriodView(recalculated);
    });
  }

  async updatePayment(
    callerUserId: string,
    paymentId: string,
    input: UpdatePaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const { payment, period } = await this.periods.lockPeriodOfPayment(paymentId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      // Возврат правится не «изменением оплаты», а отменой и повторным
      // оформлением: иначе можно было бы тихо изменить возврат, не привязанный к
      // поступлению, и лимит по периоду остался бы соблюден только на бумаге.
      if (payment.kind === PaymentKind.REFUND) {
        throw new ApiException(
          'REFUND_PAYMENT_MISMATCH' satisfies ApiErrorCode,
          'Возврат нельзя изменить: отмените его и оформите заново',
          { refundId: paymentId },
        );
      }

      if (input.amount !== undefined && !(input.amount > 0)) {
        throw new ApiException(
          'PAYMENT_AMOUNT_INVALID' satisfies ApiErrorCode,
          'Сумма оплаты должна быть больше нуля',
        );
      }

      await this.finance.updatePayment(paymentId, {
        amount: input.amount,
        method: input.method as PrismaPaymentMethod | undefined,
        paidAt: input.paidAt ? new Date(input.paidAt) : undefined,
        comment: input.comment,
      });

      const recalculated = await this.periods.recalculate(period);

      await this.audit.record({
        action: AuditAction.PAYMENT_UPDATED,
        entityType: AuditEntityType.PAYMENT_TRANSACTION,
        entityId: paymentId,
        before: { amount: payment.amount, method: payment.method },
        after: { amount: input.amount ?? payment.amount },
      });

      return toPeriodView(recalculated);
    });
  }

  /**
   * Отменяет оплату.
   *
   * Запись удаляется, а период пересчитывается: ошибка ввода не должна
   * оставаться в истории как факт поступления денег.
   */
  async voidPayment(callerUserId: string, paymentId: string): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const { payment, period } = await this.periods.lockPeriodOfPayment(paymentId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      // ADR-0010: поступление с возвратами удалять нельзя — возврат потерял бы
      // основание, и в истории осталась бы операция без источника.
      const refunds = await this.finance.countRefundsByPayment(paymentId);
      if (refunds > 0) {
        throw new ApiException(
          'PAYMENT_HAS_REFUNDS' satisfies ApiErrorCode,
          'По оплате есть возвраты: сначала отмените их, потом удаляйте оплату',
          { refunds },
        );
      }

      await this.finance.deletePayment(paymentId);
      const recalculated = await this.periods.recalculate(period);

      await this.audit.record({
        action: AuditAction.PAYMENT_VOIDED,
        entityType: AuditEntityType.PAYMENT_TRANSACTION,
        entityId: paymentId,
        before: { amount: payment.amount, periodId: period.id },
      });

      return toPeriodView(recalculated);
    });
  }

  // --- Возвраты (ADR-0010) --------------------------------------------------

  /**
   * Оформляет возврат денег по периоду.
   *
   * Возврат не удаляет поступление: он фиксирует, что деньги были получены и
   * возвращены. Зачтенная сумма периода уменьшается, статус пересчитывается.
   *
   * Проверки:
   * - сумма положительна;
   * - при привязке к поступлению оно принадлежит тому же периоду;
   * - возвратов по поступлению не больше его суммы;
   * - возвратов по периоду не больше поступлений периода. Вернуть больше, чем
   *   получено, — не возврат, а ошибка ввода.
   */
  async refundPayment(
    callerUserId: string,
    periodId: string,
    input: RefundPaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const period = await this.periods.lockPeriod(periodId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      if (!(input.amount > 0)) {
        throw new ApiException(
          'PAYMENT_AMOUNT_INVALID' satisfies ApiErrorCode,
          'Сумма возврата должна быть больше нуля',
        );
      }

      // Идемпотентность проверяется раньше лимитов: при повторной отправке той же
      // формы возврат уже учтен в сумме периода, и проверка лимита отклонила бы
      // повторное нажатие как «возврат больше, чем поступило». Клиент вместо
      // текущего состояния периода получил бы ошибку.
      if (input.idempotencyKey) {
        const existing = await this.finance.findPaymentByIdempotencyKey(input.idempotencyKey);
        if (existing) {
          return toPeriodView(await this.periods.recalculate(period));
        }
      }

      // --- Привязка к поступлению --------------------------------------------
      let refundedPaymentId: string | null = null;
      if (input.paymentId) {
        const source = await this.finance.findPayment(input.paymentId);
        if (!source) {
          throw new ApiException('PAYMENT_NOT_FOUND' satisfies ApiErrorCode, 'Оплата не найдена');
        }
        if (source.periodId !== periodId) {
          throw new ApiException(
            'REFUND_PAYMENT_MISMATCH' satisfies ApiErrorCode,
            'Возврат относится к оплате другого расчетного периода',
            { paymentId: source.id, periodId: source.periodId },
          );
        }
        if (source.kind === PaymentKind.REFUND) {
          // Возврат возврата: почти всегда это выбор не той строки в интерфейсе.
          throw new ApiException(
            'REFUND_PAYMENT_MISMATCH' satisfies ApiErrorCode,
            'Возврат нельзя привязать к другой операции возврата',
            { paymentId: source.id },
          );
        }

        // Сравнение в целых копейках (#172): 0.10 + 0.20 должно быть ровно 0.30.
        const alreadyRefunded = sumMoney(
          (await this.finance.findRefundsByPayment(source.id)).map((refund) => refund.amount),
        );
        if (compareMoney(addMoney(alreadyRefunded, input.amount), source.amount) > 0) {
          throw new ApiException(
            'REFUND_EXCEEDS_PAYMENT' satisfies ApiErrorCode,
            'По этой оплате возвращено больше, чем получено',
            { paymentAmount: source.amount, refunded: alreadyRefunded, requested: input.amount },
          );
        }

        refundedPaymentId = source.id;
      }

      // --- Лимит по периоду --------------------------------------------------
      const [paidTotal, refundedTotal] = await Promise.all([
        this.finance.sumPayments(periodId),
        this.finance.sumRefunds(periodId),
      ]);

      if (compareMoney(addMoney(refundedTotal, input.amount), paidTotal) > 0) {
        throw new ApiException(
          'REFUND_EXCEEDS_PAYMENT' satisfies ApiErrorCode,
          'Возврат больше, чем поступило по этому периоду',
          { paid: paidTotal, refunded: refundedTotal, requested: input.amount },
        );
      }

      const refund = await this.finance.createRefund({
        periodId,
        athleteId: period.athleteId,
        amount: input.amount,
        method: (input.method ?? 'CASH') as PrismaPaymentMethod,
        refundedAt: input.refundedAt ? new Date(input.refundedAt) : new Date(),
        // Причина возврата — тот же по смыслу текст, что комментарий у оплаты.
        comment: input.reason ?? null,
        refundedPaymentId,
        createdById: callerUserId,
        idempotencyKey: input.idempotencyKey ?? null,
      });

      const recalculated = await this.periods.recalculate(period);

      await this.audit.record({
        action: AuditAction.PAYMENT_REFUNDED,
        entityType: AuditEntityType.PAYMENT_TRANSACTION,
        entityId: refund.id,
        after: {
          periodId,
          athleteId: period.athleteId,
          amount: refund.amount,
          refundedPaymentId,
          reason: input.reason ?? null,
        },
      });

      this.logger.log(
        `Возврат ${refund.amount} по периоду ${periodId} (${period.year}-${period.month})`,
      );

      return toPeriodView(recalculated);
    });
  }

  /**
   * Отменяет ошибочно оформленный возврат.
   *
   * Запись возврата удаляется, период пересчитывается: возврат, оформленный по
   * ошибке, не должен уменьшать зачтенную сумму.
   */
  async voidRefund(callerUserId: string, refundId: string): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const before = await this.periods.requireRefund(refundId);
      await this.finance.lockPeriod(before.periodId);
      const refund = await this.periods.requireRefund(refundId);
      const period = await this.periods.requirePeriodForPayment(refundId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      await this.finance.deleteRefund(refundId);
      const recalculated = await this.periods.recalculate(period);

      await this.audit.record({
        action: AuditAction.PAYMENT_REFUND_VOIDED,
        entityType: AuditEntityType.PAYMENT_TRANSACTION,
        entityId: refundId,
        before: {
          amount: refund.amount,
          periodId: period.id,
          refundedPaymentId: refund.refundedPaymentId,
        },
      });

      return toPeriodView(recalculated);
    });
  }
}
