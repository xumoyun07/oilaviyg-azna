import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'wouter';
import {
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react';
import {
  computeMonthlySummary,
  getPreviousMonthKey,
  type MonthlySummary,
  type PacingStatus,
} from '../../shared/analytics';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../shared/money';
import type {
  Budget,
  Category,
  CurrencyCode,
  Debt,
  EffectiveRateRow,
  Locale,
  Member,
  SavingsGoal,
  SessionUser,
  Transaction,
} from '../../shared/types';
import { MonthCalendarGrid } from '../components/charts/MonthCalendarGrid';
import { SpendingTrendChart } from '../components/charts/SpendingTrendChart';
import {
  convertUzsMinorForDisplay,
  formatExpenseMomDelta,
  resolveDisplayCurrencyState,
} from '../components/charts/chart-utils';
import {
  buildRatesMap,
  getCurrentMonthKey,
  getTodayLocalIso,
  isRestrictedOwnMember,
  shiftMonthKey,
} from '../components/planning/planning-helpers';
import {
  Badge,
  Button,
  Card,
  CategoryIcon,
  Modal,
  useToast,
  type BadgeTone,
} from '../components/ui';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
import { useI18n } from '../i18n/use-i18n';

export interface MonthlyExportContext {
  monthKey: string;
  displayCurrency: CurrencyCode;
  ratesMap: Record<CurrencyCode, number>;
  summary: MonthlySummary;
  transactions: Transaction[];
  categories: Category[];
  members: Member[];
  debts: Debt[];
  savingsGoals: SavingsGoal[];
  user: SessionUser | null;
  locale: Locale;
}

export interface AnalyticsPageProps {
  onExportExcel?: (ctx: MonthlyExportContext) => void | Promise<void>;
  onExportPdf?: (ctx: MonthlyExportContext) => void | Promise<void>;
  db?: OilaviyLocalDb;
}

function getPacingBadgeMeta(status: PacingStatus): {
  tone: BadgeTone;
  labelKey: 'budgets.paceOnTrack' | 'budgets.paceWarning' | 'budgets.paceOver';
} {
  if (status === 'exceeded') return { tone: 'danger', labelKey: 'budgets.paceOver' };
  if (status === 'fast_pace') return { tone: 'warning', labelKey: 'budgets.paceWarning' };
  return { tone: 'positive', labelKey: 'budgets.paceOnTrack' };
}

export function AnalyticsPage({
  onExportExcel,
  onExportPdf,
  db = localDb,
}: AnalyticsPageProps): React.ReactElement {
  const { user } = useSession();
  const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
  const { locale, t, formatDate, formatMonth, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey);
  const [memberFilterId, setMemberFilterId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [drilldownCategoryId, setDrilldownCategoryId] = useState<string | null>(
    null,
  );
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const dayInspectorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selectedDate || typeof window === 'undefined') return;
    if (typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(max-width: 1079px)').matches) return;
    const node = dayInspectorRef.current;
    if (node && typeof node.scrollIntoView === 'function') {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      node.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    }
  }, [selectedDate]);

  const isOwnRestricted = isRestrictedOwnMember(user);
  const todayIso = getTodayLocalIso();
  const prevMonthKey = useMemo(() => getPreviousMonthKey(monthKey), [monthKey]);

  const liveData = useLiveQuery(
    async () => {
      const [transactions, categories, members, rates] = await Promise.all([
        db.transactions.filter((tx) => tx.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.members.filter((m) => m.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);

      if (isOwnRestricted) {
        return {
          transactions,
          categories,
          members,
          rates,
          budgets: [] as Budget[],
          debts: [] as Debt[],
          savingsGoals: [] as SavingsGoal[],
        };
      }

      const [budgets, debts, savingsGoals] = await Promise.all([
        db.budgets.filter((b) => b.deletedAt === null).toArray(),
        db.debts.filter((d) => d.deletedAt === null).toArray(),
        db.savingsGoals.filter((g) => g.deletedAt === null).toArray(),
      ]);

      return {
        transactions,
        categories,
        members,
        rates,
        budgets,
        debts,
        savingsGoals,
      };
    },
    [db, isOwnRestricted],
  );

  const allTransactions = liveData?.transactions ?? ([] as Transaction[]);
  const categories = liveData?.categories ?? ([] as Category[]);
  const members = liveData?.members ?? ([] as Member[]);
  const rates = liveData?.rates ?? ([] as EffectiveRateRow[]);
  const budgets = liveData?.budgets ?? ([] as Budget[]);
  const debts = liveData?.debts ?? ([] as Debt[]);
  const savingsGoals = liveData?.savingsGoals ?? ([] as SavingsGoal[]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) map.set(cat.id, cat);
    return map;
  }, [categories]);

  const memberMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.id, m);
    return map;
  }, [members]);

  const activeMembers = useMemo(
    () =>
      [...members]
        .filter((m) => m.isActive)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [members],
  );

  const ratesMap = useMemo(() => buildRatesMap(rates), [rates]);

  const { currency: effectiveCurrency, rateToUzs: effectiveRateToUzs } = useMemo(
    () => resolveDisplayCurrencyState(displayCurrency, ratesMap),
    [displayCurrency, ratesMap],
  );

  const effectiveMemberFilterId =
    isOwnRestricted && user ? user.memberId : memberFilterId;

  const scopedMonthTransactions = useMemo(
    () =>
      allTransactions
        .filter(
          (tx) =>
            tx.occurredOn.startsWith(monthKey) &&
            (!effectiveMemberFilterId || tx.memberId === effectiveMemberFilterId),
        )
        .sort((a, b) => {
          if (a.occurredOn !== b.occurredOn) {
            return b.occurredOn.localeCompare(a.occurredOn);
          }
          return b.createdAt.localeCompare(a.createdAt);
        }),
    [allTransactions, effectiveMemberFilterId, monthKey],
  );

  const scopedPrevMonthTransactions = useMemo(
    () =>
      allTransactions.filter(
        (tx) =>
          tx.occurredOn.startsWith(prevMonthKey) &&
          (!effectiveMemberFilterId || tx.memberId === effectiveMemberFilterId),
      ),
    [allTransactions, effectiveMemberFilterId, prevMonthKey],
  );

  const summary = useMemo(
    () =>
      computeMonthlySummary({
        monthKey,
        transactions: scopedMonthTransactions,
        prevMonthTransactions: scopedPrevMonthTransactions,
        budgets: isOwnRestricted ? [] : budgets,
        ratesMap,
        todayIso,
        memberFilterId: effectiveMemberFilterId,
      }),
    [
      budgets,
      effectiveMemberFilterId,
      isOwnRestricted,
      monthKey,
      ratesMap,
      scopedMonthTransactions,
      scopedPrevMonthTransactions,
      todayIso,
    ],
  );

  const exportContext = useMemo<MonthlyExportContext>(() => {
    const scopedMembers =
      isOwnRestricted && user
        ? members.filter((m) => m.id === user.memberId)
        : members;
    return {
      monthKey,
      displayCurrency: effectiveCurrency,
      ratesMap,
      summary,
      transactions: scopedMonthTransactions,
      categories,
      members: scopedMembers,
      debts: isOwnRestricted ? [] : debts,
      savingsGoals: isOwnRestricted ? [] : savingsGoals,
      user,
      locale,
    };
  }, [
    categories,
    debts,
    effectiveCurrency,
    isOwnRestricted,
    locale,
    members,
    monthKey,
    ratesMap,
    savingsGoals,
    scopedMonthTransactions,
    summary,
    user,
  ]);

  const handleMonthChange = (delta: number) => {
    setMonthKey((prev) => shiftMonthKey(prev, delta));
    setSelectedDate(null);
    setDrilldownCategoryId(null);
  };

  const runExportAction = async (
    setBusy: React.Dispatch<React.SetStateAction<boolean>>,
    action: () => void | Promise<void>,
  ) => {
    setBusy(true);
    try {
      await action();
      showToast({ message: t('export.downloadReady') });
    } catch {
      showToast({ message: t('export.failed') });
    } finally {
      setBusy(false);
    }
  };

  const triggerExport = (
    overrideHandler: AnalyticsPageProps['onExportExcel'],
    busy: boolean,
    setBusy: React.Dispatch<React.SetStateAction<boolean>>,
    defaultAction: () => void | Promise<void>,
  ) => {
    if (!liveData || busy) return;
    if (overrideHandler) {
      try {
        const result = overrideHandler(exportContext);
        if (result && typeof (result as Promise<void>).then === 'function') {
          void runExportAction(setBusy, () => result);
        }
      } catch {
        showToast({ message: t('export.failed') });
      }
      return;
    }
    void runExportAction(setBusy, defaultAction);
  };

  const handleExportExcel = () =>
    triggerExport(onExportExcel, exportingExcel, setExportingExcel, async () => {
      const { downloadMonthlyExcel } = await import('../export/excel-export');
      downloadMonthlyExcel(exportContext);
    });

  const handleExportPdf = () =>
    triggerExport(onExportPdf, exportingPdf, setExportingPdf, async () => {
      const { downloadMonthlyPdf } = await import('../export/pdf-export');
      await downloadMonthlyPdf(exportContext);
    });

  const incomeDisplayMinor = convertUzsMinorForDisplay(
    summary.totalIncomeUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const expenseDisplayMinor = convertUzsMinorForDisplay(
    summary.totalExpenseUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const savingsDisplayMinor = convertUzsMinorForDisplay(
    summary.savingsDepositUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const netDisplayMinor = convertUzsMinorForDisplay(
    summary.netBalanceUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const dailyAvgDisplayMinor = convertUzsMinorForDisplay(
    summary.dailyAverageExpenseUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const prevExpenseDisplayMinor = convertUzsMinorForDisplay(
    summary.prevMonthExpenseUzsMinor,
    effectiveCurrency,
    effectiveRateToUzs,
  );
  const momDelta = formatExpenseMomDelta(summary.momExpenseDeltaPct);

  const drilldownCategoryItem = useMemo(
    () =>
      drilldownCategoryId
        ? summary.categoryBreakdown.find((c) => c.categoryId === drilldownCategoryId) ??
          null
        : null,
    [drilldownCategoryId, summary.categoryBreakdown],
  );

  const drilldownTransactions = useMemo(() => {
    if (!drilldownCategoryId) return [];
    return scopedMonthTransactions.filter(
      (tx) => tx.type === 'expense' && tx.categoryId === drilldownCategoryId,
    );
  }, [drilldownCategoryId, scopedMonthTransactions]);

  const selectedDayTransactions = useMemo(() => {
    if (!selectedDate) return [];
    return scopedMonthTransactions.filter((tx) => tx.occurredOn === selectedDate);
  }, [scopedMonthTransactions, selectedDate]);

  const selectedDayTotals = useMemo(() => {
    let incomeUzs = 0;
    let expenseUzs = 0;
    for (const tx of selectedDayTransactions) {
      if (tx.type === 'income') incomeUzs += tx.uzsEquivalentMinor;
      else expenseUzs += tx.uzsEquivalentMinor;
    }
    return {
      incomeMinor: convertUzsMinorForDisplay(
        incomeUzs,
        effectiveCurrency,
        effectiveRateToUzs,
      ),
      expenseMinor: convertUzsMinorForDisplay(
        expenseUzs,
        effectiveCurrency,
        effectiveRateToUzs,
      ),
    };
  }, [effectiveCurrency, effectiveRateToUzs, selectedDayTransactions]);

  const drilldownCategory = drilldownCategoryId
    ? categoryMap.get(drilldownCategoryId)
    : undefined;
  const drilldownCategoryTitle = drilldownCategory
    ? getCategoryLabel(drilldownCategory)
    : drilldownCategoryId ?? '';
  const drilldownConvertedTotal = drilldownCategoryItem
    ? convertUzsMinorForDisplay(
        drilldownCategoryItem.totalUzsMinor,
        effectiveCurrency,
        effectiveRateToUzs,
      )
    : 0;

  const isRateFallbackActive =
    displayCurrency !== 'UZS' && effectiveCurrency === 'UZS';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {isRateFallbackActive ? (
        <div className="og-partial-banner" role="status">
          <span>{t('family.rateFallbackNotice', { currency: displayCurrency })}</span>
          <Link href="/family" className="og-inline-link">
            {t('family.rates')}
          </Link>
        </div>
      ) : null}

      {/* Header + Export Actions */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <h1 className="og-page-title">{t('analytics.title')}</h1>

        <div className="og-export-actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={!liveData || exportingExcel}
            loading={exportingExcel}
            onClick={handleExportExcel}
            icon={<FileSpreadsheet size={15} strokeWidth={1.75} />}
          >
            {exportingExcel ? (
              t('export.generating')
            ) : (
              <>
                <span className="og-export-btn-full">{t('export.exportXlsx')}</span>
                <span className="og-export-btn-short" aria-hidden="true">
                  Excel (.xlsx)
                </span>
              </>
            )}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!liveData || exportingPdf}
            loading={exportingPdf}
            onClick={handleExportPdf}
            icon={<FileText size={15} strokeWidth={1.75} />}
          >
            {exportingPdf ? (
              t('export.generating')
            ) : (
              <>
                <span className="og-export-btn-full">{t('export.exportPdf')}</span>
                <span className="og-export-btn-short" aria-hidden="true">
                  PDF
                </span>
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Filter Toolbar: Month Navigator, Display Currency, Member Filter */}
      <Card variant="bordered" padding="sm">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          {/* Month Navigator */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 6px',
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--border-hairline)',
              backgroundColor: 'var(--bg-panel)',
            }}
          >
            <button
              type="button"
              className="og-icon-btn og-icon-btn--compact"
              style={{ border: 'none' }}
              aria-label={t('feed.prevMonth')}
              onClick={() => handleMonthChange(-1)}
            >
              <ChevronLeft size={16} strokeWidth={1.75} />
            </button>
            <span
              className="tabular-nums"
              style={{
                minWidth: '126px',
                textAlign: 'center',
                fontSize: '14px',
                fontWeight: 600,
                color: 'var(--text-heading)',
              }}
            >
              {formatMonth(monthKey)}
            </span>
            <button
              type="button"
              className="og-icon-btn og-icon-btn--compact"
              style={{ border: 'none' }}
              aria-label={t('feed.nextMonth')}
              onClick={() => handleMonthChange(1)}
            >
              <ChevronRight size={16} strokeWidth={1.75} />
            </button>
          </div>

          {/* Display Currency Switcher Pills */}
          <div
            role="group"
            aria-label={t('tx.currency')}
            data-testid="analytics-currency-switcher"
            style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px' }}
          >
            {SUPPORTED_CURRENCIES.map((code) => {
              const active = displayCurrency === code;
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDisplayCurrency(code)}
                  className="og-pill-control tabular-nums"
                >
                  {code}
                </button>
              );
            })}
          </div>

          {/* Member Filter Pills (hidden for own-scoped non-admin; horizontal scroll on mobile) */}
          {!isOwnRestricted ? (
            <div
              role="group"
              aria-label={t('feed.filterByMember')}
              data-testid="analytics-member-filter"
              className="og-scroll-pills"
            >
              <button
                type="button"
                aria-pressed={memberFilterId === null}
                onClick={() => setMemberFilterId(null)}
                className="og-pill-control"
              >
                {t('app.all')}
              </button>
              {activeMembers.map((member) => {
                const active = memberFilterId === member.id;
                return (
                  <button
                    key={member.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMemberFilterId(member.id)}
                    className="og-pill-control"
                  >
                    {member.displayName}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </Card>

      {/* Monthly KPI Strip (responsive 5/3/2 — 2+2+1 full-span on phones, zero orphan card) */}
      <div data-testid="analytics-kpi-strip" className="og-kpi-grid-5">
        {/* Total Income */}
        <Card padding="sm" className="og-kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)' }}>
            {t('dashboard.monthlyIncome')}
          </span>
          <span
            className="og-kpi-figure og-kpi-value tabular-nums"
            style={{ color: 'var(--text-heading)' }}
          >
            {formatMoney(incomeDisplayMinor, effectiveCurrency, locale)}
          </span>
        </Card>

        {/* Total Expense + savings sub-caption */}
        <Card padding="sm" className="og-kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)' }}>
            {t('dashboard.monthlyExpense')}
          </span>
          <span
            className="og-kpi-figure og-kpi-value tabular-nums"
            style={{ color: 'var(--text-heading)' }}
          >
            {formatMoney(expenseDisplayMinor, effectiveCurrency, locale)}
          </span>
          {summary.savingsDepositUzsMinor > 0 ? (
            <span className="tabular-nums" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              {t('dashboard.ofWhichToGoals', {
                amount: formatMoney(savingsDisplayMinor, effectiveCurrency, locale),
              })}
            </span>
          ) : null}
        </Card>

        {/* Net Balance */}
        <Card padding="sm" className="og-kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)' }}>
            {t('dashboard.netBalance')}
          </span>
          <span
            className="og-kpi-figure og-kpi-value tabular-nums"
            style={{
              color:
                summary.netBalanceUzsMinor < 0
                  ? 'var(--sem-danger)'
                  : 'var(--text-heading)',
            }}
          >
            {formatMoney(netDisplayMinor, effectiveCurrency, locale)}
          </span>
        </Card>

        {/* Daily Average Spend */}
        <Card padding="sm" className="og-kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)' }}>
            {t('analytics.dailyAverage')}
          </span>
          <span
            className="og-kpi-figure og-kpi-value tabular-nums"
            style={{ color: 'var(--text-heading)' }}
          >
            {formatMoney(dailyAvgDisplayMinor, effectiveCurrency, locale)}
          </span>
        </Card>

        {/* MoM Expense Delta */}
        <Card padding="sm" className="og-kpi-card" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-secondary)' }}>
            {t('analytics.momDelta')}
          </span>
          <div>
            {momDelta ? (
              <span
                className="og-kpi-figure tabular-nums"
                style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  color:
                    momDelta.tone === 'positive'
                      ? 'var(--sem-positive)'
                      : momDelta.tone === 'danger'
                        ? 'var(--sem-danger)'
                        : momDelta.tone === 'warning'
                          ? 'var(--sem-warning)'
                          : 'var(--text-heading)',
                }}
              >
                {momDelta.label}
              </span>
            ) : (
              <span
                className="og-kpi-figure tabular-nums"
                style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-muted)' }}
              >
                --
              </span>
            )}
          </div>
          {summary.prevMonthExpenseUzsMinor > 0 ? (
            <span className="tabular-nums" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              {formatMonth(prevMonthKey)}:{' '}
              {formatMoney(prevExpenseDisplayMinor, effectiveCurrency, locale)}
            </span>
          ) : null}
        </Card>
      </div>

      {/* Desktop 2-Column Analytical Core: Trend Chart + Category Breakdown side-by-side */}
      <div className="og-analytics-split">
        {/* Cumulative Spending & Pacing Chart */}
        <Card
          variant="bordered"
          padding="md"
          style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <h2 className="og-subheading">{t('analytics.monthlyTrend')}</h2>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {formatMonth(monthKey)}
            </span>
          </div>

          <div className="og-chart-frame">
            <SpendingTrendChart
              dailySeries={summary.dailySeries}
              displayCurrency={effectiveCurrency}
              rateToUzs={effectiveRateToUzs}
              todayIso={todayIso}
              onSelectDay={(point) => setSelectedDate(point.date)}
            />
          </div>
        </Card>

        {/* Category Breakdown Card */}
        <Card
          variant="bordered"
          padding="md"
          data-testid="analytics-category-breakdown"
          style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}
        >
          <h2 className="og-subheading">{t('analytics.spendingByCategory')}</h2>

        {summary.categoryBreakdown.length === 0 ? (
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', padding: '12px 0' }}>
            {t('analytics.noExpensesInMonth')}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {summary.categoryBreakdown.map((item, idx) => {
              const cat = categoryMap.get(item.categoryId);
              const catTitle = cat ? getCategoryLabel(cat) : item.categoryId;
              const convertedSpendMinor = convertUzsMinorForDisplay(
                item.totalUzsMinor,
                effectiveCurrency,
                effectiveRateToUzs,
              );
              const shareWidthPct = Math.min(100, Math.max(0, item.sharePct));
              const pacingMeta = item.budgetProgress
                ? getPacingBadgeMeta(item.budgetProgress.pacingStatus)
                : null;
              const catMom = formatExpenseMomDelta(item.momDeltaPct);

              return (
                <button
                  key={item.categoryId}
                  type="button"
                  className="og-interactive-row"
                  data-clickable="true"
                  data-testid={`analytics-category-row-${item.categoryId}`}
                  onClick={() => setDrilldownCategoryId(item.categoryId)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    padding: '14px 0',
                    border: 'none',
                    borderTop:
                      idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                    background: 'transparent',
                    textAlign: 'left',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <div
                        style={{
                          width: '36px',
                          height: '36px',
                          borderRadius: '9999px',
                          border: '1px solid var(--border-hairline)',
                          backgroundColor: 'var(--bg-panel)',
                          color: 'var(--text-heading)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <CategoryIcon name={cat?.icon} size={17} />
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <span
                            style={{
                              fontSize: '15px',
                              fontWeight: 600,
                              color: 'var(--text-heading)',
                            }}
                          >
                            {catTitle}
                          </span>

                          {pacingMeta && item.budgetProgress ? (
                            <Badge tone={pacingMeta.tone} size="sm" dot>
                              {t(pacingMeta.labelKey)}
                            </Badge>
                          ) : null}

                          {catMom ? (
                            <Badge tone={catMom.tone} size="sm">
                              {catMom.label}
                            </Badge>
                          ) : null}
                        </div>

                        <div
                          className="tabular-nums"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '12px',
                            color: 'var(--text-muted)',
                            flexWrap: 'wrap',
                          }}
                        >
                          <span>
                            {t('analytics.transactionsCount', { count: item.txCount })}
                          </span>
                          {item.budgetProgress ? (
                            <span>
                              · {t('budgets.limit')}:{' '}
                              {formatMoney(
                                item.budgetProgress.spentMinor,
                                item.budgetProgress.budget.currency,
                                locale,
                              )}{' '}
                              /{' '}
                              {formatMoney(
                                item.budgetProgress.limitMinor,
                                item.budgetProgress.budget.currency,
                                locale,
                              )}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: '2px',
                        flexShrink: 0,
                      }}
                    >
                      <span
                        className="tabular-nums"
                        style={{
                          fontSize: '15px',
                          fontWeight: 600,
                          color: 'var(--text-heading)',
                        }}
                      >
                        {formatMoney(convertedSpendMinor, effectiveCurrency, locale)}
                      </span>
                      <span
                        className="tabular-nums"
                        style={{ fontSize: '12px', color: 'var(--text-secondary)' }}
                      >
                        {item.sharePct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  {/* Proportional Share Bar (GPU-composited scaleX fill) */}
                  <div className="og-progress-track og-progress-track--thin">
                    <div
                      className="og-progress-fill"
                      style={{
                        backgroundColor: 'var(--accent-editorial)',
                        transform: `scaleX(${(shareWidthPct / 100).toFixed(4)})`,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>
      </div>

      {/* Desktop 2-Column Calendar + Day Inspector / Member Breakdown Split */}
      <div className="og-calendar-split">
        {/* Left: Day-by-Day Calendar Card */}
        <Card
          variant="bordered"
          padding="md"
          data-testid="analytics-calendar-card"
          style={{ display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <h2 className="og-subheading">{t('analytics.dailyCalendar')}</h2>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {t('analytics.selectDayHint')}
            </span>
          </div>

          <MonthCalendarGrid
            monthKey={monthKey}
            dailySeries={summary.dailySeries}
            displayCurrency={effectiveCurrency}
            rateToUzs={effectiveRateToUzs}
            selectedDate={selectedDate}
            onSelectDate={(date) =>
              setSelectedDate((prev) => (prev === date ? null : date))
            }
          />
        </Card>

        {/* Right: Selected Day Inspector + Member Breakdown stacked beside Calendar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
          {selectedDate ? (
            <div ref={dayInspectorRef} style={{ scrollMarginTop: '72px' }}>
            <Card
              variant="bordered"
              padding="md"
              data-testid="calendar-day-transactions"
              style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}
            >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <h3
                  className="og-subheading tabular-nums"
                  style={{ fontSize: '16px' }}
                >
                  {formatDate(selectedDate)}
                </h3>
                <div
                  className="tabular-nums"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '10px',
                    fontSize: '12px',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {selectedDayTotals.incomeMinor > 0 ? (
                    <span style={{ color: 'var(--sem-positive)' }}>
                      +{formatMoney(selectedDayTotals.incomeMinor, effectiveCurrency, locale)}
                    </span>
                  ) : null}
                  {selectedDayTotals.expenseMinor > 0 ? (
                    <span>
                      -{formatMoney(selectedDayTotals.expenseMinor, effectiveCurrency, locale)}
                    </span>
                  ) : null}
                </div>
              </div>

              <button
                type="button"
                className="og-icon-btn og-icon-btn--compact"
                aria-label={t('app.close')}
                onClick={() => setSelectedDate(null)}
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>

            {selectedDayTransactions.length === 0 ? (
              <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                {t('analytics.dayTransactionsEmpty')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {selectedDayTransactions.map((tx, idx) => {
                  const cat = categoryMap.get(tx.categoryId);
                  const member = memberMap.get(tx.memberId);
                  const convertedMinor =
                    tx.currency !== effectiveCurrency
                      ? convertUzsMinorForDisplay(
                          tx.uzsEquivalentMinor,
                          effectiveCurrency,
                          effectiveRateToUzs,
                        )
                      : null;

                  return (
                    <div
                      key={tx.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '10px 0',
                        borderTop:
                          idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            width: '34px',
                            height: '34px',
                            borderRadius: '9999px',
                            border: '1px solid var(--border-hairline)',
                            backgroundColor: 'var(--bg-panel)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <CategoryIcon name={cat?.icon} size={16} />
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-heading)' }}>
                            {cat ? getCategoryLabel(cat) : t('tx.category')}
                          </span>
                          <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {tx.note ? <span>{tx.note}</span> : null}
                            {!isOwnRestricted && member ? (
                              <>
                                {tx.note ? <span aria-hidden="true">·</span> : null}
                                <span>{member.displayName}</span>
                              </>
                            ) : null}
                            {tx.paymentMethod ? (
                              <>
                                {(tx.note || (!isOwnRestricted && member)) ? (
                                  <span aria-hidden="true">·</span>
                                ) : null}
                                <span>
                                  {tx.paymentMethod === 'cash' ? t('tx.cash') : t('tx.card')}
                                </span>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          gap: '2px',
                          flexShrink: 0,
                        }}
                      >
                        <span
                          className="tabular-nums"
                          style={{
                            fontSize: '14px',
                            fontWeight: 600,
                            color:
                              tx.type === 'income'
                                ? 'var(--sem-positive)'
                                : 'var(--text-heading)',
                          }}
                        >
                          {tx.type === 'income' ? '+' : '-'}
                          {formatMoney(tx.amountMinor, tx.currency, locale)}
                        </span>
                        {convertedMinor !== null ? (
                          <span
                            className="tabular-nums"
                            style={{ fontSize: '11px', color: 'var(--text-muted)' }}
                          >
                            ≈ {formatMoney(convertedMinor, effectiveCurrency, locale)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
            </div>
          ) : null}

          {/* Member Breakdown Card (shown ONLY for family scope / owner / admin) */}
          {!isOwnRestricted ? (
            <Card
              variant="bordered"
              padding="md"
              data-testid="analytics-member-breakdown"
              style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}
            >
          <h2 className="og-subheading">{t('analytics.memberBreakdown')}</h2>

          {summary.memberBreakdown.length === 0 ? (
            <p style={{ fontSize: '14px', color: 'var(--text-muted)' }}>
              {t('feed.empty')}
            </p>
          ) : (
            <>
              {/* Mobile hairline rows (< 640px) — zero horizontal overflow */}
              <div className="og-mobile-member-list" aria-hidden="true">
                {summary.memberBreakdown.map((item, idx) => {
                  const member = memberMap.get(item.memberId);
                  const incMinor = convertUzsMinorForDisplay(
                    item.incomeUzsMinor,
                    effectiveCurrency,
                    effectiveRateToUzs,
                  );
                  const expMinor = convertUzsMinorForDisplay(
                    item.expenseUzsMinor,
                    effectiveCurrency,
                    effectiveRateToUzs,
                  );
                  return (
                    <div
                      key={item.memberId}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        padding: '12px 0',
                        borderTop: idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-heading)' }}>
                          {member?.displayName ?? item.memberId}
                        </span>
                        <span className="tabular-nums" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                          {t('analytics.transactionsCount', { count: item.txCount })} · {item.sharePct.toFixed(1)}%
                        </span>
                      </div>
                      <div
                        className="tabular-nums"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '13px',
                        }}
                      >
                        <span
                          style={{
                            color:
                              item.incomeUzsMinor > 0
                                ? 'var(--sem-positive)'
                                : 'var(--text-muted)',
                          }}
                        >
                          +{formatMoney(incMinor, effectiveCurrency, locale)}
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--text-heading)' }}>
                          -{formatMoney(expMinor, effectiveCurrency, locale)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop full tabular breakdown (>= 640px & tests) */}
              <div className="og-desktop-member-table" style={{ overflowX: 'auto' }}>
              <table className="og-table">
                <thead>
                  <tr>
                    <th
                      scope="col"
                      style={{
                        padding: '12px 8px 12px 0',
                        textAlign: 'left',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('feed.filterByMember')}
                    </th>
                    <th
                      scope="col"
                      style={{
                        padding: '12px 8px',
                        textAlign: 'right',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('tx.income')}
                    </th>
                    <th
                      scope="col"
                      style={{
                        padding: '12px 8px',
                        textAlign: 'right',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('tx.expense')}
                    </th>
                    <th
                      scope="col"
                      style={{
                        padding: '12px 8px',
                        textAlign: 'right',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('analytics.countColumn')}
                    </th>
                    <th
                      scope="col"
                      style={{
                        padding: '12px 0 12px 8px',
                        textAlign: 'right',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('analytics.shareColumn')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary.memberBreakdown.map((item) => {
                    const member = memberMap.get(item.memberId);
                    const incMinor = convertUzsMinorForDisplay(
                      item.incomeUzsMinor,
                      effectiveCurrency,
                      effectiveRateToUzs,
                    );
                    const expMinor = convertUzsMinorForDisplay(
                      item.expenseUzsMinor,
                      effectiveCurrency,
                      effectiveRateToUzs,
                    );
                    return (
                      <tr key={item.memberId}>
                        <td
                          style={{
                            padding: '12px 8px 12px 0',
                            fontSize: '14px',
                            fontWeight: 600,
                            color: 'var(--text-heading)',
                          }}
                        >
                          {member?.displayName ?? item.memberId}
                        </td>
                        <td
                          className="tabular-nums"
                          style={{
                            padding: '12px 8px',
                            textAlign: 'right',
                            fontSize: '13px',
                            whiteSpace: 'nowrap',
                            color:
                              item.incomeUzsMinor > 0
                                ? 'var(--sem-positive)'
                                : 'var(--text-muted)',
                          }}
                        >
                          {formatMoney(incMinor, effectiveCurrency, locale)}
                        </td>
                        <td
                          className="tabular-nums"
                          style={{
                            padding: '12px 8px',
                            textAlign: 'right',
                            fontSize: '13px',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            color: 'var(--text-heading)',
                          }}
                        >
                          {formatMoney(expMinor, effectiveCurrency, locale)}
                        </td>
                        <td
                          className="tabular-nums"
                          style={{
                            padding: '12px 8px',
                            textAlign: 'right',
                            fontSize: '13px',
                            whiteSpace: 'nowrap',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {item.txCount}
                        </td>
                        <td
                          className="tabular-nums"
                          style={{
                            padding: '12px 0 12px 8px',
                            textAlign: 'right',
                            fontSize: '13px',
                            whiteSpace: 'nowrap',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {item.sharePct.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </>
          )}
        </Card>
          ) : null}
        </div>
      </div>

      {/* Category Drill-Down Modal */}
      <Modal
        open={drilldownCategoryId !== null}
        onClose={() => setDrilldownCategoryId(null)}
        title={drilldownCategoryTitle}
        subtitle={`${formatMonth(monthKey)} · ${formatMoney(
          drilldownConvertedTotal,
          effectiveCurrency,
          locale,
        )}`}
        size="md"
        footer={
          <Button variant="ghost" onClick={() => setDrilldownCategoryId(null)}>
            {t('app.close')}
          </Button>
        }
      >
        {drilldownTransactions.length === 0 ? (
          <p style={{ fontSize: '14px', color: 'var(--text-muted)' }}>
            {t('analytics.dayTransactionsEmpty')}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {drilldownTransactions.map((tx, idx) => {
              const member = memberMap.get(tx.memberId);
              const convertedMinor =
                tx.currency !== effectiveCurrency
                  ? convertUzsMinorForDisplay(
                      tx.uzsEquivalentMinor,
                      effectiveCurrency,
                      effectiveRateToUzs,
                    )
                  : null;

              return (
                <div
                  key={tx.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '12px 0',
                    borderTop:
                      idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <span style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-heading)' }}>
                      {tx.note || drilldownCategoryTitle}
                    </span>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <span className="tabular-nums">{formatDate(tx.occurredOn)}</span>
                      {!isOwnRestricted && member ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{member.displayName}</span>
                        </>
                      ) : null}
                      {tx.paymentMethod ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {tx.paymentMethod === 'cash' ? t('tx.cash') : t('tx.card')}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: '2px',
                      flexShrink: 0,
                    }}
                  >
                    <span
                      className="tabular-nums"
                      style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-heading)' }}
                    >
                      -{formatMoney(tx.amountMinor, tx.currency, locale)}
                    </span>
                    {convertedMinor !== null ? (
                      <span
                        className="tabular-nums"
                        style={{ fontSize: '11px', color: 'var(--text-muted)' }}
                      >
                        ≈ {formatMoney(convertedMinor, effectiveCurrency, locale)}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </div>
  );
}
