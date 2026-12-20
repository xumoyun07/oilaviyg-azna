import React, { useMemo } from 'react';
import type { DailySeriesPoint } from '../../../shared/analytics';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import { useTheme } from '../../context/ThemeContext';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso } from '../planning/planning-helpers';
import {
  convertUzsMinorForDisplay,
  formatCompactAxisAmount,
} from './chart-utils';

export interface MonthCalendarGridProps {
  monthKey: string;
  dailySeries: readonly DailySeriesPoint[];
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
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
  const { resolvedTheme } = useTheme();
  const { locale, formatDate } = useI18n();

  const isDark = resolvedTheme === 'dark';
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

  return (
    <div
      style={{
        width: '100%',
        display: 'grid',
        gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
        gap: '4px',
      }}
    >
        {weekdays.map((dayName) => (
          <div
            key={dayName}
            style={{
              padding: '4px 6px',
              textAlign: 'center',
              fontSize: '12px',
              fontWeight: 500,
              color: 'var(--text-muted)',
            }}
          >
            {dayName}
          </div>
        ))}

        {Array.from({ length: leadingEmpty }).map((_, idx) => (
          <div key={`empty-${idx}`} aria-hidden="true" />
        ))}

        {dailySeries.map((point) => {
          const isSelected = selectedDate === point.date;
          const isToday = point.date === todayIso;
          const hasExpense = point.expenseUzsMinor > 0;
          const hasIncome = point.incomeUzsMinor > 0;
          const convertedExpense = hasExpense
            ? convertUzsMinorForDisplay(
                point.expenseUzsMinor,
                safeCurrency,
                safeRate,
              )
            : 0;
          const formattedSpend = hasExpense
            ? formatMoney(convertedExpense, safeCurrency, locale)
            : '--';
          const compactSpend = hasExpense
            ? formatCompactAxisAmount(convertedExpense, safeCurrency, locale)
            : '--';

          const intensity =
            maxDailyExpenseUzs > 0
              ? point.expenseUzsMinor / maxDailyExpenseUzs
              : 0;

          let backgroundColor = 'var(--calendar-cell-bg)';
          let borderColor = 'var(--border-hairline)';

          if (isSelected) {
            backgroundColor = 'var(--calendar-selected-bg)';
            borderColor = 'var(--calendar-selected-border)';
          } else if (hasExpense) {
            const alpha = (
              (isDark ? 0.06 : 0.04) +
              intensity * (isDark ? 0.18 : 0.14)
            ).toFixed(3);
            backgroundColor = `rgba(var(--calendar-heat-rgb), ${alpha})`;
            borderColor = 'var(--calendar-heat-border)';
          }

          return (
            <button
              key={point.date}
              type="button"
              className="og-calendar-cell"
              data-testid={`calendar-day-${point.date}`}
              aria-pressed={isSelected}
              aria-label={`${formatDate(point.date)}: ${formattedSpend}`}
              title={`${formatDate(point.date)}: ${formattedSpend}`}
              onClick={() => onSelectDate(point.date)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: '6px',
                minHeight: '56px',
                padding: '6px 8px',
                borderRadius: 'var(--radius-inner)',
                border: `1px solid ${borderColor}`,
                backgroundColor,
                textAlign: 'left',
                minWidth: 0,
              }}
            >
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '4px',
                }}
              >
                <span
                  className="tabular-nums"
                  style={{
                    fontSize: '12px',
                    fontWeight: isToday || isSelected ? 700 : 500,
                    color: isSelected
                      ? 'var(--accent-editorial)'
                      : isToday
                        ? 'var(--text-heading)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {point.day}
                </span>
                {hasIncome ? (
                  <span
                    aria-hidden="true"
                    style={{
                      width: '5px',
                      height: '5px',
                      borderRadius: '9999px',
                      backgroundColor: 'var(--sem-positive)',
                    }}
                  />
                ) : null}
              </div>

              <span
                className="tabular-nums og-cal-amount--full"
                style={{
                  width: '100%',
                  fontSize: '11px',
                  fontWeight: hasExpense ? 600 : 400,
                  color: hasExpense ? 'var(--text-heading)' : 'var(--text-muted)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {formattedSpend}
              </span>
              <span
                aria-hidden="true"
                className="tabular-nums og-cal-amount--compact"
                style={{
                  width: '100%',
                  fontWeight: hasExpense ? 600 : 400,
                  color: hasExpense ? 'var(--text-heading)' : 'var(--text-muted)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {compactSpend}
              </span>
            </button>
          );
        })}
    </div>
  );
}
