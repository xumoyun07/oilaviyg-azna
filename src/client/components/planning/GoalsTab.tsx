import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Pencil,
  PiggyBank,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  computeAppliedParentMinor,
  convertMinorToUzs,
  formatMoney,
  fromMinor,
} from '../../../shared/money';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  GoalContribution,
  GoalContributionDirection,
  Member,
  SavingsGoal,
  SavingsGoalStatus,
  Transaction,
} from '../../../shared/types';
import { useSession } from '../../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../../db/local-db';
import { useI18n } from '../../i18n/use-i18n';
import {
  syncManager,
  type LocalMutation,
  type SyncManager,
} from '../../sync/sync-manager';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Tabs,
  useToast,
  type BadgeTone,
} from '../ui';
import {
  CurrencyPickerPills,
  PlanningProgressBar,
  RestrictedPlanningEmptyState,
  buildRatesMap,
  canModifyChildRecord,
  getPositiveRate,
  getTodayLocalIso,
  isRestrictedOwnMember,
  isValidIsoDate,
  parsePositiveMinorFromExpr,
  parsePositiveRateInput,
  resolveLinkedCategoryId,
} from './planning-helpers';

export interface GoalsTabProps {
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

function getGoalStatusMeta(status: SavingsGoalStatus): {
  tone: BadgeTone;
  labelKey: 'goals.statusActive' | 'goals.statusCompleted' | 'goals.statusArchived';
} {
  if (status === 'completed') return { tone: 'positive', labelKey: 'goals.statusCompleted' };
  if (status === 'archived') return { tone: 'neutral', labelKey: 'goals.statusArchived' };
  return { tone: 'neutral', labelKey: 'goals.statusActive' };
}

function computeRecommendedMonthlyMinor(
  goal: SavingsGoal,
  todayIso: string,
): number | null {
  if (goal.status !== 'active' || !goal.targetDate) return null;
  const remainingMinor = Math.max(0, goal.targetAmountMinor - goal.currentAmountMinor);
  if (remainingMinor <= 0) return null;

  const [ty, tm] = goal.targetDate.split('-').map(Number);
  const [cy, cm] = todayIso.split('-').map(Number);
  if (!Number.isFinite(ty) || !Number.isFinite(tm) || !Number.isFinite(cy) || !Number.isFinite(cm)) {
    return null;
  }

  const monthsRemaining = Math.max(1, (ty! - cy!) * 12 + (tm! - cm!));
  return Math.ceil(remainingMinor / monthsRemaining);
}

export function GoalsTab({
  db = localDb,
  sync = syncManager,
}: GoalsTabProps): React.ReactElement {
  const { user } = useSession();
  const { locale, t, formatDate } = useI18n();
  const { showToast } = useToast();

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Create/Edit Goal Modal state
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [title, setTitle] = useState('');
  const [goalCurrency, setGoalCurrency] = useState<CurrencyCode>('UZS');
  const [targetAmountInput, setTargetAmountInput] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [isArchived, setIsArchived] = useState(false);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [isSavingGoal, setIsSavingGoal] = useState(false);

  // Deposit / Withdraw Modal state
  const [contribGoalId, setContribGoalId] = useState<string | null>(null);
  const [direction, setDirection] = useState<GoalContributionDirection>('deposit');
  const [contribAmountInput, setContribAmountInput] = useState('');
  const [contribCurrency, setContribCurrency] = useState<CurrencyCode>('UZS');
  const [contribRateInput, setContribRateInput] = useState('');
  const [appliedParentInput, setAppliedParentInput] = useState('');
  const [hasEditedAppliedParent, setHasEditedAppliedParent] = useState(false);
  const [contributedOn, setContributedOn] = useState(getTodayLocalIso);
  const [contribNote, setContribNote] = useState('');
  const [contribError, setContribError] = useState<string | null>(null);
  const [isSavingContrib, setIsSavingContrib] = useState(false);

  const restricted = isRestrictedOwnMember(user);
  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const canContribute = Boolean(user && !restricted);
  const todayIso = getTodayLocalIso();

  const liveData = useLiveQuery(
    async () => {
      if (restricted) {
        return {
          goals: [] as SavingsGoal[],
          contributions: [] as GoalContribution[],
          categories: [] as Category[],
          members: [] as Member[],
          rates: [] as EffectiveRateRow[],
        };
      }
      const [goals, contributions, categories, members, rates] = await Promise.all([
        db.savingsGoals.filter((g) => g.deletedAt === null).toArray(),
        db.goalContributions.filter((c) => c.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.members.filter((m) => m.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);
      return { goals, contributions, categories, members, rates };
    },
    [db, restricted],
  );

  const goals = liveData?.goals ?? ([] as SavingsGoal[]);
  const contributions = liveData?.contributions ?? ([] as GoalContribution[]);
  const categories = liveData?.categories ?? ([] as Category[]);
  const members = liveData?.members ?? ([] as Member[]);
  const ratesMap = useMemo(
    () => buildRatesMap(liveData?.rates ?? []),
    [liveData?.rates],
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.id, m);
    return map;
  }, [members]);

  const contribGoal = useMemo(
    () => goals.find((g) => g.id === contribGoalId) ?? null,
    [goals, contribGoalId],
  );

  const contribsByGoal = useMemo(() => {
    const map = new Map<string, GoalContribution[]>();
    for (const c of contributions) {
      const list = map.get(c.goalId);
      if (list) list.push(c);
      else map.set(c.goalId, [c]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.contributedOn !== b.contributedOn) {
          return b.contributedOn.localeCompare(a.contributedOn);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });
    }
    return map;
  }, [contributions]);

  const sortedGoals = useMemo(() => {
    const statusOrder: Record<SavingsGoalStatus, number> = {
      active: 0,
      completed: 1,
      archived: 2,
    };
    return [...goals].sort((a, b) => {
      if (statusOrder[a.status] !== statusOrder[b.status]) {
        return statusOrder[a.status] - statusOrder[b.status];
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [goals]);

  const parsedContribAmountMinor = useMemo(
    () => parsePositiveMinorFromExpr(contribAmountInput),
    [contribAmountInput],
  );

  const isCrossCurrencyContrib =
    contribGoal !== null && contribCurrency !== contribGoal.currency;

  const activeContribRate = useMemo(
    () => getPositiveRate(contribCurrency, ratesMap),
    [contribCurrency, ratesMap],
  );
  const effectiveContribRate = useMemo(
    () => activeContribRate ?? parsePositiveRateInput(contribRateInput),
    [activeContribRate, contribRateInput],
  );
  const needsManualContribRate =
    contribGoal !== null && contribCurrency !== 'UZS' && activeContribRate === null;

  const autoAppliedParentMinor = useMemo(() => {
    if (!contribGoal || parsedContribAmountMinor === null) return null;
    if (contribCurrency === contribGoal.currency) return parsedContribAmountMinor;
    const goalRate = getPositiveRate(contribGoal.currency, ratesMap);
    if (effectiveContribRate === null || goalRate === null) return null;
    return computeAppliedParentMinor(parsedContribAmountMinor, effectiveContribRate, goalRate);
  }, [contribCurrency, contribGoal, effectiveContribRate, parsedContribAmountMinor, ratesMap]);

  useEffect(() => {
    if (!contribGoal || !isCrossCurrencyContrib || hasEditedAppliedParent) return;
    if (autoAppliedParentMinor !== null) {
      setAppliedParentInput(String(fromMinor(autoAppliedParentMinor)));
    } else {
      setAppliedParentInput('');
    }
  }, [autoAppliedParentMinor, contribGoal, hasEditedAppliedParent, isCrossCurrencyContrib]);

  const openCreateGoalModal = () => {
    setEditingGoal(null);
    setTitle('');
    setGoalCurrency('UZS');
    setTargetAmountInput('');
    setTargetDate('');
    setIsArchived(false);
    setGoalError(null);
    setGoalModalOpen(true);
  };

  const openEditGoalModal = (goal: SavingsGoal) => {
    setEditingGoal(goal);
    setTitle(goal.title);
    setGoalCurrency(goal.currency);
    setTargetAmountInput(String(fromMinor(goal.targetAmountMinor)));
    setTargetDate(goal.targetDate ?? '');
    setIsArchived(goal.status === 'archived');
    setGoalError(null);
    setGoalModalOpen(true);
  };

  const openContribModal = (goal: SavingsGoal) => {
    setContribGoalId(goal.id);
    setDirection('deposit');
    setContribAmountInput('');
    setContribCurrency(goal.currency);
    setContribRateInput('');
    setAppliedParentInput('');
    setHasEditedAppliedParent(false);
    setContributedOn(getTodayLocalIso());
    setContribNote('');
    setContribError(null);
  };

  const handleSaveGoal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !canManage || isSavingGoal) return;

    const trimmedTitle = title.trim();
    const targetMinor = parsePositiveMinorFromExpr(targetAmountInput);
    const trimmedDate = targetDate.trim();

    if (!trimmedTitle) {
      setGoalError(t('errors.requiredField'));
      return;
    }
    if (targetMinor === null) {
      setGoalError(t('errors.invalidAmount'));
      return;
    }
    if (trimmedDate && !isValidIsoDate(trimmedDate)) {
      setGoalError(t('errors.validation'));
      return;
    }

    const nowIso = new Date().toISOString();
    const currentAmountMinor = editingGoal?.currentAmountMinor ?? 0;
    const status: SavingsGoalStatus = isArchived
      ? 'archived'
      : currentAmountMinor >= targetMinor
        ? 'completed'
        : 'active';

    const editingHasContribs =
      editingGoal !== null && (contribsByGoal.get(editingGoal.id)?.length ?? 0) > 0;
    const record: SavingsGoal = {
      id: editingGoal?.id ?? crypto.randomUUID(),
      familyId: user.familyId,
      title: trimmedTitle,
      targetAmountMinor: targetMinor,
      currentAmountMinor,
      currency: editingHasContribs ? editingGoal.currency : goalCurrency,
      targetDate: trimmedDate || null,
      status,
      createdAt: editingGoal?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    setIsSavingGoal(true);
    setGoalError(null);
    try {
      await sync.writeLocalAndQueue({
        entityType: 'savings_goal',
        entityId: record.id,
        action: 'upsert',
        payload: record,
        clientUpdatedAt: nowIso,
      });
      showToast({ message: t('goals.saved') });
      setGoalModalOpen(false);
      setEditingGoal(null);
    } catch {
      setGoalError(t('errors.generic'));
    } finally {
      setIsSavingGoal(false);
    }
  };

  const handleDeleteGoal = async (goal: SavingsGoal) => {
    if (!user || !canManage) return;
    const nowIso = new Date().toISOString();
    await sync.writeLocalAndQueue({
      entityType: 'savings_goal',
      entityId: goal.id,
      action: 'delete',
      payload: { deletedAt: nowIso },
      clientUpdatedAt: nowIso,
    });
    showToast({
      message: t('goals.deleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        void sync.writeLocalAndQueue({
          entityType: 'savings_goal',
          entityId: goal.id,
          action: 'upsert',
          payload: { ...goal, deletedAt: null, updatedAt: restoredAt },
          clientUpdatedAt: restoredAt,
        });
      },
    });
  };

  const handleSaveContribution = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !contribGoal || !canContribute || isSavingContrib) return;

    if (parsedContribAmountMinor === null) {
      setContribError(t('errors.invalidAmount'));
      return;
    }
    if (!isValidIsoDate(contributedOn)) {
      setContribError(t('errors.validation'));
      return;
    }

    const appliedParentAmountMinor = isCrossCurrencyContrib
      ? parsePositiveMinorFromExpr(appliedParentInput)
      : parsedContribAmountMinor;

    if (appliedParentAmountMinor === null) {
      setContribError(t('errors.invalidAmount'));
      return;
    }

    const latestGoal = (await db.savingsGoals.get(contribGoal.id)) ?? contribGoal;
    if (
      direction === 'withdraw' &&
      appliedParentAmountMinor > latestGoal.currentAmountMinor
    ) {
      setContribError(t('goals.insufficientBalance'));
      return;
    }

    const txType = direction === 'deposit' ? 'expense' : 'income';
    const linkedCategoryId = resolveLinkedCategoryId(
      categories,
      txType,
      direction === 'deposit'
        ? ['cat_savings_deposit', 'cat_other_expense']
        : ['cat_savings_withdraw', 'cat_other_income'],
    );

    if (!linkedCategoryId) {
      setContribError(t('errors.notFound'));
      return;
    }

    if (effectiveContribRate === null) {
      setContribError(t('tx.rateRequired', { currency: contribCurrency }));
      return;
    }

    const nowIso = new Date().toISOString();
    const contribId = crypto.randomUUID();
    const txId = crypto.randomUUID();
    const rateToUzs = effectiveContribRate;
    const trimmedNote = contribNote.trim();

    const contribution: GoalContribution = {
      id: contribId,
      familyId: user.familyId,
      goalId: contribGoal.id,
      memberId: user.memberId,
      direction,
      amountMinor: parsedContribAmountMinor,
      currency: contribCurrency,
      rateToUzs,
      appliedParentAmountMinor,
      contributedOn,
      linkedTransactionId: txId,
      note: trimmedNote || null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const linkedTx: Transaction = {
      id: txId,
      familyId: user.familyId,
      memberId: user.memberId,
      type: txType,
      amountMinor: parsedContribAmountMinor,
      currency: contribCurrency,
      rateToUzs,
      uzsEquivalentMinor:
        contribCurrency === 'UZS'
          ? parsedContribAmountMinor
          : convertMinorToUzs(parsedContribAmountMinor, rateToUzs),
      categoryId: linkedCategoryId,
      occurredOn: contributedOn,
      note: trimmedNote || contribGoal.title,
      paymentMethod: null,
      sourceType: 'goal',
      sourceId: contribId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const mutations: LocalMutation[] = [
      {
        entityType: 'goal_contribution',
        entityId: contribution.id,
        action: 'upsert',
        payload: contribution,
        clientUpdatedAt: nowIso,
      },
      {
        entityType: 'transaction',
        entityId: linkedTx.id,
        action: 'upsert',
        payload: linkedTx,
        clientUpdatedAt: nowIso,
      },
    ];

    setIsSavingContrib(true);
    setContribError(null);
    try {
      await sync.writeBatchAndQueue(mutations);
      showToast({ message: t('goals.contributionSaved') });
      setContribGoalId(null);
    } catch {
      setContribError(t('errors.generic'));
    } finally {
      setIsSavingContrib(false);
    }
  };

  const handleDeleteContribution = async (contrib: GoalContribution) => {
    if (!canModifyChildRecord(user, contrib.memberId)) return;
    const nowIso = new Date().toISOString();
    const mutations: LocalMutation[] = [
      {
        entityType: 'goal_contribution',
        entityId: contrib.id,
        action: 'delete',
        payload: { deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      },
    ];

    let linkedTxToRestore: Transaction | null = null;
    if (contrib.linkedTransactionId) {
      const linkedTx = await db.transactions.get(contrib.linkedTransactionId);
      if (linkedTx && linkedTx.deletedAt === null) {
        linkedTxToRestore = linkedTx;
      }
      if (!linkedTx || linkedTx.deletedAt === null) {
        mutations.push({
          entityType: 'transaction',
          entityId: contrib.linkedTransactionId,
          action: 'delete',
          payload: { deletedAt: nowIso },
          clientUpdatedAt: nowIso,
        });
      }
    }

    await sync.writeBatchAndQueue(mutations);
    showToast({
      message: t('goals.contributionDeleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        const restoreMutations: LocalMutation[] = [
          {
            entityType: 'goal_contribution',
            entityId: contrib.id,
            action: 'upsert',
            payload: { ...contrib, deletedAt: null, updatedAt: restoredAt },
            clientUpdatedAt: restoredAt,
          },
        ];
        if (linkedTxToRestore) {
          restoreMutations.push({
            entityType: 'transaction',
            entityId: linkedTxToRestore.id,
            action: 'upsert',
            payload: { ...linkedTxToRestore, deletedAt: null, updatedAt: restoredAt },
            clientUpdatedAt: restoredAt,
          });
        }
        void sync.writeBatchAndQueue(restoreMutations).catch(() => {
          showToast({ message: t('errors.generic') });
        });
      },
    });
  };

  if (restricted) {
    return <RestrictedPlanningEmptyState />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Add CTA */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h2 className="og-subheading">{t('goals.title')}</h2>
        {canManage ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={!liveData}
            onClick={openCreateGoalModal}
            icon={<Plus size={16} strokeWidth={1.75} />}
          >
            {t('goals.addGoal')}
          </Button>
        ) : null}
      </div>

      {/* Goals List — shaped loading skeleton + empty state */}
      {!liveData ? (
        <div className="og-two-col-grid" aria-hidden="true">
          {[0, 1].map((idx) => (
            <Card key={idx} variant="bordered" padding="md">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div className="og-skel-line" style={{ width: '54%', height: '16px' }} />
                <div className="og-skel-line" style={{ width: '100%', height: '8px', borderRadius: '99px' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <div className="og-skel-line" style={{ width: '38%' }} />
                  <div className="og-skel-line" style={{ width: '24%' }} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : sortedGoals.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<PiggyBank size={20} strokeWidth={1.75} />}
            title={t('goals.noGoals')}
            description={t('goals.noGoalsDescription')}
            action={
              canManage ? (
                <Button
                  variant="secondary"
                  disabled={!liveData}
                  onClick={openCreateGoalModal}
                  icon={<Plus size={16} strokeWidth={1.75} />}
                >
                  {t('goals.addGoal')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="og-two-col-grid">
          {sortedGoals.map((goal) => {
            const statusMeta = getGoalStatusMeta(goal.status);
            const remainingMinor = Math.max(
              0,
              goal.targetAmountMinor - goal.currentAmountMinor,
            );
            const percent =
              goal.targetAmountMinor > 0
                ? Math.min(
                    100,
                    Math.round((goal.currentAmountMinor * 100) / goal.targetAmountMinor),
                  )
                : 0;
            const recommendedMonthly = computeRecommendedMonthlyMinor(goal, todayIso);
            const goalContribs = contribsByGoal.get(goal.id) ?? [];
            const expanded = Boolean(expandedIds[goal.id]);

            return (
              <Card
                key={goal.id}
                variant="bordered"
                padding="md"
                data-testid={`goal-card-${goal.id}`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  opacity: goal.status === 'archived' ? 0.68 : 1,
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-heading)' }}>
                      {goal.title}
                    </span>
                    <Badge tone="neutral" size="sm">
                      {goal.currency}
                    </Badge>
                    <Badge tone={statusMeta.tone} size="sm" dot>
                      {t(statusMeta.labelKey)}
                    </Badge>
                  </div>

                  {canManage ? (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        className="og-icon-btn"
                        onClick={() => openEditGoalModal(goal)}
                        aria-label={`${t('app.edit')}: ${goal.title}`}
                        title={t('app.edit')}
                      >
                        <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="og-icon-btn"
                        onClick={() => void handleDeleteGoal(goal)}
                        aria-label={`${t('app.delete')}: ${goal.title}`}
                        title={t('app.delete')}
                      >
                        <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>

                <PlanningProgressBar
                  percent={percent}
                  label={goal.title}
                  color={
                    goal.status === 'completed'
                      ? 'var(--sem-positive)'
                      : 'var(--accent-editorial)'
                  }
                />

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                    fontSize: '13px',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span className="tabular-nums">
                    {t('goals.currentAmount')}:{' '}
                    <strong style={{ color: 'var(--text-heading)' }}>
                      {formatMoney(goal.currentAmountMinor, goal.currency, locale)}
                    </strong>{' '}
                    / {formatMoney(goal.targetAmountMinor, goal.currency, locale)} ({percent}%)
                  </span>
                  <span className="tabular-nums">
                    {t('goals.remainingAmount')}:{' '}
                    <strong style={{ color: 'var(--text-heading)' }}>
                      {formatMoney(remainingMinor, goal.currency, locale)}
                    </strong>
                  </span>
                </div>

                {goal.targetDate || recommendedMonthly !== null ? (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '12px',
                      fontSize: '12px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {goal.targetDate ? (
                      <span className="tabular-nums">
                        {t('goals.targetDate')}: {formatDate(goal.targetDate)}
                      </span>
                    ) : null}
                    {recommendedMonthly !== null ? (
                      <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {t('goals.recommendedMonthly', {
                          amount: formatMoney(recommendedMonthly, goal.currency, locale),
                        })}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    className="og-pill-control"
                    onClick={() =>
                      setExpandedIds((prev) => ({ ...prev, [goal.id]: !prev[goal.id] }))
                    }
                    aria-expanded={expanded}
                  >
                    <span>{t('goals.contributionsHistory')}</span>
                    <span className="tabular-nums">({goalContribs.length})</span>
                    {expanded ? (
                      <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>

                  {canContribute && goal.status !== 'archived' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openContribModal(goal)}
                      icon={<ArrowLeftRight size={14} strokeWidth={1.75} />}
                    >
                      {t('goals.depositWithdrawAction')}
                    </Button>
                  ) : null}
                </div>

                {expanded ? (
                  <div
                    style={{
                      borderTop: '1px solid var(--border-hairline)',
                      paddingTop: '12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    {goalContribs.length === 0 ? (
                      <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                        {t('goals.noContributions')}
                      </span>
                    ) : (
                      goalContribs.map((contrib) => {
                        const member = memberMap.get(contrib.memberId);
                        const isDeposit = contrib.direction === 'deposit';
                        const crossCurrency = contrib.currency !== goal.currency;
                        return (
                          <div
                            key={contrib.id}
                            data-testid={`goal-contrib-${contrib.id}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '12px',
                              padding: '8px 10px',
                              borderRadius: 'var(--radius-inner)',
                              border: '1px solid var(--border-hairline)',
                              backgroundColor: 'var(--bg-panel)',
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <Badge tone={isDeposit ? 'positive' : 'warning'} size="sm">
                                  {isDeposit ? t('goals.deposit') : t('goals.withdraw')}
                                </Badge>
                                <span
                                  className="tabular-nums"
                                  style={{
                                    fontSize: '13px',
                                    fontWeight: 600,
                                    color: 'var(--text-heading)',
                                  }}
                                >
                                  {isDeposit ? '+' : '-'}
                                  {formatMoney(contrib.amountMinor, contrib.currency, locale)}
                                  {crossCurrency ? (
                                    <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}>
                                      {' '}
                                      ({formatMoney(contrib.appliedParentAmountMinor, goal.currency, locale)})
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                                {formatDate(contrib.contributedOn)}
                                {member ? ` · ${member.displayName}` : ''}
                                {contrib.note ? ` · ${contrib.note}` : ''}
                              </div>
                            </div>

                            {canModifyChildRecord(user, contrib.memberId) ? (
                              <button
                                type="button"
                                className="og-icon-btn"
                                onClick={() => void handleDeleteContribution(contrib)}
                                aria-label={t('app.delete')}
                                title={t('app.delete')}
                              >
                                <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Goal Modal */}
      <Modal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title={editingGoal ? t('goals.editGoal') : t('goals.addGoal')}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setGoalModalOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-goal-form"
              variant="primary"
              loading={isSavingGoal}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-goal-form"
          onSubmit={(e) => void handleSaveGoal(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <Input
            label={t('debts.debtTitle')}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (goalError) setGoalError(null);
            }}
            maxLength={160}
            boxRadius
          />

          <CurrencyPickerPills
            value={goalCurrency}
            onChange={setGoalCurrency}
            disabled={
              editingGoal !== null &&
              (contribsByGoal.get(editingGoal.id)?.length ?? 0) > 0
            }
          />

          <Input
            label={t('goals.targetAmount')}
            value={targetAmountInput}
            onChange={(e) => {
              setTargetAmountInput(e.target.value);
              if (goalError) setGoalError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
          />

          <Input
            type="date"
            label={`${t('goals.targetDate')} (${t('app.optional')})`}
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
            tabular
            boxRadius
          />

          {editingGoal ? (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={isArchived}
                onChange={(e) => setIsArchived(e.target.checked)}
              />
              <span>{t('goals.archive')}</span>
            </label>
          ) : null}

          {goalError ? (
            <p className="og-field__error" role="alert">
              {goalError}
            </p>
          ) : null}
        </form>
      </Modal>

      {/* Deposit / Withdraw Modal */}
      <Modal
        open={contribGoal !== null}
        onClose={() => setContribGoalId(null)}
        title={t('goals.addContribution')}
        subtitle={
          contribGoal
            ? `${contribGoal.title} · ${t('goals.currentAmount')}: ${formatMoney(
                contribGoal.currentAmountMinor,
                contribGoal.currency,
                locale,
              )}`
            : undefined
        }
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setContribGoalId(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-goal-contrib-form"
              variant="primary"
              loading={isSavingContrib}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-goal-contrib-form"
          onSubmit={(e) => void handleSaveContribution(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <Tabs
            tabs={[
              { id: 'deposit', label: t('goals.deposit') },
              { id: 'withdraw', label: t('goals.withdraw') },
            ]}
            activeTab={direction}
            onChange={(next) => {
              setDirection(next as GoalContributionDirection);
              if (contribError) setContribError(null);
            }}
            variant="pill"
            fullWidth
            ariaLabel={t('goals.direction')}
          />

          <CurrencyPickerPills
            value={contribCurrency}
            onChange={(nextCur) => {
              setContribCurrency(nextCur);
              setContribRateInput('');
              setHasEditedAppliedParent(false);
              if (contribError) setContribError(null);
            }}
          />

          {needsManualContribRate ? (
            <Input
              label={t('tx.customRate', { currency: contribCurrency })}
              value={contribRateInput}
              onChange={(e) => {
                setContribRateInput(e.target.value);
                setHasEditedAppliedParent(false);
                if (contribError) setContribError(null);
              }}
              hint={t('tx.rateRequired', { currency: contribCurrency })}
              inputMode="decimal"
              tabular
              boxRadius
            />
          ) : null}

          <Input
            label={t('tx.amount')}
            value={contribAmountInput}
            onChange={(e) => {
              setContribAmountInput(e.target.value);
              setHasEditedAppliedParent(false);
              if (contribError) setContribError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
            hint={
              parsedContribAmountMinor !== null
                ? `= ${formatMoney(parsedContribAmountMinor, contribCurrency, locale)}`
                : undefined
            }
          />

          {isCrossCurrencyContrib && contribGoal ? (
            <Input
              label={t('goals.appliedParentAmount', {
                currency: contribGoal.currency,
              })}
              value={appliedParentInput}
              onChange={(e) => {
                setAppliedParentInput(e.target.value);
                setHasEditedAppliedParent(true);
                if (contribError) setContribError(null);
              }}
              inputMode="decimal"
              tabular
              boxRadius
              hint={
                parsePositiveMinorFromExpr(appliedParentInput) !== null
                  ? `= ${formatMoney(
                      parsePositiveMinorFromExpr(appliedParentInput)!,
                      contribGoal.currency,
                      locale,
                    )}`
                  : undefined
              }
            />
          ) : null}

          <Input
            type="date"
            label={t('tx.date')}
            value={contributedOn}
            onChange={(e) => setContributedOn(e.target.value)}
            tabular
            boxRadius
          />

          <Input
            label={`${t('tx.note')} (${t('app.optional')})`}
            value={contribNote}
            onChange={(e) => setContribNote(e.target.value)}
            maxLength={240}
            boxRadius
          />

          {contribError ? (
            <p className="og-field__error" role="alert">
              {contribError}
            </p>
          ) : null}
        </form>
      </Modal>
    </div>
  );
}
