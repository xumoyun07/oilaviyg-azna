import React, { useMemo } from 'react';
import type { DailySeriesPoint } from '../../../shared/analytics';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import { useTheme } from '../../context/ThemeContext';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso } from '../planning/planning-helpers';
import { convertUzsMinorForDisplay } from './chart-utils';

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
    <div style={{ overflowX: 'auto', width: '100%' }}>
      <div
        style={{
          minWidth: '520px',
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
          gap: '6px',
        }}
      >
        {weekdays.map((dayName) => (
          <div
            key={dayName}
            style={{
              padding: '4px 6px',
              textAlign: 'center',
              fontSize: '11px',
              fontWeight: 600,
              letterSpacing: '0.04em',
              color: 'var(--text-muted)',
              textTransform: 'uppercase',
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
            : '—';

          const intensity =
            maxDailyExpenseUzs > 0
              ? point.expenseUzsMinor / maxDailyExpenseUzs
              : 0;

          let backgroundColor = isDark ? 'transparent' : 'var(--bg-page)';
          let borderColor = 'var(--border-hairline)';

          if (isSelected) {
            backgroundColor = isDark
              ? 'rgba(204, 145, 102, 0.16)'
              : 'rgba(89, 79, 244, 0.12)';
            borderColor = isDark ? '#cc9166' : '#594ff4';
          } else if (hasExpense) {
            backgroundColor = isDark
              ? `rgba(174, 147, 87, ${(0.06 + intensity * 0.18).toFixed(3)})`
              : `rgba(89, 79, 244, ${(0.04 + intensity * 0.14).toFixed(3)})`;
            borderColor = isDark ? '#2e3038' : 'var(--border-hairline)';
          }

          return (
            <button
              key={point.date}
              type="button"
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
                gap: '8px',
                minHeight: '64px',
                padding: '8px 10px',
                borderRadius: isDark ? '8px' : '14px',
                border: `1px solid ${borderColor}`,
                backgroundColor,
                textAlign: 'left',
                transition: 'border-color 140ms ease, background-color 140ms ease',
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
                className="tabular-nums"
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
            </button>
          );
        })}
      </div>
    </div>
  );
}
