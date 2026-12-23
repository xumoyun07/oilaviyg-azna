import React from 'react';
import { formatMoney } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import type { WeekDayPoint } from '../../../shared/week';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso } from '../planning/planning-helpers';
import { convertUzsMinorForDisplay } from './chart-utils';

const WEEKDAY_NAMES: Record<Locale, readonly string[]> = {
  uz: ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'],
  ru: ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'],
  en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
};

export interface WeekCalendarListProps {
  series: readonly WeekDayPoint[];
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

/** Seven days in a column: here every sum has room to be written in full. */
export function WeekCalendarList({
  series,
  displayCurrency,
  rateToUzs,
  selectedDate,
  onSelectDate,
}: WeekCalendarListProps): React.ReactElement {
  const { locale, formatDate, t } = useI18n();
  const todayIso = getTodayLocalIso();
  const max = Math.max(0, ...series.map((day) => day.expenseUzsMinor));
  const toMoney = (uzsMinor: number): string =>
    formatMoney(
      convertUzsMinorForDisplay(uzsMinor, displayCurrency, rateToUzs),
      displayCurrency,
      locale,
    );
  const expense = series.reduce((sum, day) => sum + day.expenseUzsMinor, 0);
  const income = series.reduce((sum, day) => sum + day.incomeUzsMinor, 0);

  return (
    <>
      <div className="og-week">
        {series.map((day, idx) => {
          const selected = selectedDate === day.date;
          const spent = day.expenseUzsMinor > 0 ? `-${toMoney(day.expenseUzsMinor)}` : '';
          const earned = day.incomeUzsMinor > 0 ? `+${toMoney(day.incomeUzsMinor)}` : '';
          return (
            <button
              key={day.date}
              type="button"
              className="og-week__day"
              data-testid={`calendar-day-${day.date}`}
              data-future={day.date > todayIso ? 'true' : undefined}
              aria-current={day.date === todayIso ? 'date' : undefined}
              aria-pressed={selected}
              aria-label={`${WEEKDAY_NAMES[locale][idx]}, ${formatDate(day.date)}: ${
                [spent, earned].filter(Boolean).join(', ') || '—'
              }`}
              onClick={() => onSelectDate(selected ? null : day.date)}
            >
              <span className="og-cal__day">{Number(day.date.slice(8, 10))}</span>
              <span className="og-week__line">
                <span className="og-week__name">{WEEKDAY_NAMES[locale][idx]}</span>
                <span className="og-week__sums">
                  {earned ? <span className="og-sum og-week__earned">{earned}</span> : null}
                  {spent ? <span className="og-sum">{spent}</span> : null}
                  {!earned && !spent ? <span className="og-week__none">—</span> : null}
                </span>
                {spent ? (
                  <span className="og-week__track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, (day.expenseUzsMinor * 100) / max)}%` }} />
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <div className="og-week__total">
        <span>
          {t('tx.expense')} <b className="og-sum">{toMoney(expense)}</b>
        </span>
        {income > 0 ? (
          <span>
            {t('tx.income')} <b className="og-sum og-week__earned">+{toMoney(income)}</b>
          </span>
        ) : null}
      </div>
    </>
  );
}
