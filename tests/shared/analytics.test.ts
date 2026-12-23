import { describe, expect, it } from 'vitest';
import {
  computeBudgetProgress,
  computeMonthlySummary,
  getDaysInMonth,
  getPreviousMonthKey,
} from '../../src/shared/analytics';
import type { Budget, CurrencyCode, Transaction } from '../../src/shared/types';

const DEFAULT_RATES: Record<CurrencyCode, number> = {
  UZS: 1,
  USD: 12500,
  RUB: 135,
  EUR: 13800,
};

function makeBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: 'budget-1',
    familyId: 'fam-1',
    monthKey: '2026-04',
    categoryId: 'cat-food',
    limitMinor: 10000000,
    currency: 'UZS',
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: `tx-${Math.random().toString(36).slice(2, 8)}`,
    familyId: 'fam-1',
    memberId: 'mem-1',
    type: 'expense',
    amountMinor: 1000000,
    currency: 'UZS',
    rateToUzs: 1,
    uzsEquivalentMinor: 1000000,
    categoryId: 'cat-food',
    occurredOn: '2026-04-10',
    note: null,
    paymentMethod: 'card',
    sourceType: 'manual',
    sourceId: null,
    createdAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-10T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('Monthly Analytics Engine', () => {
  it('same-currency USD rent budget ($500) stays exactly 100% when USD/UZS rate jumps 20% mid-month', () => {
    const rentBudget = makeBudget({
      id: 'budget-rent',
      monthKey: '2026-03',
      categoryId: 'cat-rent',
      limitMinor: 50000, // $500.00
      currency: 'USD',
    });

    const rentTx = makeTx({
      id: 'tx-rent',
      categoryId: 'cat-rent',
      occurredOn: '2026-03-02',
      amountMinor: 50000, // $500.00
      currency: 'USD',
      rateToUzs: 12000,
      uzsEquivalentMinor: 600000000, // 6 000 000 so'm at time of payment
    });

    // Mid-month USD/UZS jumps +20% (12000 -> 14400)
    const jumpedRates: Record<CurrencyCode, number> = {
      ...DEFAULT_RATES,
      USD: 14400,
    };

    // Deleted or income transactions in the same category must be ignored
    const deletedTx = makeTx({
      id: 'tx-deleted',
      categoryId: 'cat-rent',
      occurredOn: '2026-03-05',
      amountMinor: 10000,
      currency: 'USD',
      rateToUzs: 14400,
      uzsEquivalentMinor: 144000000,
      deletedAt: '2026-03-06T00:00:00.000Z',
    });
    const incomeTx = makeTx({
      id: 'tx-income',
      type: 'income',
      categoryId: 'cat-rent',
      occurredOn: '2026-03-07',
      amountMinor: 10000,
      currency: 'USD',
      rateToUzs: 14400,
      uzsEquivalentMinor: 144000000,
    });

    const progress = computeBudgetProgress(
      rentBudget,
      [rentTx, deletedTx, incomeTx],
      jumpedRates,
      '2026-03-31',
    );

    expect(progress.spentMinor).toBe(50000);
    expect(progress.limitMinor).toBe(50000);
    expect(progress.remainingMinor).toBe(0);
    expect(progress.percentUsed).toBe(100);
    expect(progress.pacingStatus).toBe('on_track');
  });

  it('mixed-currency (UZS + USD) expenses inside a USD category budget convert cleanly without losing native USD precision', () => {
    const foodUsdBudget = makeBudget({
      id: 'budget-food-usd',
      monthKey: '2026-04',
      categoryId: 'cat-food',
      limitMinor: 40000, // $400.00
      currency: 'USD',
    });

    // Native USD expense recorded earlier when rate was 12500
    const usdTx = makeTx({
      categoryId: 'cat-food',
      occurredOn: '2026-04-02',
      amountMinor: 15000, // $150.00
      currency: 'USD',
      rateToUzs: 12500,
      uzsEquivalentMinor: 187500000,
    });

    // UZS expense recorded in the same month
    const uzsTx = makeTx({
      categoryId: 'cat-food',
      occurredOn: '2026-04-08',
      amountMinor: 130000000, // 1 300 000 so'm
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 130000000,
    });

    // Active USD rate is 13000 => 1 300 000 so'm converts to $100.00 (10000 minor),
    // while the native $150.00 stays exact at 15000 minor.
    const activeRates: Record<CurrencyCode, number> = {
      ...DEFAULT_RATES,
      USD: 13000,
    };

    const progress = computeBudgetProgress(
      foodUsdBudget,
      [usdTx, uzsTx],
      activeRates,
      '2026-04-25',
    );

    expect(progress.spentMinor).toBe(25000);
    expect(progress.remainingMinor).toBe(15000);
    expect(progress.percentUsed).toBeCloseTo(62.5, 4);
  });

  it('pacing flags fast_pace on Day 12 of 30 (40% elapsed) when 60% of budget is spent, and exceeded above 100%', () => {
    const budget = makeBudget({
      monthKey: '2026-04',
      categoryId: 'cat-transport',
      limitMinor: 10000000, // 100 000 so'm
      currency: 'UZS',
    });

    const tx60 = makeTx({
      categoryId: 'cat-transport',
      occurredOn: '2026-04-12',
      amountMinor: 6000000,
      uzsEquivalentMinor: 6000000,
    });

    const fastPace = computeBudgetProgress(
      budget,
      [tx60],
      DEFAULT_RATES,
      '2026-04-12',
    );
    expect(fastPace.elapsedMonthPct).toBeCloseTo(40, 4);
    expect(fastPace.percentUsed).toBeCloseTo(60, 4);
    expect(fastPace.pacingStatus).toBe('fast_pace');

    // Boundary: 55% used at 40% elapsed (not strictly > elapsed + 15) stays on_track
    const tx55 = makeTx({
      categoryId: 'cat-transport',
      occurredOn: '2026-04-12',
      amountMinor: 5500000,
      uzsEquivalentMinor: 5500000,
    });
    const boundary = computeBudgetProgress(
      budget,
      [tx55],
      DEFAULT_RATES,
      '2026-04-12',
    );
    expect(boundary.pacingStatus).toBe('on_track');

    // Exceeded: > 100%
    const tx110 = makeTx({
      categoryId: 'cat-transport',
      occurredOn: '2026-04-12',
      amountMinor: 11000000,
      uzsEquivalentMinor: 11000000,
    });
    const exceeded = computeBudgetProgress(
      budget,
      [tx110],
      DEFAULT_RATES,
      '2026-04-12',
    );
    expect(exceeded.percentUsed).toBeCloseTo(110, 4);
    expect(exceeded.pacingStatus).toBe('exceeded');
    expect(exceeded.remainingMinor).toBe(-1000000);
  });

  it('monthly summary includes goal deposits in totalExpenseUzsMinor while separating savingsDepositUzsMinor, and computes MoM delta + dailySeries + memberBreakdown', () => {
    const transactions: Transaction[] = [
      makeTx({
        id: 'tx-inc-1',
        memberId: 'mem-1',
        type: 'income',
        categoryId: 'cat-salary',
        occurredOn: '2026-04-01',
        amountMinor: 500000000, // 5 000 000 so'm
        uzsEquivalentMinor: 500000000,
      }),
      makeTx({
        id: 'tx-exp-food',
        memberId: 'mem-1',
        type: 'expense',
        categoryId: 'cat-food',
        occurredOn: '2026-04-05',
        amountMinor: 100000000, // 1 000 000 so'm
        uzsEquivalentMinor: 100000000,
        sourceType: 'manual',
      }),
      makeTx({
        id: 'tx-exp-goal',
        memberId: 'mem-2',
        type: 'expense',
        categoryId: 'cat-savings',
        occurredOn: '2026-04-10',
        amountMinor: 50000000, // 500 000 so'm
        uzsEquivalentMinor: 50000000,
        sourceType: 'goal',
        sourceId: 'goal-1',
      }),
      makeTx({
        id: 'tx-deleted',
        memberId: 'mem-2',
        type: 'expense',
        categoryId: 'cat-food',
        occurredOn: '2026-04-11',
        amountMinor: 99900000,
        uzsEquivalentMinor: 99900000,
        deletedAt: '2026-04-12T00:00:00.000Z',
      }),
    ];

    const prevMonthTransactions: Transaction[] = [
      makeTx({
        id: 'tx-prev-food',
        memberId: 'mem-1',
        type: 'expense',
        categoryId: 'cat-food',
        occurredOn: '2026-03-14',
        amountMinor: 80000000, // 800 000 so'm
        uzsEquivalentMinor: 80000000,
      }),
      makeTx({
        id: 'tx-prev-other',
        memberId: 'mem-2',
        type: 'expense',
        categoryId: 'cat-utilities',
        occurredOn: '2026-03-20',
        amountMinor: 20000000, // 200 000 so'm
        uzsEquivalentMinor: 20000000,
      }),
    ];

    const budgets: Budget[] = [
      makeBudget({
        id: 'b-overall',
        monthKey: '2026-04',
        categoryId: null,
        limitMinor: 300000000, // 3 000 000 so'm
        currency: 'UZS',
      }),
      makeBudget({
        id: 'b-food',
        monthKey: '2026-04',
        categoryId: 'cat-food',
        limitMinor: 120000000, // 1 200 000 so'm
        currency: 'UZS',
      }),
    ];

    const summary = computeMonthlySummary({
      monthKey: '2026-04',
      transactions,
      prevMonthTransactions,
      budgets,
      ratesMap: DEFAULT_RATES,
      todayIso: '2026-04-15',
    });

    expect(summary.monthKey).toBe('2026-04');
    expect(summary.daysInMonth).toBe(30);
    expect(summary.totalIncomeUzsMinor).toBe(500000000);
    expect(summary.totalExpenseUzsMinor).toBe(150000000);
    expect(summary.savingsDepositUzsMinor).toBe(50000000);
    expect(summary.netBalanceUzsMinor).toBe(350000000);
    expect(summary.dailyAverageExpenseUzsMinor).toBe(10000000); // 150M / 15 days
    expect(summary.prevMonthExpenseUzsMinor).toBe(100000000);
    // 15 days of April against the first 15 days of March: 80M. The whole of March was 100M.
    expect(summary.isMomSameDays).toBe(true);
    expect(summary.momExpenseDeltaPct).toBeCloseTo(87.5, 4);
    const afterwards = computeMonthlySummary({
      monthKey: '2026-04',
      transactions,
      prevMonthTransactions,
      budgets,
      ratesMap: DEFAULT_RATES,
      todayIso: '2026-05-02',
    });
    expect(afterwards.isMomSameDays).toBe(false);
    expect(afterwards.momExpenseDeltaPct).toBeCloseTo(50, 4);

    expect(summary.overallBudget?.limitMinor).toBe(300000000);
    expect(summary.overallBudget?.spentMinor).toBe(150000000);

    // Category breakdown
    expect(summary.categoryBreakdown).toHaveLength(2);
    const foodCat = summary.categoryBreakdown.find((c) => c.categoryId === 'cat-food');
    expect(foodCat).toBeDefined();
    expect(foodCat?.totalUzsMinor).toBe(100000000);
    expect(foodCat?.sharePct).toBeCloseTo(66.6667, 2);
    expect(foodCat?.prevMonthUzsMinor).toBe(80000000);
    expect(foodCat?.momDeltaPct).toBeCloseTo(25, 4);
    expect(foodCat?.budgetProgress?.budget.id).toBe('b-food');

    const savingsCat = summary.categoryBreakdown.find((c) => c.categoryId === 'cat-savings');
    expect(savingsCat?.totalUzsMinor).toBe(50000000);
    expect(savingsCat?.momDeltaPct).toBeNull();
    expect(savingsCat?.budgetProgress).toBeNull();

    // Daily series
    expect(summary.dailySeries).toHaveLength(30);
    expect(summary.dailySeries[0]).toMatchObject({
      day: 1,
      date: '2026-04-01',
      incomeUzsMinor: 500000000,
      expenseUzsMinor: 0,
      cumulativeExpenseUzsMinor: 0,
      idealPaceUzsMinor: 10000000,
    });
    expect(summary.dailySeries[4]).toMatchObject({
      day: 5,
      date: '2026-04-05',
      expenseUzsMinor: 100000000,
      cumulativeExpenseUzsMinor: 100000000,
    });
    expect(summary.dailySeries[9]).toMatchObject({
      day: 10,
      date: '2026-04-10',
      expenseUzsMinor: 50000000,
      cumulativeExpenseUzsMinor: 150000000,
      idealPaceUzsMinor: 100000000,
    });
    expect(summary.dailySeries[29]?.idealPaceUzsMinor).toBe(300000000);

    // Member breakdown
    expect(summary.memberBreakdown).toHaveLength(2);
    expect(summary.memberBreakdown[0]).toMatchObject({
      memberId: 'mem-1',
      expenseUzsMinor: 100000000,
      incomeUzsMinor: 500000000,
      txCount: 2,
    });
    expect(summary.memberBreakdown[0]?.sharePct).toBeCloseTo(66.6667, 2);
    expect(summary.memberBreakdown[1]).toMatchObject({
      memberId: 'mem-2',
      expenseUzsMinor: 50000000,
      incomeUzsMinor: 0,
      txCount: 1,
    });
  });

  it('safeDailyAllowanceMinor handles the last day of month (day 31/31) without divide-by-zero and clamps overspend to 0', () => {
    const budget = makeBudget({
      monthKey: '2026-03',
      categoryId: 'cat-food',
      limitMinor: 10000000,
      currency: 'UZS',
    });

    const underBudgetTx = makeTx({
      categoryId: 'cat-food',
      occurredOn: '2026-03-31',
      amountMinor: 4000000,
      uzsEquivalentMinor: 4000000,
    });

    const underProgress = computeBudgetProgress(
      budget,
      [underBudgetTx],
      DEFAULT_RATES,
      '2026-03-31',
    );
    expect(underProgress.elapsedMonthPct).toBe(100);
    expect(underProgress.safeDailyAllowanceMinor).toBe(6000000);
    expect(Number.isFinite(underProgress.safeDailyAllowanceMinor)).toBe(true);

    const overBudgetTx = makeTx({
      categoryId: 'cat-food',
      occurredOn: '2026-03-31',
      amountMinor: 12500000,
      uzsEquivalentMinor: 12500000,
    });

    const overProgress = computeBudgetProgress(
      budget,
      [overBudgetTx],
      DEFAULT_RATES,
      '2026-03-31',
    );
    expect(overProgress.safeDailyAllowanceMinor).toBe(0);
    expect(overProgress.pacingStatus).toBe('exceeded');

    expect(getDaysInMonth('2024-02')).toBe(29);
    expect(getDaysInMonth('2026-02')).toBe(28);
    expect(getPreviousMonthKey('2026-01')).toBe('2025-12');
  });
});
