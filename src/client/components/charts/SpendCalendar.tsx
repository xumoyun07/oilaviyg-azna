import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { DailySeriesPoint } from '../../../shared/analytics';
import type { CurrencyCode, Transaction } from '../../../shared/types';
import {
  addDaysIso,
  computeWeekSeries,
  getDefaultWeekStart,
  getWeekStart,
  weekTouchesMonth,
} from '../../../shared/week';
import { useI18n } from '../../i18n/use-i18n';
import { getTodayLocalIso, shiftMonthKey } from '../planning/planning-helpers';
import { ChoiceGroup } from '../ui';
import { MonthCalendarGrid } from './MonthCalendarGrid';
import { WeekCalendarList } from './WeekCalendarList';

type CalendarView = 'month' | 'week';

const VIEW_STORAGE_KEY = 'oilaviy_gazna_calendar_view';

function readStoredView(): CalendarView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'week' ? 'week' : 'month';
  } catch {
    return 'month';
  }
}

function writeStoredView(view: CalendarView): void {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Private mode: the choice lives until the page is closed.
  }
}

export interface SpendCalendarProps {
  monthKey: string;
  dailySeries: readonly DailySeriesPoint[];
  /** Entries of every month: a week can lie in two of them. */
  transactions: readonly Transaction[];
  displayCurrency: CurrencyCode;
  rateToUzs: number;
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  onMonthChange: (monthKey: string) => void;
}

export function SpendCalendar({
  monthKey,
  dailySeries,
  transactions,
  displayCurrency,
  rateToUzs,
  selectedDate,
  onSelectDate,
  onMonthChange,
}: SpendCalendarProps): React.ReactElement {
  const { t, formatMonth, formatDateRange } = useI18n();
  const [view, setView] = useState<CalendarView>(readStoredView);
  const [chosenWeek, setChosenWeek] = useState<string | null>(null);

  // The month can change outside, then the chosen week no longer fits it.
  const weekStart =
    chosenWeek && weekTouchesMonth(chosenWeek, monthKey)
      ? chosenWeek
      : getDefaultWeekStart(monthKey, getTodayLocalIso());

  const weekSeries = useMemo(
    () => computeWeekSeries(weekStart, transactions),
    [transactions, weekStart],
  );

  const changeView = (next: CalendarView) => {
    setView(next);
    writeStoredView(next);
    if (next === 'week') {
      setChosenWeek(selectedDate ? getWeekStart(selectedDate) : null);
    } else if (selectedDate && !selectedDate.startsWith(monthKey)) {
      onSelectDate(null);
    }
  };

  const move = (delta: 1 | -1) => {
    if (view === 'month') {
      onMonthChange(shiftMonthKey(monthKey, delta));
      return;
    }
    const nextWeek = addDaysIso(weekStart, delta * 7);
    setChosenWeek(nextWeek);
    if (weekTouchesMonth(nextWeek, monthKey)) onSelectDate(null);
    else onMonthChange(shiftMonthKey(monthKey, delta));
  };

  const shared = { displayCurrency, rateToUzs, selectedDate, onSelectDate };

  return (
    <>
      <div className="og-cal__intro">
        <div className="og-cal__titles">
          <h2 className="og-subheading">{t('analytics.dailyCalendar')}</h2>
          <span>{t('analytics.selectDayHint')}</span>
        </div>

        <ChoiceGroup
          ariaLabel={t('analytics.calendarView')}
          value={view}
          options={[
            { value: 'month', label: t('analytics.viewMonth') },
            { value: 'week', label: t('analytics.viewWeek') },
          ]}
          onChange={changeView}
        />
      </div>

      <div className="og-cal">
        <div className="og-cal__board">
          <div className="og-cal__nav">
            <button
              type="button"
              className="og-icon-btn"
              aria-label={t(view === 'month' ? 'feed.prevMonth' : 'analytics.prevWeek')}
              onClick={() => move(-1)}
            >
              <ChevronLeft size={18} strokeWidth={2} aria-hidden="true" />
            </button>
            <span className="og-cal__period" aria-live="polite">
              {view === 'month'
                ? formatMonth(monthKey)
                : formatDateRange(weekStart, addDaysIso(weekStart, 6))}
            </span>
            <button
              type="button"
              className="og-icon-btn"
              aria-label={t(view === 'month' ? 'feed.nextMonth' : 'analytics.nextWeek')}
              onClick={() => move(1)}
            >
              <ChevronRight size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          {view === 'month' ? (
            <MonthCalendarGrid monthKey={monthKey} dailySeries={dailySeries} {...shared} />
          ) : (
            <WeekCalendarList series={weekSeries} {...shared} />
          )}
        </div>
      </div>
    </>
  );
}
