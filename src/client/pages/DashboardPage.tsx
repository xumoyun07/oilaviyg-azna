import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'wouter';
import {
  ArrowRight,
  Plus,
  Target,
  CalendarDays,
  PiggyBank,
} from 'lucide-react';
import {
  computeMonthlySummary,
  getDaysInMonth,
  getPreviousMonthKey,
  type PacingStatus,
} from '../../shared/analytics';
import {
  getOccurrencePendingStatus,
  getOccurrencesForMonth,
  type RecurringOccurrence,
} from '../../shared/recurrence';
import { formatMoney } from '../../shared/money';
import type {
  Budget,
  Category,
  CurrencyCode,
  EffectiveRateRow,
  Member,
  RecurringInstance,
  RecurringPayment,
  SavingsGoal,
  Transaction,
} from '../../shared/types';
import { SpendingTrendChart } from '../components/charts/SpendingTrendChart';
import {
  convertUzsMinorForDisplay,
  formatExpenseMomDelta,
  resolveDisplayCurrencyState,
} from '../components/charts/chart-utils';
import {
  buildRatesMap,
  convertCurrencyMinor,
  getCurrentMonthKey,
  getTodayLocalIso,
  isRestrictedOwnMember,
} from '../components/planning/planning-helpers';
import {
  Badge,
  Button,
  Card,
  CategoryIcon,
  Fact,
  EmptyState,
  type BadgeTone,
} from '../components/ui';
import { TransactionEntry } from '../components/transactions/TransactionEntry';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
import { InstallCard } from '../components/layout/InstallApp';
import { useI18n } from '../i18n/use-i18n';

export interface DashboardPageProps {
  onQuickAdd?: () => void;
  onEditTransaction?: (tx: Transaction) => void;
  db?: OilaviyLocalDb;
}

type PendingBillStatus = 'overdue' | 'due_soon' | 'upcoming';

function getPendingRecurringStatus(
  template: RecurringPayment,
  monthKey: string,
  todayIso: string,
): PendingBillStatus {
  const currentMonthKey = todayIso.slice(0, 7);
  if (monthKey < currentMonthKey) return 'overdue';
  if (monthKey > currentMonthKey) return 'upcoming';

  const todayDay = Number(todayIso.slice(8, 10));
  const dueDay = Math.min(template.dayOfMonth, getDaysInMonth(monthKey));
  const diffDays = dueDay - todayDay;
  if (diffDays < 0) return 'overdue';
  if (diffDays <= 5) return 'due_soon';
  return 'upcoming';
}

function getPacingMeta(status: PacingStatus): {
  tone: BadgeTone;
  labelKey: 'budgets.paceOnTrack' | 'budgets.paceWarning' | 'budgets.paceOver';
} {
  if (status === 'exceeded') return { tone: 'danger', labelKey: 'budgets.paceOver' };
  if (status === 'fast_pace') return { tone: 'warning', labelKey: 'budgets.paceWarning' };
  return { tone: 'positive', labelKey: 'budgets.paceOnTrack' };
}

export function DashboardPage({
  onQuickAdd,
  onEditTransaction,
  db = localDb,
}: DashboardPageProps): React.ReactElement {
  const { user } = useSession();
  const { displayCurrency } = useDisplayCurrency();
  const { locale, t, formatDate, formatMonth, getCategoryLabel } = useI18n();

  const isOwnRestricted = isRestrictedOwnMember(user);
  const todayIso = getTodayLocalIso();
  const currentMonthKey = getCurrentMonthKey();
  const prevMonthKey = useMemo(
    () => getPreviousMonthKey(currentMonthKey),
    [currentMonthKey],
  );

  const liveData = useLiveQuery(
    async () => {
      const [transactions, categories, members, rates] = await Promise.all([
        db.transactions.filter((tx) => tx.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.members.toArray(),
        db.rates.toArray(),
      ]);

      if (isOwnRestricted) {
        return {
          transactions,
          categories,
          members,
          rates,
          budgets: [] as Budget[],
          recurringPayments: [] as RecurringPayment[],
          recurringInstances: [] as RecurringInstance[],
          savingsGoals: [] as SavingsGoal[],
        };
      }

      const [budgets, recurringPayments, recurringInstances, savingsGoals] =
        await Promise.all([
          db.budgets.filter((b) => b.deletedAt === null).toArray(),
          db.recurringPayments.filter((r) => r.deletedAt === null).toArray(),
          db.recurringInstances.filter((i) => i.deletedAt === null).toArray(),
          db.savingsGoals.filter((g) => g.deletedAt === null).toArray(),
        ]);

      return {
        transactions,
        categories,
        members,
        rates,
        budgets,
        recurringPayments,
        recurringInstances,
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
  const recurringPayments = liveData?.recurringPayments ?? ([] as RecurringPayment[]);
  const recurringInstances = liveData?.recurringInstances ?? ([] as RecurringInstance[]);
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

  const ratesMap = useMemo(() => buildRatesMap(rates), [rates]);

  const { currency: effectiveCurrency, rateToUzs: effectiveRateToUzs } = useMemo(
    () => resolveDisplayCurrencyState(displayCurrency, ratesMap),
    [displayCurrency, ratesMap],
  );

  const visibleTransactions = useMemo(() => {
    if (!isOwnRestricted || !user) return allTransactions;
    return allTransactions.filter((tx) => tx.memberId === user.memberId);
  }, [allTransactions, isOwnRestricted, user]);

  const summary = useMemo(() => {
    const monthTxs = visibleTransactions.filter((tx) =>
      tx.occurredOn.startsWith(currentMonthKey),
    );
    const prevTxs = visibleTransactions.filter((tx) =>
      tx.occurredOn.startsWith(prevMonthKey),
    );
    return computeMonthlySummary({
      monthKey: currentMonthKey,
      transactions: monthTxs,
      prevMonthTransactions: prevTxs,
      budgets: isOwnRestricted ? [] : budgets,
      ratesMap,
      todayIso,
      memberFilterId: isOwnRestricted && user ? user.memberId : null,
    });
  }, [
    budgets,
    currentMonthKey,
    isOwnRestricted,
    prevMonthKey,
    ratesMap,
    todayIso,
    user,
    visibleTransactions,
  ]);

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
  const savingsDepositDisplayMinor = convertUzsMinorForDisplay(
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

  const safeDailyDisplay = useMemo(() => {
    if (!summary.overallBudget) return null;
    const overall = summary.overallBudget;
    const converted = convertCurrencyMinor(
      overall.safeDailyAllowanceMinor,
      overall.budget.currency,
      effectiveCurrency,
      ratesMap,
    );
    const targetCurrency = converted !== null ? effectiveCurrency : overall.budget.currency;
    const targetMinor =
      converted !== null ? converted : overall.safeDailyAllowanceMinor;
    const leftMinor = convertCurrencyMinor(
      overall.remainingMinor,
      overall.budget.currency,
      targetCurrency,
      ratesMap,
    );
    return {
      label: t('dashboard.safeDailyAllowance'),
      amountText: formatMoney(targetMinor, targetCurrency, locale),
      leftLabel: t(overall.remainingMinor < 0 ? 'budgets.overspent' : 'dashboard.budgetLeft'),
      leftText: formatMoney(Math.abs(leftMinor ?? overall.remainingMinor), targetCurrency, locale),
    };
  }, [effectiveCurrency, locale, ratesMap, summary.overallBudget, t]);

  const momDeltaBadge = formatExpenseMomDelta(summary.momExpenseDeltaPct);

  const upcomingBills = useMemo(() => {
    if (isOwnRestricted) return [];
    const instanceByKey = new Map<string, RecurringInstance>();
    for (const inst of recurringInstances) {
      if (inst.periodKey !== currentMonthKey) continue;
      const key = `${inst.recurringId}|${inst.periodKey}`;
      const existing = instanceByKey.get(key);
      if (!existing || inst.updatedAt > existing.updatedAt) {
        instanceByKey.set(key, inst);
      }
    }
    const order: Record<'overdue' | 'due_soon' | 'upcoming', number> = {
      overdue: 0,
      due_soon: 1,
      upcoming: 2,
    };
    const bills: Array<{
      key: string;
      template: RecurringPayment;
      occurrence: RecurringOccurrence;
      status: 'overdue' | 'due_soon' | 'upcoming';
    }> = [];
    for (const template of recurringPayments.filter((tpl) => tpl.isActive)) {
      for (const occurrence of getOccurrencesForMonth(template, currentMonthKey)) {
        const instance = instanceByKey.get(`${template.id}|${occurrence.periodKey}`);
        if (instance?.status === 'paid' || instance?.status === 'skipped') continue;
        bills.push({
          key: `${template.id}|${occurrence.periodKey}`,
          template,
          occurrence,
          status: getOccurrencePendingStatus(occurrence.dueDate, todayIso),
        });
      }
    }
    return bills
      .sort((a, b) => {
        if (order[a.status] !== order[b.status]) {
          return order[a.status] - order[b.status];
        }
        return a.occurrence.dueDate.localeCompare(b.occurrence.dueDate);
      })
      .slice(0, 4);
  }, [
    currentMonthKey,
    isOwnRestricted,
    recurringInstances,
    recurringPayments,
    todayIso,
  ]);

  const budgetAlerts = useMemo(() => {
    if (isOwnRestricted) return [];
    const alerts: Array<{
      id: string;
      title: string;
      iconName?: string | null;
      status: PacingStatus;
      percentUsed: number;
      spentText: string;
      limitText: string;
    }> = [];

    if (
      summary.overallBudget &&
      (summary.overallBudget.pacingStatus === 'fast_pace' ||
        summary.overallBudget.pacingStatus === 'exceeded')
    ) {
      const ob = summary.overallBudget;
      alerts.push({
        id: ob.budget.id,
        title: t('budgets.overallBudget'),
        status: ob.pacingStatus,
        percentUsed: ob.percentUsed,
        spentText: formatMoney(ob.spentMinor, ob.budget.currency, locale),
        limitText: formatMoney(ob.limitMinor, ob.budget.currency, locale),
      });
    }

    for (const item of summary.categoryBreakdown) {
      if (!item.budgetProgress) continue;
      const bp = item.budgetProgress;
      if (bp.pacingStatus !== 'fast_pace' && bp.pacingStatus !== 'exceeded') {
        continue;
      }
      const cat = categoryMap.get(item.categoryId);
      alerts.push({
        id: bp.budget.id,
        title: cat ? getCategoryLabel(cat) : item.categoryId,
        iconName: cat?.icon,
        status: bp.pacingStatus,
        percentUsed: bp.percentUsed,
        spentText: formatMoney(bp.spentMinor, bp.budget.currency, locale),
        limitText: formatMoney(bp.limitMinor, bp.budget.currency, locale),
      });
    }

    return alerts.slice(0, 3);
  }, [
    categoryMap,
    getCategoryLabel,
    isOwnRestricted,
    locale,
    summary.categoryBreakdown,
    summary.overallBudget,
    t,
  ]);

  const hasAnyMonthBudgets =
    summary.overallBudget !== null ||
    summary.categoryBreakdown.some((item) => item.budgetProgress !== null);

  const activeGoals = useMemo(() => {
    if (isOwnRestricted) return [];
    return [...savingsGoals]
      .filter((g) => g.status === 'active')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 3);
  }, [isOwnRestricted, savingsGoals]);

  const recentTransactions = useMemo(() => {
    return [...visibleTransactions]
      .sort((a, b) => {
        if (a.occurredOn !== b.occurredOn) {
          return b.occurredOn.localeCompare(a.occurredOn);
        }
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 5);
  }, [visibleTransactions]);

  const canModifyTx = (tx: Transaction): boolean => {
    if (!user) return false;
    if (user.role === 'owner' || user.role === 'admin') return true;
    return tx.memberId === user.memberId;
  };

  const consumptionExpenseUzsMinor = Math.max(
    0,
    summary.totalExpenseUzsMinor - summary.savingsDepositUzsMinor,
  );
  const savingsRatePct =
    summary.totalIncomeUzsMinor > 0
      ? Math.round(
          ((summary.totalIncomeUzsMinor - consumptionExpenseUzsMinor) * 100) /
            summary.totalIncomeUzsMinor,
        )
      : null;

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

      {/* Compact Header — family & currency live cleanly in the left rail */}
      <div className="og-lid">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
          <h1 className="og-page-title">{t('nav.dashboard')}</h1>
          <span className="og-page-meta">{formatMonth(currentMonthKey)}</span>
        </div>

        <Link
          href="/analytics"
          className="og-pill-control og-desktop-only"
          style={{ color: 'var(--text-heading)' }}
        >
          <span>{t('nav.analytics')}</span>
          <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </div>

      {/* KPI band — one surface, one question-appropriate hero, three borderless supporting stats */}
      <section
        data-testid="dashboard-kpi-strip"
        className="og-kpi-band"
        aria-label={t('nav.dashboard')}
      >
        <div className="og-kpi-hero">
          <span className="og-kpi-label">
            {summary.overallBudget && safeDailyDisplay
              ? safeDailyDisplay.label
              : t('dashboard.netBalance')}
          </span>
          <div className="og-kpi-hero-value tabular-nums">
            {summary.overallBudget && safeDailyDisplay
              ? safeDailyDisplay.amountText
              : formatMoney(netDisplayMinor, effectiveCurrency, locale)}
          </div>

          {summary.overallBudget && safeDailyDisplay ? (
            <>
              {summary.overallBudget.safeDailyAllowanceMinor > 0 ? (
                <p className="og-kpi-hero-caption">{t('dashboard.safeDailyHint')}</p>
              ) : null}
              <div className="og-kpi-hero-caption og-kpi-pair">
                <span>{t('budgets.overallBudget')}</span>
                <b>{`${Math.round(summary.overallBudget.percentUsed)}%`}</b>
              </div>
              <div
                className="og-progress-track og-kpi-progress"
                role="progressbar"
                aria-label={t('budgets.overallBudget')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(
                  100,
                  Math.max(0, Math.round(summary.overallBudget.percentUsed)),
                )}
              >
                <div
                  className="og-progress-fill"
                  style={{
                    transform: `scaleX(${Math.min(
                      1,
                      Math.max(0, summary.overallBudget.percentUsed / 100),
                    )})`,
                    backgroundColor:
                      summary.overallBudget.pacingStatus === 'exceeded'
                        ? 'var(--sem-danger)'
                        : summary.overallBudget.pacingStatus === 'fast_pace'
                          ? 'var(--sem-warning)'
                          : 'var(--text-heading)',
                  }}
                />
              </div>
              <div className="og-kpi-hero-sub">
                <span className="og-kpi-pair">
                  <span>{safeDailyDisplay.leftLabel}</span>
                  <b>{safeDailyDisplay.leftText}</b>
                </span>
                {momDeltaBadge ? (
                  <Badge tone={momDeltaBadge.tone} size="sm">
                    {momDeltaBadge.label} {t(summary.isMomSameDays ? 'analytics.vsSameDays' : 'analytics.vsPrevMonth')}
                  </Badge>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className="og-kpi-hero-caption">
                {t('dashboard.monthlyNet')}
              </div>
              <div className="og-kpi-hero-sub og-kpi-hero-sub--start">
                {momDeltaBadge ? (
                  <Badge tone={momDeltaBadge.tone} size="sm">
                    {momDeltaBadge.label} {t(summary.isMomSameDays ? 'analytics.vsSameDays' : 'analytics.vsPrevMonth')}
                  </Badge>
                ) : null}
                <Link
                  href="/planning?tab=budgets"
                  className="og-inline-link"
                >
                  <span>{t('budgets.addBudget')}</span>
                  <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </div>
            </>
          )}
        </div>

        <div className={`og-kpi-stats${summary.overallBudget ? ' og-kpi-stats--four' : ''}`}>
          <div className="og-kpi-stat">
            <span className="og-kpi-label">{t('dashboard.monthlyIncome')}</span>
            <span className="og-kpi-stat-value og-kpi-stat-value--in tabular-nums">
              {formatMoney(incomeDisplayMinor, effectiveCurrency, locale)}
            </span>
          </div>
          <div className="og-kpi-stat">
            <span className="og-kpi-label">{t('dashboard.monthlyExpense')}</span>
            <span className="og-kpi-stat-value tabular-nums">
              {formatMoney(expenseDisplayMinor, effectiveCurrency, locale)}
            </span>
            {summary.savingsDepositUzsMinor > 0 ? (
              <span className="og-kpi-stat-caption tabular-nums">
                {t('dashboard.ofWhichToGoals', {
                  amount: formatMoney(
                    savingsDepositDisplayMinor,
                    effectiveCurrency,
                    locale,
                  ),
                })}
              </span>
            ) : null}
          </div>
          {summary.overallBudget ? (
            <div className="og-kpi-stat">
              <span className="og-kpi-label">{t('dashboard.netBalance')}</span>
              <span className="og-kpi-stat-value tabular-nums">
                {formatMoney(netDisplayMinor, effectiveCurrency, locale)}
              </span>
            </div>
          ) : null}
          <div className="og-kpi-stat">
            <span className="og-kpi-label">{t('analytics.dailyAverage')}</span>
            <span className="og-kpi-stat-value tabular-nums">
              {formatMoney(dailyAvgDisplayMinor, effectiveCurrency, locale)}
            </span>
          </div>
        </div>
      </section>

      <InstallCard />

      {/* Desktop 2-Column Command Workspace (Trend + Recent Ledger left, Attention Rail right) */}
      <div className={!isOwnRestricted ? 'og-command-grid' : undefined} style={isOwnRestricted ? { display: 'flex', flexDirection: 'column', gap: '20px' } : undefined}>
        {/* Primary Column: Compact Spending Trend + Recent Activity */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
          <Card variant="bordered" padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <h2 className="og-subheading">{t('analytics.monthlyTrend')}</h2>
                <span style={{ fontSize: 'var(--fs-small)', color: 'var(--text-muted)' }}>
                  {t('analytics.chartSubtitle')}
                </span>
              </div>
            </div>

            <div className="og-chart-frame">
              <SpendingTrendChart
                dailySeries={summary.dailySeries}
                displayCurrency={effectiveCurrency}
                rateToUzs={effectiveRateToUzs}
                todayIso={todayIso}
              />
            </div>
          </Card>

          {/* Recent Activity Card (Last 5 transactions in RYZE 1px hairline list) */}
          <Card
            variant="bordered"
            padding="none"
            data-testid="dashboard-recent-transactions"
            style={{ overflow: 'hidden' }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '16px',
                borderBottom: '1px solid var(--border-hairline)',
              }}
            >
              <h2 className="og-subheading">{t('dashboard.recentTransactions')}</h2>
              <Link href="/feed" className="og-inline-link">
                <span>{t('dashboard.viewAll')}</span>
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </div>

            {!liveData ? (
              <div aria-hidden="true">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="og-skel-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
                      <div className="og-skel-circle" />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1 }}>
                        <div className="og-skel-line" style={{ width: '48%' }} />
                        <div className="og-skel-line" style={{ width: '32%', height: '10px' }} />
                      </div>
                    </div>
                    <div className="og-skel-line" style={{ width: '80px', height: '14px' }} />
                  </div>
                ))}
              </div>
            ) : recentTransactions.length === 0 ? (
              <div style={{ padding: '0 16px' }}>
                <EmptyState
                  icon={<Plus size={20} strokeWidth={1.75} />}
                  title={t('dashboard.noRecentTransactions')}
                  description={t('dashboard.emptyState')}
                  action={
                    onQuickAdd ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={onQuickAdd}
                        icon={<Plus size={16} strokeWidth={1.75} />}
                      >
                        {t('tx.addTransaction')}
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {recentTransactions.map((tx) => {
                  const cat = categoryMap.get(tx.categoryId);
                  const member = memberMap.get(tx.memberId);
                  const editable = Boolean(onEditTransaction && canModifyTx(tx));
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
                      className="og-interactive-row og-ledger-row"
                      data-clickable={editable ? 'true' : undefined}
                      role={editable ? 'button' : undefined}
                      tabIndex={editable ? 0 : undefined}
                      onClick={() => {
                        if (editable) onEditTransaction?.(tx);
                      }}
                      onKeyDown={(e) => {
                        if (!editable || e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEditTransaction?.(tx);
                        }
                      }}
                      style={{
                        cursor: editable ? 'pointer' : 'default',
                      }}
                    >
                      <TransactionEntry
                        tx={tx}
                        title={cat ? getCategoryLabel(cat) : t('tx.category')}
                        iconName={cat?.icon}
                        note={tx.note}
                        memberName={isOwnRestricted ? null : member?.displayName}
                        showDate
                        converted={
                          convertedMinor !== null
                            ? { minor: convertedMinor, currency: effectiveCurrency }
                            : null
                        }
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        {/* Right Attention & Planning Rail (hidden for own-scoped non-admin) */}
        {!isOwnRestricted ? (
          <div data-testid="dashboard-highlights-row" style={{ minWidth: 0 }}>
            <Card
              variant="bordered"
              padding="md"
              style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}
            >
              {/* 1. Upcoming / Overdue Recurring Bills */}
              <div className="og-rail-group">
                <div className="og-rail-group__head">
                  <h2 className="og-subheading">
                    {t('dashboard.upcomingBills')}
                  </h2>

                  <Link
                    href="/planning?tab=recurring"
                    className="og-inline-link"
                  >
                    <span>{t('dashboard.openPlanning')}</span>
                    <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                </div>

                {upcomingBills.length === 0 ? (
                  <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-muted)' }}>
                    {t('dashboard.allBillsSettled')}
                  </p>
                ) : (
                  <div className="og-mini-list">
                    {upcomingBills.map(({ key, template, occurrence, status }) => {
                      const cat = categoryMap.get(template.categoryId);
                      const badgeTone: BadgeTone =
                        status === 'overdue'
                          ? 'danger'
                          : status === 'due_soon'
                            ? 'warning'
                            : 'neutral';
                      const badgeLabel =
                        status === 'overdue'
                          ? t('recurring.overdue')
                          : status === 'due_soon'
                            ? t('recurring.dueSoon')
                            : t('recurring.upcoming');

                      return (
                        <div key={key} className="og-mini">
                          <div className="og-token og-token--sm og-token--out">
                            <CategoryIcon name={cat?.icon} size={15} />
                          </div>
                          <div className="og-mini__main">
                            <div className="og-entry__head">
                              <span className="og-entry__name">{template.title}</span>
                              <span className="og-entry__sum">
                                <span className="og-sum">
                                  {formatMoney(
                                    template.expectedAmountMinor,
                                    template.currency,
                                    locale,
                                  )}
                                </span>
                              </span>
                            </div>
                            <div className="og-facts">
                              <Fact icon={CalendarDays}>{formatDate(occurrence.dueDate)}</Fact>
                              <Badge tone={badgeTone} size="sm" dot>
                                {badgeLabel}
                              </Badge>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. Budget Alerts */}
              <div className="og-rail-group">
                <div className="og-rail-group__head">
                  <h2 className="og-subheading">
                    {t('dashboard.budgetAlerts')}
                  </h2>
                  <Link
                    href="/planning?tab=budgets"
                    className="og-inline-link"
                  >
                    {t('nav.budgets')}
                  </Link>
                </div>

                {budgetAlerts.length === 0 ? (
                  <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-muted)' }}>
                    {hasAnyMonthBudgets
                      ? t('dashboard.allBudgetsOnTrack')
                      : t('budgets.noBudgets')}
                  </p>
                ) : (
                  <div className="og-mini-list">
                    {budgetAlerts.map((alert) => {
                      const meta = getPacingMeta(alert.status);
                      return (
                        <div key={alert.id} className="og-mini">
                          <div className="og-token og-token--sm og-token--out">
                            {alert.iconName ? (
                              <CategoryIcon name={alert.iconName} size={15} />
                            ) : (
                              <Target size={15} strokeWidth={1.75} aria-hidden="true" />
                            )}
                          </div>
                          <div className="og-mini__main">
                            <div className="og-entry__head">
                              <span className="og-entry__name">{alert.title}</span>
                              <Badge tone={meta.tone} size="sm" dot>
                                {t(meta.labelKey)} ({Math.round(alert.percentUsed)}%)
                              </Badge>
                            </div>
                            <div className="og-mini__pair">
                              <b>{alert.spentText}</b>
                              <span>
                                {t('budgets.limit')} {alert.limitText}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 3. Active Savings Goals */}
              <div className="og-rail-group">
                <div className="og-rail-group__head">
                  <h2 className="og-subheading">
                    {t('dashboard.activeGoals')}
                  </h2>
                  <Link
                    href="/planning?tab=goals"
                    className="og-inline-link"
                  >
                    {t('nav.goals')}
                  </Link>
                </div>

                {activeGoals.length === 0 ? (
                  <p style={{ fontSize: 'var(--fs-small)', color: 'var(--text-muted)' }}>
                    {t('goals.noGoals')}
                  </p>
                ) : (
                  <div className="og-mini-list">
                    {activeGoals.map((goal) => {
                      const pct =
                        goal.targetAmountMinor > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (goal.currentAmountMinor * 100) / goal.targetAmountMinor,
                              ),
                            )
                          : 0;
                      return (
                        <div key={goal.id} className="og-mini">
                          <div className="og-token og-token--sm og-token--in">
                            <PiggyBank size={15} strokeWidth={1.75} aria-hidden="true" />
                          </div>
                          <div className="og-mini__main">
                            <div className="og-entry__head">
                              <span className="og-entry__name">{goal.title}</span>
                              <span className="og-plan__percent">{`${pct}%`}</span>
                            </div>
                            <div className="og-progress-track og-progress-track--thin">
                              <div
                                className="og-progress-fill"
                                style={{
                                  backgroundColor: 'var(--sem-positive)',
                                  transform: `scaleX(${(pct / 100).toFixed(4)})`,
                                }}
                              />
                            </div>
                            <div className="og-mini__pair">
                              <b>{formatMoney(goal.currentAmountMinor, goal.currency, locale)}</b>
                              <span>
                                {t('dashboard.goalOf', {
                                  amount: formatMoney(
                                    goal.targetAmountMinor,
                                    goal.currency,
                                    locale,
                                  ),
                                })}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}