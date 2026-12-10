import { addMoney, compareMoney, roundMoney, subtractMoney, sumMoney, toMinorUnits } from './money';

describe('money', () => {
  it('0.10 + 0.20 равно ровно 0.30 (#172)', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(addMoney(0.1, 0.2)).toBe(0.3);
    expect(compareMoney(addMoney(0.1, 0.2), 0.3)).toBe(0);
  });

  it('сумма списка не копит погрешность', () => {
    const tenths = Array.from({ length: 10 }, () => 0.1);
    expect(tenths.reduce((sum, value) => sum + value, 0)).not.toBe(1);
    expect(sumMoney(tenths)).toBe(1);
    expect(sumMoney([])).toBe(0);
  });

  it('разность и округление дают два знака', () => {
    expect(subtractMoney(0.3, 0.1)).toBe(0.2);
    expect(subtractMoney(100, 100.01)).toBe(-0.01);
    expect(roundMoney(2 / 3)).toBe(0.67);
  });

  it('крупные суммы Decimal(12, 2) остаются точными', () => {
    const max = 9_999_999_999.99;
    expect(toMinorUnits(max)).toBe(999_999_999_999);
    expect(subtractMoney(max, 0.01)).toBe(9_999_999_999.98);
  });
});
