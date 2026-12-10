/**
 * Денежная арифметика в целых минимальных единицах (копейках).
 *
 * В БД суммы хранятся как `Decimal(12, 2)`, а в API и внутри сервисов — как
 * `number` с двумя знаками. Складывать и сравнивать такие числа напрямую
 * нельзя: `0.1 + 0.2 = 0.30000000000000004`, и проверка «возврат не больше
 * оплаты» отклоняла законный второй возврат (#172).
 *
 * Поэтому каждая операция переводит суммы в целые копейки, считает в целых и
 * возвращает результат с двумя знаками. Целые до `Number.MAX_SAFE_INTEGER`
 * точны, а максимум `Decimal(12, 2)` (10^12 копеек) на порядки меньше.
 */

/** Сумма в целых копейках: `12.34` → `1234`. */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

/** Целые копейки обратно в сумму с двумя знаками: `1234` → `12.34`. */
export function fromMinorUnits(minor: number): number {
  return minor / 100;
}

/** Округление до двух знаков без накопленной погрешности. */
export function roundMoney(amount: number): number {
  return fromMinorUnits(toMinorUnits(amount));
}

/** Сумма списка денежных значений. */
export function sumMoney(amounts: Iterable<number>): number {
  let total = 0;
  for (const amount of amounts) {
    total += toMinorUnits(amount);
  }
  return fromMinorUnits(total);
}

/** `a + b` для денег. */
export function addMoney(a: number, b: number): number {
  return fromMinorUnits(toMinorUnits(a) + toMinorUnits(b));
}

/** `a − b` для денег. */
export function subtractMoney(a: number, b: number): number {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}

/** Сравнение денег: отрицательное, ноль или положительное, как у `sort`. */
export function compareMoney(a: number, b: number): number {
  return toMinorUnits(a) - toMinorUnits(b);
}
