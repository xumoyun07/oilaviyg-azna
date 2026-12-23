import { describe, expect, it } from 'vitest';
import type { RecurringPayment } from '../../src/shared/types';
import {
  getIsoWeekKey,
  getOccurrencesForMonth,
  getOccurrencePendingStatus,
  isValidRecurringPeriodKey,
} from '../../src/shared/recurrence';

const base: RecurringPayment = {
  id: 'rec-1',
  familyId: 'fam-1',
  title: 'Bill',
  categoryId: 'cat-1',
  expectedAmountMinor: 100000,
  currency: 'UZS',
  frequency: 'monthly',
  dayOfMonth: 31,
  startDate: '2026-01-01',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
};

describe('Recurring schedule helper', () => {
  it('generates one monthly occurrence clamped to the month length', () => {
    const occurrences = getOccurrencesForMonth(base, '2026-02');
    expect(occurrences).toEqual([{ periodKey: '2026-02', dueDate: '2026-02-28' }]);
  });

  it('generates ISO-week occurrences and respects startDate', () => {
    const weekly: RecurringPayment = {
      ...base,
      frequency: 'weekly',
      dayOfWeek: 1,
      startDate: '2026-05-01',
    };
    const allMay = getOccurrencesForMonth(weekly, '2026-05');
    expect(allMay.map((o) => o.dueDate)).toEqual([
      '2026-05-04',
      '2026-05-11',
      '2026-05-18',
      '2026-05-25',
    ]);
    expect(allMay.map((o) => o.periodKey)).toEqual([
      '2026-W19',
      '2026-W20',
      '2026-W21',
      '2026-W22',
    ]);
    expect(getIsoWeekKey('2026-05-04')).toBe('2026-W19');

    const laterStart = getOccurrencesForMonth(
      { ...weekly, startDate: '2026-05-12' },
      '2026-05',
    );
    expect(laterStart.map((o) => o.dueDate)).toEqual(['2026-05-18', '2026-05-25']);
  });

  it('generates yearly occurrences only in the configured month and year', () => {
    const yearly: RecurringPayment = {
      ...base,
      frequency: 'yearly',
      dayOfMonth: 15,
      monthOfYear: 3,
      startDate: '2025-01-01',
    };
    expect(getOccurrencesForMonth(yearly, '2026-03')).toEqual([
      { periodKey: '2026', dueDate: '2026-03-15' },
    ]);
    expect(getOccurrencesForMonth(yearly, '2026-04')).toEqual([]);
  });

  it('validates period keys and computes pending statuses', () => {
    expect(isValidRecurringPeriodKey('2026-W19')).toBe(true);
    expect(isValidRecurringPeriodKey('2026-05')).toBe(true);
    expect(isValidRecurringPeriodKey('2026')).toBe(true);
    expect(isValidRecurringPeriodKey('2026-W54')).toBe(false);
    expect(getOccurrencePendingStatus('2026-05-01', '2026-05-02')).toBe('overdue');
    expect(getOccurrencePendingStatus('2026-05-06', '2026-05-02')).toBe('due_soon');
    expect(getOccurrencePendingStatus('2026-05-20', '2026-05-02')).toBe('upcoming');
  });
});
