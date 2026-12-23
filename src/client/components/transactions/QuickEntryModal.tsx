import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  convertMinorToUzs,
  evaluateAmountExpression,
  formatMoney,
  fromMinor,
  isSafeMinorAmount,
  toMinor,
} from '../../../shared/money';
import { isValidIsoDate } from '../planning/planning-helpers';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  PaymentMethod,
  Transaction,
  TransactionType,
} from '../../../shared/types';
import { useSession } from '../../context/SessionContext';
import { localDb, type OilaviyLocalDb } from '../../db/local-db';
import { useI18n } from '../../i18n/use-i18n';
import { syncManager, type SyncManager } from '../../sync/sync-manager';
import { Button, CategoryIcon, ChoiceGroup, Input, Modal, Tabs, useToast } from '../ui';

export interface QuickEntryModalProps {
  open: boolean;
  onClose: () => void;
  initialTransaction?: Transaction | null;
  db?: OilaviyLocalDb;
  sync?: SyncManager;
}

const UZS_PRESETS = [
  { label: '10 000', value: '10000' },
  { label: '50 000', value: '50000' },
  { label: '100 000', value: '100000' },
] as const;

const MATH_OPERATORS = ['+', '-', '*', '/'] as const;
type MathOperator = (typeof MATH_OPERATORS)[number];

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatRateNumber(rate: number): string {
  if (!Number.isFinite(rate)) return '0';
  const rounded = Math.round(rate * 100) / 100;
  const [whole, frac] = String(rounded).split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return frac ? `${grouped}.${frac}` : grouped;
}

function parseNumericInput(raw: string): number {
  const normalized = raw.replace(/\s+/g, '').replace(',', '.');
  if (!normalized) return Number.NaN;
  return Number(normalized);
}

interface EntryDraft {
  type: TransactionType;
  amountExpr: string;
  currency: CurrencyCode;
  customRateInput: string;
  hasEditedRate: boolean;
  categoryId: string;
  occurredOn: string;
  note: string;
  paymentMethod: PaymentMethod | null;
}

export function QuickEntryModal({
  open,
  onClose,
  initialTransaction = null,
  db = localDb,
  sync = syncManager,
}: QuickEntryModalProps): React.ReactElement | null {
  const { user } = useSession();
  const { locale, t, getCategoryLabel } = useI18n();
  const { showToast } = useToast();

  const [type, setType] = useState<TransactionType>('expense');
  const [amountExpr, setAmountExpr] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('UZS');
  const [showRateOverride, setShowRateOverride] = useState(false);
  const [customRateInput, setCustomRateInput] = useState('1');
  const [hasEditedRate, setHasEditedRate] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [occurredOn, setOccurredOn] = useState(getTodayLocalIso);
  const [note, setNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<'amount' | 'rate' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const draftRef = useRef<EntryDraft | null>(null);

  const liveData = useLiveQuery(
    async () => {
      const [categories, recentTransactions, rates] = await Promise.all([
        db.categories.filter((c) => c.deletedAt === null).toArray(),
        db.transactions.filter((tx) => tx.deletedAt === null).toArray(),
        db.rates.toArray(),
      ]);
      return { categories, recentTransactions, rates };
    },
    [db],
  );

  const categories = liveData?.categories ?? ([] as Category[]);
  const recentTransactions = liveData?.recentTransactions ?? ([] as Transaction[]);
  const rates = liveData?.rates ?? ([] as EffectiveRateRow[]);

  useEffect(() => {
    if (!open) return;
    if (initialTransaction) {
      setType(initialTransaction.type);
      setAmountExpr(String(fromMinor(initialTransaction.amountMinor)));
      setCurrency(initialTransaction.currency);
      setCustomRateInput(String(initialTransaction.rateToUzs));
      setHasEditedRate(false);
      setShowRateOverride(false);
      setCategoryId(initialTransaction.categoryId);
      setOccurredOn(initialTransaction.occurredOn);
      setNote(initialTransaction.note ?? '');
      setPaymentMethod(initialTransaction.paymentMethod);
      setErrorMessage(null);
    } else if (draftRef.current) {
      const draft = draftRef.current;
      draftRef.current = null;
      setType(draft.type);
      setAmountExpr(draft.amountExpr);
      setCurrency(draft.currency);
      setCustomRateInput(draft.customRateInput);
      setHasEditedRate(draft.hasEditedRate);
      setShowRateOverride(draft.hasEditedRate);
      setCategoryId(draft.categoryId);
      setOccurredOn(draft.occurredOn);
      setNote(draft.note);
      setPaymentMethod(draft.paymentMethod);
      setErrorMessage(null);
    } else {
      setType('expense');
      setAmountExpr('');
      setCurrency('UZS');
      setCustomRateInput('1');
      setHasEditedRate(false);
      setShowRateOverride(false);
      setCategoryId('');
      setOccurredOn(getTodayLocalIso());
      setNote('');
      setPaymentMethod(null);
      setErrorMessage(null);
    }
    setIsSubmitting(false);
  }, [open, initialTransaction]);

  // The reason is shown next to the field, and the field comes into view
  useEffect(() => {
    if (!errorMessage) return;
    const target =
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      formRef.current?.querySelector<HTMLElement>('[role="alert"]');
    target?.scrollIntoView?.({ block: 'center' });
    if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
  }, [errorMessage, errorField]);

  const ratesByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, EffectiveRateRow>();
    for (const row of rates) {
      map.set(row.currency, row);
    }
    return map;
  }, [rates]);

  const visibleCategories = useMemo(() => {
    const filtered = categories.filter(
      (cat) =>
        cat.type === type &&
        (!cat.isArchived || cat.id === initialTransaction?.categoryId),
    );

    const lastUsedByCategory = new Map<string, string>();
    for (const tx of recentTransactions) {
      if (tx.type !== type) continue;
      const key = `${tx.occurredOn}|${tx.createdAt}`;
      const existing = lastUsedByCategory.get(tx.categoryId);
      if (!existing || key > existing) {
        lastUsedByCategory.set(tx.categoryId, key);
      }
    }

    return [...filtered].sort((a, b) => {
      const aUsed = lastUsedByCategory.get(a.id);
      const bUsed = lastUsedByCategory.get(b.id);
      if (aUsed && bUsed && aUsed !== bUsed) {
        return bUsed.localeCompare(aUsed);
      }
      if (aUsed && !bUsed) return -1;
      if (!aUsed && bUsed) return 1;
      return a.sortOrder - b.sortOrder;
    });
  }, [categories, initialTransaction?.categoryId, recentTransactions, type]);

  useEffect(() => {
    if (!open) return;
    if (visibleCategories.length === 0) return;
    if (!visibleCategories.some((c) => c.id === categoryId)) {
      setCategoryId(visibleCategories[0]!.id);
    }
  }, [open, visibleCategories, categoryId]);

  const isEditing = Boolean(initialTransaction);
  const linkedParentAlive = useLiveQuery(
    async () => {
      if (!open || !initialTransaction || initialTransaction.sourceType === 'manual') {
        return true;
      }
      const { sourceType, sourceId } = initialTransaction;
      if (!sourceId) return true;
      if (sourceType === 'debt') {
        const payment = await db.debtPayments.get(sourceId);
        if (payment && payment.deletedAt !== null) return false;
        if (payment) {
          const debt = await db.debts.get(payment.debtId);
          if (debt && debt.deletedAt !== null) return false;
        }
        return true;
      }
      if (sourceType === 'goal') {
        const contrib = await db.goalContributions.get(sourceId);
        if (contrib && contrib.deletedAt !== null) return false;
        if (contrib) {
          const goal = await db.savingsGoals.get(contrib.goalId);
          if (goal && goal.deletedAt !== null) return false;
        }
        return true;
      }
      if (sourceType === 'recurring') {
        const instance = await db.recurringInstances.get(sourceId);
        if (instance && instance.deletedAt !== null) return false;
        if (instance) {
          const tpl = await db.recurringPayments.get(instance.recurringId);
          if (tpl && tpl.deletedAt !== null) return false;
        }
        return true;
      }
      return true;
    },
    [db, open, initialTransaction],
  );
  // Keep locked while checking or while parent record is still active; unlock orphaned linked txs
  const isLinkedEdit = Boolean(
    initialTransaction &&
      initialTransaction.sourceType !== 'manual' &&
      linkedParentAlive !== false,
  );

  const effectiveRate = useMemo(() => {
    if (currency === 'UZS') return 1;
    if (isLinkedEdit && initialTransaction) {
      return initialTransaction.rateToUzs;
    }
    if (hasEditedRate) {
      const parsed = parseNumericInput(customRateInput);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.NaN;
    }
    if (initialTransaction && currency === initialTransaction.currency) {
      return initialTransaction.rateToUzs > 0
        ? initialTransaction.rateToUzs
        : Number.NaN;
    }
    const activeRate = ratesByCurrency.get(currency)?.rateToUzs;
    return activeRate !== undefined && Number.isFinite(activeRate) && activeRate > 0
      ? activeRate
      : Number.NaN;
  }, [
    currency,
    customRateInput,
    hasEditedRate,
    initialTransaction,
    isLinkedEdit,
    ratesByCurrency,
  ]);

  useEffect(() => {
    if (!open || isLinkedEdit || currency === 'UZS' || hasEditedRate) return;
    if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) {
      setShowRateOverride(true);
      setCustomRateInput((prev) => (prev === '1' ? '' : prev));
    }
  }, [currency, effectiveRate, hasEditedRate, isLinkedEdit, open]);

  const evaluatedAmount = useMemo(
    () => evaluateAmountExpression(amountExpr),
    [amountExpr],
  );

  const hasExpressionOperator = useMemo(
    () => /[+\-*/()]/.test(amountExpr.trim()),
    [amountExpr],
  );

  const amountMinor = useMemo(() => {
    if (evaluatedAmount === null || !Number.isFinite(evaluatedAmount) || evaluatedAmount <= 0) {
      return null;
    }
    try {
      const minor = toMinor(evaluatedAmount);
      return isSafeMinorAmount(minor) ? minor : null;
    } catch {
      return null;
    }
  }, [evaluatedAmount]);

  const uzsEquivalentMinor = useMemo(() => {
    if (amountMinor === null) return null;
    if (currency === 'UZS') return amountMinor;
    if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) return null;
    const eq = convertMinorToUzs(amountMinor, effectiveRate);
    return Number.isSafeInteger(eq) && eq > 0 ? eq : null;
  }, [amountMinor, currency, effectiveRate]);

  const handleCurrencySelect = (nextCurrency: CurrencyCode) => {
    if (isLinkedEdit) return;
    setCurrency(nextCurrency);
    setHasEditedRate(false);
    if (errorMessage) setErrorMessage(null);
    if (nextCurrency === 'UZS') {
      setShowRateOverride(false);
      setCustomRateInput('1');
      return;
    }
    if (
      initialTransaction &&
      nextCurrency === initialTransaction.currency &&
      initialTransaction.rateToUzs > 0
    ) {
      setShowRateOverride(false);
      setCustomRateInput(String(initialTransaction.rateToUzs));
      return;
    }
    const nextRate = ratesByCurrency.get(nextCurrency)?.rateToUzs;
    if (nextRate !== undefined && Number.isFinite(nextRate) && nextRate > 0) {
      setShowRateOverride(false);
      setCustomRateInput(String(nextRate));
    } else {
      setCustomRateInput('');
      setShowRateOverride(true);
    }
  };

  const handleInsertOperator = (op: MathOperator) => {
    if (isLinkedEdit) return;
    const trimmed = amountExpr.trimEnd();
    if (!trimmed) return;
    if (/[+\-*/]\s*$/.test(trimmed)) {
      setAmountExpr(`${trimmed.slice(0, -1).trimEnd()} ${op} `);
    } else {
      setAmountExpr(`${trimmed} ${op} `);
    }
    if (errorMessage) setErrorMessage(null);
  };

  const handleAppendZeros = () => {
    if (isLinkedEdit) return;
    const trimmed = amountExpr.trimEnd();
    if (/\d$/.test(trimmed)) {
      setAmountExpr(`${trimmed}000`);
    } else if (!trimmed) {
      setAmountExpr('1000');
    }
  };

  const handlePresetChip = (presetValue: string) => {
    if (isLinkedEdit) return;
    if (/[+\-*/(]\s*$/.test(amountExpr)) {
      setAmountExpr(`${amountExpr.trimEnd()} ${presetValue}`);
    } else {
      setAmountExpr(presetValue);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || isSubmitting) return;
    setErrorField(null);
    setErrorMessage(null);

    if (!isValidIsoDate(occurredOn)) {
      setErrorMessage(t('errors.dateInvalid'));
      return;
    }

    const trimmedNote = note.trim();
    const nowIso = new Date().toISOString();
    let payload: Transaction;

    if (isLinkedEdit && initialTransaction) {
      payload = {
        ...initialTransaction,
        occurredOn,
        note: trimmedNote.length > 0 ? trimmedNote : null,
        paymentMethod,
        updatedAt: nowIso,
        deletedAt: null,
      };
    } else {
      if (amountMinor === null) {
        setErrorField('amount');
        setErrorMessage(t('errors.invalidAmount'));
        return;
      }

      if (currency !== 'UZS' && (!Number.isFinite(effectiveRate) || effectiveRate <= 0)) {
        setShowRateOverride(true);
        setErrorField('rate');
        setErrorMessage(t('tx.rateRequired', { currency }));
        return;
      }

      if (!categoryId) {
        setErrorMessage(t('errors.requiredField'));
        return;
      }

      const finalRate = currency === 'UZS' ? 1 : effectiveRate;
      const finalUzsMinor =
        currency === 'UZS'
          ? amountMinor
          : convertMinorToUzs(amountMinor, finalRate);
      if (!Number.isSafeInteger(finalUzsMinor) || finalUzsMinor <= 0) {
        setErrorField('amount');
        setErrorMessage(t('errors.amountTooLarge'));
        return;
      }

      payload = initialTransaction
        ? {
            ...initialTransaction,
            type,
            amountMinor,
            currency,
            rateToUzs: finalRate,
            uzsEquivalentMinor: finalUzsMinor,
            categoryId,
            occurredOn,
            note: trimmedNote.length > 0 ? trimmedNote : null,
            paymentMethod,
            updatedAt: nowIso,
            deletedAt: null,
          }
        : {
            id: crypto.randomUUID(),
            familyId: user.familyId,
            memberId: user.memberId,
            type,
            amountMinor,
            currency,
            rateToUzs: finalRate,
            uzsEquivalentMinor: finalUzsMinor,
            categoryId,
            occurredOn,
            note: trimmedNote.length > 0 ? trimmedNote : null,
            paymentMethod,
            sourceType: 'manual',
            sourceId: null,
            createdAt: nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          };
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await sync.writeLocalAndQueue({
        entityType: 'transaction',
        entityId: payload.id,
        action: 'upsert',
        payload,
      });

      onClose();

      if (!initialTransaction) {
        showToast({
          message: t('tx.saved'),
          actionLabel: t('tx.undo'),
          durationMs: 5000,
          onAction: () => {
            void sync.writeLocalAndQueue({
              entityType: 'transaction',
              entityId: payload.id,
              action: 'delete',
              payload: { deletedAt: new Date().toISOString() },
            });
          },
        });
      } else {
        showToast({
          message: t('tx.updated'),
          durationMs: 3000,
        });
      }
    } catch {
      setErrorMessage(t('errors.generic'));
      setIsSubmitting(false);
    }
  };

  /** Closed past the form (backdrop, Escape, swipe, cross): what was typed waits for the next opening. */
  const handleDismiss = () => {
    if (!initialTransaction && (amountExpr.trim() || note.trim())) {
      draftRef.current = {
        type,
        amountExpr,
        currency,
        customRateInput,
        hasEditedRate,
        categoryId,
        occurredOn,
        note,
        paymentMethod,
      };
      showToast({ message: t('tx.draftKept'), durationMs: 5000 });
    }
    onClose();
  };

  const linkedSourceLabel = initialTransaction
    ? initialTransaction.sourceType === 'goal'
      ? t('tx.sourceGoal')
      : initialTransaction.sourceType === 'debt'
        ? t('tx.sourceDebt')
        : t('tx.sourceRecurring')
    : '';

  return (
    <Modal
      open={open}
      onClose={handleDismiss}
      title={isEditing ? t('tx.editTransaction') : t('tx.quickEntry')}
      size="lg"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            type="submit"
            form="og-quick-entry-form"
            variant="primary"
            loading={isSubmitting}
          >
            {t('app.save')}
          </Button>
        </>
      }
    >
      <form
        id="og-quick-entry-form"
        ref={formRef}
        onSubmit={(e) => void handleSubmit(e)}
        style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
      >
        {isLinkedEdit ? (
          <div
            role="note"
            data-testid="linked-tx-edit-hint"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
              padding: '10px 12px',
              borderRadius: 'var(--radius-input-box)',
              backgroundColor: 'var(--bg-panel)',
              border: '1px solid var(--border-hairline)',
              fontSize: 'var(--fs-small)',
              lineHeight: 1.45,
              color: 'var(--text-secondary)',
            }}
          >
            <Info
              size={16}
              strokeWidth={1.75}
              aria-hidden="true"
              style={{ flexShrink: 0, marginTop: '2px', color: 'var(--text-secondary)' }}
            />
            <span>{t('tx.linkedEditHint', { source: linkedSourceLabel })}</span>
          </div>
        ) : null}

        <Tabs
          tabs={[
            { id: 'expense', label: t('tx.expense') },
            { id: 'income', label: t('tx.income') },
          ]}
          activeTab={type}
          onChange={(nextId) => {
            if (!isLinkedEdit) setType(nextId as TransactionType);
          }}
          variant="pill"
          fullWidth
          disabled={isLinkedEdit}
          ariaLabel={t('feed.filterByType')}
        />

        <div className="og-quick-entry-grid">
          {/* Primary Block: Amount, Chips, Currency & Foreign Rate (top on mobile, top-left on desktop) */}
          <div className="og-qe-amount">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <Input
                label={t('tx.amount')}
                value={amountExpr}
                onChange={(e) => {
                  if (isLinkedEdit) return;
                  setAmountExpr(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder={t('tx.expressionHint')}
                inputMode="decimal"
                error={errorField === 'amount' ? (errorMessage ?? undefined) : undefined}
                enterKeyHint="done"
                disabled={isLinkedEdit}
                tabular
                autoFocus={!isLinkedEdit}
                labelTrailing={
                  hasExpressionOperator && amountMinor !== null ? (
                    <span
                      className="tabular-nums"
                      style={{
                        fontSize: 'var(--fs-small)',
                        fontWeight: 500,
                        color: 'var(--text-heading)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      = {formatMoney(amountMinor, currency, locale)}
                    </span>
                  ) : undefined
                }
              />

              {!isLinkedEdit ? (
                <div className="og-chip-scroll">
                  {currency === 'UZS' ? (
                    <>
                      <button
                        type="button"
                        className="og-pill-control tabular-nums"
                        onClick={handleAppendZeros}
                      >
                        +000
                      </button>
                      {UZS_PRESETS.map((preset) => (
                        <button
                          key={preset.value}
                          type="button"
                          className="og-pill-control tabular-nums"
                          onClick={() => handlePresetChip(preset.value)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </>
                  ) : null}

                  {MATH_OPERATORS.map((op) => (
                    <button
                      key={op}
                      type="button"
                      aria-label={op}
                      className="og-pill-control og-math-chip tabular-nums"
                      onClick={() => handleInsertOperator(op)}
                    >
                      {op}
                    </button>
                  ))}
                </div>
              ) : null}

              <ChoiceGroup<CurrencyCode>
                ariaLabel={t('tx.currency')}
                value={currency}
                options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
                onChange={handleCurrencySelect}
                disabled={isLinkedEdit}
              />
            </div>

            {/* Foreign currency rate & UZS equivalent */}
            {currency !== 'UZS' ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  padding: '12px',
                  borderRadius: 'var(--radius-input-box)',
                  backgroundColor: 'var(--bg-panel)',
                  border: '1px solid var(--border-hairline)',
                }}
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
                  <span
                    className="tabular-nums"
                    style={{ fontSize: 'var(--fs-small)', color: 'var(--text-secondary)' }}
                  >
                    {t('tx.rateLabel', {
                      currency,
                      rate: Number.isFinite(effectiveRate)
                        ? formatRateNumber(effectiveRate)
                        : '--',
                    })}
                  </span>

                  {!isLinkedEdit ? (
                    <button
                      type="button"
                      className="og-inline-link"
                      onClick={() => {
                        if (!showRateOverride && !hasEditedRate) {
                          setCustomRateInput(
                            Number.isFinite(effectiveRate) && effectiveRate > 0
                              ? String(effectiveRate)
                              : '',
                          );
                        }
                        setShowRateOverride((prev) => !prev);
                      }}
                    >
                      <span>{t('tx.changeRate')}</span>
                      {showRateOverride ? (
                        <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  ) : null}
                </div>

                {showRateOverride && !isLinkedEdit ? (
                  <Input
                    label={t('tx.customRate', { currency })}
                    value={customRateInput}
                    onChange={(e) => {
                      setCustomRateInput(e.target.value);
                      setHasEditedRate(true);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    error={errorField === 'rate' ? (errorMessage ?? undefined) : undefined}
                    hint={
                      !Number.isFinite(effectiveRate) || effectiveRate <= 0
                        ? t('tx.rateRequired', { currency })
                        : undefined
                    }
                    inputMode="decimal"
                    tabular
                    boxRadius
                  />
                ) : null}

                {uzsEquivalentMinor !== null ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 'var(--fs-small)',
                    }}
                  >
                    <span style={{ color: 'var(--text-muted)' }}>
                      {t('tx.uzsEquivalent')}
                    </span>
                    <span
                      className="tabular-nums"
                      style={{ fontWeight: 500, color: 'var(--text-heading)' }}
                    >
                      {formatMoney(uzsEquivalentMinor, 'UZS', locale)}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 1-Tap Category Grid (immediately reachable after Amount on phones, right column on desktop) */}
          <div className="og-qe-categories">
            <span className="og-field__label">{t('tx.category')}</span>
            <div
              role="group"
              aria-label={t('tx.category')}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 132px), 1fr))',
                gap: '8px',
              }}
            >
              {visibleCategories.map((cat) => {
                const selected = cat.id === categoryId;
                const label = getCategoryLabel(cat);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={isLinkedEdit}
                    className="og-category-tile"
                    title={label}
                    onClick={() => {
                      if (isLinkedEdit) return;
                      setCategoryId(cat.id);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-input-box)',
                      border: selected
                        ? '1px solid var(--border-strong)'
                        : '1px solid var(--border-hairline)',
                      backgroundColor: selected
                        ? 'var(--pill-active-bg)'
                        : 'var(--bg-page)',
                      color: selected ? 'var(--pill-active-text)' : 'var(--text-secondary)',
                      fontSize: 'var(--fs-small)',
                      fontWeight: 500,
                      textAlign: 'left',
                      opacity: isLinkedEdit ? (selected ? 0.85 : 0.45) : 1,
                      cursor: isLinkedEdit ? 'not-allowed' : undefined,
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '26px',
                        height: '26px',
                        borderRadius: '9999px',
                        backgroundColor: 'var(--bg-panel)',
                        color: selected
                          ? 'var(--text-heading)'
                          : 'var(--text-secondary)',
                        flexShrink: 0,
                      }}
                    >
                      <CategoryIcon name={cat.icon} size={15} />
                    </span>
                    <span
                      style={{ minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.25 }}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Secondary Meta Block: Date, Payment Method & Note (bottom on mobile, bottom-left on desktop) */}
          <div className="og-qe-meta">
            <div className="og-date-payment-row">
              <Input
                type="date"
                label={t('tx.date')}
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                boxRadius
                tabular
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
                <span className="og-field__label">{t('tx.paymentMethod')}</span>
                <div
                  role="group"
                  aria-label={t('tx.paymentMethod')}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto minmax(0, 1fr) minmax(0, 1fr)',
                    gap: '8px',
                    alignItems: 'center',
                  }}
                >
                  {(
                    [
                      { value: null, label: t('tx.paymentUnknown'), ariaLabel: t('tx.paymentUnknown') },
                      { value: 'cash', label: t('tx.cash'), ariaLabel: t('tx.cash') },
                      { value: 'card', label: t('tx.card'), ariaLabel: t('tx.card') },
                    ] as const
                  ).map((opt) => {
                    const selected = paymentMethod === opt.value;
                    return (
                      <button
                        key={opt.ariaLabel}
                        type="button"
                        aria-label={opt.ariaLabel}
                        aria-pressed={selected}
                        onClick={() => setPaymentMethod(opt.value)}
                        className="og-pill-control"
                        style={{
                          justifyContent: 'center',
                          padding: '0 8px',
                          minWidth: 0,
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <Input
              type="text"
              label={`${t('tx.note')} (${t('app.optional')})`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('errors.noteExample')}
              enterKeyHint="done"
              boxRadius
              maxLength={240}
            />
          </div>
        </div>

        {errorMessage && errorField === null ? (
          <p className="og-field__error" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
