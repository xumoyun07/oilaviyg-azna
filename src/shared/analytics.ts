import { convertMinorToUzs, convertUzsMinorToCurrency } from './money';
import type { Budget, CurrencyCode, Transaction } from './types';

export type PacingStatus = 'on_track' | 'fast_pace' | 'exceeded';

export interface BudgetProgress {
  budget: Budget;
  spentMinor: number;
  limitMinor: number;
  remainingMinor: number;
  percentUsed: number;
  elapsedMonthPct: number;
  pacingStatus: PacingStatus;
  safeDailyAllowanceMinor: number;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  totalUzsMinor: number;
  sharePct: number;
  txCount: number;
  prevMonthUzsMinor: number;
  momDeltaPct: number | null;
  budgetProgress: BudgetProgress | null;
}

export interface DailySeriesPoint {
  day: number;
  date: string;
  expenseUzsMinor: number;
  incomeUzsMinor: number;
  cumulativeExpenseUzsMinor: number;
  idealPaceUzsMinor: number | null;
}

export interface MemberBreakdownItem {
  memberId: string;
  expenseUzsMinor: number;
  incomeUzsMinor: number;
  txCount: number;
  sharePct: number;
}

export interface MonthlySummary {
  monthKey: string;
  daysInMonth: number;
  totalIncomeUzsMinor: number;
  totalExpenseUzsMinor: number;
  savingsDepositUzsMinor: number;
  netBalanceUzsMinor: number;
  dailyAverageExpenseUzsMinor: number;
  prevMonthExpenseUzsMinor: number;
  /** True while the month is not over: the change is counted against the same days of the previous month. */
  isMomSameDays: boolean;
  momExpenseDeltaPct: number | null;
  overallBudget: BudgetProgress | null;
  categoryBreakdown: CategoryBreakdownItem[];
  dailySeries: DailySeriesPoint[];
  memberBreakdown: MemberBreakdownItem[];
}

export interface ComputeMonthlySummaryInput {
  monthKey: string;
  transactions: Transaction[];
  prevMonthTransactions: Transaction[];
  budgets: Budget[];
  ratesMap: Record<CurrencyCode, number>;
  todayIso: string;
  memberFilterId?: string | null;
}

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) {
    throw new RangeError(`Invalid monthKey: "${monthKey}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid month in monthKey: "${monthKey}"`);
  }
  return { year, month };
}

/** Return the exact number of calendar days in a `YYYY-MM` month. */
export function getDaysInMonth(monthKey: string): number {
  const { year, month } = parseMonthKey(monthKey);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Return the previous `YYYY-MM` month key. */
export function getPreviousMonthKey(monthKey: string): string {
  const { year, month } = parseMonthKey(monthKey);
  if (month === 1) {
    return `${String(year - 1).padStart(4, '0')}-12`;
  }
  return `${String(year).padStart(4, '0')}-${String(month - 1).padStart(2, '0')}`;
}

interface MonthTimingContext {
  daysInMonth: number;
  elapsedMonthPct: number;
  remainingDays: number;
  daysElapsed: number;
}

function getMonthTimingContext(monthKey: string, todayIso: string): MonthTimingContext {
  const daysInMonth = getDaysInMonth(monthKey);
  const currentMonthKey = todayIso.slice(0, 7);

  if (monthKey < currentMonthKey) {
    return {
      daysInMonth,
      elapsedMonthPct: 100,
      remainingDays: 1,
      daysElapsed: daysInMonth,
    };
  }

  if (monthKey > currentMonthKey) {
    return {
      daysInMonth,
      elapsedMonthPct: 0,
      remainingDays: daysInMonth,
      daysElapsed: daysInMonth,
    };
  }

  const parsedDay = Number(todayIso.slice(8, 10));
  const dayOfMonth = Number.isFinite(parsedDay)
    ? Math.min(daysInMonth, Math.max(1, Math.trunc(parsedDay)))
    : 1;

  return {
    daysInMonth,
    elapsedMonthPct: (dayOfMonth * 100) / daysInMonth,
    remainingDays: Math.max(1, daysInMonth - dayOfMonth + 1),
    daysElapsed: dayOfMonth,
  };
}

function isValidRate(rate: number | undefined): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
}

/**
 * Compute Plan vs Fact progress and pacing status for a single budget.
 * Same-currency transactions sum directly in native `amountMinor` (zero FX drift).
 * Cross-currency transactions convert from `uzsEquivalentMinor` using `ratesMap[budget.currency]`.
 */
export function computeBudgetProgress(
  budget: Budget,
  monthTransactions: Transaction[],
  ratesMap: Record<CurrencyCode, number>,
  todayIso: string,
): BudgetProgress {
  const timing = getMonthTimingContext(budget.monthKey, todayIso);

  let nativeSumMinor = 0;
  let otherUzsSumMinor = 0;

  for (const tx of monthTransactions) {
    if (tx.deletedAt !== null) continue;
    if (tx.type !== 'expense') continue;
    if (!tx.occurredOn.startsWith(budget.monthKey)) continue;
    if (budget.categoryId !== null && tx.categoryId !== budget.categoryId) continue;

    if (tx.currency === budget.currency) {
      nativeSumMinor += tx.amountMinor;
    } else {
      otherUzsSumMinor += tx.uzsEquivalentMinor;
    }
  }

  let convertedOtherMinor = 0;
  if (otherUzsSumMinor !== 0) {
    if (budget.currency === 'UZS') {
      convertedOtherMinor = otherUzsSumMinor;
    } else {
      const targetRate = ratesMap[budget.currency];
      if (isValidRate(targetRate)) {
        convertedOtherMinor = convertUzsMinorToCurrency(otherUzsSumMinor, targetRate);
      }
    }
  }

  const spentMinor = nativeSumMinor + convertedOtherMinor;
  const limitMinor = budget.limitMinor;
  const remainingMinor = limitMinor - spentMinor;
  const percentUsed = limitMinor > 0 ? (spentMinor * 100) / limitMinor : 0;

  let pacingStatus: PacingStatus = 'on_track';
  if (limitMinor > 0 && spentMinor > limitMinor) {
    pacingStatus = 'exceeded';
  } else if (
    limitMinor > 0 &&
    timing.elapsedMonthPct > 0 &&
    percentUsed > timing.elapsedMonthPct + 15
  ) {
    pacingStatus = 'fast_pace';
  }

  const safeDailyAllowanceMinor = Math.max(
    0,
    Math.floor((limitMinor - spentMinor) / timing.remainingDays),
  );

  return {
    budget,
    spentMinor,
    limitMinor,
    remainingMinor,
    percentUsed,
    elapsedMonthPct: timing.elapsedMonthPct,
    pacingStatus,
    safeDailyAllowanceMinor,
  };
}

/**
 * Compute full monthly summary including income, expenses, goal deposit separation,
 * MoM comparison, category breakdown, daily cumulative series, and member breakdown.
 */
export function computeMonthlySummary(
  input: ComputeMonthlySummaryInput,
): MonthlySummary {
  const {
    monthKey,
    transactions,
    prevMonthTransactions,
    budgets,
    ratesMap,
    todayIso,
    memberFilterId,
  } = input;

  const timing = getMonthTimingContext(monthKey, todayIso);
  const prevMonthKey = getPreviousMonthKey(monthKey);

  const activeMonthTx = transactions.filter(
    (tx) =>
      tx.deletedAt === null &&
      tx.occurredOn.startsWith(monthKey) &&
      (!memberFilterId || tx.memberId === memberFilterId),
  );

  const activePrevTx = prevMonthTransactions.filter(
    (tx) =>
      tx.deletedAt === null &&
      tx.occurredOn.startsWith(prevMonthKey) &&
      (!memberFilterId || tx.memberId === memberFilterId),
  );

  let totalIncomeUzsMinor = 0;
  let totalExpenseUzsMinor = 0;
  let savingsDepositUzsMinor = 0;

  const categoryTotals = new Map<string, { totalUzsMinor: number; txCount: number }>();
  const dailyIncome = new Array<number>(timing.daysInMonth).fill(0);
  const dailyExpense = new Array<number>(timing.daysInMonth).fill(0);
  const memberStats = new Map<
    string,
    { expenseUzsMinor: number; incomeUzsMinor: number; txCount: number }
  >();

  for (const tx of activeMonthTx) {
    const memberEntry = memberStats.get(tx.memberId) ?? {
      expenseUzsMinor: 0,
      incomeUzsMinor: 0,
      txCount: 0,
    };
    memberEntry.txCount += 1;

    const dayNum = Number(tx.occurredOn.slice(8, 10));
    const dayIdx =
      Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= timing.daysInMonth
        ? Math.trunc(dayNum) - 1
        : -1;

    if (tx.type === 'income') {
      totalIncomeUzsMinor += tx.uzsEquivalentMinor;
      memberEntry.incomeUzsMinor += tx.uzsEquivalentMinor;
      if (dayIdx >= 0) {
        dailyIncome[dayIdx] = (dailyIncome[dayIdx] ?? 0) + tx.uzsEquivalentMinor;
      }
    } else {
      totalExpenseUzsMinor += tx.uzsEquivalentMinor;
      memberEntry.expenseUzsMinor += tx.uzsEquivalentMinor;
      if (tx.sourceType === 'goal') {
        savingsDepositUzsMinor += tx.uzsEquivalentMinor;
      }
      if (dayIdx >= 0) {
        dailyExpense[dayIdx] = (dailyExpense[dayIdx] ?? 0) + tx.uzsEquivalentMinor;
      }

      const catEntry = categoryTotals.get(tx.categoryId) ?? {
        totalUzsMinor: 0,
        txCount: 0,
      };
      catEntry.totalUzsMinor += tx.uzsEquivalentMinor;
      catEntry.txCount += 1;
      categoryTotals.set(tx.categoryId, catEntry);
    }

    memberStats.set(tx.memberId, memberEntry);
  }

  const isMomSameDays =
    monthKey === todayIso.slice(0, 7) && timing.daysElapsed < timing.daysInMonth;
  let prevMonthExpenseUzsMinor = 0;
  let comparableExpenseUzsMinor = 0;
  const comparableCategoryTotals = new Map<string, number>();
  const prevCategoryTotals = new Map<string, number>();

  for (const tx of activePrevTx) {
    if (tx.type !== 'expense') continue;
    prevMonthExpenseUzsMinor += tx.uzsEquivalentMinor;
    prevCategoryTotals.set(
      tx.categoryId,
      (prevCategoryTotals.get(tx.categoryId) ?? 0) + tx.uzsEquivalentMinor,
    );
    if (isMomSameDays && Number(tx.occurredOn.slice(8, 10)) > timing.daysElapsed) continue;
    comparableExpenseUzsMinor += tx.uzsEquivalentMinor;
    comparableCategoryTotals.set(
      tx.categoryId,
      (comparableCategoryTotals.get(tx.categoryId) ?? 0) + tx.uzsEquivalentMinor,
    );
  }

  const netBalanceUzsMinor = totalIncomeUzsMinor - totalExpenseUzsMinor;
  const dailyAverageExpenseUzsMinor = Math.round(
    totalExpenseUzsMinor / Math.max(1, timing.daysElapsed),
  );
  const momExpenseDeltaPct =
    comparableExpenseUzsMinor > 0
      ? ((totalExpenseUzsMinor - comparableExpenseUzsMinor) / comparableExpenseUzsMinor) *
        100
      : null;

  // Deduplicate active budgets per target (overall null vs categoryId) by latest updatedAt
  let overallBudgetRow: Budget | null = null;
  const categoryBudgets = new Map<string, Budget>();

  for (const budget of budgets) {
    if (budget.deletedAt !== null || budget.monthKey !== monthKey) continue;
    if (budget.categoryId === null) {
      if (!overallBudgetRow || budget.updatedAt > overallBudgetRow.updatedAt) {
        overallBudgetRow = budget;
      }
    } else {
      const existing = categoryBudgets.get(budget.categoryId);
      if (!existing || budget.updatedAt > existing.updatedAt) {
        categoryBudgets.set(budget.categoryId, budget);
      }
    }
  }

  const overallBudget = overallBudgetRow
    ? computeBudgetProgress(overallBudgetRow, activeMonthTx, ratesMap, todayIso)
    : null;

  const categoryIds = new Set<string>([
    ...categoryTotals.keys(),
    ...categoryBudgets.keys(),
  ]);

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(categoryIds).map(
    (categoryId) => {
      const current = categoryTotals.get(categoryId) ?? {
        totalUzsMinor: 0,
        txCount: 0,
      };
      const prevUzs = prevCategoryTotals.get(categoryId) ?? 0;
      const comparableUzs = comparableCategoryTotals.get(categoryId) ?? 0;
      const budgetRow = categoryBudgets.get(categoryId) ?? null;

      return {
        categoryId,
        totalUzsMinor: current.totalUzsMinor,
        sharePct:
          totalExpenseUzsMinor > 0
            ? (current.totalUzsMinor * 100) / totalExpenseUzsMinor
            : 0,
        txCount: current.txCount,
        prevMonthUzsMinor: prevUzs,
        momDeltaPct:
          comparableUzs > 0
            ? ((current.totalUzsMinor - comparableUzs) / comparableUzs) * 100
            : null,
        budgetProgress: budgetRow
          ? computeBudgetProgress(budgetRow, activeMonthTx, ratesMap, todayIso)
          : null,
      };
    },
  );

  categoryBreakdown.sort((a, b) => {
    if (b.totalUzsMinor !== a.totalUzsMinor) {
      return b.totalUzsMinor - a.totalUzsMinor;
    }
    const bLimit = b.budgetProgress?.limitMinor ?? 0;
    const aLimit = a.budgetProgress?.limitMinor ?? 0;
    if (bLimit !== aLimit) {
      return bLimit - aLimit;
    }
    return a.categoryId.localeCompare(b.categoryId);
  });

  let overallLimitUzsMinor: number | null = null;
  if (overallBudget) {
    if (overallBudget.budget.currency === 'UZS') {
      overallLimitUzsMinor = overallBudget.limitMinor;
    } else {
      const rate = ratesMap[overallBudget.budget.currency];
      if (isValidRate(rate)) {
        overallLimitUzsMinor = convertMinorToUzs(overallBudget.limitMinor, rate);
      }
    }
  }

  let cumulativeExpenseUzsMinor = 0;
  const dailySeries: DailySeriesPoint[] = [];
  for (let idx = 0; idx < timing.daysInMonth; idx++) {
    const day = idx + 1;
    const expenseUzsMinor = dailyExpense[idx] ?? 0;
    const incomeUzsMinor = dailyIncome[idx] ?? 0;
    cumulativeExpenseUzsMinor += expenseUzsMinor;

    dailySeries.push({
      day,
      date: `${monthKey}-${String(day).padStart(2, '0')}`,
      expenseUzsMinor,
      incomeUzsMinor,
      cumulativeExpenseUzsMinor,
      idealPaceUzsMinor:
        overallLimitUzsMinor !== null
          ? Math.round((overallLimitUzsMinor * day) / timing.daysInMonth)
          : null,
    });
  }

  const memberBreakdown: MemberBreakdownItem[] = Array.from(memberStats.entries()).map(
    ([memberId, stats]) => ({
      memberId,
      expenseUzsMinor: stats.expenseUzsMinor,
      incomeUzsMinor: stats.incomeUzsMinor,
      txCount: stats.txCount,
      sharePct:
        totalExpenseUzsMinor > 0
          ? (stats.expenseUzsMinor * 100) / totalExpenseUzsMinor
          : 0,
    }),
  );

  memberBreakdown.sort((a, b) => {
    if (b.expenseUzsMinor !== a.expenseUzsMinor) {
      return b.expenseUzsMinor - a.expenseUzsMinor;
    }
    if (b.incomeUzsMinor !== a.incomeUzsMinor) {
      return b.incomeUzsMinor - a.incomeUzsMinor;
    }
    return a.memberId.localeCompare(b.memberId);
  });

  return {
    monthKey,
    daysInMonth: timing.daysInMonth,
    totalIncomeUzsMinor,
    totalExpenseUzsMinor,
    savingsDepositUzsMinor,
    netBalanceUzsMinor,
    dailyAverageExpenseUzsMinor,
    prevMonthExpenseUzsMinor,
    isMomSameDays,
    momExpenseDeltaPct,
    overallBudget,
    categoryBreakdown,
    dailySeries,
    memberBreakdown,
  };
}
