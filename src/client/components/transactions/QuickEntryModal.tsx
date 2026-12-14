import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  convertMinorToUzs,
  evaluateAmountExpression,
  formatMoney,
  fromMinor,
  toMinor,
} from '../../../shared/money';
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
import { Button, CategoryIcon, Input, Modal, Tabs, useToast } from '../ui';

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
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const effectiveRate = useMemo(() => {
    if (currency === 'UZS') return 1;
    if (hasEditedRate) {
      return parseNumericInput(customRateInput);
    }
    if (initialTransaction && currency === initialTransaction.currency) {
      return initialTransaction.rateToUzs;
    }
    return ratesByCurrency.get(currency)?.rateToUzs ?? 1;
  }, [currency, customRateInput, hasEditedRate, initialTransaction, ratesByCurrency]);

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
      return minor > 0 ? minor : null;
    } catch {
      return null;
    }
  }, [evaluatedAmount]);

  const uzsEquivalentMinor = useMemo(() => {
    if (amountMinor === null) return null;
    if (currency === 'UZS') return amountMinor;
    if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) return null;
    return convertMinorToUzs(amountMinor, effectiveRate);
  }, [amountMinor, currency, effectiveRate]);

  const handleCurrencySelect = (nextCurrency: CurrencyCode) => {
    setCurrency(nextCurrency);
    setHasEditedRate(false);
    if (nextCurrency === 'UZS') {
      setShowRateOverride(false);
      setCustomRateInput('1');
      return;
    }
    if (initialTransaction && nextCurrency === initialTransaction.currency) {
      setCustomRateInput(String(initialTransaction.rateToUzs));
      return;
    }
    const nextRate = ratesByCurrency.get(nextCurrency)?.rateToUzs ?? 1;
    setCustomRateInput(String(nextRate));
  };

  const handleAppendZeros = () => {
    const trimmed = amountExpr.trimEnd();
    if (/\d$/.test(trimmed)) {
      setAmountExpr(`${trimmed}000`);
    } else if (!trimmed) {
      setAmountExpr('1000');
    }
  };

  const handlePresetChip = (presetValue: string) => {
    if (/[+\-*/(]\s*$/.test(amountExpr)) {
      setAmountExpr(`${amountExpr.trimEnd()} ${presetValue}`);
    } else {
      setAmountExpr(presetValue);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || isSubmitting) return;

    if (amountMinor === null) {
      setErrorMessage(t('errors.invalidAmount'));
      return;
    }

    if (currency !== 'UZS' && (!Number.isFinite(effectiveRate) || effectiveRate <= 0)) {
      setErrorMessage(t('errors.validation'));
      return;
    }

    if (!categoryId) {
      setErrorMessage(t('errors.requiredField'));
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn)) {
      setErrorMessage(t('errors.validation'));
      return;
    }

    const finalRate = currency === 'UZS' ? 1 : effectiveRate;
    const finalUzsMinor =
      currency === 'UZS'
        ? amountMinor
        : convertMinorToUzs(amountMinor, finalRate);
    const trimmedNote = note.trim();
    const nowIso = new Date().toISOString();

    const payload: Transaction = initialTransaction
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

  const isEditing = Boolean(initialTransaction);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? t('tx.editTransaction') : t('tx.quickEntry')}
      size="md"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
      >
        <Tabs
          tabs={[
            { id: 'expense', label: t('tx.expense') },
            { id: 'income', label: t('tx.income') },
          ]}
          activeTab={type}
          onChange={(nextId) => setType(nextId as TransactionType)}
          variant="pill"
          fullWidth
          ariaLabel={t('feed.filterByType')}
        />

        {/* Amount + Quick UZS Chips + Currency Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <Input
            label={t('tx.amount')}
            value={amountExpr}
            onChange={(e) => {
              setAmountExpr(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            placeholder={t('tx.expressionHint')}
            inputMode="decimal"
            tabular
            autoFocus
            rightSlot={
              hasExpressionOperator && amountMinor !== null ? (
                <span
                  className="tabular-nums"
                  style={{
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--accent-editorial)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  = {formatMoney(amountMinor, currency, locale)}
                </span>
              ) : undefined
            }
          />

          {currency === 'UZS' ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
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
            </div>
          ) : null}

          <div
            role="group"
            aria-label={t('tx.currency')}
            style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}
          >
            {SUPPORTED_CURRENCIES.map((code) => {
              const selected = currency === code;
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleCurrencySelect(code)}
                  className="og-pill-control tabular-nums"
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--cta-bg)',
                          color: 'var(--cta-text)',
                          borderColor: 'var(--cta-bg)',
                        }
                      : undefined
                  }
                >
                  {code}
                </button>
              );
            })}
          </div>
        </div>

        {/* Foreign currency rate & UZS equivalent */}
        {currency !== 'UZS' ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              padding: '12px 14px',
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
                style={{ fontSize: '13px', color: 'var(--text-secondary)' }}
              >
                {t('tx.rateLabel', {
                  currency,
                  rate: Number.isFinite(effectiveRate)
                    ? formatRateNumber(effectiveRate)
                    : '—',
                })}
              </span>

              <button
                type="button"
                onClick={() => {
                  if (!showRateOverride && !hasEditedRate) {
                    setCustomRateInput(
                      Number.isFinite(effectiveRate) ? String(effectiveRate) : '1',
                    );
                  }
                  setShowRateOverride((prev) => !prev);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--accent-editorial)',
                }}
              >
                <span>{t('tx.changeRate')}</span>
                {showRateOverride ? (
                  <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </div>

            {showRateOverride ? (
              <Input
                label={t('tx.customRate', { currency })}
                value={customRateInput}
                onChange={(e) => {
                  setCustomRateInput(e.target.value);
                  setHasEditedRate(true);
                  if (errorMessage) setErrorMessage(null);
                }}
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
                  fontSize: '13px',
                }}
              >
                <span style={{ color: 'var(--text-muted)' }}>
                  {t('tx.uzsEquivalent')}
                </span>
                <span
                  className="tabular-nums"
                  style={{ fontWeight: 600, color: 'var(--text-heading)' }}
                >
                  {formatMoney(uzsEquivalentMinor, 'UZS', locale)}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 1-tap Category Grid */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <span className="og-field__label">{t('tx.category')}</span>
          <div
            role="group"
            aria-label={t('tx.category')}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))',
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
                  onClick={() => {
                    setCategoryId(cat.id);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '9px 10px',
                    borderRadius: 'var(--radius-input-box)',
                    border: selected
                      ? '1px solid var(--cta-bg)'
                      : '1px solid var(--border-hairline)',
                    backgroundColor: selected
                      ? 'var(--accent-subtle-bg)'
                      : 'var(--bg-page)',
                    color: selected ? 'var(--text-heading)' : 'var(--text-secondary)',
                    fontSize: '13px',
                    fontWeight: selected ? 600 : 500,
                    textAlign: 'left',
                    transition: 'border-color 140ms ease, background-color 140ms ease',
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
                        ? 'var(--accent-editorial)'
                        : 'var(--text-secondary)',
                      flexShrink: 0,
                    }}
                  >
                    <CategoryIcon name={cat.icon} size={15} />
                  </span>
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Date & Payment method row */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '12px',
            alignItems: 'end',
          }}
        >
          <Input
            type="date"
            label={t('tx.date')}
            value={occurredOn}
            onChange={(e) => setOccurredOn(e.target.value)}
            boxRadius
            tabular
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span className="og-field__label">{t('tx.paymentMethod')}</span>
            <div
              role="group"
              aria-label={t('tx.paymentMethod')}
              style={{ display: 'flex', gap: '6px', height: '44px', alignItems: 'center' }}
            >
              {(
                [
                  { value: null, label: '—', ariaLabel: t('app.none') },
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
                      flex: 1,
                      justifyContent: 'center',
                      height: '38px',
                      ...(selected
                        ? {
                            backgroundColor: 'var(--cta-bg)',
                            color: 'var(--cta-text)',
                            borderColor: 'var(--cta-bg)',
                          }
                        : {}),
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
          placeholder={t('tx.note')}
          boxRadius
          maxLength={240}
        />

        {errorMessage ? (
          <p className="og-field__error" role="alert">
            {errorMessage}
          </p>
        ) : null}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '10px',
            marginTop: '4px',
          }}
        >
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={isSubmitting}>
            {t('app.save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
