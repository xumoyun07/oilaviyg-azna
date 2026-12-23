import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../src/shared/types';
import {
  addDaysIso,
  computeWeekSeries,
  getDefaultWeekStart,
  getWeekStart,
  weekTouchesMonth,
} from '../../src/shared/week';
import { formatLocalizedDateRange } from '../../src/client/i18n/use-i18n';

const tx = (over: Partial<Transaction>): Transaction =>
  ({
    id: 'x',
    type: 'expense',
    uzsEquivalentMinor: 100,
    occurredOn: '2026-12-01',
    deletedAt: null,
    ...over,
  }) as Transaction;

describe('calendar week', () => {
  it('starts on Monday, Sunday closes the week', () => {
    expect(getWeekStart('2026-12-21')).toBe('2026-12-21');
    expect(getWeekStart('2026-12-24')).toBe('2026-12-21');
    expect(getWeekStart('2026-12-27')).toBe('2026-12-21');
  });

  it('crosses months, years and 29 February', () => {
    expect(getWeekStart('2027-01-01')).toBe('2026-12-28');
    expect(addDaysIso('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('counts a week on the edge in both months', () => {
    expect(weekTouchesMonth('2026-11-30', '2026-11')).toBe(true);
    expect(weekTouchesMonth('2026-11-30', '2026-12')).toBe(true);
    expect(weekTouchesMonth('2026-11-23', '2026-12')).toBe(false);
  });

  it('opens the week with today, in another month the first one', () => {
    expect(getDefaultWeekStart('2026-12', '2026-12-24')).toBe('2026-12-21');
    expect(getDefaultWeekStart('2026-10', '2026-12-24')).toBe('2026-09-28');
  });

  it('sums seven days across the edge of a month and skips deleted entries', () => {
    const series = computeWeekSeries('2026-11-30', [
      tx({ occurredOn: '2026-11-30' }),
      tx({ occurredOn: '2026-12-01', uzsEquivalentMinor: 250 }),
      tx({ occurredOn: '2026-12-01', uzsEquivalentMinor: 50 }),
      tx({ occurredOn: '2026-12-06', type: 'income', uzsEquivalentMinor: 900 }),
      tx({ occurredOn: '2026-12-02', deletedAt: '2026-12-02T00:00:00.000Z' }),
      tx({ occurredOn: '2026-12-07' }),
    ]);
    expect(series.map((d) => d.expenseUzsMinor)).toEqual([100, 300, 0, 0, 0, 0, 0]);
    expect(series.map((d) => d.incomeUzsMinor)).toEqual([0, 0, 0, 0, 0, 0, 900]);
  });

  it('writes a range as short as the dates allow', () => {
    expect(formatLocalizedDateRange('2026-12-21', '2026-12-27', 'uz')).toBe('21–27 Dek 2026');
    expect(formatLocalizedDateRange('2026-12-21', '2026-12-27', 'en')).toBe('Dec 21–27, 2026');
    expect(formatLocalizedDateRange('2026-11-30', '2026-12-06', 'ru')).toBe('30 ноя – 6 дек 2026');
    expect(formatLocalizedDateRange('2026-11-30', '2026-12-06', 'en')).toBe('Nov 30 – Dec 6, 2026');
    expect(formatLocalizedDateRange('2026-12-28', '2027-01-03', 'uz')).toBe('28 Dek 2026 – 3 Yan 2027');
  });
});
