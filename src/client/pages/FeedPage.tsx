import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'wouter';
import {
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Pencil,
  Search,
  SlidersHorizontal,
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
import { useMediaQuery } from '../hooks/useMediaQuery';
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

function readInitialFeedParam(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URLSearchParams(window.location.search).get(key) ?? '';
  } catch {
    return '';
  }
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

  const [monthKey, setMonthKey] = useState<string>(() => {
    const raw = readInitialFeedParam('month');
    return /^\d{4}-\d{2}$/.test(raw) ? raw : getCurrentMonthKey();
  });
  const [searchQuery, setSearchQuery] = useState(() => readInitialFeedParam('q'));
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>(() => {
    const raw = readInitialFeedParam('type');
    return raw === 'expense' || raw === 'income' ? raw : 'all';
  });
  const [categoryFilter, setCategoryFilter] = useState(() => readInitialFeedParam('cat'));
  const [memberFilter, setMemberFilter] = useState(() => readInitialFeedParam('member'));
  const [currencyFilter, setCurrencyFilter] = useState<'all' | CurrencyCode>(() => {
    const raw = readInitialFeedParam('cur');
    return (SUPPORTED_CURRENCIES as readonly string[]).includes(raw)
      ? (raw as CurrencyCode)
      : 'all';
  });
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMethod>(() => {
    const raw = readInitialFeedParam('pay');
    return raw === 'cash' || raw === 'card' ? raw : 'all';
  });
  const [pendingLinkedDelete, setPendingLinkedDelete] = useState<Transaction | null>(
    null,
  );
  const isCompactMobile = useMediaQuery('(max-width: 719px)');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const hasInteractedRef = useRef(false);

  // Persist active feed filters in URL search params when user interacts (§6 & §10)
  useEffect(() => {
    if (!hasInteractedRef.current || typeof window === 'undefined') return;
    if (typeof window.history?.replaceState !== 'function') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const currentMonth = getCurrentMonthKey();
      const setOrDelete = (k: string, val: string) => {
        if (val) params.set(k, val);
        else params.delete(k);
      };
      setOrDelete('month', monthKey !== currentMonth ? monthKey : '');
      setOrDelete('q', searchQuery.trim());
      setOrDelete('type', typeFilter !== 'all' ? typeFilter : '');
      setOrDelete('cat', categoryFilter);
      setOrDelete('member', memberFilter);
      setOrDelete('cur', currencyFilter !== 'all' ? currencyFilter : '');
      setOrDelete('pay', paymentFilter !== 'all' ? paymentFilter : '');
      const qs = params.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore restricted history environments
    }
  }, [
    categoryFilter,
    currencyFilter,
    memberFilter,
    monthKey,
    paymentFilter,
    searchQuery,
    typeFilter,
  ]);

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

  const secondaryFilterCount =
    (categoryFilter !== '' ? 1 : 0) +
    (!restrictedOwnMember && memberFilter !== '' ? 1 : 0) +
    (currencyFilter !== 'all' ? 1 : 0) +
    (paymentFilter !== 'all' ? 1 : 0);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    typeFilter !== 'all' ||
    secondaryFilterCount > 0;

  const isRateFallbackActive =
    displayCurrency !== 'UZS' && monthlyTotals.currency === 'UZS';

  const markInteracted = () => {
    hasInteractedRef.current = true;
  };

  const clearAllFilters = () => {
    markInteracted();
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Compact Header + Month Selector */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <h1 className="og-page-title">{t('feed.title')}</h1>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '4px 8px',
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
            onClick={() => {
              markInteracted();
              setMonthKey((prev) => shiftMonthKey(prev, -1));
            }}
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
            onClick={() => {
              markInteracted();
              setMonthKey((prev) => shiftMonthKey(prev, 1));
            }}
          >
            <ChevronRight size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {isRateFallbackActive ? (
        <div className="og-partial-banner" role="status">
          <span>{t('family.rateFallbackNotice', { currency: displayCurrency })}</span>
          <Link href="/family" className="og-inline-link">
            {t('family.rates')}
          </Link>
        </div>
      ) : null}

      {/* Unified Summary + Filter Command Strip */}
      <Card variant="bordered" padding="sm">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Monthly Totals Strip (compact 2+1 on mobile so multi-million UZS sums never truncate) */}
          <div className="og-feed-summary-strip">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
              <span
                className="og-feed-summary-strip__label"
                style={{ fontSize: '12px', color: 'var(--text-muted)' }}
              >
                {t('dashboard.monthlyIncome')}
              </span>
              <span
                className="tabular-nums og-feed-summary-strip__val"
                style={{
                  fontSize: '16px',
                  fontWeight: 600,
                  color: 'var(--sem-positive)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                +{formatMoney(monthlyTotals.incomeMinor, monthlyTotals.currency, locale)}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
              <span
                className="og-feed-summary-strip__label"
                style={{ fontSize: '12px', color: 'var(--text-muted)' }}
              >
                {t('dashboard.monthlyExpense')}
              </span>
              <span
                className="tabular-nums og-feed-summary-strip__val"
                style={{
                  fontSize: '16px',
                  fontWeight: 600,
                  color: 'var(--text-heading)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                -{formatMoney(monthlyTotals.expenseMinor, monthlyTotals.currency, locale)}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
              <span
                className="og-feed-summary-strip__label"
                style={{ fontSize: '12px', color: 'var(--text-muted)' }}
              >
                {t('dashboard.monthlyNet')}
              </span>
              <span
                className="tabular-nums og-feed-summary-strip__val"
                style={{
                  fontSize: '16px',
                  fontWeight: 600,
                  color:
                    monthlyTotals.netMinor >= 0
                      ? 'var(--sem-positive)'
                      : 'var(--sem-danger)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {monthlyTotals.netMinor > 0 ? '+' : ''}
                {formatMoney(monthlyTotals.netMinor, monthlyTotals.currency, locale)}
              </span>
            </div>
          </div>

          {/* Mobile Search + Bottom-Sheet Filter Trigger + Type Pills (§6: sheet with live count) */}
          {isCompactMobile ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="og-feed-mobile-bar">
                <Input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(e) => {
                    markInteracted();
                    setSearchQuery(e.target.value);
                  }}
                  placeholder={t('feed.searchPlaceholder')}
                  aria-label={t('app.search')}
                  inputMode="search"
                  enterKeyHint="search"
                  clearable
                  onClear={() => {
                    markInteracted();
                    setSearchQuery('');
                  }}
                  clearLabel={t('app.close')}
                  leftIcon={<Search size={15} strokeWidth={1.75} />}
                  boxRadius
                />

                <button
                  type="button"
                  className="og-pill-control"
                  aria-haspopup="dialog"
                  aria-expanded={mobileFiltersOpen}
                  aria-pressed={mobileFiltersOpen || secondaryFilterCount > 0}
                  onClick={() => setMobileFiltersOpen(true)}
                  style={{ height: '48px', padding: '0 12px', flexShrink: 0 }}
                >
                  <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('app.filter')}</span>
                  {secondaryFilterCount > 0 ? (
                    <Badge size="sm" tone="accent">
                      {secondaryFilterCount}
                    </Badge>
                  ) : null}
                </button>
              </div>

              <div
                role="group"
                aria-label={t('feed.filterByType')}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: '6px',
                }}
              >
                {(
                  [
                    { id: 'all', label: t('app.all') },
                    { id: 'expense', label: t('tx.expense') },
                    { id: 'income', label: t('tx.income') },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={typeFilter === opt.id}
                    onClick={() => {
                      markInteracted();
                      setTypeFilter(opt.id);
                    }}
                    className="og-pill-control"
                    style={{ justifyContent: 'center' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {hasActiveFilters ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    className="tabular-nums"
                    data-testid="feed-filtered-totals"
                    style={{ fontSize: '12px', color: 'var(--text-secondary)' }}
                  >
                    {t('feed.filteredTotals', {
                      shown: filteredTransactions.length,
                      total: monthTotalCount,
                    })}
                  </span>
                  <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                    {t('feed.clearFilters')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className="og-feed-filter-row">
                <Input
                  ref={searchInputRef}
                  label={t('app.search')}
                  value={searchQuery}
                  onChange={(e) => {
                    markInteracted();
                    setSearchQuery(e.target.value);
                  }}
                  placeholder={t('feed.searchPlaceholder')}
                  aria-label={t('app.search')}
                  inputMode="search"
                  enterKeyHint="search"
                  clearable
                  onClear={() => {
                    markInteracted();
                    setSearchQuery('');
                  }}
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
                  onChange={(e) => {
                    markInteracted();
                    setCategoryFilter(e.target.value);
                  }}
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
                    onChange={(e) => {
                      markInteracted();
                      setMemberFilter(e.target.value);
                    }}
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

              {/* Labeled Filter Pill Groups */}
              <div
                className="og-filter-groups"
                style={{
                  paddingTop: '12px',
                  borderTop: '1px solid var(--border-hairline)',
                }}
              >
                <div className="og-filter-group">
                  <span className="og-filter-group__label">{t('feed.filterByType')}</span>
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
                          onClick={() => {
                            markInteracted();
                            setTypeFilter(opt.id);
                          }}
                          className="og-pill-control"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="og-filter-group">
                  <span className="og-filter-group__label">{t('tx.currency')}</span>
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
                          onClick={() => {
                            markInteracted();
                            setCurrencyFilter(code);
                          }}
                          className="og-pill-control tabular-nums"
                        >
                          {code === 'all' ? t('app.all') : code}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="og-filter-group">
                  <span className="og-filter-group__label">{t('tx.paymentMethod')}</span>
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
                          onClick={() => {
                            markInteracted();
                            setPaymentFilter(opt.id);
                          }}
                          className="og-pill-control"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {hasActiveFilters ? (
                  <div
                    style={{
                      marginLeft: 'auto',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span
                      className="tabular-nums"
                      data-testid="feed-filtered-totals"
                      style={{ fontSize: '12px', color: 'var(--text-secondary)' }}
                    >
                      {t('feed.filteredTotals', {
                        shown: filteredTransactions.length,
                        total: monthTotalCount,
                      })}
                    </span>
                    <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                      {t('feed.clearFilters')}
                    </Button>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </Card>

      {/* Mobile Filter Bottom Sheet with Live Result Count (§6) */}
      {isCompactMobile ? (
        <Modal
          open={mobileFiltersOpen}
          onClose={() => setMobileFiltersOpen(false)}
          title={t('app.filter')}
          size="md"
          footer={
            <>
              <Button
                variant="ghost"
                onClick={clearAllFilters}
                disabled={!hasActiveFilters}
              >
                {t('app.reset')}
              </Button>
              <Button
                variant="primary"
                onClick={() => setMobileFiltersOpen(false)}
              >
                {t('feed.showResults', { count: filteredTransactions.length })}
              </Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <Select
              label={t('feed.filterByCategory')}
              value={categoryFilter}
              onChange={(e) => {
                markInteracted();
                setCategoryFilter(e.target.value);
              }}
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
                onChange={(e) => {
                  markInteracted();
                  setMemberFilter(e.target.value);
                }}
              >
                <option value="">{t('app.all')}</option>
                {sortedMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </Select>
            ) : null}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span className="og-field__label">{t('tx.currency')}</span>
              <div
                role="group"
                aria-label={t('tx.currency')}
                style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}
              >
                {(['all', ...SUPPORTED_CURRENCIES] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={currencyFilter === code}
                    onClick={() => {
                      markInteracted();
                      setCurrencyFilter(code);
                    }}
                    className="og-pill-control tabular-nums"
                  >
                    {code === 'all' ? t('app.all') : code}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span className="og-field__label">{t('tx.paymentMethod')}</span>
              <div
                role="group"
                aria-label={t('tx.paymentMethod')}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: '6px',
                }}
              >
                {(
                  [
                    { id: 'all', label: t('app.all') },
                    { id: 'cash', label: t('tx.cash') },
                    { id: 'card', label: t('tx.card') },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={paymentFilter === opt.id}
                    onClick={() => {
                      markInteracted();
                      setPaymentFilter(opt.id);
                    }}
                    className="og-pill-control"
                    style={{ justifyContent: 'center', height: '44px' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      ) : null}

      {/* Unified Hairline Ledger Card (RYZE / balashdesign density — shaped skeleton, contextual empty state) */}
      {!liveData ? (
        <Card variant="bordered" padding="none" aria-hidden="true" style={{ overflow: 'hidden' }}>
          <div className="og-ledger-group-head">
            <div className="og-skel-line" style={{ width: '96px', backgroundColor: 'var(--border-hairline)' }} />
            <div className="og-skel-line" style={{ width: '72px', backgroundColor: 'var(--border-hairline)' }} />
          </div>
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="og-skel-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
                <div className="og-skel-circle" />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1 }}>
                  <div className="og-skel-line" style={{ width: '46%' }} />
                  <div className="og-skel-line" style={{ width: '28%', height: '10px' }} />
                </div>
              </div>
              <div className="og-skel-line" style={{ width: '84px', height: '14px' }} />
            </div>
          ))}
        </Card>
      ) : dateGroups.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<ListFilter size={20} strokeWidth={1.75} />}
            title={hasActiveFilters ? t('feed.empty') : t('feed.emptyMonth')}
            description={!hasActiveFilters ? t('dashboard.emptyState') : undefined}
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
        <Card variant="bordered" padding="none" style={{ overflow: 'hidden' }}>
          {dateGroups.map((group, groupIdx) => (
            <section
              key={group.date}
              style={{
                borderTop: groupIdx > 0 ? '1px solid var(--border-hairline)' : undefined,
              }}
            >
              <div className="og-ledger-group-head">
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
                    gap: '12px',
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

              <div>
                {group.items.map((tx) => {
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
                      className="og-interactive-row og-ledger-row og-ledger-row--feed"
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
                        cursor: allowed && onEditTransaction ? 'pointer' : 'default',
                      }}
                    >
                      <div
                        className="og-ledger-row__main"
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
                          <CategoryIcon name={category?.icon} size={17} />
                        </div>

                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                            minWidth: 0,
                            flex: 1,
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
                              minWidth: 0,
                            }}
                          >
                            {tx.note ? (
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  minWidth: 0,
                                }}
                              >
                                {tx.note}
                              </span>
                            ) : null}
                            {member ? (
                              <span
                                style={{
                                  color: 'var(--text-muted)',
                                  flexShrink: 0,
                                  maxWidth: '96px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {member.displayName}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div
                        className="og-ledger-row__tail"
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
                            ≈ {formatMoney(convertedMinor, displayCurrency, locale)}
                          </span>
                        ) : null}
                      </div>

                      {allowed ? (
                        <div className="og-row-actions og-row-actions--subtle">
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
                  );
                })}
              </div>
            </section>
          ))}
        </Card>
      )}

      {/* Linked transaction delete confirmation — truthful consequence + named source (§7) */}
      <Modal
        open={pendingLinkedDelete !== null}
        onClose={() => setPendingLinkedDelete(null)}
        title={
          pendingLinkedDelete
            ? `${t('tx.deleteTransaction')} · ${formatMoney(pendingLinkedDelete.amountMinor, pendingLinkedDelete.currency, locale)}`
            : t('tx.deleteTransaction')
        }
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
