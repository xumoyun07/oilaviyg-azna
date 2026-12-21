import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Pencil, Plus, Target, Trash2, Wallet } from 'lucide-react';
import {
  computeMonthlySummary,
  getPreviousMonthKey,
  type BudgetProgress,
  type PacingStatus,
} from '../../../shared/analytics';
import {
  evaluateAmountExpression,
  formatMoney,
  fromMinor,
  isSafeMinorAmount,
  toMinor,
} from '../../../shared/money';
import type {
  Budget,
  Category,
  CurrencyCode,
  EffectiveRateRow,
  Transaction,
} from '../../../shared/types';
import { useSession } from '../../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../../db/local-db';
import { useI18n } from '../../i18n/use-i18n';
import {
  syncManager,
  type LocalUpsertMutation,
  type SyncManager,
} from '../../sync/sync-manager';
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
  type BadgeTone,
} from '../ui';
import { CurrencyPickerPills } from './planning-helpers';

export interface BudgetsTabProps {
  monthKey: string;
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

const OVERALL_TARGET_KEY = '__overall__';

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPacingTone(status: PacingStatus): BadgeTone {
  if (status === 'exceeded') return 'danger';
  if (status === 'fast_pace') return 'warning';
  return 'positive';
}

function getPacingLabelKey(
  status: PacingStatus,
): 'budgets.paceOnTrack' | 'budgets.paceWarning' | 'budgets.paceOver' {
  if (status === 'exceeded') return 'budgets.paceOver';
  if (status === 'fast_pace') return 'budgets.paceWarning';
  return 'budgets.paceOnTrack';
}

function getProgressFillColor(status: PacingStatus): string {
  if (status === 'exceeded') return 'var(--sem-danger)';
  if (status === 'fast_pace') return 'var(--sem-warning)';
  return 'var(--sem-positive)';
}

interface BudgetCardProps {
  progress: BudgetProgress;
  title: string;
  iconName?: string | null;
  isOverall?: boolean;
  isPastMonth?: boolean;
  canManage: boolean;
  onEdit: (budget: Budget) => void;
  onDelete: (budget: Budget) => void;
}

function BudgetProgressCard({
  progress,
  title,
  iconName,
  isOverall = false,
  isPastMonth = false,
  canManage,
  onEdit,
  onDelete,
}: BudgetCardProps): React.ReactElement {
  const { locale, t } = useI18n();
  const { budget } = progress;
  const pacingTone = getPacingTone(progress.pacingStatus);
  const pacingLabel = t(getPacingLabelKey(progress.pacingStatus));
  const fillWidthPct = Math.min(100, Math.max(0, progress.percentUsed));
  const elapsedMarkerPct = Math.min(100, Math.max(0, progress.elapsedMonthPct));
  const roundedPercent = Math.round(progress.percentUsed);
  const isOver = progress.remainingMinor < 0;

  return (
    <Card
      variant={isOverall ? 'elevated' : 'bordered'}
      padding="md"
      data-testid={
        isOverall ? 'overall-budget-card' : `budget-card-${budget.id}`
      }
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-inner)',
              border: '1px solid var(--border-hairline)',
              backgroundColor: 'var(--bg-page)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-heading)',
              flexShrink: 0,
            }}
          >
            {isOverall ? (
              <Wallet size={18} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <CategoryIcon name={iconName} size={18} />
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: isOverall ? '16px' : '15px',
                  fontWeight: 600,
                  color: 'var(--text-heading)',
                }}
              >
                {title}
              </span>
              <Badge tone="neutral" size="sm">
                {budget.currency}
              </Badge>
              <Badge tone={pacingTone} size="sm" dot>
                {pacingLabel}
              </Badge>
            </div>
            <div
              className="tabular-nums"
              style={{ fontSize: '13px', color: 'var(--text-secondary)' }}
            >
              {t('budgets.spent')}:{' '}
              <strong style={{ color: 'var(--text-heading)' }}>
                {formatMoney(progress.spentMinor, budget.currency, locale)}
              </strong>{' '}
              / {formatMoney(progress.limitMinor, budget.currency, locale)} ({roundedPercent}%)
            </div>
          </div>
        </div>

        {canManage ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="og-icon-btn"
              onClick={() => onEdit(budget)}
              aria-label={`${t('app.edit')}: ${title}`}
              title={t('app.edit')}
            >
              <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="og-icon-btn"
              onClick={() => onDelete(budget)}
              aria-label={`${t('app.delete')}: ${title}`}
              title={t('app.delete')}
            >
              <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Progress bar with elapsed-month marker tick (GPU-composited scaleX fill) */}
      <div
        style={{
          position: 'relative',
          height: '8px',
        }}
        role="progressbar"
        aria-valuenow={roundedPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={title}
      >
        <div className="og-progress-track">
          <div
            className="og-progress-fill"
            style={{
              backgroundColor: getProgressFillColor(progress.pacingStatus),
              transform: `scaleX(${(fillWidthPct / 100).toFixed(4)})`,
            }}
          />
        </div>
        <div
          data-testid={`elapsed-marker-${budget.id}`}
          title={t('budgets.elapsedMarker', {
            pct: Math.round(progress.elapsedMonthPct),
          })}
          style={{
            position: 'absolute',
            left: `${elapsedMarkerPct}%`,
            top: '-3px',
            bottom: '-3px',
            width: '2px',
            transform: 'translateX(-1px)',
            backgroundColor: 'var(--text-heading)',
            borderRadius: '1px',
          }}
        />
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
          fontSize: '12px',
          color: 'var(--text-secondary)',
        }}
      >
        <span className="tabular-nums">
          {isOver ? t('budgets.overspent') : t('budgets.remaining')}:{' '}
          <strong
            style={{
              color: isOver ? 'var(--sem-danger)' : 'var(--text-heading)',
            }}
          >
            {formatMoney(Math.abs(progress.remainingMinor), budget.currency, locale)}
          </strong>
        </span>
        {!isPastMonth ? (
          <span className="tabular-nums">
            {t('budgets.safeDailyAllowance')}:{' '}
            <strong style={{ color: 'var(--text-heading)' }}>
              {formatMoney(progress.safeDailyAllowanceMinor, budget.currency, locale)}
            </strong>
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export function BudgetsTab({
  monthKey,
  db = localDb,
  sync = syncManager,
}: BudgetsTabProps): React.ReactElement {
  const { user } = useSession();
  const { locale, t, formatMonth, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<string>(OVERALL_TARGET_KEY);
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('UZS');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const todayIso = getTodayLocalIso();
  const prevMonthKey = useMemo(() => getPreviousMonthKey(monthKey), [monthKey]);

  const liveData = useLiveQuery(
    async () => {
      const [budgets, transactions, categories, rates] = await Promise.all([
        db.budgets.filter((b) => b.deletedAt === null).toArray(),
        db.transactions.filter((tx) => tx.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);
      return { budgets, transactions, categories, rates };
    },
    [db],
  );

  const allBudgets = liveData?.budgets ?? ([] as Budget[]);
  const allTransactions = liveData?.transactions ?? ([] as Transaction[]);
  const categories = liveData?.categories ?? ([] as Category[]);
  const rates = liveData?.rates ?? ([] as EffectiveRateRow[]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const expenseCategories = useMemo(
    () =>
      [...categories]
        .filter((cat) => cat.type === 'expense' && !cat.isArchived)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const ratesMap = useMemo<Record<CurrencyCode, number>>(() => {
    const map: Record<CurrencyCode, number> = {
      UZS: 1,
      USD: 0,
      RUB: 0,
      EUR: 0,
    };
    for (const row of rates) {
      map[row.currency] = row.rateToUzs;
    }
    map.UZS = 1;
    return map;
  }, [rates]);

  const summary = useMemo(
    () =>
      computeMonthlySummary({
        monthKey,
        transactions: allTransactions,
        prevMonthTransactions: allTransactions,
        budgets: allBudgets,
        ratesMap,
        todayIso,
        memberFilterId:
          user?.role === 'member' && user?.viewScope === 'own' ? user.memberId : null,
      }),
    [
      allBudgets,
      allTransactions,
      monthKey,
      ratesMap,
      todayIso,
      user?.memberId,
      user?.role,
      user?.viewScope,
    ],
  );

  const currentMonthBudgets = useMemo(
    () => allBudgets.filter((b) => b.monthKey === monthKey),
    [allBudgets, monthKey],
  );

  const prevMonthBudgets = useMemo(
    () => allBudgets.filter((b) => b.monthKey === prevMonthKey),
    [allBudgets, prevMonthKey],
  );

  const existingTargetsInMonth = useMemo(() => {
    const set = new Set<string>();
    for (const b of currentMonthBudgets) {
      set.add(b.categoryId ?? OVERALL_TARGET_KEY);
    }
    return set;
  }, [currentMonthBudgets]);

  const budgetedCategoryItems = useMemo(
    () =>
      summary.categoryBreakdown.filter(
        (item): item is typeof item & { budgetProgress: BudgetProgress } =>
          item.budgetProgress !== null,
      ),
    [summary.categoryBreakdown],
  );

  const openCreateModal = () => {
    setEditingBudget(null);
    const overallExists = existingTargetsInMonth.has(OVERALL_TARGET_KEY);
    const firstAvailableCategory = expenseCategories.find(
      (cat) => !existingTargetsInMonth.has(cat.id),
    );
    if (!overallExists) {
      setSelectedTarget(OVERALL_TARGET_KEY);
    } else if (firstAvailableCategory) {
      setSelectedTarget(firstAvailableCategory.id);
    } else {
      setSelectedTarget(OVERALL_TARGET_KEY);
    }
    setAmountInput('');
    setCurrency('UZS');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (budget: Budget) => {
    setEditingBudget(budget);
    setSelectedTarget(budget.categoryId ?? OVERALL_TARGET_KEY);
    setAmountInput(String(fromMinor(budget.limitMinor)));
    setCurrency(budget.currency);
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingBudget(null);
    setFormError(null);
  };

  const parsedLimitMajor = useMemo(
    () => evaluateAmountExpression(amountInput),
    [amountInput],
  );

  const parsedLimitMinor = useMemo(() => {
    if (parsedLimitMajor === null || parsedLimitMajor <= 0) return null;
    try {
      const minor = toMinor(parsedLimitMajor);
      return isSafeMinorAmount(minor) ? minor : null;
    } catch {
      return null;
    }
  }, [parsedLimitMajor]);

  const handleSaveBudget = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !canManage) return;
    if (parsedLimitMinor === null || parsedLimitMinor <= 0) {
      setFormError(t('errors.invalidAmount'));
      return;
    }

    const categoryId =
      selectedTarget === OVERALL_TARGET_KEY || selectedTarget === ''
        ? null
        : selectedTarget;
    const nowIso = new Date().toISOString();

    setIsSaving(true);
    setFormError(null);
    try {
      // If creating new for a target that already has a budget in this month, update it cleanly
      const matchingExisting =
        editingBudget ??
        currentMonthBudgets.find((b) => b.categoryId === categoryId) ??
        null;

      const record: Budget = {
        id: matchingExisting?.id ?? crypto.randomUUID(),
        familyId: user.familyId,
        monthKey,
        categoryId,
        limitMinor: parsedLimitMinor,
        currency,
        createdAt: matchingExisting?.createdAt ?? nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };

      await sync.writeLocalAndQueue({
        entityType: 'budget',
        entityId: record.id,
        action: 'upsert',
        payload: record,
        clientUpdatedAt: nowIso,
      });

      showToast({ message: t('budgets.saved') });
      closeModal();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteBudget = async (budget: Budget) => {
    if (!user || !canManage) return;
    const nowIso = new Date().toISOString();
    await sync.writeLocalAndQueue({
      entityType: 'budget',
      entityId: budget.id,
      action: 'delete',
      payload: { deletedAt: nowIso },
      clientUpdatedAt: nowIso,
    });
    showToast({
      message: t('budgets.deleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        void sync.writeLocalAndQueue({
          entityType: 'budget',
          entityId: budget.id,
          action: 'upsert',
          payload: { ...budget, deletedAt: null, updatedAt: restoredAt },
          clientUpdatedAt: restoredAt,
        });
      },
    });
  };

  const handleCopyFromPrevMonth = async () => {
    if (!user || !canManage || isCopying || !liveData) return;

    const toCopy = prevMonthBudgets.filter(
      (prev) => !existingTargetsInMonth.has(prev.categoryId ?? OVERALL_TARGET_KEY),
    );

    if (toCopy.length === 0) {
      showToast({ message: t('budgets.nothingToCopy') });
      return;
    }

    setIsCopying(true);
    try {
      const nowIso = new Date().toISOString();
      const mutations: LocalUpsertMutation<'budget'>[] = toCopy.map((prev) => {
        const id = crypto.randomUUID();
        const record: Budget = {
          id,
          familyId: user.familyId,
          monthKey,
          categoryId: prev.categoryId,
          limitMinor: prev.limitMinor,
          currency: prev.currency,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        };
        return {
          entityType: 'budget',
          entityId: id,
          action: 'upsert',
          payload: record,
          clientUpdatedAt: nowIso,
        };
      });

      await sync.writeBatchAndQueue(mutations);
      showToast({
        message: t('budgets.copiedCount', { count: mutations.length }),
      });
    } finally {
      setIsCopying(false);
    }
  };

  const hasAnyBudgets =
    summary.overallBudget !== null || budgetedCategoryItems.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Section Header & Actions */}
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
          <h2 className="og-subheading">{t('budgets.title')}</h2>
          <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
            {formatMonth(monthKey)}
          </span>
        </div>

        {canManage ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              size="sm"
              loading={isCopying}
              disabled={!liveData}
              onClick={() => void handleCopyFromPrevMonth()}
              icon={<Copy size={14} strokeWidth={1.75} />}
            >
              {t('budgets.copyFromPrevMonth')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!liveData}
              onClick={openCreateModal}
              icon={<Plus size={16} strokeWidth={1.75} />}
            >
              {t('budgets.addLimit')}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Hydration Skeleton / Empty State / Cards */}
      {!liveData ? (
        <div
          aria-hidden="true"
          style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
        >
          {[0, 1].map((idx) => (
            <Card key={idx} variant="bordered" padding="md">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span className="og-skel-line" style={{ width: '38%', height: '14px' }} />
                  <span className="og-skel-line" style={{ width: '24%', height: '14px' }} />
                </div>
                <span className="og-skel-line" style={{ width: '100%', height: '8px' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span className="og-skel-line" style={{ width: '32%', height: '12px' }} />
                  <span className="og-skel-line" style={{ width: '20%', height: '12px' }} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : !hasAnyBudgets ? (
        <Card padding="lg">
          <EmptyState
            icon={<Target size={20} strokeWidth={1.75} />}
            title={t('budgets.noBudgets')}
            description={t('budgets.noBudgetsDescription')}
            action={
              canManage ? (
                <Button
                  variant="secondary"
                  disabled={!liveData}
                  onClick={openCreateModal}
                  icon={<Plus size={16} strokeWidth={1.75} />}
                >
                  {t('budgets.addLimit')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {(() => {
            const missingCurrency = allBudgets.find(
              (b) =>
                b.monthKey === monthKey &&
                b.currency !== 'UZS' &&
                !(ratesMap[b.currency] > 0),
            )?.currency;
            return missingCurrency ? (
              <div className="og-partial-banner" role="status">
                <span>
                  {t('family.rateFallbackNotice', { currency: missingCurrency })}
                </span>
              </div>
            ) : null;
          })()}

          {summary.overallBudget ? (
            <BudgetProgressCard
              progress={summary.overallBudget}
              title={t('budgets.overallBudget')}
              isOverall
              isPastMonth={monthKey < todayIso.slice(0, 7)}
              canManage={canManage}
              onEdit={openEditModal}
              onDelete={(b) => void handleDeleteBudget(b)}
            />
          ) : null}

          {budgetedCategoryItems.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <h3 className="og-section-label">{t('budgets.categoryBudgetsHeading')}</h3>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))',
                  gap: '12px',
                }}
              >
                {budgetedCategoryItems.map((item) => {
                  const cat = categoryMap.get(item.categoryId);
                  const label = cat ? getCategoryLabel(cat) : item.categoryId;
                  return (
                    <BudgetProgressCard
                      key={item.budgetProgress.budget.id}
                      progress={item.budgetProgress}
                      title={label}
                      iconName={cat?.icon}
                      isPastMonth={monthKey < todayIso.slice(0, 7)}
                      canManage={canManage}
                      onEdit={openEditModal}
                      onDelete={(b) => void handleDeleteBudget(b)}
                    />
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Create / Edit Budget Modal */}
      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editingBudget ? t('budgets.editBudget') : t('budgets.addBudget')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={closeModal}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-budget-form"
              variant="primary"
              loading={isSaving}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-budget-form"
          onSubmit={(e) => void handleSaveBudget(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
        >
          <Select
            label={t('budgets.target')}
            value={selectedTarget}
            disabled={editingBudget !== null}
            onChange={(e) => setSelectedTarget(e.target.value)}
          >
            <option
              value={OVERALL_TARGET_KEY}
              disabled={
                editingBudget === null &&
                existingTargetsInMonth.has(OVERALL_TARGET_KEY)
              }
            >
              {t('budgets.overallBudget')}
            </option>
            {expenseCategories.map((cat) => (
              <option
                key={cat.id}
                value={cat.id}
                disabled={
                  editingBudget === null && existingTargetsInMonth.has(cat.id)
                }
              >
                {getCategoryLabel(cat)}
              </option>
            ))}
          </Select>

          <CurrencyPickerPills
            value={currency}
            onChange={setCurrency}
            label={t('tx.currency')}
          />

          <Input
            label={t('budgets.limit')}
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder={currency === 'UZS' ? '1500000' : '500'}
            inputMode="decimal"
            enterKeyHint="done"
            tabular
            boxRadius
            error={formError ?? undefined}
            hint={
              parsedLimitMinor !== null
                ? `= ${formatMoney(parsedLimitMinor, currency, locale)}`
                : undefined
            }
          />
        </form>
      </Modal>
    </div>
  );
}
