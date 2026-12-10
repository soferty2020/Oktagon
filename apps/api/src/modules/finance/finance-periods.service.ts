import { Injectable } from '@nestjs/common';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  PaymentKind,
  type MembershipPeriodView,
  type UpdateMembershipPeriodInput,
} from '@octagon/contracts';
import { ApiException } from '../../shared/api-exception';
import { compareMoney, subtractMoney } from '../../shared/money';
import { AuditService } from '../audit/audit.service';
import { ResourceScopeService } from '../identity/resource-scope.service';
import { FinanceRepository } from './finance.repository';
import type { MembershipPeriodRecord, PaymentRecord } from './finance.repository';
import { assertMonth, deriveStatus, toPeriodView } from './finance.helpers';

/**
 * Расчётные периоды (BR-001, BR-003): просмотр, ожидаемая сумма, ручная отметка
 * «оплачен полностью», а также пересчёт итогов и блокировка периода, общие для
 * оплат и возвратов (#170, #181).
 */
@Injectable()
export class FinancePeriodsService {
  constructor(
    private readonly finance: FinanceRepository,
    private readonly scope: ResourceScopeService,
    private readonly audit: AuditService,
  ) {}

  // --- Расчетные периоды ---------------------------------------------------

  /**
   * Период за месяц: создается при первом обращении.
   *
   * Период нужен и для просмотра: иначе администратор не увидел бы, что месяц
   * вообще не заведен, и не смог бы внести оплату.
   */
  async getPeriod(
    callerUserId: string,
    athleteId: string,
    year: number,
    month: number,
  ): Promise<MembershipPeriodView> {
    await this.scope.assertAthleteAccess(callerUserId, athleteId);
    assertMonth(month);

    const period = await this.ensurePeriod(athleteId, year, month);
    return toPeriodView(period);
  }

  /** Несколько периодов сразу: нужно карточке спортсмена для истории. */
  async listPeriods(
    callerUserId: string,
    athleteId: string,
    year: number,
  ): Promise<MembershipPeriodView[]> {
    await this.scope.assertAthleteAccess(callerUserId, athleteId);

    const periods: MembershipPeriodView[] = [];
    for (let month = 1; month <= 12; month += 1) {
      const existing = await this.finance.findPeriod(athleteId, year, month);
      if (existing) {
        periods.push(toPeriodView(existing));
      }
    }
    return periods;
  }

  /** Изменение ожидаемой суммы и заметки: сама сумма вводится вручную (BR-002). */
  async updatePeriod(
    callerUserId: string,
    periodId: string,
    input: UpdateMembershipPeriodInput,
  ): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const period = await this.lockPeriod(periodId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      if (input.expectedAmount !== undefined && input.expectedAmount !== null) {
        if (input.expectedAmount < 0) {
          throw new ApiException(
            'PAYMENT_AMOUNT_INVALID' satisfies ApiErrorCode,
            'Ожидаемая сумма не может быть отрицательной',
          );
        }
      }

      const updated = await this.finance.updatePeriod(periodId, input);
      const recalculated = await this.recalculate(updated);

      await this.audit.record({
        action: AuditAction.MEMBERSHIP_PERIOD_UPDATED,
        entityType: AuditEntityType.MEMBERSHIP_PERIOD,
        entityId: periodId,
        before: { expectedAmount: period.expectedAmount, note: period.note },
        after: { expectedAmount: updated.expectedAmount, note: updated.note },
      });

      return toPeriodView(recalculated);
    });
  }

  /**
   * Ручная отметка «оплачен полностью» (BR-003).
   *
   * Суперадминистратор может отметить месяц оплаченным независимо от суммы: в
   * клубе бывают расчеты вне системы. Отметка снимается тем же методом.
   */
  async setFullyPaid(
    callerUserId: string,
    periodId: string,
    marked: boolean,
  ): Promise<MembershipPeriodView> {
    return this.finance.inTransaction(async () => {
      const period = await this.lockPeriod(periodId);
      await this.scope.assertAthleteAccess(callerUserId, period.athleteId);

      const updated = await this.finance.setFullyPaidMark(
        periodId,
        marked ? new Date() : null,
        marked ? callerUserId : null,
      );

      // Пересчет обязателен: сама отметка меняет только поле отметки, а статус
      // периода выводится из нее. Без пересчета период остался бы «не оплачен».
      const recalculated = await this.recalculate(updated);

      await this.audit.record({
        action: marked
          ? AuditAction.PERIOD_MARKED_FULLY_PAID
          : AuditAction.PERIOD_FULLY_PAID_UNMARKED,
        entityType: AuditEntityType.MEMBERSHIP_PERIOD,
        entityId: periodId,
        before: { fullyPaidMarkedAt: period.fullyPaidMarkedAt?.toISOString() ?? null },
        after: { marked },
      });

      return toPeriodView(recalculated);
    });
  }

  // --- Общее для оплат и возвратов -----------------------------------------

  async ensurePeriod(
    athleteId: string,
    year: number,
    month: number,
  ): Promise<MembershipPeriodRecord> {
    const existing = await this.finance.findPeriod(athleteId, year, month);
    if (existing) {
      return this.recalculate(existing);
    }

    const created = await this.finance.createPeriod({ athleteId, year, month });
    return this.recalculate(created);
  }

  /**
   * Пересчитывает зачтенную сумму и статус периода по фактическим движениям.
   *
   * ADR-0010: зачтено = поступления − возвраты. Обе величины пишутся вместе
   * (`paidAmount` и `refundedAmount`), поэтому разойтись не могут.
   *
   * Ручная отметка «оплачен полностью» имеет приоритет (BR-003): она ставится
   * именно тогда, когда сумма в системе не совпадает с реальностью.
   */
  async recalculate(period: MembershipPeriodRecord): Promise<MembershipPeriodRecord> {
    const [payments, refunds] = await Promise.all([
      this.finance.sumPayments(period.id),
      this.finance.sumRefunds(period.id),
    ]);

    const paidAmount = subtractMoney(payments, refunds);
    const status = deriveStatus({
      fullyPaidMarked: period.fullyPaidMarkedAt !== null,
      paidAmount,
      expectedAmount: period.expectedAmount,
    });

    if (
      compareMoney(paidAmount, period.paidAmount) === 0 &&
      compareMoney(refunds, period.refundedAmount) === 0 &&
      status === period.status
    ) {
      return period;
    }

    return this.finance.refreshPeriodTotals(period.id, paidAmount, refunds, status);
  }

  /**
   * Блокирует период и читает его заново уже под блокировкой (#170).
   *
   * Вызывается внутри `inTransaction`: прочитанное до блокировки могло
   * устареть, пока параллельная операция держала строку.
   */
  async lockPeriod(periodId: string): Promise<MembershipPeriodRecord> {
    await this.requirePeriod(periodId);
    await this.finance.lockPeriod(periodId);
    return this.requirePeriod(periodId);
  }

  /** То же для операции, у которой известна только оплата или возврат. */
  async lockPeriodOfPayment(
    paymentId: string,
  ): Promise<{ payment: PaymentRecord; period: MembershipPeriodRecord }> {
    const before = await this.requirePayment(paymentId);
    await this.finance.lockPeriod(before.periodId);
    const payment = await this.requirePayment(paymentId);
    const period = await this.requirePeriodForPayment(paymentId);
    return { payment, period };
  }

  async requirePeriod(periodId: string): Promise<MembershipPeriodRecord> {
    const period = await this.finance.findPeriodById(periodId);
    if (!period) {
      throw new ApiException(
        'MEMBERSHIP_PERIOD_NOT_FOUND' satisfies ApiErrorCode,
        'Расчетный период не найден',
      );
    }
    return period;
  }

  async requirePeriodForPayment(paymentId: string): Promise<MembershipPeriodRecord> {
    const payment = await this.requirePayment(paymentId);
    const period = await this.finance.findPeriodById(payment.periodId);
    if (!period) {
      throw new ApiException(
        'MEMBERSHIP_PERIOD_NOT_FOUND' satisfies ApiErrorCode,
        'Расчетный период оплаты не найден',
      );
    }
    return period;
  }

  async requirePayment(paymentId: string): Promise<PaymentRecord> {
    const payment = await this.finance.findPayment(paymentId);
    if (!payment) {
      throw new ApiException('PAYMENT_NOT_FOUND' satisfies ApiErrorCode, 'Оплата не найдена');
    }
    return payment;
  }

  /** Возврат ищется явно: `REFUND_NOT_FOUND` точнее, чем «оплата не найдена». */
  async requireRefund(refundId: string): Promise<PaymentRecord> {
    const refund = await this.finance.findPayment(refundId);
    if (!refund || refund.kind !== PaymentKind.REFUND) {
      throw new ApiException('REFUND_NOT_FOUND' satisfies ApiErrorCode, 'Возврат не найден');
    }
    return refund;
  }
}
