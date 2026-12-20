import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  convertUzsMinorToCurrency,
  formatMoney,
} from '../../shared/money';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  Member,
  PaymentMethod,
  Transaction,
  TransactionSourceType,
  TransactionType,
} from '../../shared/types';
import {
  Badge,
  Button,
  Card,
  CategoryIcon,
  EmptyState,
  Input,
  Modal,
  Select,
  useToast,
} from '../components/ui';
import { useDisplayCurrency } from '../context/DisplayCurrencyContext';
import { useSession } from '../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../db/local-db';
import { useI18n } from '../i18n/use-i18n';
import { syncManager, type SyncManager } from '../sync/sync-manager';

export interface FeedPageProps {
  onEditTransaction?: (tx: Transaction) => void;
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

function getLocalDateIso(offsetDays = 0): string {
  const date = new Date();
  if (offsetDays !== 0) {
    date.setDate(date.getDate() + offsetDays);
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthKey(): string {
  return getLocalDateIso(0).slice(0, 7);
}

function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const date = new Date(year, month - 1 + deltaMonths, 1);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function convertTxToDisplayCurrency(
  tx: Transaction,
  displayCurrency: CurrencyCode,
  ratesByCurrency: Map<CurrencyCode, EffectiveRateRow>,
): number | null {
  if (tx.currency === displayCurrency) {
    return tx.amountMinor;
  }
  if (displayCurrency === 'UZS') {
    return tx.uzsEquivalentMinor;
  }
  const rateRow = ratesByCurrency.get(displayCurrency);
  if (!rateRow || !Number.isFinite(rateRow.rateToUzs) || rateRow.rateToUzs <= 0) {
    return null;
  }
  return convertUzsMinorToCurrency(tx.uzsEquivalentMinor, rateRow.rateToUzs);
}

export function FeedPage({
  onEditTransaction,
  db = localDb,
  sync = syncManager,
}: FeedPageProps): React.ReactElement {
  const { user } = useSession();
  const { displayCurrency } = useDisplayCurrency();
  const { locale, t, formatDate, formatMonth, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<'all' | CurrencyCode>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>('all');
  const [pendingLinkedDelete, setPendingLinkedDelete] = useState<Transaction | null>(
    null,
  );
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSlashSearch = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== '/' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', handleSlashSearch);
    return () => window.removeEventListener('keydown', handleSlashSearch);
  }, []);

  const liveData = useLiveQuery(
    async () => {
      const [transactions, categories, members, rates] = await Promise.all([
        db.transactions.filter((tx) => tx.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.members.filter((m) => m.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);
      return { transactions, categories, members, rates };
    },
    [db],
  );

  const transactions = liveData?.transactions ?? ([] as Transaction[]);
  const categories = liveData?.categories ?? ([] as Category[]);
  const members = liveData?.members ?? ([] as Member[]);
  const rates = liveData?.rates ?? ([] as EffectiveRateRow[]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const memberMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const member of members) {
      map.set(member.id, member);
    }
    return map;
  }, [members]);

  const ratesByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, EffectiveRateRow>();
    for (const row of rates) {
      map.set(row.currency, row);
    }
    return map;
  }, [rates]);

  const sortedCategories = useMemo(
    () =>
      [...categories]
        .filter((cat) => !cat.isArchived)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const sortedMembers = useMemo(
    () =>
      [...members]
        .filter((m) => m.isActive)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [members],
  );

  const restrictedOwnMember = user?.role === 'member' && user?.viewScope === 'own';

  const filteredTransactions = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return transactions
      .filter((tx) => {
        if (restrictedOwnMember && user && tx.memberId !== user.memberId) {
          return false;
        }
        if (!tx.occurredOn.startsWith(monthKey)) {
          return false;
        }
        if (typeFilter !== 'all' && tx.type !== typeFilter) {
          return false;
        }
        if (categoryFilter && tx.categoryId !== categoryFilter) {
          return false;
        }
        if (!restrictedOwnMember && memberFilter && tx.memberId !== memberFilter) {
          return false;
        }
        if (currencyFilter !== 'all' && tx.currency !== currencyFilter) {
          return false;
        }
        if (paymentFilter !== 'all' && tx.paymentMethod !== paymentFilter) {
          return false;
        }
        if (normalizedSearch.length > 0) {
          const cat = categoryMap.get(tx.categoryId);
          const localizedCat = cat ? getCategoryLabel(cat).toLowerCase() : '';
          const rawCat = cat ? cat.name.toLowerCase() : '';
          const noteText = (tx.note ?? '').toLowerCase();
          if (
            !noteText.includes(normalizedSearch) &&
            !localizedCat.includes(normalizedSearch) &&
            !rawCat.includes(normalizedSearch)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (a.occurredOn !== b.occurredOn) {
          return b.occurredOn.localeCompare(a.occurredOn);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [
    categoryFilter,
    categoryMap,
    currencyFilter,
    getCategoryLabel,
    memberFilter,
    monthKey,
    paymentFilter,
    restrictedOwnMember,
    searchQuery,
    transactions,
    typeFilter,
    user,
  ]);

  const monthTotalCount = useMemo(
    () =>
      transactions.filter(
        (tx) =>
          (!restrictedOwnMember || !user || tx.memberId === user.memberId) &&
          tx.occurredOn.startsWith(monthKey),
      ).length,
    [monthKey, restrictedOwnMember, transactions, user],
  );

  const monthlyTotals = useMemo(() => {
    let incomeMinor = 0;
    let expenseMinor = 0;
    let summaryCurrency: CurrencyCode = displayCurrency;

    const hasMissingTargetRate =
      displayCurrency !== 'UZS' &&
      !ratesByCurrency.get(displayCurrency)?.rateToUzs &&
      filteredTransactions.some((tx) => tx.currency !== displayCurrency);

    if (hasMissingTargetRate) {
      summaryCurrency = 'UZS';
    }

    for (const tx of filteredTransactions) {
      const converted =
        summaryCurrency === 'UZS'
          ? tx.uzsEquivalentMinor
          : convertTxToDisplayCurrency(tx, summaryCurrency, ratesByCurrency) ??
            tx.uzsEquivalentMinor;

      if (tx.type === 'income') {
        incomeMinor += converted;
      } else {
        expenseMinor += converted;
      }
    }

    return {
      currency: summaryCurrency,
      incomeMinor,
      expenseMinor,
      netMinor: incomeMinor - expenseMinor,
    };
  }, [displayCurrency, filteredTransactions, ratesByCurrency]);

  const dateGroups = useMemo(() => {
    const groups: Array<{
      date: string;
      items: Transaction[];
      incomeMinor: number;
      expenseMinor: number;
    }> = [];
    const byDate = new Map<string, Transaction[]>();

    for (const tx of filteredTransactions) {
      const bucket = byDate.get(tx.occurredOn);
      if (bucket) {
        bucket.push(tx);
      } else {
        byDate.set(tx.occurredOn, [tx]);
      }
    }

    for (const [date, items] of byDate.entries()) {
      let incomeMinor = 0;
      let expenseMinor = 0;
      for (const tx of items) {
        const converted =
          monthlyTotals.currency === 'UZS'
            ? tx.uzsEquivalentMinor
            : convertTxToDisplayCurrency(tx, monthlyTotals.currency, ratesByCurrency) ??
              tx.uzsEquivalentMinor;

        if (tx.type === 'income') {
          incomeMinor += converted;
        } else {
          expenseMinor += converted;
        }
      }
      groups.push({ date, items, incomeMinor, expenseMinor });
    }

    return groups;
  }, [filteredTransactions, monthlyTotals.currency, ratesByCurrency]);

  const todayIso = getLocalDateIso(0);
  const yesterdayIso = getLocalDateIso(-1);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    typeFilter !== 'all' ||
    categoryFilter !== '' ||
    memberFilter !== '' ||
    currencyFilter !== 'all' ||
    paymentFilter !== 'all';

  const clearAllFilters = () => {
    setSearchQuery('');
    setTypeFilter('all');
    setCategoryFilter('');
    setMemberFilter('');
    setCurrencyFilter('all');
    setPaymentFilter('all');
  };

  const canModifyTx = (tx: Transaction): boolean => {
    if (!user) return false;
    if (user.role === 'owner' || user.role === 'admin') return true;
    return tx.memberId === user.memberId;
  };

  const getSourceLabel = (sourceType: TransactionSourceType): string => {
    switch (sourceType) {
      case 'recurring':
        return t('tx.sourceRecurring');
      case 'debt':
        return t('tx.sourceDebt');
      case 'goal':
        return t('tx.sourceGoal');
      default:
        return t('tx.sourceManual');
    }
  };

  const performSoftDelete = async (tx: Transaction) => {
    const deletedAt = new Date().toISOString();
    try {
      const deleteMutations: Parameters<SyncManager['writeBatchAndQueue']>[0] = [
        {
          entityType: 'transaction',
          entityId: tx.id,
          action: 'delete',
          payload: { deletedAt },
          clientUpdatedAt: deletedAt,
        },
      ];
      let restoreLinked: Parameters<SyncManager['writeBatchAndQueue']>[0][number] | null =
        null;

      if (tx.sourceType === 'goal' && tx.sourceId) {
        const contrib = await db.goalContributions.get(tx.sourceId);
        if (contrib && contrib.deletedAt === null) {
          deleteMutations.push({
            entityType: 'goal_contribution',
            entityId: contrib.id,
            action: 'delete',
            payload: { deletedAt },
            clientUpdatedAt: deletedAt,
          });
          restoreLinked = {
            entityType: 'goal_contribution',
            entityId: contrib.id,
            action: 'upsert',
            payload: {
              ...contrib,
              deletedAt: null,
              updatedAt: deletedAt,
            },
          };
        }
      } else if (tx.sourceType === 'debt' && tx.sourceId) {
        const payment = await db.debtPayments.get(tx.sourceId);
        if (payment && payment.deletedAt === null) {
          deleteMutations.push({
            entityType: 'debt_payment',
            entityId: payment.id,
            action: 'delete',
            payload: { deletedAt },
            clientUpdatedAt: deletedAt,
          });
          restoreLinked = {
            entityType: 'debt_payment',
            entityId: payment.id,
            action: 'upsert',
            payload: {
              ...payment,
              deletedAt: null,
              updatedAt: deletedAt,
            },
          };
        }
      } else if (tx.sourceType === 'recurring' && tx.sourceId) {
        const instance = await db.recurringInstances.get(tx.sourceId);
        if (instance && instance.deletedAt === null) {
          deleteMutations.push({
            entityType: 'recurring_instance',
            entityId: instance.id,
            action: 'delete',
            payload: { deletedAt },
            clientUpdatedAt: deletedAt,
          });
          restoreLinked = {
            entityType: 'recurring_instance',
            entityId: instance.id,
            action: 'upsert',
            payload: {
              ...instance,
              deletedAt: null,
              updatedAt: deletedAt,
            },
          };
        }
      }

      await sync.writeBatchAndQueue(deleteMutations);

      showToast({
        message: t('tx.deleted'),
        actionLabel: t('tx.undo'),
        durationMs: 5000,
        onAction: () => {
          const restoredAt = new Date().toISOString();
          const restoreMutations: Parameters<SyncManager['writeBatchAndQueue']>[0] = [
            {
              entityType: 'transaction',
              entityId: tx.id,
              action: 'upsert',
              payload: {
                ...tx,
                deletedAt: null,
                updatedAt: restoredAt,
              },
              clientUpdatedAt: restoredAt,
            },
          ];
          if (restoreLinked) {
            restoreMutations.push({
              ...restoreLinked,
              payload: {
                ...restoreLinked.payload,
                deletedAt: null,
                updatedAt: restoredAt,
              },
              clientUpdatedAt: restoredAt,
            } as Parameters<SyncManager['writeBatchAndQueue']>[0][number]);
          }
          void sync.writeBatchAndQueue(restoreMutations).catch(() => {
            showToast({ message: t('errors.generic') });
          });
        },
      });
    } catch {
      showToast({ message: t('errors.generic') });
    }
  };

  const handleDeleteClick = (e: React.MouseEvent, tx: Transaction) => {
    e.stopPropagation();
    if (!canModifyTx(tx)) return;
    if (tx.sourceType !== 'manual') {
      setPendingLinkedDelete(tx);
      return;
    }
    void performSoftDelete(tx);
  };

  const formatDayHeader = (date: string): string => {
    if (date === todayIso) return t('feed.today');
    if (date === yesterdayIso) return t('feed.yesterday');
    return formatDate(date);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header + Month Selector */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <h1 className="og-page-title">{t('feed.title')}</h1>
          {user?.familyName ? (
            <span className="og-page-meta">{user.familyName}</span>
          ) : null}
        </div>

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
            onClick={() => setMonthKey((prev) => shiftMonthKey(prev, -1))}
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
            onClick={() => setMonthKey((prev) => shiftMonthKey(prev, 1))}
          >
            <ChevronRight size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Compact Monthly Summary Bar */}
      <Card variant="elevated" padding="sm">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {t('dashboard.monthlyIncome')}
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '17px',
                fontWeight: 600,
                color: 'var(--sem-positive)',
              }}
            >
              +{formatMoney(monthlyTotals.incomeMinor, monthlyTotals.currency, locale)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {t('dashboard.monthlyExpense')}
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '17px',
                fontWeight: 600,
                color: 'var(--text-heading)',
              }}
            >
              -{formatMoney(monthlyTotals.expenseMinor, monthlyTotals.currency, locale)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {t('dashboard.monthlyNet')}
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '17px',
                fontWeight: 600,
                color:
                  monthlyTotals.netMinor >= 0
                    ? 'var(--sem-positive)'
                    : 'var(--sem-danger)',
              }}
            >
              {monthlyTotals.netMinor > 0 ? '+' : ''}
              {formatMoney(monthlyTotals.netMinor, monthlyTotals.currency, locale)}
            </span>
          </div>
        </div>
        {hasActiveFilters ? (
          <div
            style={{
              marginTop: '12px',
              paddingTop: '12px',
              borderTop: '1px solid var(--border-hairline)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
              fontSize: '12px',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="tabular-nums" data-testid="feed-filtered-totals">
              {t('feed.filteredTotals', {
                shown: filteredTransactions.length,
                total: monthTotalCount,
              })}
            </span>
          </div>
        ) : null}
      </Card>

      {/* Search & Filter Bar */}
      <Card variant="bordered" padding="sm">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
              gap: '10px',
              alignItems: 'end',
            }}
          >
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('feed.searchPlaceholder')}
              aria-label={t('app.search')}
              inputMode="search"
              enterKeyHint="search"
              clearable
              onClear={() => setSearchQuery('')}
              clearLabel={t('app.close')}
              leftIcon={<Search size={15} strokeWidth={1.75} />}
              rightSlot={
                searchQuery.length === 0 ? (
                  <kbd
                    aria-hidden="true"
                    className="og-desktop-only"
                    style={{
                      padding: '2px 6px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-hairline)',
                      backgroundColor: 'var(--bg-panel)',
                      fontSize: '11px',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    /
                  </kbd>
                ) : undefined
              }
              boxRadius
            />

            <Select
              label={t('feed.filterByCategory')}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="">{t('app.all')}</option>
              {sortedCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {getCategoryLabel(cat)}
                </option>
              ))}
            </Select>

            {!restrictedOwnMember ? (
              <Select
                label={t('feed.filterByMember')}
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
              >
                <option value="">{t('app.all')}</option>
                {sortedMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>

          {/* Filter Pills Row — subdued active state preserves primary CTA visual hierarchy */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '10px',
              paddingTop: '10px',
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div
              role="group"
              aria-label={t('feed.filterByType')}
              style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px' }}
            >
              {(
                [
                  { id: 'all', label: t('app.all') },
                  { id: 'expense', label: t('tx.expense') },
                  { id: 'income', label: t('tx.income') },
                ] as const
              ).map((opt) => {
                const active = typeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTypeFilter(opt.id)}
                    className="og-pill-control"
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label={t('tx.currency')}
              style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px' }}
            >
              {(['all', ...SUPPORTED_CURRENCIES] as const).map((code) => {
                const active = currencyFilter === code;
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCurrencyFilter(code)}
                    className="og-pill-control tabular-nums"
                  >
                    {code === 'all' ? t('app.all') : code}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label={t('tx.paymentMethod')}
              style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px' }}
            >
              {(
                [
                  { id: 'all', label: t('app.all') },
                  { id: 'cash', label: t('tx.cash') },
                  { id: 'card', label: t('tx.card') },
                ] as const
              ).map((opt) => {
                const active = paymentFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPaymentFilter(opt.id)}
                    className="og-pill-control"
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {hasActiveFilters ? (
              <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                {t('feed.clearFilters')}
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Date-Grouped Transaction Feed */}
      {!liveData ? (
        <div
          className="og-skeleton"
          aria-hidden="true"
          style={{ height: '164px', width: '100%' }}
        />
      ) : dateGroups.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<ListFilter size={20} strokeWidth={1.75} />}
            title={t('feed.empty')}
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                  {t('feed.clearFilters')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {dateGroups.map((group) => (
            <section
              key={group.date}
              style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 6px',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <h2
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  {formatDayHeader(group.date)}
                </h2>

                <div
                  className="tabular-nums"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '10px',
                    fontSize: '12px',
                    color: 'var(--text-muted)',
                  }}
                >
                  {group.incomeMinor > 0 ? (
                    <span style={{ color: 'var(--sem-positive)' }}>
                      +{formatMoney(group.incomeMinor, monthlyTotals.currency, locale)}
                    </span>
                  ) : null}
                  {group.expenseMinor > 0 ? (
                    <span>
                      -{formatMoney(group.expenseMinor, monthlyTotals.currency, locale)}
                    </span>
                  ) : null}
                </div>
              </div>

              <Card variant="bordered" padding="none">
                {group.items.map((tx, idx) => {
                  const category = categoryMap.get(tx.categoryId);
                  const member = memberMap.get(tx.memberId);
                  const allowed = canModifyTx(tx);
                  const convertedMinor =
                    tx.currency !== displayCurrency
                      ? convertTxToDisplayCurrency(tx, displayCurrency, ratesByCurrency)
                      : null;

                  return (
                    <div
                      key={tx.id}
                      className="og-interactive-row"
                      data-clickable={allowed && onEditTransaction ? 'true' : undefined}
                      role={allowed && onEditTransaction ? 'button' : undefined}
                      tabIndex={allowed && onEditTransaction ? 0 : undefined}
                      data-testid={`tx-row-${tx.id}`}
                      onClick={() => {
                        if (allowed) {
                          onEditTransaction?.(tx);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (!allowed || !onEditTransaction || e.target !== e.currentTarget) {
                          return;
                        }
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEditTransaction(tx);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '12px 16px',
                        borderTop:
                          idx > 0 ? '1px solid var(--border-hairline)' : undefined,
                        cursor: allowed && onEditTransaction ? 'pointer' : 'default',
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
                            width: '38px',
                            height: '38px',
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
                          <CategoryIcon name={category?.icon} size={18} />
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '3px',
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <span
                              style={{
                                fontSize: '14px',
                                fontWeight: 600,
                                color: 'var(--text-heading)',
                              }}
                            >
                              {category ? getCategoryLabel(category) : t('tx.category')}
                            </span>

                            {tx.paymentMethod ? (
                              <Badge size="sm" tone="neutral">
                                {tx.paymentMethod === 'cash'
                                  ? t('tx.cash')
                                  : t('tx.card')}
                              </Badge>
                            ) : null}

                            {tx.sourceType !== 'manual' ? (
                              <Badge size="sm" tone="neutral">
                                {getSourceLabel(tx.sourceType)}
                              </Badge>
                            ) : null}
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              fontSize: '12px',
                              color: 'var(--text-secondary)',
                              flexWrap: 'wrap',
                            }}
                          >
                            {tx.note ? (
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  maxWidth: '320px',
                                }}
                              >
                                {tx.note}
                              </span>
                            ) : null}
                            {member ? (
                              <span style={{ color: 'var(--text-muted)' }}>
                                {tx.note ? `· ${member.displayName}` : member.displayName}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          flexShrink: 0,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-end',
                            gap: '2px',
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
                              ≈ {formatMoney(convertedMinor, displayCurrency, locale)}
                            </span>
                          ) : null}
                        </div>

                        {allowed ? (
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="og-icon-btn og-icon-btn--compact"
                              aria-label={t('app.edit')}
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditTransaction?.(tx);
                              }}
                            >
                              <Pencil size={13} strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              className="og-icon-btn og-icon-btn--compact"
                              aria-label={t('app.delete')}
                              onClick={(e) => handleDeleteClick(e, tx)}
                            >
                              <Trash2 size={13} strokeWidth={1.75} />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}

      {/* Linked transaction delete confirmation */}
      <Modal
        open={pendingLinkedDelete !== null}
        onClose={() => setPendingLinkedDelete(null)}
        title={t('tx.deleteTransaction')}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setPendingLinkedDelete(null)}
            >
              {t('app.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!pendingLinkedDelete) return;
                const target = pendingLinkedDelete;
                setPendingLinkedDelete(null);
                void performSoftDelete(target);
              }}
            >
              {t('app.delete')}
            </Button>
          </>
        }
      >
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
          {pendingLinkedDelete
            ? t('tx.linkedDeleteWarning', {
                source: getSourceLabel(pendingLinkedDelete.sourceType),
              })
            : ''}
        </p>
      </Modal>
    </div>
  );
}
