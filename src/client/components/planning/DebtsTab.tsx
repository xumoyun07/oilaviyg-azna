import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronDown,
  ChevronUp,
  Handshake,
  Pencil,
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
  Debt,
  DebtKind,
  DebtPayment,
  DebtType,
  EffectiveRateRow,
  Member,
  Transaction,
} from '../../../shared/types';
import { useDisplayCurrency } from '../../context/DisplayCurrencyContext';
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
  Select,
  Tabs,
  useToast,
} from '../ui';
import {
  CurrencyPickerPills,
  PlanningProgressBar,
  RestrictedPlanningEmptyState,
  buildRatesMap,
  canModifyChildRecord,
  convertCurrencyMinor,
  getPositiveRate,
  getTodayLocalIso,
  isRestrictedOwnMember,
  isValidIsoDate,
  parsePositiveMinorFromExpr,
  parsePositiveRateInput,
  resolveLinkedCategoryId,
} from './planning-helpers';

export interface DebtsTabProps {
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

type DebtFilter = 'all' | DebtKind;

function getDebtTypeLabelKey(
  debtType: DebtType,
): 'debts.personal' | 'debts.installment' | 'debts.loan' {
  if (debtType === 'installment') return 'debts.installment';
  if (debtType === 'loan') return 'debts.loan';
  return 'debts.personal';
}

interface DebtCardProps {
  debt: Debt;
  payments: DebtPayment[];
  memberMap: Map<string, Member>;
  canManage: boolean;
  canAddPayment: boolean;
  canModifyPayment: (p: DebtPayment) => boolean;
  expanded: boolean;
  onToggleHistory: () => void;
  onOpenPayment: (debt: Debt) => void;
  onEdit: (debt: Debt) => void;
  onDelete: (debt: Debt) => void;
  onDeletePayment: (payment: DebtPayment) => void;
}

function DebtCard({
  debt,
  payments,
  memberMap,
  canManage,
  canAddPayment,
  canModifyPayment,
  expanded,
  onToggleHistory,
  onOpenPayment,
  onEdit,
  onDelete,
  onDeletePayment,
}: DebtCardProps): React.ReactElement {
  const { locale, t, formatDate } = useI18n();
  const isSettled = debt.status === 'settled';
  const remainingMinor = Math.max(0, debt.totalAmountMinor - debt.paidAmountMinor);
  const percent =
    debt.totalAmountMinor > 0
      ? Math.min(100, Math.round((debt.paidAmountMinor * 100) / debt.totalAmountMinor))
      : 0;

  return (
    <Card
      variant="bordered"
      padding="md"
      data-testid={`debt-card-${debt.id}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        opacity: isSettled ? 0.72 : 1,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'nowrap',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-heading)' }}>
              {debt.title}
            </span>
            <Badge tone="neutral" size="sm">
              {t(getDebtTypeLabelKey(debt.debtType))}
            </Badge>
            <Badge tone={debt.kind === 'i_owe' ? 'warning' : 'positive'} size="sm">
              {debt.kind === 'i_owe' ? t('debts.iOwe') : t('debts.owedToMe')}
            </Badge>
            <Badge tone="neutral" size="sm">
              {debt.currency}
            </Badge>
            {isSettled ? (
              <Badge tone="positive" size="sm" dot>
                {t('debts.statusSettled')}
              </Badge>
            ) : null}
          </div>

          <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
            {t('debts.counterparty')}:{' '}
            <strong style={{ color: 'var(--text-heading)' }}>{debt.counterpartyName}</strong>
          </div>
        </div>

        {canManage ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <button
              type="button"
              className="og-icon-btn"
              onClick={() => onEdit(debt)}
              aria-label={`${t('app.edit')}: ${debt.title}`}
              title={t('app.edit')}
            >
              <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="og-icon-btn"
              onClick={() => onDelete(debt)}
              aria-label={`${t('app.delete')}: ${debt.title}`}
              title={t('app.delete')}
            >
              <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      <PlanningProgressBar
        percent={percent}
        label={debt.title}
        color={isSettled ? 'var(--sem-positive)' : 'var(--accent-editorial)'}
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
          {t('debts.paidAmount')}:{' '}
          <strong style={{ color: 'var(--text-heading)' }}>
            {formatMoney(debt.paidAmountMinor, debt.currency, locale)}
          </strong>{' '}
          / {formatMoney(debt.totalAmountMinor, debt.currency, locale)} ({percent}%)
        </span>
        <span className="tabular-nums">
          {t('debts.remainingAmount')}:{' '}
          <strong style={{ color: 'var(--text-heading)' }}>
            {formatMoney(remainingMinor, debt.currency, locale)}
          </strong>
        </span>
      </div>

      {debt.nextPaymentDate || debt.dueDate || debt.monthlyPaymentMinor || debt.note ? (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px',
            fontSize: '12px',
            color: 'var(--text-muted)',
          }}
        >
          {debt.monthlyPaymentMinor !== null ? (
            <span className="tabular-nums">
              {t('debts.monthlyPayment')}:{' '}
              {formatMoney(debt.monthlyPaymentMinor, debt.currency, locale)}
              {debt.installmentMonths ? ` (${debt.installmentMonths})` : ''}
            </span>
          ) : null}
          {debt.nextPaymentDate ? (
            <span className="tabular-nums">
              {t('debts.nextPaymentDate')}: {formatDate(debt.nextPaymentDate)}
            </span>
          ) : null}
          {debt.dueDate ? (
            <span className="tabular-nums">
              {t('debts.dueDate')}: {formatDate(debt.dueDate)}
            </span>
          ) : null}
          {debt.note ? <span>{debt.note}</span> : null}
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          paddingTop: '4px',
        }}
      >
        <button
          type="button"
          className="og-pill-control"
          onClick={onToggleHistory}
          aria-expanded={expanded}
        >
          <span>{t('debts.paymentHistory')}</span>
          <span className="tabular-nums">({payments.length})</span>
          {expanded ? (
            <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>

        {canAddPayment && !isSettled ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenPayment(debt)}
            icon={<Plus size={16} strokeWidth={1.75} />}
          >
            {t('debts.addPaymentAction')}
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
          {payments.length === 0 ? (
            <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              {t('debts.noPayments')}
            </span>
          ) : (
            payments.map((payment) => {
              const member = memberMap.get(payment.memberId);
              const crossCurrency = payment.currency !== debt.currency;
              return (
                <div
                  key={payment.id}
                  data-testid={`debt-payment-${payment.id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-inner)',
                    border: '1px solid var(--border-hairline)',
                    backgroundColor: 'var(--bg-panel)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                    <div
                      className="tabular-nums"
                      style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-heading)' }}
                    >
                      {formatMoney(payment.amountMinor, payment.currency, locale)}
                      {crossCurrency ? (
                        <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}>
                          {' '}
                          ({formatMoney(payment.appliedParentAmountMinor, debt.currency, locale)})
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      {formatDate(payment.paidOn)}
                      {member ? ` · ${member.displayName}` : ''}
                      {payment.note ? ` · ${payment.note}` : ''}
                    </div>
                  </div>

                  {canModifyPayment(payment) ? (
                    <button
                      type="button"
                      className="og-icon-btn"
                      onClick={() => onDeletePayment(payment)}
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
}

export function DebtsTab({
  db = localDb,
  sync = syncManager,
}: DebtsTabProps): React.ReactElement {
  const { user } = useSession();
  const { displayCurrency } = useDisplayCurrency();
  const { locale, t } = useI18n();
  const { showToast } = useToast();

  const [filter, setFilter] = useState<DebtFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Create/Edit Debt Modal state
  const [debtModalOpen, setDebtModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [kind, setKind] = useState<DebtKind>('i_owe');
  const [debtType, setDebtType] = useState<DebtType>('personal');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [debtTitle, setDebtTitle] = useState('');
  const [debtCurrency, setDebtCurrency] = useState<CurrencyCode>('UZS');
  const [totalAmountInput, setTotalAmountInput] = useState('');
  const [installmentMonthsInput, setInstallmentMonthsInput] = useState('');
  const [monthlyPaymentInput, setMonthlyPaymentInput] = useState('');
  const [nextPaymentDate, setNextPaymentDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [debtNote, setDebtNote] = useState('');
  const [debtFormError, setDebtFormError] = useState<string | null>(null);
  const [isSavingDebt, setIsSavingDebt] = useState(false);

  // Record Payment Modal state
  const [paymentDebtId, setPaymentDebtId] = useState<string | null>(null);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState<CurrencyCode>('UZS');
  const [paymentRateInput, setPaymentRateInput] = useState('');
  const [appliedParentInput, setAppliedParentInput] = useState('');
  const [hasEditedAppliedParent, setHasEditedAppliedParent] = useState(false);
  const [paidOn, setPaidOn] = useState(getTodayLocalIso);
  const [paymentNote, setPaymentNote] = useState('');
  const [recordInFeed, setRecordInFeed] = useState(true);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [isSavingPayment, setIsSavingPayment] = useState(false);

  const restricted = isRestrictedOwnMember(user);
  const canManage = user?.role === 'owner' || user?.role === 'admin';
  const canAddPayment = Boolean(user && !restricted);

  const liveData = useLiveQuery(
    async () => {
      if (restricted) {
        return {
          debts: [] as Debt[],
          payments: [] as DebtPayment[],
          categories: [] as Category[],
          members: [] as Member[],
          rates: [] as EffectiveRateRow[],
        };
      }
      const [debts, payments, categories, members, rates] = await Promise.all([
        db.debts.filter((d) => d.deletedAt === null).toArray(),
        db.debtPayments.filter((p) => p.deletedAt === null).toArray(),
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.members.toArray(),
        db.rates.toArray(),
      ]);
      return { debts, payments, categories, members, rates };
    },
    [db, restricted],
  );

  const debts = liveData?.debts ?? ([] as Debt[]);
  const payments = liveData?.payments ?? ([] as DebtPayment[]);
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

  const paymentDebt = useMemo(
    () => debts.find((d) => d.id === paymentDebtId) ?? null,
    [debts, paymentDebtId],
  );

  const paymentsByDebt = useMemo(() => {
    const map = new Map<string, DebtPayment[]>();
    for (const p of payments) {
      const list = map.get(p.debtId);
      if (list) list.push(p);
      else map.set(p.debtId, [p]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.paidOn !== b.paidOn) return b.paidOn.localeCompare(a.paidOn);
        return b.createdAt.localeCompare(a.createdAt);
      });
    }
    return map;
  }, [payments]);

  const summaryTotals = useMemo(() => {
    const activeDebts = debts.filter((d) => d.status === 'active');
    let targetCurrency: CurrencyCode = displayCurrency;
    const canUseDisplay = activeDebts.every(
      (d) =>
        Math.max(0, d.totalAmountMinor - d.paidAmountMinor) === 0 ||
        convertCurrencyMinor(
          Math.max(0, d.totalAmountMinor - d.paidAmountMinor),
          d.currency,
          displayCurrency,
          ratesMap,
        ) !== null,
    );
    if (!canUseDisplay) {
      targetCurrency = 'UZS';
    }

    let iOweMinor = 0;
    let owedToMeMinor = 0;
    for (const debt of activeDebts) {
      const remaining = Math.max(0, debt.totalAmountMinor - debt.paidAmountMinor);
      if (remaining === 0) continue;
      const directConverted = convertCurrencyMinor(
        remaining,
        debt.currency,
        targetCurrency,
        ratesMap,
      );
      if (directConverted !== null) {
        if (debt.kind === 'i_owe') iOweMinor += directConverted;
        else owedToMeMinor += directConverted;
        continue;
      }
      const fallbackRate = getPositiveRate(debt.currency, ratesMap);
      if (fallbackRate === null) continue;
      const converted = convertMinorToUzs(remaining, fallbackRate);
      if (debt.kind === 'i_owe') iOweMinor += converted;
      else owedToMeMinor += converted;
    }

    return { currency: targetCurrency, iOweMinor, owedToMeMinor };
  }, [debts, displayCurrency, ratesMap]);

  const filteredDebts = useMemo(() => {
    return debts.filter((d) => filter === 'all' || d.kind === filter);
  }, [debts, filter]);

  const activeDebts = useMemo(
    () =>
      filteredDebts
        .filter((d) => d.status === 'active')
        .sort((a, b) => {
          const aDate = a.nextPaymentDate ?? a.dueDate ?? '9999-12-31';
          const bDate = b.nextPaymentDate ?? b.dueDate ?? '9999-12-31';
          if (aDate !== bDate) return aDate.localeCompare(bDate);
          return b.createdAt.localeCompare(a.createdAt);
        }),
    [filteredDebts],
  );

  const settledDebts = useMemo(
    () =>
      filteredDebts
        .filter((d) => d.status === 'settled')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [filteredDebts],
  );

  // Payment modal derived cross-currency values
  const parsedPaymentAmountMinor = useMemo(
    () => parsePositiveMinorFromExpr(paymentAmountInput),
    [paymentAmountInput],
  );

  const isCrossCurrencyPayment =
    paymentDebt !== null && paymentCurrency !== paymentDebt.currency;

  const activePaymentRate = useMemo(
    () => getPositiveRate(paymentCurrency, ratesMap),
    [paymentCurrency, ratesMap],
  );
  const effectivePaymentRate = useMemo(
    () => activePaymentRate ?? parsePositiveRateInput(paymentRateInput),
    [activePaymentRate, paymentRateInput],
  );
  const needsManualPaymentRate =
    paymentDebt !== null && paymentCurrency !== 'UZS' && activePaymentRate === null;

  const autoAppliedParentMinor = useMemo(() => {
    if (!paymentDebt || parsedPaymentAmountMinor === null) return null;
    if (paymentCurrency === paymentDebt.currency) return parsedPaymentAmountMinor;
    const parentRate = getPositiveRate(paymentDebt.currency, ratesMap);
    if (effectivePaymentRate === null || parentRate === null) return null;
    return computeAppliedParentMinor(parsedPaymentAmountMinor, effectivePaymentRate, parentRate);
  }, [effectivePaymentRate, parsedPaymentAmountMinor, paymentCurrency, paymentDebt, ratesMap]);

  useEffect(() => {
    if (!paymentDebt || !isCrossCurrencyPayment || hasEditedAppliedParent) return;
    if (autoAppliedParentMinor !== null) {
      setAppliedParentInput(String(fromMinor(autoAppliedParentMinor)));
    } else {
      setAppliedParentInput('');
    }
  }, [autoAppliedParentMinor, hasEditedAppliedParent, isCrossCurrencyPayment, paymentDebt]);

  const openCreateDebtModal = () => {
    setEditingDebt(null);
    setKind('i_owe');
    setDebtType('personal');
    setCounterpartyName('');
    setDebtTitle('');
    setDebtCurrency('UZS');
    setTotalAmountInput('');
    setInstallmentMonthsInput('');
    setMonthlyPaymentInput('');
    setNextPaymentDate('');
    setDueDate('');
    setDebtNote('');
    setDebtFormError(null);
    setDebtModalOpen(true);
  };

  const openEditDebtModal = (debt: Debt) => {
    setEditingDebt(debt);
    setKind(debt.kind);
    setDebtType(debt.debtType);
    setCounterpartyName(debt.counterpartyName);
    setDebtTitle(debt.title);
    setDebtCurrency(debt.currency);
    setTotalAmountInput(String(fromMinor(debt.totalAmountMinor)));
    setInstallmentMonthsInput(
      debt.installmentMonths !== null ? String(debt.installmentMonths) : '',
    );
    setMonthlyPaymentInput(
      debt.monthlyPaymentMinor !== null ? String(fromMinor(debt.monthlyPaymentMinor)) : '',
    );
    setNextPaymentDate(debt.nextPaymentDate ?? '');
    setDueDate(debt.dueDate ?? '');
    setDebtNote(debt.note ?? '');
    setDebtFormError(null);
    setDebtModalOpen(true);
  };

  const openPaymentModal = (debt: Debt) => {
    setPaymentDebtId(debt.id);
    setPaymentAmountInput('');
    setPaymentCurrency(debt.currency);
    setPaymentRateInput('');
    setAppliedParentInput('');
    setHasEditedAppliedParent(false);
    setPaidOn(getTodayLocalIso());
    setPaymentNote('');
    setRecordInFeed(true);
    setPaymentError(null);
  };

  const handleSaveDebt = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !canManage || isSavingDebt) return;

    const trimmedCounterparty = counterpartyName.trim();
    const trimmedTitle = debtTitle.trim();
    const totalMinor = parsePositiveMinorFromExpr(totalAmountInput);

    if (!trimmedCounterparty || !trimmedTitle) {
      setDebtFormError(t('errors.requiredField'));
      return;
    }
    if (totalMinor === null) {
      setDebtFormError(t('errors.invalidAmount'));
      return;
    }

    let installmentMonths: number | null = null;
    if (installmentMonthsInput.trim().length > 0) {
      const parsedMonths = Number(installmentMonthsInput.trim());
      if (!Number.isSafeInteger(parsedMonths) || parsedMonths <= 0) {
        setDebtFormError(t('errors.validation'));
        return;
      }
      installmentMonths = parsedMonths;
    }

    let monthlyPaymentMinor: number | null = null;
    if (monthlyPaymentInput.trim().length > 0) {
      const parsedMonthly = parsePositiveMinorFromExpr(monthlyPaymentInput);
      if (parsedMonthly === null) {
        setDebtFormError(t('errors.invalidAmount'));
        return;
      }
      monthlyPaymentMinor = parsedMonthly;
    }

    const trimmedNext = nextPaymentDate.trim();
    const trimmedDue = dueDate.trim();
    if (
      (trimmedNext && !isValidIsoDate(trimmedNext)) ||
      (trimmedDue && !isValidIsoDate(trimmedDue))
    ) {
      setDebtFormError(t('errors.validation'));
      return;
    }

    const nowIso = new Date().toISOString();
    const paidAmountMinor = editingDebt?.paidAmountMinor ?? 0;
    const editingHasPayments =
      editingDebt !== null && (paymentsByDebt.get(editingDebt.id)?.length ?? 0) > 0;
    const record: Debt = {
      id: editingDebt?.id ?? crypto.randomUUID(),
      familyId: user.familyId,
      kind,
      debtType,
      counterpartyName: trimmedCounterparty,
      title: trimmedTitle,
      totalAmountMinor: totalMinor,
      currency: editingHasPayments ? editingDebt.currency : debtCurrency,
      paidAmountMinor,
      installmentMonths,
      monthlyPaymentMinor,
      dueDate: trimmedDue || null,
      nextPaymentDate: trimmedNext || null,
      status: paidAmountMinor >= totalMinor ? 'settled' : 'active',
      note: debtNote.trim() || null,
      createdAt: editingDebt?.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    setIsSavingDebt(true);
    setDebtFormError(null);
    try {
      await sync.writeLocalAndQueue({
        entityType: 'debt',
        entityId: record.id,
        action: 'upsert',
        payload: record,
        clientUpdatedAt: nowIso,
      });
      showToast({ message: t('debts.saved') });
      setDebtModalOpen(false);
      setEditingDebt(null);
    } catch {
      setDebtFormError(t('errors.generic'));
    } finally {
      setIsSavingDebt(false);
    }
  };

  const handleDeleteDebt = async (debt: Debt) => {
    if (!user || !canManage) return;
    const nowIso = new Date().toISOString();
    await sync.writeLocalAndQueue({
      entityType: 'debt',
      entityId: debt.id,
      action: 'delete',
      payload: { deletedAt: nowIso },
      clientUpdatedAt: nowIso,
    });
    showToast({
      message: t('debts.deleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        void sync.writeLocalAndQueue({
          entityType: 'debt',
          entityId: debt.id,
          action: 'upsert',
          payload: { ...debt, deletedAt: null, updatedAt: restoredAt },
          clientUpdatedAt: restoredAt,
        });
      },
    });
  };

  const handleSavePayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !paymentDebt || !canAddPayment || isSavingPayment) return;

    if (parsedPaymentAmountMinor === null) {
      setPaymentError(t('errors.invalidAmount'));
      return;
    }
    if (!isValidIsoDate(paidOn)) {
      setPaymentError(t('errors.validation'));
      return;
    }

    const appliedParentAmountMinor = isCrossCurrencyPayment
      ? parsePositiveMinorFromExpr(appliedParentInput)
      : parsedPaymentAmountMinor;

    if (appliedParentAmountMinor === null) {
      setPaymentError(t('errors.invalidAmount'));
      return;
    }

    const debtRemainingMinor = Math.max(
      0,
      paymentDebt.totalAmountMinor - paymentDebt.paidAmountMinor,
    );
    if (appliedParentAmountMinor > debtRemainingMinor) {
      setPaymentError(
        t('debts.overpaymentWarning', {
          remaining: formatMoney(debtRemainingMinor, paymentDebt.currency, locale),
        }),
      );
      return;
    }

    const txType = paymentDebt.kind === 'i_owe' ? 'expense' : 'income';
    const linkedCategoryId = recordInFeed
      ? resolveLinkedCategoryId(
          categories,
          txType,
          paymentDebt.kind === 'i_owe'
            ? ['cat_debt_payment', 'cat_debt_repayment', 'cat_other_expense']
            : ['cat_other_income'],
        )
      : null;

    if (recordInFeed && !linkedCategoryId) {
      setPaymentError(t('errors.notFound'));
      return;
    }

    if (effectivePaymentRate === null) {
      setPaymentError(t('tx.rateRequired', { currency: paymentCurrency }));
      return;
    }

    const nowIso = new Date().toISOString();
    const paymentId = crypto.randomUUID();
    const txId = recordInFeed ? crypto.randomUUID() : null;
    const rateToUzs = effectivePaymentRate;
    const trimmedNote = paymentNote.trim();

    const payment: DebtPayment = {
      id: paymentId,
      familyId: user.familyId,
      debtId: paymentDebt.id,
      memberId: user.memberId,
      amountMinor: parsedPaymentAmountMinor,
      currency: paymentCurrency,
      rateToUzs,
      appliedParentAmountMinor,
      paidOn,
      linkedTransactionId: txId,
      note: trimmedNote || null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const mutations: LocalMutation[] = [
      {
        entityType: 'debt_payment',
        entityId: payment.id,
        action: 'upsert',
        payload: payment,
        clientUpdatedAt: nowIso,
      },
    ];

    if (recordInFeed && txId && linkedCategoryId) {
      const linkedTx: Transaction = {
        id: txId,
        familyId: user.familyId,
        memberId: user.memberId,
        type: txType,
        amountMinor: parsedPaymentAmountMinor,
        currency: paymentCurrency,
        rateToUzs,
        uzsEquivalentMinor:
          paymentCurrency === 'UZS'
            ? parsedPaymentAmountMinor
            : convertMinorToUzs(parsedPaymentAmountMinor, rateToUzs),
        categoryId: linkedCategoryId,
        occurredOn: paidOn,
        note: trimmedNote || `${paymentDebt.counterpartyName} — ${paymentDebt.title}`,
        paymentMethod: null,
        sourceType: 'debt',
        sourceId: payment.id,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      };
      mutations.push({
        entityType: 'transaction',
        entityId: linkedTx.id,
        action: 'upsert',
        payload: linkedTx,
        clientUpdatedAt: nowIso,
      });
    }

    setIsSavingPayment(true);
    setPaymentError(null);
    try {
      await sync.writeBatchAndQueue(mutations);
      showToast({ message: t('debts.paymentSaved') });
      setPaymentDebtId(null);
    } catch {
      setPaymentError(t('errors.generic'));
    } finally {
      setIsSavingPayment(false);
    }
  };

  const handleDeletePayment = async (payment: DebtPayment) => {
    if (!canModifyChildRecord(user, payment.memberId)) return;
    const nowIso = new Date().toISOString();
    const mutations: LocalMutation[] = [
      {
        entityType: 'debt_payment',
        entityId: payment.id,
        action: 'delete',
        payload: { deletedAt: nowIso },
        clientUpdatedAt: nowIso,
      },
    ];

    let linkedTxToRestore: Transaction | null = null;
    if (payment.linkedTransactionId) {
      const linkedTx = await db.transactions.get(payment.linkedTransactionId);
      if (linkedTx && linkedTx.deletedAt === null) {
        linkedTxToRestore = linkedTx;
      }
      if (!linkedTx || linkedTx.deletedAt === null) {
        mutations.push({
          entityType: 'transaction',
          entityId: payment.linkedTransactionId,
          action: 'delete',
          payload: { deletedAt: nowIso },
          clientUpdatedAt: nowIso,
        });
      }
    }

    await sync.writeBatchAndQueue(mutations);
    showToast({
      message: t('debts.paymentDeleted'),
      actionLabel: t('tx.undo'),
      durationMs: 5000,
      onAction: () => {
        const restoredAt = new Date().toISOString();
        const restoreMutations: LocalMutation[] = [
          {
            entityType: 'debt_payment',
            entityId: payment.id,
            action: 'upsert',
            payload: { ...payment, deletedAt: null, updatedAt: restoredAt },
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
      {/* Header & Add Debt CTA */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h2 className="og-subheading">{t('debts.title')}</h2>
        {canManage ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={!liveData}
            onClick={openCreateDebtModal}
            icon={<Plus size={15} strokeWidth={1.75} />}
          >
            {t('debts.addDebt')}
          </Button>
        ) : null}
      </div>

      {/* Summary KPI Row */}
      <div className="og-debts-summary-grid">
        <Card variant="elevated" padding="sm" className="og-kpi-card">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {t('debts.iOwe')}
            </span>
            <span
              className="tabular-nums og-kpi-value"
              data-testid="debts-kpi-i-owe"
              style={{ color: 'var(--text-heading)' }}
            >
              {formatMoney(summaryTotals.iOweMinor, summaryTotals.currency, locale)}
            </span>
          </div>
        </Card>

        <Card variant="elevated" padding="sm" className="og-kpi-card">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {t('debts.owedToMe')}
            </span>
            <span
              className="tabular-nums og-kpi-value"
              data-testid="debts-kpi-owed-to-me"
              style={{ color: 'var(--sem-positive)' }}
            >
              {formatMoney(summaryTotals.owedToMeMinor, summaryTotals.currency, locale)}
            </span>
          </div>
        </Card>
      </div>

      {/* Sub-filter (uses role="group" instead of nested duplicate role="tablist") */}
      <div
        role="group"
        aria-label={t('app.filter')}
        style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap' }}
      >
        {(
          [
            { id: 'all', label: t('app.all') },
            { id: 'i_owe', label: t('debts.iOwe') },
            { id: 'owed_to_me', label: t('debts.owedToMe') },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            className="og-pill-control"
            aria-pressed={filter === opt.id}
            onClick={() => setFilter(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Debt Cards — shaped skeleton, filtered empty vs true empty */}
      {!liveData ? (
        <div className="og-two-col-grid" aria-hidden="true">
          {[0, 1].map((idx) => (
            <Card key={idx} variant="bordered" padding="md">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div className="og-skel-line" style={{ width: '56%', height: '16px' }} />
                <div className="og-skel-line" style={{ width: '100%', height: '8px', borderRadius: '99px' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <div className="og-skel-line" style={{ width: '34%' }} />
                  <div className="og-skel-line" style={{ width: '28%' }} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : filteredDebts.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={<Handshake size={20} strokeWidth={1.75} />}
            title={filter !== 'all' && debts.length > 0 ? t('feed.empty') : t('debts.noDebts')}
            description={
              filter !== 'all' && debts.length > 0
                ? undefined
                : t('debts.noDebtsDescription')
            }
            action={
              filter !== 'all' && debts.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                  {t('app.all')}
                </Button>
              ) : canManage ? (
                <Button
                  variant="secondary"
                  disabled={!liveData}
                  onClick={openCreateDebtModal}
                  icon={<Plus size={16} strokeWidth={1.75} />}
                >
                  {t('debts.addDebt')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {activeDebts.length > 0 ? (
            <div className="og-two-col-grid">
              {activeDebts.map((debt) => (
                <DebtCard
                  key={debt.id}
                  debt={debt}
                  payments={paymentsByDebt.get(debt.id) ?? []}
                  memberMap={memberMap}
                  canManage={canManage}
                  canAddPayment={canAddPayment}
                  canModifyPayment={(p) => canModifyChildRecord(user, p.memberId)}
                  expanded={Boolean(expandedIds[debt.id])}
                  onToggleHistory={() =>
                    setExpandedIds((prev) => ({ ...prev, [debt.id]: !prev[debt.id] }))
                  }
                  onOpenPayment={openPaymentModal}
                  onEdit={openEditDebtModal}
                  onDelete={(d) => void handleDeleteDebt(d)}
                  onDeletePayment={(p) => void handleDeletePayment(p)}
                />
              ))}
            </div>
          ) : null}

          {settledDebts.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <span className="og-section-kicker">{t('debts.settledSection')}</span>
              <div className="og-two-col-grid">
                {settledDebts.map((debt) => (
                  <DebtCard
                    key={debt.id}
                    debt={debt}
                    payments={paymentsByDebt.get(debt.id) ?? []}
                    memberMap={memberMap}
                    canManage={canManage}
                    canAddPayment={canAddPayment}
                    canModifyPayment={(p) => canModifyChildRecord(user, p.memberId)}
                    expanded={Boolean(expandedIds[debt.id])}
                    onToggleHistory={() =>
                      setExpandedIds((prev) => ({ ...prev, [debt.id]: !prev[debt.id] }))
                    }
                    onOpenPayment={openPaymentModal}
                    onEdit={openEditDebtModal}
                    onDelete={(d) => void handleDeleteDebt(d)}
                    onDeletePayment={(p) => void handleDeletePayment(p)}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Create / Edit Debt Modal */}
      <Modal
        open={debtModalOpen}
        onClose={() => setDebtModalOpen(false)}
        title={editingDebt ? t('debts.editDebt') : t('debts.addDebt')}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDebtModalOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-debt-form"
              variant="primary"
              loading={isSavingDebt}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-debt-form"
          onSubmit={(e) => void handleSaveDebt(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <Tabs
            tabs={[
              { id: 'i_owe', label: t('debts.iOwe') },
              { id: 'owed_to_me', label: t('debts.owedToMe') },
            ]}
            activeTab={kind}
            onChange={(next) => {
              const hasPayments =
                editingDebt !== null &&
                (paymentsByDebt.get(editingDebt.id)?.length ?? 0) > 0;
              if (!hasPayments) setKind(next as DebtKind);
            }}
            variant="pill"
            fullWidth
            ariaLabel={t('debts.kind')}
          />

          <Select
            label={t('debts.type')}
            value={debtType}
            onChange={(e) => setDebtType(e.target.value as DebtType)}
          >
            <option value="personal">{t('debts.personal')}</option>
            <option value="installment">{t('debts.installment')}</option>
            <option value="loan">{t('debts.loan')}</option>
          </Select>

          <Input
            label={t('debts.counterparty')}
            value={counterpartyName}
            onChange={(e) => {
              setCounterpartyName(e.target.value);
              if (debtFormError) setDebtFormError(null);
            }}
            maxLength={120}
            boxRadius
          />

          <Input
            label={t('debts.debtTitle')}
            value={debtTitle}
            onChange={(e) => {
              setDebtTitle(e.target.value);
              if (debtFormError) setDebtFormError(null);
            }}
            maxLength={160}
            boxRadius
          />

          <CurrencyPickerPills
            value={debtCurrency}
            onChange={setDebtCurrency}
            disabled={
              editingDebt !== null &&
              (paymentsByDebt.get(editingDebt.id)?.length ?? 0) > 0
            }
          />

          <Input
            label={t('debts.totalAmount')}
            value={totalAmountInput}
            onChange={(e) => {
              setTotalAmountInput(e.target.value);
              if (debtFormError) setDebtFormError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
          />

          {debtType !== 'personal' ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 132px), 1fr))',
                gap: '12px',
              }}
            >
              <Input
                label={`${t('debts.installmentMonths')} (${t('app.optional')})`}
                value={installmentMonthsInput}
                onChange={(e) => setInstallmentMonthsInput(e.target.value)}
                inputMode="numeric"
                tabular
                boxRadius
              />
              <Input
                label={`${t('debts.monthlyPayment')} (${t('app.optional')})`}
                value={monthlyPaymentInput}
                onChange={(e) => setMonthlyPaymentInput(e.target.value)}
                inputMode="decimal"
                tabular
                boxRadius
              />
            </div>
          ) : null}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 132px), 1fr))',
              gap: '12px',
            }}
          >
            <Input
              type="date"
              label={`${t('debts.nextPaymentDate')} (${t('app.optional')})`}
              value={nextPaymentDate}
              onChange={(e) => setNextPaymentDate(e.target.value)}
              tabular
              boxRadius
            />
            <Input
              type="date"
              label={`${t('debts.dueDate')} (${t('app.optional')})`}
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              tabular
              boxRadius
            />
          </div>

          <Input
            label={`${t('tx.note')} (${t('app.optional')})`}
            value={debtNote}
            onChange={(e) => setDebtNote(e.target.value)}
            maxLength={240}
            boxRadius
          />

          {debtFormError ? (
            <p className="og-field__error" role="alert">
              {debtFormError}
            </p>
          ) : null}
        </form>
      </Modal>

      {/* Record Debt Payment Modal */}
      <Modal
        open={paymentDebt !== null}
        onClose={() => setPaymentDebtId(null)}
        title={t('debts.recordPayment')}
        subtitle={
          paymentDebt
            ? `${paymentDebt.title} · ${t('debts.remainingAmount')}: ${formatMoney(
                Math.max(0, paymentDebt.totalAmountMinor - paymentDebt.paidAmountMinor),
                paymentDebt.currency,
                locale,
              )}`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPaymentDebtId(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              type="submit"
              form="og-debt-payment-form"
              variant="primary"
              loading={isSavingPayment}
            >
              {t('app.save')}
            </Button>
          </>
        }
      >
        <form
          id="og-debt-payment-form"
          onSubmit={(e) => void handleSavePayment(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <CurrencyPickerPills
            value={paymentCurrency}
            onChange={(nextCur) => {
              setPaymentCurrency(nextCur);
              setPaymentRateInput('');
              setHasEditedAppliedParent(false);
              if (paymentError) setPaymentError(null);
            }}
          />

          {needsManualPaymentRate ? (
            <Input
              label={t('tx.customRate', { currency: paymentCurrency })}
              value={paymentRateInput}
              onChange={(e) => {
                setPaymentRateInput(e.target.value);
                setHasEditedAppliedParent(false);
                if (paymentError) setPaymentError(null);
              }}
              hint={t('tx.rateRequired', { currency: paymentCurrency })}
              inputMode="decimal"
              tabular
              boxRadius
            />
          ) : null}

          <Input
            label={t('tx.amount')}
            value={paymentAmountInput}
            onChange={(e) => {
              setPaymentAmountInput(e.target.value);
              setHasEditedAppliedParent(false);
              if (paymentError) setPaymentError(null);
            }}
            inputMode="decimal"
            tabular
            boxRadius
            hint={
              parsedPaymentAmountMinor !== null
                ? `= ${formatMoney(parsedPaymentAmountMinor, paymentCurrency, locale)}`
                : undefined
            }
          />

          {isCrossCurrencyPayment && paymentDebt ? (
            <Input
              label={t('debts.appliedParentAmount', {
                currency: paymentDebt.currency,
              })}
              value={appliedParentInput}
              onChange={(e) => {
                setAppliedParentInput(e.target.value);
                setHasEditedAppliedParent(true);
                if (paymentError) setPaymentError(null);
              }}
              inputMode="decimal"
              tabular
              boxRadius
              hint={
                parsePositiveMinorFromExpr(appliedParentInput) !== null
                  ? `= ${formatMoney(
                      parsePositiveMinorFromExpr(appliedParentInput)!,
                      paymentDebt.currency,
                      locale,
                    )}`
                  : undefined
              }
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

          <Input
            label={`${t('tx.note')} (${t('app.optional')})`}
            value={paymentNote}
            onChange={(e) => setPaymentNote(e.target.value)}
            maxLength={240}
            boxRadius
          />

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '13px',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={recordInFeed}
              onChange={(e) => setRecordInFeed(e.target.checked)}
            />
            <span>{t('debts.linkedTxLabel')}</span>
          </label>

          {paymentError ? (
            <p className="og-field__error" role="alert">
              {paymentError}
            </p>
          ) : null}
        </form>
      </Modal>
    </div>
  );
}
