import { Injectable } from '@nestjs/common';
import {
  type AthletePaymentStatusView,
  type DebtorSummary,
  type DebtRulesConfig,
  type DebtRulesPreview,
  type FinanceDynamics,
  type FinanceSummary,
  type MembershipPeriodView,
  type RecordPaymentInput,
  type RefundPaymentInput,
  type UpdateMembershipPeriodInput,
  type UpdatePaymentInput,
} from '@octagon/contracts';

import { AuditService } from '../audit/audit.service';
// Обычные импорты, не `import type`: репозитории — DI-токены, их значения
// должны попасть в метаданные конструктора (emitDecoratorMetadata).
import { FreezeRepository } from '../freezes/freezes.repository';
import { ResourceScopeService } from '../identity/resource-scope.service';
import { DebtRulesService } from '../settings/debt-rules.service';
import { SettingsService } from '../settings/settings.service';
import { FinanceRepository } from './finance.repository';
import { FinanceDebtsService } from './finance-debts.service';
import { FinancePaymentsService } from './finance-payments.service';
import { FinancePeriodsService } from './finance-periods.service';
import { FinanceReportsService } from './finance-reports.service';

/**
 * Финансы: расчетные периоды, движения средств и задолженность (эпик F).
 *
 * Спецификация: BR-001 (учет по календарным месяцам), BR-002 (произвольная
 * сумма), BR-003 (ручная отметка «оплачен полностью»), BR-004 (задолженность по
 * четырем условиям), BR-010 (доступ только с явным финансовым правом),
 * ADR-0010 (возврат — отдельное движение средств).
 *
 * Ключевые правила:
 *
 * 1. статус периода никогда не вводится руками — он выводится из движений и
 *    ручной отметки. Иначе отметка «оплачено» расходилась бы с поступлениями;
 * 2. зачтено = поступления − возвраты (ADR-0010). Возвращенные деньги не
 *    считаются оплатой: иначе задолженность осталась бы завышенной;
 * 3. возврат — не удаление поступления. Отмена оплаты стирает запись, потому что
 *    денег не было; возврат фиксирует, что деньги были и ушли, и остается в
 *    истории.
 *
 * Заморозки (BR-005) обслуживает отдельный модуль, но задолженность обязана их
 * учитывать: заморозка — четвертое условие BR-004.
 *
 * Этот класс — фасад для контроллеров (#181): логика разделена по
 * подсервисам, контракт прежний.
 *
 * - `FinancePeriodsService` — расчётные периоды, пересчёт итогов, блокировка;
 * - `FinancePaymentsService` — оплаты и возвраты;
 * - `FinanceDebtsService` — задолженность и статус оплаты участника;
 * - `FinanceReportsService` — сводка, динамика, CSV.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly periods: FinancePeriodsService,
    private readonly payments: FinancePaymentsService,
    private readonly debts: FinanceDebtsService,
    private readonly reports: FinanceReportsService,
  ) {}

  /**
   * Собирает фасад с подсервисами из зависимостей нижнего уровня.
   *
   * Для unit-тестов: Nest собирает то же самое через DI.
   */
  static compose(
    finance: FinanceRepository,
    freezes: FreezeRepository,
    scope: ResourceScopeService,
    audit: AuditService,
    debtRules: DebtRulesService,
    settings: SettingsService,
  ): FinanceService {
    const periods = new FinancePeriodsService(finance, scope, audit);
    const debts = new FinanceDebtsService(finance, freezes, scope, debtRules, settings);
    return new FinanceService(
      periods,
      new FinancePaymentsService(finance, scope, audit, periods),
      debts,
      new FinanceReportsService(finance, scope, audit, debts),
    );
  }

  getPeriod(
    callerUserId: string,
    athleteId: string,
    year: number,
    month: number,
  ): Promise<MembershipPeriodView> {
    return this.periods.getPeriod(callerUserId, athleteId, year, month);
  }

  listPeriods(
    callerUserId: string,
    athleteId: string,
    year: number,
  ): Promise<MembershipPeriodView[]> {
    return this.periods.listPeriods(callerUserId, athleteId, year);
  }

  updatePeriod(
    callerUserId: string,
    periodId: string,
    input: UpdateMembershipPeriodInput,
  ): Promise<MembershipPeriodView> {
    return this.periods.updatePeriod(callerUserId, periodId, input);
  }

  setFullyPaid(
    callerUserId: string,
    periodId: string,
    marked: boolean,
  ): Promise<MembershipPeriodView> {
    return this.periods.setFullyPaid(callerUserId, periodId, marked);
  }

  recordPayment(
    callerUserId: string,
    periodId: string,
    input: RecordPaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.payments.recordPayment(callerUserId, periodId, input);
  }

  updatePayment(
    callerUserId: string,
    paymentId: string,
    input: UpdatePaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.payments.updatePayment(callerUserId, paymentId, input);
  }

  voidPayment(callerUserId: string, paymentId: string): Promise<MembershipPeriodView> {
    return this.payments.voidPayment(callerUserId, paymentId);
  }

  refundPayment(
    callerUserId: string,
    periodId: string,
    input: RefundPaymentInput,
  ): Promise<MembershipPeriodView> {
    return this.payments.refundPayment(callerUserId, periodId, input);
  }

  voidRefund(callerUserId: string, refundId: string): Promise<MembershipPeriodView> {
    return this.payments.voidRefund(callerUserId, refundId);
  }

  listDebtors(callerUserId: string, year: number, month: number): Promise<DebtorSummary[]> {
    return this.debts.listDebtors(callerUserId, year, month);
  }

  previewDebtRules(month: string, config: DebtRulesConfig): Promise<DebtRulesPreview> {
    return this.debts.previewDebtRules(month, config);
  }

  getAthletePaymentStatus(
    callerUserId: string,
    athleteId: string,
    year: number,
    month: number,
  ): Promise<AthletePaymentStatusView> {
    return this.debts.getAthletePaymentStatus(callerUserId, athleteId, year, month);
  }

  dynamics(
    callerUserId: string,
    year: number,
    month: number,
    months: number,
  ): Promise<FinanceDynamics> {
    return this.reports.dynamics(callerUserId, year, month, months);
  }

  exportDebtorsCsv(
    callerUserId: string,
    year: number,
    month: number,
  ): Promise<{ filename: string; content: string }> {
    return this.reports.exportDebtorsCsv(callerUserId, year, month);
  }

  exportPaymentsCsv(
    callerUserId: string,
    from: string,
    to: string,
  ): Promise<{ filename: string; content: string }> {
    return this.reports.exportPaymentsCsv(callerUserId, from, to);
  }

  summary(callerUserId: string, year: number, month: number): Promise<FinanceSummary> {
    return this.reports.summary(callerUserId, year, month);
  }
}
