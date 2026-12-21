import { describe, it, expect } from 'vitest';
import {
  toMinor,
  fromMinor,
  evaluateAmountExpression,
  convertMinorToUzs,
  convertUzsMinorToCurrency,
  computeAppliedParentMinor,
  formatMoney,
  isSafeMinorAmount,
  MAX_SAFE_MINOR,
} from '../../src/shared/money';

describe('money utilities', () => {
  it('converts amounts to/from exact minor units without float drift', () => {
    expect(toMinor(19.99)).toBe(1999);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor(1250000)).toBe(125000000);
    expect(fromMinor(125000000)).toBe(1250000);
    expect(fromMinor(1999)).toBe(19.99);
  });

  it('evaluates safe inline math expressions and rejects unsafe input', () => {
    expect(evaluateAmountExpression('45000 + 12000')).toBe(57000);
    expect(evaluateAmountExpression('150000 - 25000 + 5000')).toBe(130000);
    expect(evaluateAmountExpression('12.5 * 4')).toBe(50);
    expect(evaluateAmountExpression('12,50 + 7,5')).toBe(20);
    expect(evaluateAmountExpression('100 000 + 25 000')).toBe(125000);
    expect(evaluateAmountExpression('(100 + 50) * 2 / 3')).toBe(100);
    expect(evaluateAmountExpression('alert(1)')).toBeNull();
    expect(evaluateAmountExpression('10 / 0')).toBeNull();
    expect(evaluateAmountExpression('')).toBeNull();
    expect(evaluateAmountExpression('10 + ')).toBeNull();
    expect(isSafeMinorAmount(10000)).toBe(true);
    expect(isSafeMinorAmount(0)).toBe(false);
    expect(isSafeMinorAmount(MAX_SAFE_MINOR + 1)).toBe(false);
  });

  it('converts currencies cleanly and computes frozen applied_parent_amount_minor', () => {
    expect(convertMinorToUzs(10000, 12800)).toBe(128000000); // $100 -> 1,280,000 UZS
    expect(convertUzsMinorToCurrency(128000000, 12800)).toBe(10000); // -> $100
    // Paying 640,000 UZS toward a USD debt at 12,800 UZS/USD = $50.00 (5000 minor)
    expect(computeAppliedParentMinor(64000000, 1, 12800)).toBe(5000);
    // Same-currency payment preserves exact minor amount without rounding drift
    expect(computeAppliedParentMinor(5000, 12800, 12800)).toBe(5000);
  });

  it('formats UZS with 0 decimals and USD/RUB/EUR with 2 decimals using space separators', () => {
    expect(formatMoney(125000000, 'UZS', 'uz')).toBe("1 250 000 so'm");
    expect(formatMoney(12050, 'USD', 'en')).toBe('$120.50');
    expect(formatMoney(450000, 'RUB', 'ru')).toBe('4 500.00 ₽');
    expect(formatMoney(8500, 'EUR', 'uz')).toBe('€85.00');
    expect(formatMoney(-125000000, 'UZS', 'uz')).toBe("-1 250 000 so'm");
    expect(formatMoney(-12050, 'USD', 'en')).toBe('-$120.50');
  });
});
