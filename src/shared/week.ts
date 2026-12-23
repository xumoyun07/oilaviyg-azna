/** Calendar weeks, Monday to Sunday, on plain YYYY-MM-DD strings. */
import { getIsoWeekday } from './recurrence';
import type { Transaction } from './types';

export interface WeekDayPoint {
  date: string;
  expenseUzsMinor: number;
  incomeUzsMinor: number;
}

export function addDaysIso(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday of the week that holds the date. */
export function getWeekStart(dateIso: string): string {
  return addDaysIso(dateIso, 1 - getIsoWeekday(dateIso));
}

/** A week on the edge belongs to both months. */
export function weekTouchesMonth(weekStart: string, monthKey: string): boolean {
  return (
    weekStart.startsWith(monthKey) || addDaysIso(weekStart, 6).startsWith(monthKey)
  );
}

/** The week to open for a month: the one with today, or the first one of the month. */
export function getDefaultWeekStart(monthKey: string, todayIso: string): string {
  return getWeekStart(todayIso.startsWith(monthKey) ? todayIso : `${monthKey}-01`);
}

export function computeWeekSeries(
  weekStart: string,
  transactions: readonly Transaction[],
): WeekDayPoint[] {
  const days: WeekDayPoint[] = Array.from({ length: 7 }, (_, idx) => ({
    date: addDaysIso(weekStart, idx),
    expenseUzsMinor: 0,
    incomeUzsMinor: 0,
  }));
  const byDate = new Map(days.map((day) => [day.date, day]));
  for (const tx of transactions) {
    if (tx.deletedAt !== null) continue;
    const day = byDate.get(tx.occurredOn);
    if (!day) continue;
    if (tx.type === 'income') day.incomeUzsMinor += tx.uzsEquivalentMinor;
    else day.expenseUzsMinor += tx.uzsEquivalentMinor;
  }
  return days;
}
