import { Injectable } from '@nestjs/common';
import {
  AthletePaymentStatus,
  DebtorExemption,
  paymentMonthLabel,
  paymentStatusMessage,
  type AthletePaymentStatusView,
  type DebtorSummary,
  type DebtRulesConfig,
  type DebtRulesPreview,
} from '@octagon/contracts';

import { AthleteStatus as PrismaAthleteStatus } from '../../../generated/prisma';
// Обычные импорты, не `import type`: репозитории — DI-токены, их значения
// должны попасть в метаданные конструктора (emitDecoratorMetadata).
import { FreezeRepository } from '../freezes/freezes.repository';
import { ResourceScopeService } from '../identity/resource-scope.service';
import { evaluateDebt, type DebtFacts } from '../settings/debt-calculator';
import { DebtRulesService } from '../settings/debt-rules.service';
import { SettingsService } from '../settings/settings.service';
import { FinanceRepository } from './finance.repository';
import {
  assertMonth,
  formatDueDate,
  isDueDatePassed,
  sumOutstanding,
  visibleAthleteIds,
} from './finance.helpers';

/**
 * Задолженность (BR-004, K5): должники за месяц, предпросмотр правил и статус
 * оплаты для участника.
 */
@Injectable()
export class FinanceDebtsService {
  constructor(
    private readonly finance: FinanceRepository,
    private readonly freezes: FreezeRepository,
    private readonly scope: ResourceScopeService,
    // Правила долга приходят из настроек: финансы знают, как считать, но не
    // решают, каким правилом (K5, ADR-0014).
    private readonly debtRules: DebtRulesService,
    // Срок оплаты — настройка клуба: сервис его применяет, но не хранит (K1).
    private readonly settings: SettingsService,
  ) {}

  // --- Задолженность (BR-004) ---------------------------------------------

  /**
   * Список должников за месяц.
   *
   * Спортсмен считается должником, если одновременно: он активен; месяц не
   * отмечен как полностью оплаченный; в месяце уже была хотя бы одна тренировка
   * его группы; он не в заморозке на соответствующую дату.
   *
   * Причина «не должник» возвращается явно: руководителю важно отличать решение
   * (заморозка, отметка об оплате) от отсутствия данных.
   */
  async listDebtors(callerUserId: string, year: number, month: number): Promise<DebtorSummary[]> {
    assertMonth(month);

    const from = new Date(Date.UTC(year, month - 1, 1));
    // Долги видны в той же зоне, что и спортсмены (#50, SEC-08): тренер с
    // выданным payments.view не должен видеть суммы чужих групп.
    const visible = await visibleAthleteIds(this.scope, callerUserId);
    const facts = (await this.collectDebtFacts(year, month)).filter(
      (fact) => visible === null || visible.has(fact.athleteId),
    );
    const config = await this.debtRules.getConfigForDate(from);

    const summaries: DebtorSummary[] = facts.map((fact) => {
      // Правило одно и то же для списка и для preview (K5, ADR-0014): иначе
      // администратор увидел бы в предпросмотре одно, а после сохранения другое.
      const decision = evaluateDebt(config, fact);

      return {
        athleteId: fact.athleteId,
        firstName: fact.firstName,
        lastName: fact.lastName,
        year,
        month,
        paidAmount: fact.paidAmount,
        refundedAmount: fact.refundedAmount,
        expectedAmount: fact.expectedAmount,
        isDebtor: decision.isDebtor,
        expectedMissing: decision.expectedMissing,
        reason: decision.reason as DebtorExemption | null,
      };
    });

    // Должники сверху: список нужен прежде всего для работы с ними.
    return summaries.sort(
      (a, b) =>
        Number(b.isDebtor) - Number(a.isDebtor) ||
        a.lastName.localeCompare(b.lastName) ||
        a.firstName.localeCompare(b.firstName),
    );
  }

  /**
   * Сравнение действующего правила с предлагаемым (K5, ADR-0014).
   *
   * Считается то же самое, что и список должников, но дважды: по текущей версии
   * и по новой. Preview — обязательный шаг перед сохранением, потому что правило
   * меняет финансовую картину месяца.
   */
  async previewDebtRules(month: string, config: DebtRulesConfig): Promise<DebtRulesPreview> {
    const [yearString, monthString] = month.split('-');
    const year = Number(yearString);
    const monthNumber = Number(monthString);
    assertMonth(monthNumber);

    const from = new Date(Date.UTC(year, monthNumber - 1, 1));
    const facts = await this.collectDebtFacts(year, monthNumber);
    const current = await this.debtRules.getConfigForDate(from);

    const before = facts.map((fact) => ({ fact, decision: evaluateDebt(current, fact) }));
    const after = facts.map((fact) => ({ fact, decision: evaluateDebt(config, fact) }));

    const changed = before
      .map((entry, index) => ({ entry, next: after[index] }))
      .filter(({ entry, next }) => entry.decision.isDebtor !== next.decision.isDebtor)
      .slice(0, 20)
      .map(({ entry, next }) => ({
        athleteId: entry.fact.athleteId,
        name: `${entry.fact.lastName} ${entry.fact.firstName}`.trim(),
        wasDebtor: entry.decision.isDebtor,
        willBeDebtor: next.decision.isDebtor,
        outstanding: next.decision.outstanding,
      }));

    return {
      effectiveFrom: month,
      debtorsBefore: before.filter((entry) => entry.decision.isDebtor).length,
      debtorsAfter: after.filter((entry) => entry.decision.isDebtor).length,
      debtBefore: sumOutstanding(before),
      debtAfter: sumOutstanding(after),
      changed,
    };
  }

  /**
   * Факты по спортсменам за месяц: данные, а не правила.
   *
   * Собраны отдельно от решения, чтобы один и тот же набор можно было оценить
   * двумя конфигурациями (preview) и чтобы тесты проверяли чистое правило.
   */
  private async collectDebtFacts(
    year: number,
    month: number,
  ): Promise<Array<DebtFacts & { refundedAmount: number }>> {
    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));

    const [athletes, memberships, frozenIds, existingPeriods, withTrainings] = await Promise.all([
      this.finance.listActiveAthletes(),
      this.finance.athleteIdsWithMembershipInMonth(from, to),
      this.freezes.listFrozenAthleteIds(from),
      this.finance.listPeriodsForMonth(year, month),
      // Один запрос на месяц вместо запроса на каждого спортсмена (#144).
      this.finance.athleteIdsWithGroupTrainingInMonth(from, to),
    ]);

    const memberIds = new Set(memberships.map((membership) => membership.athleteId));
    const frozen = new Set(frozenIds);
    const trainedIds = new Set(withTrainings);
    const periodByAthlete = new Map(existingPeriods.map((period) => [period.athleteId, period]));

    const facts: Array<DebtFacts & { refundedAmount: number }> = [];

    for (const athlete of athletes) {
      // Спортсмен должен быть активен: заморозка карточки (FROZEN) — тоже
      // основание не считать его должником, занятия приостановлены.
      if (athlete.status !== PrismaAthleteStatus.ACTIVE) {
        continue;
      }
      // Только те, у кого в этом месяце было членство: иначе список заполнился бы
      // всеми спортсменами клуба.
      if (!memberIds.has(athlete.athleteId)) {
        continue;
      }

      const period = periodByAthlete.get(athlete.athleteId) ?? null;

      facts.push({
        athleteId: athlete.athleteId,
        firstName: athlete.firstName,
        lastName: athlete.lastName,
        fullyPaidMarked: Boolean(period?.fullyPaidMarkedAt),
        frozen: frozen.has(athlete.athleteId),
        hasTrainings: trainedIds.has(athlete.athleteId),
        // Ожидаемая сумма не задана — `null`, а не ноль: правило трактует это
        // отдельным случаем (ADR-0014).
        expectedAmount: period?.expectedAmount == null ? null : Number(period.expectedAmount),
        // `paidAmount` уже нетто (поступления минус возвраты, ADR-0010).
        paidAmount: period?.paidAmount ?? 0,
        refundedAmount: period?.refundedAmount ?? 0,
      });
    }

    return facts;
  }

  // --- Сводка за месяц (F8) -------------------------------------------------

  /**
   * Статус оплаты глазами участника (B).
   *
   * Суммы наружу не отдаются: BR-010 закрывает финансы для MEMBER, и решение
   * продукта — показывать только факт. Доступ проверяется не правом, а связью
   * аккаунта со спортсменом: родитель видит статус только своих детей.
   */
  async getAthletePaymentStatus(
    callerUserId: string,
    athleteId: string,
    year: number,
    month: number,
  ): Promise<AthletePaymentStatusView> {
    assertMonth(month);
    await this.scope.assertAthleteAccess(callerUserId, athleteId);

    const monthLabel = paymentMonthLabel(year, month);
    const fact = await this.collectAthleteFact(athleteId, year, month);

    // Срок оплаты — настройка клуба: без него сообщение просто не упоминает дату.
    const profile = await this.settings.getClubProfile();
    const dueDate =
      profile.paymentDueDay === null ? null : formatDueDate(year, month, profile.paymentDueDay);

    // Нет членства в месяце — платить не за что. Это не «оплачено» и не долг.
    if (!fact) {
      return {
        athleteId,
        year,
        month,
        monthLabel,
        status: AthletePaymentStatus.NOT_REQUIRED,
        dueDate,
        overdue: false,
        message: paymentStatusMessage(AthletePaymentStatus.NOT_REQUIRED, year, month, { dueDate }),
      };
    }

    const config = await this.debtRules.getConfigForDate(new Date(Date.UTC(year, month - 1, 1)));
    const decision = evaluateDebt(config, fact);

    let status: AthletePaymentStatus;
    if (decision.reason !== null) {
      status = AthletePaymentStatus.NOT_REQUIRED;
    } else if (fact.expectedAmount === null) {
      // Сумма не задана: «должен» здесь вводило бы в заблуждение.
      status = AthletePaymentStatus.UNKNOWN;
    } else if (!decision.isDebtor) {
      status = AthletePaymentStatus.PAID;
    } else if (fact.paidAmount > 0) {
      status = AthletePaymentStatus.PARTIAL;
    } else {
      status = AthletePaymentStatus.NOT_PAID;
    }

    // Просрочка — только для неоплаченного: оплаченный месяц не бывает
    // просроченным, даже если деньги пришли позже срока.
    const unpaid =
      status === AthletePaymentStatus.NOT_PAID || status === AthletePaymentStatus.PARTIAL;
    const overdue = unpaid && dueDate !== null && isDueDatePassed(dueDate);

    return {
      athleteId,
      year,
      month,
      monthLabel,
      status,
      dueDate,
      overdue,
      message: paymentStatusMessage(status, year, month, { dueDate, overdue }),
    };
  }

  /**
   * Факты по одному спортсмену.
   *
   * Отдельно от `collectDebtFacts`: экран главной открывается на каждого
   * спортсмена, и собирать список всего клуба ради одной карточки незачем.
   */
  private async collectAthleteFact(
    athleteId: string,
    year: number,
    month: number,
  ): Promise<(DebtFacts & { refundedAmount: number }) | null> {
    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));

    const [period, memberships, frozenIds, hasTrainings] = await Promise.all([
      this.finance.findPeriod(athleteId, year, month),
      this.finance.athleteIdsWithMembershipInMonth(from, to),
      this.freezes.listFrozenAthleteIds(from),
      this.finance.hasGroupTrainingInMonth(athleteId, from, to),
    ]);

    if (!memberships.some((membership) => membership.athleteId === athleteId)) {
      return null;
    }

    return {
      athleteId,
      firstName: '',
      lastName: '',
      fullyPaidMarked: Boolean(period?.fullyPaidMarkedAt),
      frozen: frozenIds.includes(athleteId),
      hasTrainings,
      expectedAmount: period?.expectedAmount == null ? null : Number(period.expectedAmount),
      paidAmount: period?.paidAmount ?? 0,
      refundedAmount: period?.refundedAmount ?? 0,
    };
  }
}
