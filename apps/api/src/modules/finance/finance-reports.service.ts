import { Injectable } from '@nestjs/common';
import {
  ApiErrorCode,
  AuditAction,
  AuditEntityType,
  PaymentKind,
  type HallFinanceSummary,
  type FinanceDynamics,
  type FinanceDynamicsPoint,
  type FinanceSummary,
  type FinanceTotals,
} from '@octagon/contracts';

import { AthleteStatus as PrismaAthleteStatus } from '../../../generated/prisma';
import { ApiException } from '../../shared/api-exception';
import { addMoney, subtractMoney, sumMoney } from '../../shared/money';
import { AuditService } from '../audit/audit.service';
import { ResourceScopeService } from '../identity/resource-scope.service';
import { FinanceRepository } from './finance.repository';
import {
  assertMonth,
  NO_HALL_KEY,
  NO_HALL_NAME,
  toCsv,
  visibleAthleteIds,
} from './finance.helpers';
import { FinanceDebtsService } from './finance-debts.service';

/**
 * Отчёты клуба: сводка за месяц, динамика и выгрузки CSV.
 */
@Injectable()
export class FinanceReportsService {
  constructor(
    private readonly finance: FinanceRepository,
    private readonly scope: ResourceScopeService,
    private readonly audit: AuditService,
    private readonly debts: FinanceDebtsService,
  ) {}

  /**
   * Динамика за несколько месяцев (C: отчёты клуба).
   *
   * Выручка и задолженность считаются по тем же правилам, что и сводка за один
   * месяц: деньги — по датам движений, долг — по расчётному месяцу. Иначе график
   * показывал бы другую картину, чем соседняя таблица.
   *
   * Ограничение в 12 месяцев: больше — это уже не «динамика», а выгрузка, для
   * которой есть CSV.
   */
  async dynamics(
    callerUserId: string,
    year: number,
    month: number,
    months: number,
  ): Promise<FinanceDynamics> {
    assertMonth(month);
    const count = Math.min(Math.max(Math.floor(months), 1), 12);
    const points: FinanceDynamicsPoint[] = [];

    // Область видимости считается один раз: она одинакова для всех месяцев.
    // Без этого фильтра агрегаты показывали суммы чужих спортсменов — сводка
    // (`summary`) фильтрует движения, а динамика брала весь журнал.
    const visible = await visibleAthleteIds(this.scope, callerUserId);

    for (let offset = count - 1; offset >= 0; offset -= 1) {
      const cursor = new Date(Date.UTC(year, month - 1 - offset, 1));
      const pointYear = cursor.getUTCFullYear();
      const pointMonth = cursor.getUTCMonth() + 1;
      const next = new Date(Date.UTC(pointYear, pointMonth, 1));

      const [debtors, allMovements] = await Promise.all([
        this.debts.listDebtors(callerUserId, pointYear, pointMonth),
        this.finance.listMovementsInRange(cursor, next),
      ]);

      const movements =
        visible === null
          ? allMovements
          : allMovements.filter((movement) => visible.has(movement.athleteId));

      let received = 0;
      let refunded = 0;
      for (const movement of movements) {
        if (movement.kind === PaymentKind.REFUND) {
          refunded = addMoney(refunded, movement.amount);
        } else {
          received = addMoney(received, movement.amount);
        }
      }

      const debtorRows = debtors.filter((row) => row.isDebtor);
      // «Сумма не задана» — отдельный показатель, а не долг: в сумму долга
      // такие спортсмены не входят, иначе цифра была бы выдуманной.
      const withoutExpected = debtors.filter((row) => row.expectedAmount === null).length;

      const debt = sumMoney(
        debtorRows.map((row) => subtractMoney(row.expectedAmount ?? 0, row.paidAmount)),
      );

      points.push({
        year: pointYear,
        month: pointMonth,
        received,
        refunded,
        revenue: subtractMoney(received, refunded),
        debtors: debtorRows.length,
        debtorsWithoutExpected: withoutExpected,
        debt,
      });
    }

    return { points };
  }

  /**
   * Выгрузка должников за месяц в CSV.
   *
   * Включаются все спортсмены месяца, а не только должники: бухгалтеру нужны и
   * освобожденные, чтобы вопрос «почему с этого не взяли» не возвращался.
   */
  async exportDebtorsCsv(
    callerUserId: string,
    year: number,
    month: number,
  ): Promise<{ filename: string; content: string }> {
    const debtors = await this.debts.listDebtors(callerUserId, year, month);

    const rows: string[][] = [
      ['Спортсмен', 'Должник', 'Основание', 'Ожидается', 'Оплачено', 'Остаток'],
    ];

    for (const row of debtors) {
      const expected = row.expectedAmount === null ? '' : String(row.expectedAmount);
      const outstanding =
        row.expectedAmount === null
          ? ''
          : String(subtractMoney(row.expectedAmount, row.paidAmount));

      rows.push([
        `${row.lastName} ${row.firstName}`.trim(),
        row.isDebtor ? 'да' : 'нет',
        row.reason ?? '',
        expected,
        String(row.paidAmount),
        outstanding,
      ]);
    }

    // Выгрузка — это вынос ПДн из системы: фиксируем кто и что выгрузил
    // (#56, SEC-20).
    await this.audit.recordSafely({
      action: AuditAction.FINANCE_EXPORTED,
      entityType: AuditEntityType.PAYMENT_TRANSACTION,
      entityId: null,
      after: { kind: 'debtors', year, month, rows: rows.length - 1 },
    });

    return {
      filename: `debtors-${year}-${String(month).padStart(2, '0')}.csv`,
      content: toCsv(rows),
    };
  }

  /** Выгрузка движений средств за период в CSV. */
  async exportPaymentsCsv(
    callerUserId: string,
    from: string,
    to: string,
  ): Promise<{ filename: string; content: string }> {
    const fromDate = new Date(from);
    const toDate = new Date(to);

    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Некорректный период: нужны даты в формате YYYY-MM-DD',
      );
    }
    if (fromDate >= toDate) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Начало периода должно быть раньше конца',
      );
    }

    // Право проверяет контроллер (payments.view): выгрузка — те же финансовые
    // данные, только в файле, и отдельного права на нее нет. Зона доступа та же,
    // что у списков (#50, SEC-08).
    const visible = await visibleAthleteIds(this.scope, callerUserId);
    const movements = (await this.finance.listPaymentsForExport(fromDate, toDate)).filter(
      (movement) => visible === null || visible.has(movement.athleteId),
    );

    const rows: string[][] = [
      ['Дата', 'Тип', 'Спортсмен', 'Группа', 'Сумма', 'Способ', 'Комментарий'],
    ];

    for (const movement of movements) {
      rows.push([
        movement.paidAt.toISOString().slice(0, 10),
        movement.kind === PaymentKind.REFUND ? 'Возврат' : 'Поступление',
        `${movement.athleteLastName} ${movement.athleteFirstName}`.trim(),
        movement.groupName ?? '',
        String(movement.amount),
        movement.method ?? '',
        movement.note ?? '',
      ]);
    }

    await this.audit.recordSafely({
      action: AuditAction.FINANCE_EXPORTED,
      entityType: AuditEntityType.PAYMENT_TRANSACTION,
      entityId: null,
      after: { kind: 'payments', from, to, rows: rows.length - 1 },
    });

    return {
      filename: `payments-${from}-${to}.csv`,
      content: toCsv(rows),
    };
  }

  /**
   * Сводка финансов за месяц: деньги, задолженность и разбивка по филиалам.
   *
   * Два разных знаменателя считаются осознанно:
   *
   * - **выручка — по датам движений**: сколько денег прошло в этом месяце, включая
   *   оплаты за прошлые периоды;
   * - **задолженность — по расчетному месяцу**: долг за сентябрь остается
   *   сентябрьским, даже если его закрыли в октябре (BR-004).
   *
   * Зал берется у группы спортсмена; спортсмен без филиала попадает в
   * отдельную строку «Зал не назначен».
   */
  async summary(callerUserId: string, year: number, month: number): Promise<FinanceSummary> {
    assertMonth(month);

    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));

    const [debtors, movementsAll, athletes, branches] = await Promise.all([
      this.debts.listDebtors(callerUserId, year, month),
      this.finance.listMovementsInRange(from, to),
      this.finance.listActiveAthletes(),
      this.finance.listHalls(),
    ]);

    // Сводка собирается в той же зоне, что и списки (#50, SEC-08).
    const visible = await visibleAthleteIds(this.scope, callerUserId);
    const movements =
      visible === null
        ? movementsAll
        : movementsAll.filter((movement) => visible.has(movement.athleteId));
    const visibleAthletes =
      visible === null ? athletes : athletes.filter((athlete) => visible.has(athlete.athleteId));

    const totals = movements.reduce<FinanceTotals>(
      (acc, movement) => {
        if (movement.kind === PaymentKind.REFUND) {
          acc.refunded = addMoney(acc.refunded, movement.amount);
        } else {
          acc.received = addMoney(acc.received, movement.amount);
        }
        acc.revenue = subtractMoney(acc.received, acc.refunded);
        return acc;
      },
      { received: 0, refunded: 0, revenue: 0 },
    );

    // Расходы на филиалы: выручка по филиалу движения, задолженность — по
    // филиалу спортсмена. Спортсмены без филиала сведены в одну строку.
    const debtorsOnly = debtors.filter((row) => row.isDebtor);
    const hallByAthlete = await this.finance.hallsForAthletes(
      debtorsOnly.map((row) => row.athleteId),
    );

    const byHall = new Map<string, HallFinanceSummary>();
    const ensureHall = (hallId: string | null, hallName: string): HallFinanceSummary => {
      const key = hallId ?? NO_HALL_KEY;
      const existing = byHall.get(key);
      if (existing) {
        return existing;
      }

      const created: HallFinanceSummary = {
        hallId,
        hallName,
        received: 0,
        refunded: 0,
        revenue: 0,
        debtors: 0,
        debt: 0,
      };
      byHall.set(key, created);
      return created;
    };

    // Залы заводятся заранее: движение по филиалу без должников тоже должно
    // попасть в сводку, иначе сравнение филиалов было бы неполным.
    for (const branch of branches) {
      ensureHall(branch.id, branch.name);
    }

    const hallNameById = new Map(branches.map((branch) => [branch.id, branch.name]));

    for (const movement of movements) {
      const hallId = movement.hallId;
      const row = ensureHall(
        hallId,
        hallId ? (hallNameById.get(hallId) ?? 'Зал удалён') : NO_HALL_NAME,
      );
      if (movement.kind === PaymentKind.REFUND) {
        row.refunded = addMoney(row.refunded, movement.amount);
      } else {
        row.received = addMoney(row.received, movement.amount);
      }
      row.revenue = subtractMoney(row.received, row.refunded);
    }

    for (const debtor of debtorsOnly) {
      const branch = hallByAthlete.get(debtor.athleteId) ?? null;
      const row = ensureHall(branch?.hallId ?? null, branch?.hallName ?? NO_HALL_NAME);
      row.debtors += 1;
      row.debt = addMoney(
        row.debt,
        Math.max(subtractMoney(debtor.expectedAmount ?? 0, debtor.paidAmount), 0),
      );
    }

    const expected = sumMoney(debtorsOnly.map((row) => row.expectedAmount ?? 0));
    const debt = sumMoney(
      debtorsOnly.map((row) => Math.max(subtractMoney(row.expectedAmount ?? 0, row.paidAmount), 0)),
    );

    return {
      year,
      month,
      totals,
      expected,
      debtors: debtorsOnly.length,
      // Без заданной суммы — не должники, но их нужно посчитать отдельно:
      // иначе руководитель не увидит, кому сумму ещё не проставили.
      debtorsWithoutExpected: debtors.filter((row) => row.expectedAmount === null).length,
      debt,
      activeAthletes: visibleAthletes.filter(
        (athlete) => athlete.status === PrismaAthleteStatus.ACTIVE,
      ).length,
      // Зал без движения и без должников не показывается: пустые строки
      // мешали бы сравнивать филиалы между собой.
      branches: [...byHall.values()]
        .filter((row) => row.received > 0 || row.refunded > 0 || row.debtors > 0)
        .sort((a, b) => b.revenue - a.revenue || a.hallName.localeCompare(b.hallName)),
    };
  }
}
