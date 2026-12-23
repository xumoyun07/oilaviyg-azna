import React, { useMemo } from 'react';
import type { DailySeriesPoint } from '../../../shared/analytics';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso } from '../planning/planning-helpers';
import {
  convertUzsMinorForDisplay,
  formatCompactAxisAmount,
  getSpendLevel,
} from './chart-utils';

export interface MonthCalendarGridProps {
  monthKey: string;
  dailySeries: readonly DailySeriesPoint[];
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

const WEEKDAY_LABELS: Record<Locale, readonly string[]> = {
  uz: ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'],
  ru: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

function getLeadingEmptyCells(monthKey: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return 0;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  return (firstDay.getUTCDay() + 6) % 7;
}

export function MonthCalendarGrid({
  monthKey,
  dailySeries,
  displayCurrency,
  rateToUzs,
  selectedDate,
  onSelectDate,
}: MonthCalendarGridProps): React.ReactElement {
  const { locale, formatDate, t } = useI18n();

  const todayIso = getTodayLocalIso();
  const safeCurrency: CurrencyCode =
    displayCurrency !== 'UZS' && (!Number.isFinite(rateToUzs) || rateToUzs <= 0)
      ? 'UZS'
      : displayCurrency;
  const safeRate = safeCurrency === 'UZS' ? 1 : rateToUzs;

  const leadingEmpty = useMemo(() => getLeadingEmptyCells(monthKey), [monthKey]);
  const maxDailyExpenseUzs = useMemo(
    () => Math.max(0, ...dailySeries.map((point) => point.expenseUzsMinor)),
    [dailySeries],
  );

  const weekdays = WEEKDAY_LABELS[locale] ?? WEEKDAY_LABELS.uz;

  const trailingEmpty = (7 - ((leadingEmpty + dailySeries.length) % 7)) % 7;
  const monthHasIncome = dailySeries.some((point) => point.incomeUzsMinor > 0);
  const toMoney = (uzsMinor: number): string =>
    formatMoney(
      convertUzsMinorForDisplay(uzsMinor, safeCurrency, safeRate),
      safeCurrency,
      locale,
    );

  return (
    <>
      <div className="og-cal__grid">
        {weekdays.map((dayName) => (
          <div key={dayName} className="og-cal__weekday">
            {dayName}
          </div>
        ))}

        {Array.from({ length: leadingEmpty }).map((_, idx) => (
          <div key={`before-${idx}`} className="og-cal__blank" aria-hidden="true" />
        ))}

        {dailySeries.map((point) => {
          const hasExpense = point.expenseUzsMinor > 0;
          const hasIncome = point.incomeUzsMinor > 0;
          const isToday = point.date === todayIso;
          const sums = [
            hasExpense ? toMoney(point.expenseUzsMinor) : '',
            hasIncome ? `+${toMoney(point.incomeUzsMinor)}` : '',
          ].filter(Boolean);
          const label = `${formatDate(point.date)}: ${sums.join(', ') || '—'}`;

          return (
            <button
              key={point.date}
              type="button"
              className="og-calendar-cell"
              data-testid={`calendar-day-${point.date}`}
              data-level={getSpendLevel(point.expenseUzsMinor, maxDailyExpenseUzs)}
              data-future={point.date > todayIso ? 'true' : undefined}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={selectedDate === point.date}
              aria-label={label}
              title={label}
              onClick={() => onSelectDate(selectedDate === point.date ? null : point.date)}
            >
              <span className="og-cal__top">
                <span className="og-cal__day">{point.day}</span>
                {hasIncome ? <span className="og-cal__income" aria-hidden="true" /> : null}
              </span>
              {hasExpense ? (
                <span className="og-cal-amount" aria-hidden="true">
                  {formatCompactAxisAmount(
                    convertUzsMinorForDisplay(point.expenseUzsMinor, safeCurrency, safeRate),
                    safeCurrency,
                    locale,
                  )}
                </span>
              ) : null}
            </button>
          );
        })}

        {Array.from({ length: trailingEmpty }).map((_, idx) => (
          <div key={`after-${idx}`} className="og-cal__blank" aria-hidden="true" />
        ))}
      </div>

      {maxDailyExpenseUzs > 0 || monthHasIncome ? (
        <div className="og-cal__legend">
          {maxDailyExpenseUzs > 0 ? (
            <span className="og-cal__legend-item">
              {t('analytics.spendLess')}
              <span className="og-cal__scale" aria-hidden="true">
                {[1, 2, 3, 4].map((level) => (
                  <span key={level} data-level={level} />
                ))}
              </span>
              {t('analytics.spendMore')}
            </span>
          ) : null}
          {monthHasIncome ? (
            <span className="og-cal__legend-item">
              <span className="og-cal__income" aria-hidden="true" />
              {t('tx.income')}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
