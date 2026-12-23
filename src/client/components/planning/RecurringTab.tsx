import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CalendarClock,
  Check,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { getDaysInMonth } from '../../../shared/analytics';
import {
  getOccurrencePendingStatus,
  getOccurrencesForMonth,
  getRecurringDayOfWeek,
  getRecurringMonthOfYear,
  type RecurringOccurrence,
} from '../../../shared/recurrence';
import { convertMinorToUzs, formatMoney, fromMinor } from '../../../shared/money';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  RecurringFrequency,
  RecurringInstance,
  RecurringPayment,
  Transaction,
} from '../../../shared/types';
import { useSession } from '../../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../../db/local-db';
import { MONTH_NAMES_FULL } from '../../i18n/translations';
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
  CategoryIcon,
  ChoiceGroup,
  EmptyState,
  Fact,
  Input,
  Modal,
  Select,
  useToast,
  type BadgeTone,
} from '../ui';
import { PlanCard } from './PlanCard';
import {
  CurrencyPickerPills,
  RestrictedPlanningEmptyState,
  buildRatesMap,
  canModifyChildRecord,
  deriveDeterministicUuid,
  getPositiveRate,
  getTodayLocalIso,
  isRestrictedOwnMember,
  isValidIsoDate,
  parsePositiveMinorFromExpr,
  parsePositiveRateInput,
  resolveLinkedCategoryId,
} from './planning-helpers';

export interface RecurringTabProps {
  monthKey: string;
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

type ComputedRecurringStatus = 'paid' | 'skipped' | 'overdue' | 'due_soon' | 'upcoming';

function computeMonthlyStatus(
  template: RecurringPayment,
  instance: RecurringInstance | undefined,
  monthKey: string,
  todayIso: string,
): ComputedRecurringStatus {
  if (instance?.status === 'paid') return 'paid';
  if (instance?.status === 'skipped') return 'skipped';

  const currentMonthKey = todayIso.slice(0, 7);
  if (monthKey < currentMonthKey) return 'overdue';
  if (monthKey > currentMonthKey) return 'upcoming';

  const todayDay = Number(todayIso.slice(8, 10));
  const daysInMonth = getDaysInMonth(monthKey);
  const dueDay = Math.min(template.dayOfMonth, daysInMonth);
  const diffDays = dueDay - todayDay;

  if (diffDays < 0) return 'overdue';
  if (diffDays <= 5) return 'due_soon';
  return 'upcoming';
}

function getStatusBadgeMeta(status: ComputedRecurringStatus): {
  tone: BadgeTone;
  labelKey:
    | 'recurring.paid'
    | 'recurring.skipped'
    | 'recurring.overdue'
    | 'recurring.dueSoon'
    | 'recurring.upcoming';
} {
  switch (status) {
    case 'paid':
      return { tone: 'positive', labelKey: 'recurring.paid' };
    case 'skipped':
      return { tone: 'neutral', labelKey: 'recurring.skipped' };
    case 'overdue':
      return { tone: 'danger', labelKey: 'recurring.overdue' };
    case 'due_soon':
      return { tone: 'warning', labelKey: 'recurring.dueSoon' };
    default:
      return { tone: 'neutral', labelKey: 'recurring.upcoming' };
  }
}

function getFrequencyLabelKey(
  frequency: RecurringFrequency,
): 'recurring.monthly' | 'recurring.weekly' | 'recurring.yearly' {
  if (frequency === 'weekly') return 'recurring.weekly';
  if (frequency === 'yearly') return 'recurring.yearly';
  return 'recurring.monthly';
}

export function RecurringTab({
  monthKey,
  db = localDb,
  sync = syncManager,
}: RecurringTabProps): React.ReactElement {
  const { user } = useSession();
  const { locale, t, formatDate, formatMonth, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  // Create/Edit Template Modal state
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<RecurringPayment | null>(null);
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [expectedAmountInput, setExpectedAmountInput] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('UZS');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [startDateInput, setStartDateInput] = useState(getTodayLocalIso);
  const [dayOfMonthInput, setDayOfMonthInput] = useState('1');
  const [dayOfWeekInput, setDayOfWeekInput] = useState('1');
  const [monthOfYearInput, setMonthOfYearInput] = useState('1');
  const [isActive, setIsActive] = useState(true);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);

  // Confirm Paid Modal state
  const [confirmTemplateId, setConfirmTemplateId] = useState<string | null>(null);
  const [confirmPeriodKey, setConfirmPeriodKey] = useState<string | null>(null);
  const [actualAmountInput, setActualAmountInput] = useState('');
  const [confirmRateInput, setConfirmRateInput] = useState('');
  const [paidOn, setPaidOn] = useState(getTodayLocalIso);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);

  const restricted = isRestrictedOwnMember(user);
  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const canRecordInstance = Boolean(user && !restricted);
  const todayIso = getTodayLocalIso();

  const liveData = useLiveQuery(
    async () => {
      if (restricted) {
        return {
          templates: [] as RecurringPayment[],
          instances: [] as RecurringInstance[],
          categories: [] as Category[],
          rates: [] as EffectiveRateRow[],
        };
      }
      const [templates, instances, categories, rates] = await Promise.all([
        db.recurringPayments.filter((r) => r.deletedAt === null).toArray(),
        db.recurringInstances.filter((i) => i.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);
      return { templates, instances, categories, rates };
    },
    [db, restricted],
  );

  const templates = liveData?.templates ?? ([] as RecurringPayment[]);
  const instances = liveData?.instances ?? ([] as RecurringInstance[]);
  const categories = liveData?.categories ?? ([] as Category[]);
  const ratesMap = useMemo(
    () => buildRatesMap(liveData?.rates ?? []),
    [liveData?.rates],
  );

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) map.set(cat.id, cat);
    return map;
  }, [categories]);

  const confirmTemplate = useMemo(
    () => templates.find((tpl) => tpl.id === confirmTemplateId) ?? null,
    [confirmTemplateId, templates],
  );

  const expenseCategories = useMemo(
    () =>
      [...categories]
        .filter((c) => c.type === 'expense' && !c.isArchived)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const instanceByKey = useMemo(() => {
    const map = new Map<string, RecurringInstance>();
    for (const inst of instances) {
      const key = `${inst.recurringId}|${inst.periodKey}`;
      const prev = map.get(key);
      if (!prev || inst.updatedAt > prev.updatedAt) {
        map.set(key, inst);
      }
    }
    return map;
  }, [instances]);

  const checklistItems = useMemo(() => {
    const statusOrder: Record<ComputedRecurringStatus, number> = {
      overdue: 0,
      due_soon: 1,
      upcoming: 2,
      paid: 3,
      skipped: 4,
    };
    const items: Array<{
      key: string;
      template: RecurringPayment;
      occurrence: RecurringOccurrence | null;
      instance: RecurringInstance | undefined;
      status: ComputedRecurringStatus;
    }> = [];
    for (const template of templates.filter((tpl) => tpl.isActive)) {
      const occurrences = getOccurrencesForMonth(template, monthKey);
      if (occurrences.length === 0) {
        items.push({
          key: `${template.id}:none`,
          template,
          occurrence: null,
          instance: undefined,
          status: 'upcoming',
        });
        continue;
      }
      for (const occurrence of occurrences) {
        const instance = instanceByKey.get(`${template.id}|${occurrence.periodKey}`);
        const status: ComputedRecurringStatus =
          instance?.status === 'paid'
            ? 'paid'
            : instance?.status === 'skipped'
              ? 'skipped'
              : getOccurrencePendingStatus(occurrence.dueDate, todayIso);
        items.push({
          key: `${template.id}|${occurrence.periodKey}`,
          template,
          occurrence,
          instance,
          status,
        });
      }
    }
    return items.sort((a, b) => {
      if (statusOrder[a.status] !== statusOrder[b.status]) {
        return statusOrder[a.status] - statusOrder[b.status];
      }
      const aDue = a.occurrence?.dueDate ?? '9999-12-31';
      const bDue = b.occurrence?.dueDate ?? '9999-12-31';
      return aDue.localeCompare(bDue);
    });
  }, [instanceByKey, monthKey, templates, todayIso]);

  const confirmOccurrence = useMemo(() => {
    if (!confirmTemplate || !confirmPeriodKey) return null;
    return (
      getOccurrencesForMonth(confirmTemplate, monthKey).find(
        (occurrence) => occurrence.periodKey === confirmPeriodKey,
      ) ?? null
    );
  }, [confirmPeriodKey, confirmTemplate, monthKey]);

  const inactiveTemplates = useMemo(
    () => (canManage ? templates.filter((t) => !t.isActive) : []),
    [canManage, templates],
  );

  const openCreateModal = () => {
    setEditingTemplate(null);
    setTitle('');
    setCategoryId(
      expenseCategories.find((c) => c.i18nKey === 'cat_utilities')?.id ??
        expenseCategories[0]?.id ??
        '',
    );
    setExpectedAmountInput('');
    setCurrency('UZS');
    setFrequency('monthly');
    setStartDateInput(todayIso);
    setDayOfMonthInput(String(Number(todayIso.slice(8, 10)) || 1));
    setDayOfWeekInput(
      String(getRecurringDayOfWeek({ startDate: todayIso, dayOfWeek: null })),
    );
    setMonthOfYearInput(
      String(getRecurringMonthOfYear({ startDate: todayIso, monthOfYear: null })),
    );
    setIsActive(true);
    setTemplateError(null);
    setTemplateModalOpen(true);
  };

  const openEditModal = (tpl: RecurringPayment) => {
    setEditingTemplate(tpl);
    setTitle(tpl.title);
    setCategoryId(tpl.categoryId);
    setExpectedAmountInput(String(fromMinor(tpl.expectedAmountMinor)));
    setCurrency(tpl.currency);
    setFrequency(tpl.frequency);
    setStartDateInput(tpl.startDate ?? '1970-01-01');
    setDayOfMonthInput(String(tpl.dayOfMonth));
    setDayOfWeekInput(String(getRecurringDayOfWeek(tpl)));
    setMonthOfYearInput(String(getRecurringMonthOfYear(tpl)));
    setIsActive(tpl.isActive);
    setTemplateError(null);
    setTemplateModalOpen(true);
  };

  const openConfirmModal = (
    tpl: RecurringPayment,
    occurrence: RecurringOccurrence,
  ) => {
    setConfirmTemplateId(tpl.id);
    setConfirmPeriodKey(occurrence.periodKey);
    setActualAmountInput(String(fromMinor(tpl.expectedAmountMinor)));
    setConfirmRateInput('');
    const currentMonthKey = todayIso.slice(0, 7);
    if (monthKey !== currentMonthKey) {
      setPaidOn(occurrence.dueDate);
    } else {
      setPaidOn(getTodayLocalIso());
    }
    setConfirmError(null);
  };

  const handleSaveTemplate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !canManage || isSavingTemplate) return;

    const trimmedTitle = title.trim();
    const expectedMinor = parsePositiveMinorFromExpr(expectedAmountInput);
    const startDateValue = startDateInput.trim();
    const parsedDay =
      frequency === 'weekly'
        ? Number(startDateValue.slice(8, 10))
        : Number(dayOfMonthInput.trim());

    if (!trimmedTitle || !categoryId) {
      setTemplateError(t('errors.requiredField'));
      return;
    }
    if (expectedMinor === null) {
      setTemplateError(t('errors.invalidAmount'));
      return;
    }
    if (!isValidIsoDate(startDateValue)) {
      setTemplateError(t('errors.validation'));
      return;
    }
    if (!Number.isSafeInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      setTemplateError(t('errors.validation'));
      return;
    }
    let parsedDayOfWeek: number | null = null;
    if (frequency === 'weekly') {
      parsedDayOfWeek = Number(dayOfWeekInput.trim());
      if (
        !Number.isSafeInteger(parsedDayOfWeek) ||
        parsedDayOfWeek < 1 ||
        parsedDayOfWeek > 7
      ) {
        setTemplateError(t('errors.validation'));
        return;
      }
    }
    let parsedMonthOfYear: number | null = null;
    if (frequency === 'yearly') {
      parsedMonthOfYear = Number(monthOfYearInput.trim());
      if (
        !Number.isSafeInteger(parsedMonthOfYear) ||
        parsedMonthOfYear < 1 ||
        parsedMonthOfYear > 12
      ) {
        setTemplateError(t('errors.validation'));
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const record: RecurringPayment = {
      id: editingTemplate?.id ?? crypto.randomUUID(),
      familyId: user.familyId,
      title: trimmedTitle,
      categoryId,
      expectedAmountMinor: expectedMinor,
      currency,
      frequency,
      dayOfMonth: parsedDay,
      startDate: startDateValue,
      dayOfWeek: parsedDayOfWeek,
      monthOfYear: parsedMonthOfYear,
      isActive,
      createdAt: editingTemplate?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    setIsSavingTemplate(true);
    setTemplateError(null);
    try {
      await sync.writeLocalAndQueue({
        entityType: 'recurring_payment',
        entityId: record.id,
        action: 'upsert',
        payload: record,
        clientUpdatedAt: nowIso,
      });
      showToast({ message: t('recurring.saved') });
      setTemplateModalOpen(false);
      setEditingTemplate(null);
    } catch {
      setTemplateError(t('errors.generic'));
    } finally {
      setIsSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (tpl: RecurringPayment) => {
    if (!user || !canManage) return;
    const nowIso = new Date().toISOString();
    try {
      await sync.writeLocalAndQueue({
        entityType: 'recurring_payment',
        entityId: tpl.id,
        action: 'delete',
        payload: { deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      });
    } catch {
      showToast({ message: t('errors.generic') });
      return;
    }
    showToast({
      message: t('recurring.deleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        void sync.writeLocalAndQueue({
          entityType: 'recurring_payment',
          entityId: tpl.id,
          action: 'upsert',
          payload: { ...tpl, deletedAt: null, updatedAt: restoredAt },
          clientUpdatedAt: restoredAt,
        });
      },
    });
  };

  const handleConfirmPaid = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !user ||
      !confirmTemplate ||
      !confirmOccurrence ||
      !canRecordInstance ||
      isConfirming
    ) {
      return;
    }

    const actualMinor = parsePositiveMinorFromExpr(actualAmountInput);
    if (actualMinor === null) {
      setConfirmError(t('errors.invalidAmount'));
      return;
    }
    if (!isValidIsoDate(paidOn)) {
      setConfirmError(t('errors.validation'));
      return;
    }

    const resolvedCategoryId =
      (categoryMap.has(confirmTemplate.categoryId)
        ? confirmTemplate.categoryId
        : null) ??
      resolveLinkedCategoryId(categories, 'expense', ['cat_utilities', 'cat_other_expense']);

    if (!resolvedCategoryId) {
      setConfirmError(t('errors.notFound'));
      return;
    }

    const confirmRateFromTable = getPositiveRate(confirmTemplate.currency, ratesMap);
    const rateToUzs = confirmRateFromTable ?? parsePositiveRateInput(confirmRateInput);
    if (rateToUzs === null) {
      setConfirmError(t('tx.rateRequired', { currency: confirmTemplate.currency }));
      return;
    }

    const nowIso = new Date().toISOString();
    const existingInstance = instanceByKey.get(
      `${confirmTemplate.id}|${confirmOccurrence.periodKey}`,
    );
    const instanceId =
      existingInstance?.id ??
      deriveDeterministicUuid(
        `ri:${user.familyId}:${confirmTemplate.id}:${confirmOccurrence.periodKey}`,
      );
    const txId =
      existingInstance?.linkedTransactionId ??
      deriveDeterministicUuid(
        `ritx:${user.familyId}:${confirmTemplate.id}:${confirmOccurrence.periodKey}`,
      );

    const instanceRecord: RecurringInstance = {
      id: instanceId,
      familyId: user.familyId,
      recurringId: confirmTemplate.id,
      periodKey: confirmOccurrence.periodKey,
      status: 'paid',
      actualAmountMinor: actualMinor,
      paidOn,
      paidByMemberId: user.memberId,
      linkedTransactionId: txId,
      createdAt: existingInstance?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const linkedTx: Transaction = {
      id: txId,
      familyId: user.familyId,
      memberId: user.memberId,
      type: 'expense',
      amountMinor: actualMinor,
      currency: confirmTemplate.currency,
      rateToUzs,
      uzsEquivalentMinor:
        confirmTemplate.currency === 'UZS'
          ? actualMinor
          : convertMinorToUzs(actualMinor, rateToUzs),
      categoryId: resolvedCategoryId,
      occurredOn: paidOn,
      note: confirmTemplate.title,
      paymentMethod: null,
      sourceType: 'recurring',
      sourceId: instanceId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const mutations: LocalMutation[] = [
      {
        entityType: 'recurring_instance',
        entityId: instanceRecord.id,
        action: 'upsert',
        payload: instanceRecord,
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

    setIsConfirming(true);
    setConfirmError(null);
    try {
      await sync.writeBatchAndQueue(mutations);
      showToast({ message: t('recurring.paidSaved') });
      setConfirmTemplateId(null);
    } catch {
      setConfirmError(t('errors.generic'));
    } finally {
      setIsConfirming(false);
    }
  };

  const handleSkipMonth = async (
    tpl: RecurringPayment,
    occurrence: RecurringOccurrence,
  ) => {
    if (!user || !canRecordInstance) return;
    const nowIso = new Date().toISOString();
    const existingInstance = instanceByKey.get(
      `${tpl.id}|${occurrence.periodKey}`,
    );
    const record: RecurringInstance = {
      id:
        existingInstance?.id ??
        deriveDeterministicUuid(`ri:${user.familyId}:${tpl.id}:${occurrence.periodKey}`),
      familyId: user.familyId,
      recurringId: tpl.id,
      periodKey: occurrence.periodKey,
      status: 'skipped',
      actualAmountMinor: null,
      paidOn: null,
      paidByMemberId: user.memberId,
      linkedTransactionId: null,
      createdAt: existingInstance?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    try {
      await sync.writeLocalAndQueue({
        entityType: 'recurring_instance',
        entityId: record.id,
        action: 'upsert',
        payload: record,
        clientUpdatedAt: nowIso,
      });
    } catch {
      showToast({ message: t('errors.generic') });
      return;
    }
    showToast({ message: t('recurring.skippedSaved') });
  };

  const handleUndoInstance = async (instance: RecurringInstance) => {
    if (!canModifyChildRecord(user, instance.paidByMemberId)) return;
    const nowIso = new Date().toISOString();
    const mutations: LocalMutation[] = [
      {
        entityType: 'recurring_instance',
        entityId: instance.id,
        action: 'delete',
        payload: { deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      },
    ];

    const linkedTx = instance.linkedTransactionId
      ? await db.transactions.get(instance.linkedTransactionId)
      : undefined;

    if (instance.linkedTransactionId && (!linkedTx || linkedTx.deletedAt === null)) {
      mutations.push({
        entityType: 'transaction',
        entityId: instance.linkedTransactionId,
        action: 'delete',
        payload: { deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      });
    }

    try {
      await sync.writeBatchAndQueue(mutations);
    } catch {
      showToast({ message: t('errors.generic') });
      return;
    }
    showToast({
      message: t('recurring.instanceUndone'),
      actionLabel: t('tx.undo'),
      onAction: () => {
        const restoreIso = new Date().toISOString();
        const restoreMutations: LocalMutation[] = [
          {
            entityType: 'recurring_instance',
            entityId: instance.id,
            action: 'upsert',
            payload: { ...instance, deletedAt: null, updatedAt: restoreIso },
            clientUpdatedAt: restoreIso,
          },
        ];
        if (linkedTx) {
          restoreMutations.push({
            entityType: 'transaction',
            entityId: linkedTx.id,
            action: 'upsert',
            payload: { ...linkedTx, deletedAt: null, updatedAt: restoreIso },
            clientUpdatedAt: restoreIso,
          });
        }
        void sync.writeBatchAndQueue(restoreMutations);
      },
    });
  };

  if (restricted) {
    return <RestrictedPlanningEmptyState />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Add CTA */}
      <div className="og-plan-top">
        <h2 className="og-subheading">{t('recurring.title')}</h2>

        {canManage ? (
          <Button
            aria-label={t('recurring.addRecurring')}
            variant="secondary"
            size="sm"
            disabled={!liveData}
            onClick={openCreateModal}
            icon={<Plus size={16} strokeWidth={1.75} />}
          >
            <span className="og-plan-top__long">{t('recurring.addRecurring')}</span>
            <span className="og-plan-top__short">{t('app.add')}</span>
          </Button>
        ) : null}
      </div>

      {/* Checklist */}
      {!liveData ? (
        <div className="og-two-col-grid" aria-hidden="true">
          {[0, 1].map((idx) => (
            <Card key={idx} variant="bordered" padding="md">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span className="og-skel-line" style={{ width: '48%', height: '14px' }} />
                  <span className="og-skel-line" style={{ width: '24%', height: '14px' }} />
                </div>
                <span className="og-skel-line" style={{ width: '64%', height: '12px' }} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <span className="og-skel-line" style={{ width: '88px', height: '32px' }} />
                  <span className="og-skel-line" style={{ width: '88px', height: '32px' }} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : checklistItems.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<CalendarClock size={20} strokeWidth={1.75} />}
            title={t('recurring.noRecurring')}
            description={t('recurring.noRecurringDescription')}
            action={
              canManage ? (
                <Button
                  variant="secondary"
                  disabled={!liveData}
                  onClick={openCreateModal}
                  icon={<Plus size={16} strokeWidth={1.75} />}
                >
                  {t('recurring.addRecurring')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="og-two-col-grid">
          {checklistItems.map(({ key, template, occurrence, instance, status }) => {
            const cat = categoryMap.get(template.categoryId);
            const badgeMeta = getStatusBadgeMeta(status);
            const isResolved = status === 'paid' || status === 'skipped';
            const displayAmount =
              status === 'paid' && instance?.actualAmountMinor !== null && instance?.actualAmountMinor !== undefined
                ? instance.actualAmountMinor
                : template.expectedAmountMinor;

            return (
              <PlanCard
                key={key}
                testId={`recurring-card-${template.id}`}
                faded={status === 'skipped'}
                title={template.title}
                icon={<CategoryIcon name={cat?.icon} size={18} />}
                facts={
                  <>
                    {cat ? <span>{getCategoryLabel(cat)}</span> : null}
                    <Fact icon={Repeat}>{t(getFrequencyLabelKey(template.frequency))}</Fact>
                  </>
                }
                amount={{
                  label: occurrence
                    ? formatDate(
                        status === 'paid' && instance?.paidOn
                          ? instance.paidOn
                          : occurrence.dueDate,
                      )
                    : t('recurring.noOccurrenceThisMonth'),
                  value: formatMoney(displayAmount, template.currency, locale),
                }}
                badges={
                  occurrence ? (
                    <Badge tone={badgeMeta.tone} size="sm" dot>
                      {t(badgeMeta.labelKey)}
                    </Badge>
                  ) : null
                }
                onEdit={canManage ? () => openEditModal(template) : undefined}
                onDelete={canManage ? () => void handleDeleteTemplate(template) : undefined}
                actions={
                  canRecordInstance && occurrence ? (
                    <>
                      {!isResolved ? (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openConfirmModal(template, occurrence)}
                            icon={<Check size={14} strokeWidth={1.75} />}
                          >
                            {t('recurring.markPaid')}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleSkipMonth(template, occurrence)}
                            icon={<SkipForward size={14} strokeWidth={1.75} />}
                          >
                            {t('recurring.skip')}
                          </Button>
                        </>
                      ) : instance && canModifyChildRecord(user, instance.paidByMemberId) ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleUndoInstance(instance)}
                          icon={<RotateCcw size={14} strokeWidth={1.75} />}
                        >
                          {t('recurring.undoInstance')}
                        </Button>
                      ) : null}
                    </>
                  ) : null
                }
              />
            );
          })}
        </div>
      )}

      {inactiveTemplates.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', opacity: 0.78 }}>
          <span className="og-section-kicker">{t('family.archivedBadge')}</span>
          <div className="og-two-col-grid">
            {inactiveTemplates.map((tpl) => (
              <Card key={tpl.id} variant="bordered" padding="sm">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ fontSize: 'var(--fs-body)', fontWeight: 500, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tpl.title}</span>
                  <div className="og-action-pair">
                    <button
                      type="button"
                      className="og-icon-btn"
                      onClick={() => openEditModal(tpl)}
                      aria-label={`${t('app.edit')}: ${tpl.title}`}
                    >
                      <Pencil size={14} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      className="og-icon-btn"
                      onClick={() => void handleDeleteTemplate(tpl)}
                      aria-label={`${t('app.delete')}: ${tpl.title}`}
                    >
                      <Trash2 size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {/* Create / Edit Template Modal */}
      <Modal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        title={
          editingTemplate
            ? t('recurring.editRecurring')
            : t('recurring.addRecurring')
        }
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTemplateModalOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-recurring-form"
              variant="primary"
              loading={isSavingTemplate}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-recurring-form"
          onSubmit={(e) => void handleSaveTemplate(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <Input
            label={t('debts.debtTitle')}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (templateError) setTemplateError(null);
            }}
            maxLength={160}
            boxRadius
          />

          <Select
            label={t('tx.category')}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {editingTemplate &&
            !expenseCategories.some((c) => c.id === editingTemplate.categoryId) &&
            categoryMap.get(editingTemplate.categoryId) ? (
              <option value={editingTemplate.categoryId}>
                {getCategoryLabel(categoryMap.get(editingTemplate.categoryId)!)}
              </option>
            ) : null}
            {expenseCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {getCategoryLabel(cat)}
              </option>
            ))}
          </Select>

          <CurrencyPickerPills value={currency} onChange={setCurrency} />

          <Input
            label={t('recurring.expectedAmount')}
            value={expectedAmountInput}
            onChange={(e) => {
              setExpectedAmountInput(e.target.value);
              if (templateError) setTemplateError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
          />

          <ChoiceGroup<RecurringFrequency>
            label={t('recurring.frequency')}
            value={frequency}
            options={[
              { value: 'monthly', label: t('recurring.monthly') },
              { value: 'weekly', label: t('recurring.weekly') },
              { value: 'yearly', label: t('recurring.yearly') },
            ]}
            onChange={setFrequency}
          />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 132px), 1fr))',
              gap: '12px',
            }}
          >
            <Input
              type="date"
              label={t('recurring.startDate')}
              value={startDateInput}
              onChange={(e) => setStartDateInput(e.target.value)}
              tabular
              boxRadius
              required
            />

            {frequency === 'weekly' ? (
              <Select
                label={t('recurring.dayOfWeek')}
                value={dayOfWeekInput}
                onChange={(e) => setDayOfWeekInput(e.target.value)}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                  <option key={day} value={String(day)}>
                    {new Intl.DateTimeFormat(
                      locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'uz-UZ',
                      { weekday: 'long', timeZone: 'UTC' },
                    ).format(new Date(Date.UTC(2026, 0, 4 + day)))}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                type="number"
                min={1}
                max={31}
                inputMode="numeric"
                label={t('recurring.dayOfMonth')}
                hint={t('errors.dayOfMonthInvalid')}
                value={dayOfMonthInput}
                onChange={(e) => setDayOfMonthInput(e.target.value)}
                tabular
                boxRadius
              />
            )}

            {frequency === 'yearly' ? (
              <Select
                label={t('recurring.monthOfYear')}
                value={monthOfYearInput}
                onChange={(e) => setMonthOfYearInput(e.target.value)}
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((month) => (
                  <option key={month} value={String(month)}>
                    {MONTH_NAMES_FULL[locale][month - 1]}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>

          {editingTemplate ? (
            <label className="og-checkbox-row">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <span>{t('recurring.activeToggle')}</span>
            </label>
          ) : null}

          {templateError ? (
            <p className="og-field__error" role="alert">
              {templateError}
            </p>
          ) : null}
        </form>
      </Modal>

      {/* Confirm Paid Modal */}
      <Modal
        open={confirmTemplate !== null}
        onClose={() => setConfirmTemplateId(null)}
        title={t('recurring.confirmPaymentTitle')}
        subtitle={
          confirmTemplate
            ? `${confirmTemplate.title} · ${
                confirmOccurrence
                  ? formatDate(confirmOccurrence.dueDate)
                  : formatMonth(monthKey)
              }`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmTemplateId(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-recurring-confirm-form"
              variant="primary"
              loading={isConfirming}
            >
              {t('app.confirm')}
            </Button>
          </>
        }
      >
        <form
          id="og-recurring-confirm-form"
          onSubmit={(e) => void handleConfirmPaid(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <Input
            label={t('recurring.actualAmount')}
            value={actualAmountInput}
            onChange={(e) => {
              setActualAmountInput(e.target.value);
              if (confirmError) setConfirmError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
            hint={
              confirmTemplate && parsePositiveMinorFromExpr(actualAmountInput) !== null
                ? `= ${formatMoney(
                    parsePositiveMinorFromExpr(actualAmountInput)!,
                    confirmTemplate.currency,
                    locale,
                  )}`
                : undefined
            }
          />

          {confirmTemplate &&
          confirmTemplate.currency !== 'UZS' &&
          getPositiveRate(confirmTemplate.currency, ratesMap) === null ? (
            <Input
              label={t('tx.customRate', { currency: confirmTemplate.currency })}
              value={confirmRateInput}
              onChange={(e) => {
                setConfirmRateInput(e.target.value);
                if (confirmError) setConfirmError(null);
              }}
              hint={t('tx.rateRequired', { currency: confirmTemplate.currency })}
              inputMode="decimal"
              tabular
              boxRadius
            />
          ) : null}

          <Input
            type="date"
            label={t('tx.date')}
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
            tabular
            boxRadius
          />

          {confirmError ? (
            <p className="og-field__error" role="alert">
              {confirmError}
            </p>
          ) : null}
        </form>
      </Modal>
    </div>
  );
}