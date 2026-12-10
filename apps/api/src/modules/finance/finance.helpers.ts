import {
  ApiErrorCode,
  PaymentKind,
  type MembershipPeriodView,
  type PaymentMethod,
  type PaymentView,
} from '@octagon/contracts';

import { MembershipPeriodStatus as PrismaPeriodStatus } from '../../../generated/prisma';
import { ApiException } from '../../shared/api-exception';
import { addMoney, compareMoney, roundMoney } from '../../shared/money';
import { ResourceScopeService } from '../identity/resource-scope.service';
import type { MembershipPeriodRecord, PaymentRecord } from './finance.repository';

/**
 * Общие функции финансового модуля: преобразования в view, статусы, CSV.
 *
 * Вынесены из `FinanceService` при разделении на подсервисы (#181).
 */

/**
 * Спортсмены в зоне доступа вызывающего (#50, SEC-08).
 *
 * `null` — ограничений нет (SUPERADMIN или scopeAllGroups). Иначе — только
 * свои: иначе тренер с выданным `payments.view` видит суммы всего клуба.
 */
export async function visibleAthleteIds(
  scope: ResourceScopeService,
  callerUserId: string,
): Promise<Set<string> | null> {
  const ids = await scope.visibleAthleteIds(callerUserId);
  return ids === null ? null : new Set(ids);
}

export function assertMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiException(
      'VALIDATION_FAILED' satisfies ApiErrorCode,
      'Месяц должен быть целым числом от 1 до 12',
    );
  }
}

/**
 * Залы в сводке: у спортсмена без группы или без филиала своя строка.
 *
 * Ключ не пересекается с UUID филиалов, поэтому «без филиала» не может слиться с
 * настоящим филиалом.
 */
export const NO_HALL_KEY = '__no_branch__';
export const NO_HALL_NAME = 'Зал не назначен';

/** Статус периода выводится из движений и ручной отметки, а не вводится руками.
 *
 * ADR-0010: `paidAmount` здесь — уже нетто (поступления минус возвраты), поэтому
 * полный возврат возвращает период в `UNPAID`, а не оставляет его оплаченным.
 */
export function deriveStatus(input: {
  fullyPaidMarked: boolean;
  paidAmount: number;
  expectedAmount: number | null;
}): PrismaPeriodStatus {
  if (input.fullyPaidMarked) {
    return PrismaPeriodStatus.FULLY_PAID_MARKED;
  }
  if (compareMoney(input.paidAmount, 0) <= 0) {
    return PrismaPeriodStatus.UNPAID;
  }
  // Без заданной ожидаемой суммы нельзя судить о полноте: считаем, что оплачено.
  if (input.expectedAmount === null) {
    return PrismaPeriodStatus.PAID;
  }
  return compareMoney(input.paidAmount, input.expectedAmount) >= 0
    ? PrismaPeriodStatus.PAID
    : PrismaPeriodStatus.PARTIALLY_PAID;
}

export function toCalendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function toPaymentView(payment: PaymentRecord): PaymentView {
  return {
    id: payment.id,
    kind: payment.kind as PaymentKind,
    amount: payment.amount,
    method: payment.method as PaymentMethod,
    paidAt: toCalendarDate(payment.paidAt),
    comment: payment.comment,
    refundedPaymentId: payment.refundedPaymentId,
    createdById: payment.createdById,
    createdAt: payment.createdAt.toISOString(),
  };
}

export function toPeriodView(period: MembershipPeriodRecord): MembershipPeriodView {
  return {
    id: period.id,
    athleteId: period.athleteId,
    year: period.year,
    month: period.month,
    expectedAmount: period.expectedAmount,
    // Зачтено (нетто): поступления минус возвраты (ADR-0010).
    paidAmount: period.paidAmount,
    refundedAmount: period.refundedAmount,
    status: period.status,
    fullyPaidMarkedAt: period.fullyPaidMarkedAt?.toISOString() ?? null,
    fullyPaidMarkedById: period.fullyPaidMarkedById,
    note: period.note,
    payments: period.payments.map(toPaymentView),
  };
}

/**
 * Суммарная задолженность по списку решений.
 *
 * `null`, если хотя бы у одного должника не задана ожидаемая сумма: сложить
 * известные остатки и показать меньшее число значило бы скрыть неопределенность.
 */
export function sumOutstanding(
  entries: Array<{ decision: { isDebtor: boolean; outstanding: number | null } }>,
): number | null {
  let total = 0;

  for (const entry of entries) {
    if (!entry.decision.isDebtor) {
      continue;
    }
    if (entry.decision.outstanding === null) {
      return null;
    }
    total = addMoney(total, entry.decision.outstanding);
  }

  return roundMoney(total);
}
/**
 * CSV для Excel: точка с запятой как разделитель и BOM.
 *
 * Русская локаль Excel ждет `;`, а не `,`; BOM нужен, чтобы кириллица не
 * превратилась в кракозябры при двойном клике по файлу.
 */
export function toCsv(rows: string[][]): string {
  // `escape` — имя глобальной функции; локальная переменная перекрыла бы её и
  // сбивала бы читателя.
  const escapeCell = (value: string): string => {
    // Формула-инъекция (#56, SEC-20): имя «=...», «+...», «-...» или «@...»
    // Excel выполнит как формулу — с внешними ссылками и DDE. Ставим апостроф:
    // Excel покажет текст, а не вычислит его.
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  return `\uFEFF${rows.map((row) => row.map(escapeCell).join(';')).join('\r\n')}\r\n`;
}
/** Дата срока в ISO: `YYYY-MM-DD` для дня месяца. */
export function formatDueDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Прошел ли срок.
 *
 * Сравнение с концом дня срока: в день оплаты еще можно платить без просрочки,
 * иначе утром 10-го родитель уже видел бы «просрочено».
 */
export function isDueDatePassed(dueDate: string, now = new Date()): boolean {
  const deadline = new Date(`${dueDate}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000;
  return now.getTime() >= deadline;
}
