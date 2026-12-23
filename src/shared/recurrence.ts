/** Shared pure helpers for real weekly / monthly / yearly recurring schedules. */
import type { RecurringPayment } from './types';

export interface RecurringOccurrence {
  periodKey: string;
  dueDate: string;
}

export type RecurringOccurrenceStatus = 'overdue' | 'due_soon' | 'upcoming';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function daysInMonthKey(monthKey: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return 30;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return 30;
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidIsoDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** ISO weekday: Monday = 1 ... Sunday = 7. */
export function getIsoWeekday(dateIso: string): number {
  const parsed = new Date(`${dateIso}T00:00:00.000Z`);
  const day = parsed.getUTCDay();
  return day === 0 ? 7 : day;
}

/** ISO week key (YYYY-Www) for a calendar date. */
export function getIsoWeekKey(dateIso: string): string {
  const parsed = new Date(`${dateIso}T00:00:00.000Z`);
  const dayNum = parsed.getUTCDay() || 7;
  parsed.setUTCDate(parsed.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(parsed.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((parsed.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${parsed.getUTCFullYear()}-W${pad2(week)}`;
}

export function isValidRecurringPeriodKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (/^\d{4}$/.test(value)) return true;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return true;
  if (/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(value)) return true;
  return false;
}

export function getRecurringStartDate(payment: Pick<RecurringPayment, 'startDate'>): string {
  return payment.startDate && isValidIsoDateString(payment.startDate)
    ? payment.startDate
    : '1970-01-01';
}

export function getRecurringDayOfWeek(
  payment: Pick<RecurringPayment, 'startDate' | 'dayOfWeek'>,
): number {
  if (
    typeof payment.dayOfWeek === 'number' &&
    Number.isInteger(payment.dayOfWeek) &&
    payment.dayOfWeek >= 1 &&
    payment.dayOfWeek <= 7
  ) {
    return payment.dayOfWeek;
  }
  return getIsoWeekday(getRecurringStartDate(payment));
}

export function getRecurringMonthOfYear(
  payment: Pick<RecurringPayment, 'startDate' | 'monthOfYear'>,
): number {
  if (
    typeof payment.monthOfYear === 'number' &&
    Number.isInteger(payment.monthOfYear) &&
    payment.monthOfYear >= 1 &&
    payment.monthOfYear <= 12
  ) {
    return payment.monthOfYear;
  }
  return Number(getRecurringStartDate(payment).slice(5, 7)) || 1;
}

/**
 * Return every occurrence of a recurring template whose due date falls inside
 * the given `YYYY-MM` month. Weekly templates can have 4-5 occurrences in a
 * month; monthly/yearly have at most one.
 */
export function getOccurrencesForMonth(
  payment: RecurringPayment,
  monthKey: string,
): RecurringOccurrence[] {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return [];
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return [];

  const startDate = getRecurringStartDate(payment);
  const days = daysInMonthKey(monthKey);
  const occurrences: RecurringOccurrence[] = [];

  if (payment.frequency === 'weekly') {
    const weekday = getRecurringDayOfWeek(payment);
    for (let day = 1; day <= days; day += 1) {
      const dueDate = `${year}-${pad2(month)}-${pad2(day)}`;
      if (dueDate < startDate) continue;
      if (getIsoWeekday(dueDate) !== weekday) continue;
      occurrences.push({ periodKey: getIsoWeekKey(dueDate), dueDate });
    }
    return occurrences;
  }

  if (payment.frequency === 'yearly') {
    const targetMonth = getRecurringMonthOfYear(payment);
    if (targetMonth !== month) return [];
    const dueDay = Math.min(Math.max(1, payment.dayOfMonth || 1), days);
    const dueDate = `${year}-${pad2(month)}-${pad2(dueDay)}`;
    if (dueDate >= startDate) {
      occurrences.push({ periodKey: String(year), dueDate });
    }
    return occurrences;
  }

  if (payment.frequency === 'monthly') {
    const dueDay = Math.min(Math.max(1, payment.dayOfMonth || 1), days);
    const dueDate = `${year}-${pad2(month)}-${pad2(dueDay)}`;
    if (dueDate >= startDate) {
      occurrences.push({ periodKey: monthKey, dueDate });
    }
  }

  return occurrences;
}

/** Status for an unpaid occurrence relative to a local `YYYY-MM-DD` date. */
export function getOccurrencePendingStatus(
  dueDate: string,
  todayIso: string,
): RecurringOccurrenceStatus {
  if (dueDate < todayIso) return 'overdue';
  const dueMs = Date.parse(`${dueDate}T00:00:00.000Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00.000Z`);
  if (!Number.isFinite(dueMs) || !Number.isFinite(todayMs)) return 'upcoming';
  const diffDays = Math.round((dueMs - todayMs) / 86400000);
  if (diffDays <= 5) return 'due_soon';
  return 'upcoming';
}

export function getFrequencyLabelKey(frequency: RecurringPayment['frequency']):
  | 'recurring.monthly'
  | 'recurring.weekly'
  | 'recurring.yearly' {
  if (frequency === 'weekly') return 'recurring.weekly';
  if (frequency === 'yearly') return 'recurring.yearly';
  return 'recurring.monthly';
}
