import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'wouter';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  PiggyBank,
  Plus,
  Target,
  Wallet,
} from 'lucide-react';
import {
  computeMonthlySummary,
  getDaysInMonth,
  getPreviousMonthKey,
  type PacingStatus,
} from '../../shared/analytics';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../shared/money';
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
  EmptyState,
  type BadgeTone,
} from '../components/ui';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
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
  const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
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
    if (!summary.overallBudget) {
      return {
        label: t('analytics.dailyAverage'),
        amountText: formatMoney(dailyAvgDisplayMinor, effectiveCurrency, locale),
        subText: t('dashboard.budgetPace'),
      };
    }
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
    return {
      label: t('dashboard.safeDailyAllowance'),
      amountText: formatMoney(targetMinor, targetCurrency, locale),
      subText: `${t('budgets.overallBudget')} · ${Math.round(overall.percentUsed)}%`,
    };
  }, [
    dailyAvgDisplayMinor,
    effectiveCurrency,
    locale,
    ratesMap,
    summary.overallBudget,
    t,
  ]);

  const momDeltaBadge = formatExpenseMomDelta(summary.momExpenseDeltaPct);

  const upcomingBills = useMemo(() => {
    if (isOwnRestricted) return [];
    const instanceByRec = new Map<string, RecurringInstance>();
    for (const inst of recurringInstances) {
      if (inst.periodKey !== currentMonthKey) continue;
      const existing = instanceByRec.get(inst.recurringId);
      if (!existing || inst.updatedAt > existing.updatedAt) {
        instanceByRec.set(inst.recurringId, inst);
      }
    }

    const order: Record<PendingBillStatus, number> = {
      overdue: 0,
      due_soon: 1,
      upcoming: 2,
    };

    return recurringPayments
      .filter((tpl) => tpl.isActive)
      .filter((tpl) => {
        const inst = instanceByRec.get(tpl.id);
        return inst?.status !== 'paid' && inst?.status !== 'skipped';
      })
      .map((tpl) => ({
        template: tpl,
        status: getPendingRecurringStatus(tpl, currentMonthKey, todayIso),
      }))
      .sort((a, b) => {
        if (order[a.status] !== order[b.status]) {
          return order[a.status] - order[b.status];
        }
        return a.template.dayOfMonth - b.template.dayOfMonth;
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

  const savingsRatePct =
    summary.totalIncomeUzsMinor > 0
      ? Math.round(
          ((summary.totalIncomeUzsMinor - summary.totalExpenseUzsMinor) * 100) /
            summary.totalIncomeUzsMinor,
        )
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h1 className="og-page-title">{formatMonth(currentMonthKey)}</h1>
          <span className="og-page-meta">
            {user?.familyName
              ? `${user.familyName} · ${t('nav.dashboard')}`
              : t('nav.dashboard')}
          </span>
        </div>

        {/* Quick Currency Switcher Pill Display */}
        <div
          role="group"
          aria-label={t('tx.currency')}
          data-testid="dashboard-currency-switcher"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '4px',
            borderRadius: 'var(--radius-pill)',
            border: '1px solid var(--border-hairline)',
            backgroundColor: 'var(--bg-panel)',
          }}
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
                style={{
                  height: '28px',
                  padding: '0 10px',
                  ...(active ? {} : { borderColor: 'transparent' }),
                }}
              >
                {code}
              </button>
            );
          })}
        </div>
      </div>

      {/* Hero KPI Strip (4 cards) */}
      <div
        data-testid="dashboard-kpi-strip"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))',
          gap: '16px',
        }}
      >
        {/* 1. Total Income */}
        <Card padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>
              {t('dashboard.monthlyIncome')}
            </span>
            <ArrowDownLeft
              size={16}
              strokeWidth={1.75}
              style={{ color: 'var(--sem-positive)' }}
              aria-hidden="true"
            />
          </div>
          <div
            className="og-display-kpi og-kpi-figure tabular-nums"
            style={{ overflowWrap: 'anywhere' }}
          >
            {formatMoney(incomeDisplayMinor, effectiveCurrency, locale)}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {savingsRatePct !== null
              ? `${t('analytics.savingsRate')}: ${savingsRatePct}%`
              : formatMonth(currentMonthKey)}
          </div>
        </Card>

        {/* 2. Total Expense (+ savings sub-caption & MoM delta badge) */}
        <Card padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>
              {t('dashboard.monthlyExpense')}
            </span>
            {momDeltaBadge ? (
              <Badge tone={momDeltaBadge.tone} size="sm">
                {momDeltaBadge.label}
              </Badge>
            ) : (
              <ArrowUpRight
                size={16}
                strokeWidth={1.75}
                style={{ color: 'var(--text-muted)' }}
                aria-hidden="true"
              />
            )}
          </div>
          <div
            className="og-display-kpi og-kpi-figure tabular-nums"
            style={{ overflowWrap: 'anywhere' }}
          >
            {formatMoney(expenseDisplayMinor, effectiveCurrency, locale)}
          </div>
          <div
            className="tabular-nums"
            style={{ fontSize: '12px', color: 'var(--text-muted)', minHeight: '18px' }}
          >
            {summary.savingsDepositUzsMinor > 0
              ? t('dashboard.ofWhichToGoals', {
                  amount: formatMoney(
                    savingsDepositDisplayMinor,
                    effectiveCurrency,
                    locale,
                  ),
                })
              : t('analytics.dailyAverage') +
                ': ' +
                formatMoney(dailyAvgDisplayMinor, effectiveCurrency, locale)}
          </div>
        </Card>

        {/* 3. Net Remaining Balance */}
        <Card padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>
              {t('dashboard.netBalance')}
            </span>
            <Wallet
              size={16}
              strokeWidth={1.75}
              style={{
                color:
                  summary.netBalanceUzsMinor >= 0
                    ? 'var(--sem-positive)'
                    : 'var(--sem-danger)',
              }}
              aria-hidden="true"
            />
          </div>
          <div
            className="og-display-kpi og-kpi-figure tabular-nums"
            style={{
              overflowWrap: 'anywhere',
              color:
                summary.netBalanceUzsMinor < 0
                  ? 'var(--sem-danger)'
                  : 'var(--text-heading)',
            }}
          >
            {formatMoney(netDisplayMinor, effectiveCurrency, locale)}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {t('dashboard.monthlyNet')}
          </div>
        </Card>

        {/* 4. Safe Daily Allowance (or Daily Average) */}
        <Card padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>
              {safeDailyDisplay.label}
            </span>
            <Target
              size={16}
              strokeWidth={1.75}
              style={{ color: 'var(--accent-editorial)' }}
              aria-hidden="true"
            />
          </div>
          <div
            className="og-display-kpi og-kpi-figure tabular-nums"
            style={{ overflowWrap: 'anywhere' }}
          >
            {safeDailyDisplay.amountText}
          </div>
          <div className="tabular-nums" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {safeDailyDisplay.subText}
          </div>
        </Card>
      </div>

      {/* Spending Trend Card */}
      <Card variant="bordered" padding="md" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' }}>
            <h2 className="og-subheading">{t('analytics.monthlyTrend')}</h2>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
              {formatMonth(currentMonthKey)}
            </span>
          </div>

          <Link
            href="/analytics"
            className="og-pill-control"
            style={{ color: 'var(--text-heading)' }}
          >
            <span>{t('nav.analytics')}</span>
            <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>

        <SpendingTrendChart
          dailySeries={summary.dailySeries}
          displayCurrency={effectiveCurrency}
          rateToUzs={effectiveRateToUzs}
          todayIso={todayIso}
        />
      </Card>

      {/* Actionable Highlights Row (hidden for own-scoped non-admin) */}
      {!isOwnRestricted ? (
        <div
          data-testid="dashboard-highlights-row"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
            gap: '16px',
          }}
        >
          {/* Left: Upcoming / Overdue Recurring Bills */}
          <Card
            variant="bordered"
            padding="md"
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CalendarClock
                  size={16}
                  strokeWidth={1.75}
                  style={{ color: 'var(--accent-editorial)' }}
                  aria-hidden="true"
                />
                <h2 className="og-subheading" style={{ fontSize: '16px' }}>
                  {t('dashboard.upcomingBills')}
                </h2>
              </div>

              <Link
                href="/planning"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '12px',
                  fontWeight: 500,
                  color: 'var(--accent-editorial)',
                }}
              >
                <span>{t('dashboard.openPlanning')}</span>
                <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </div>

            {upcomingBills.length === 0 ? (
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', padding: '8px 0' }}>
                {t('dashboard.allBillsSettled')}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {upcomingBills.map(({ template, status }, idx) => {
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
                    <div
                      key={template.id}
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
                            width: '32px',
                            height: '32px',
                            borderRadius: '9999px',
                            border: '1px solid var(--border-hairline)',
                            backgroundColor: 'var(--bg-panel)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <CategoryIcon name={cat?.icon} size={15} />
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              fontSize: '14px',
                              fontWeight: 500,
                              color: 'var(--text-heading)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {template.title}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Badge tone={badgeTone} size="sm" dot>
                              {badgeLabel}
                            </Badge>
                            <span
                              className="tabular-nums"
                              style={{ fontSize: '11px', color: 'var(--text-muted)' }}
                            >
                              {t('recurring.dayBadge', { day: template.dayOfMonth })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <span
                        className="tabular-nums"
                        style={{
                          fontSize: '14px',
                          fontWeight: 600,
                          color: 'var(--text-heading)',
                          flexShrink: 0,
                        }}
                      >
                        {formatMoney(
                          template.expectedAmountMinor,
                          template.currency,
                          locale,
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Right: Budget Alerts + Active Savings Goals Compact Summary */}
          <Card
            variant="bordered"
            padding="md"
            style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
          >
            {/* Budget Alerts */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertTriangle
                    size={16}
                    strokeWidth={1.75}
                    style={{ color: 'var(--accent-editorial)' }}
                    aria-hidden="true"
                  />
                  <h2 className="og-subheading" style={{ fontSize: '16px' }}>
                    {t('dashboard.budgetAlerts')}
                  </h2>
                </div>
                <Link
                  href="/planning"
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    color: 'var(--accent-editorial)',
                  }}
                >
                  {t('nav.budgets')}
                </Link>
              </div>

              {budgetAlerts.length === 0 ? (
                <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                  {hasAnyMonthBudgets
                    ? t('dashboard.allBudgetsOnTrack')
                    : t('budgets.noBudgets')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {budgetAlerts.map((alert) => {
                    const meta = getPacingMeta(alert.status);
                    return (
                      <div
                        key={alert.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '8px 10px',
                          borderRadius: '12px',
                          border: '1px solid var(--border-hairline)',
                          backgroundColor: 'var(--bg-panel)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          {alert.iconName ? (
                            <CategoryIcon name={alert.iconName} size={15} />
                          ) : (
                            <Target size={15} strokeWidth={1.75} aria-hidden="true" />
                          )}
                          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                            <span
                              style={{
                                fontSize: '13px',
                                fontWeight: 600,
                                color: 'var(--text-heading)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {alert.title}
                            </span>
                            <span
                              className="tabular-nums"
                              style={{ fontSize: '11px', color: 'var(--text-muted)' }}
                            >
                              {alert.spentText} / {alert.limitText}
                            </span>
                          </div>
                        </div>

                        <Badge tone={meta.tone} size="sm" dot>
                          {t(meta.labelKey)} ({Math.round(alert.percentUsed)}%)
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--border-hairline)' }} />

            {/* Active Savings Goals */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <PiggyBank
                    size={16}
                    strokeWidth={1.75}
                    style={{ color: 'var(--accent-editorial)' }}
                    aria-hidden="true"
                  />
                  <h2 className="og-subheading" style={{ fontSize: '16px' }}>
                    {t('dashboard.activeGoals')}
                  </h2>
                </div>
                <Link
                  href="/planning"
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    color: 'var(--accent-editorial)',
                  }}
                >
                  {t('nav.goals')}
                </Link>
              </div>

              {activeGoals.length === 0 ? (
                <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                  {t('goals.noGoals')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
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
                      <div
                        key={goal.id}
                        style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}
                      >
                        <div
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
                              fontWeight: 500,
                              color: 'var(--text-heading)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {goal.title}
                          </span>
                          <span
                            className="tabular-nums"
                            style={{
                              fontSize: '12px',
                              color: 'var(--text-secondary)',
                              flexShrink: 0,
                            }}
                          >
                            {formatMoney(goal.currentAmountMinor, goal.currency, locale)} /{' '}
                            {formatMoney(goal.targetAmountMinor, goal.currency, locale)} ({pct}%)
                          </span>
                        </div>
                        <div className="og-progress-track og-progress-track--thin">
                          <div
                            className="og-progress-fill"
                            style={{
                              backgroundColor: 'var(--accent-editorial)',
                              transform: `scaleX(${(pct / 100).toFixed(4)})`,
                            }}
                          />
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

      {/* Recent Activity Card (Last 5 transactions) */}
      <Card
        variant="bordered"
        padding="md"
        data-testid="dashboard-recent-transactions"
        style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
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
          <h2 className="og-subheading">{t('dashboard.recentTransactions')}</h2>
          <Link
            href="/feed"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '13px',
              fontWeight: 500,
              color: 'var(--accent-editorial)',
            }}
          >
            <span>{t('dashboard.viewAll')}</span>
            <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>

        {!liveData ? (
          <div
            className="og-skeleton"
            aria-hidden="true"
            style={{ height: '132px', width: '100%' }}
          />
        ) : recentTransactions.length === 0 ? (
          <EmptyState
            icon={<Plus size={20} strokeWidth={1.75} />}
            title={t('dashboard.recentTransactions')}
            description={t('dashboard.emptyState')}
            action={
              onQuickAdd ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onQuickAdd}
                  icon={<Plus size={15} strokeWidth={2} />}
                >
                  {t('tx.addTransaction')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {recentTransactions.map((tx, idx) => {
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
                  className="og-interactive-row"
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
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '12px 4px',
                    borderTop:
                      idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                    cursor: editable ? 'pointer' : 'default',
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
                        gap: '2px',
                        minWidth: 0,
                      }}
                    >
                      <span
                        style={{
                          fontSize: '14px',
                          fontWeight: 600,
                          color: 'var(--text-heading)',
                        }}
                      >
                        {cat ? getCategoryLabel(cat) : t('tx.category')}
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12px',
                          color: 'var(--text-muted)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span className="tabular-nums">{formatDate(tx.occurredOn)}</span>
                        {tx.note ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{tx.note}</span>
                          </>
                        ) : null}
                        {!isOwnRestricted && member ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{member.displayName}</span>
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
                        fontSize: '15px',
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
  );
}
