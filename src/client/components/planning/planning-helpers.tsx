import React from 'react';
import { Lock } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  convertMinorToUzs,
  convertUzsMinorToCurrency,
  evaluateAmountExpression,
  toMinor,
} from '../../../shared/money';
import type {
  Category,
  CurrencyCode,
  EffectiveRateRow,
  SessionUser,
  TransactionType,
} from '../../../shared/types';
import { useI18n } from '../../i18n/use-i18n';
import { Button, Card, EmptyState } from '../ui';

/** Return today's local calendar date in `YYYY-MM-DD` format. */
export function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return the current local `YYYY-MM` month key. */
export function getCurrentMonthKey(): string {
  return getTodayLocalIso().slice(0, 7);
}

/** Shift a `YYYY-MM` month key by `deltaMonths` calendar months. */
export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const date = new Date(year, month - 1 + deltaMonths, 1);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/** Return true when `value` is a valid `YYYY-MM-DD` calendar date string. */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Build a currency -> UZS rate lookup map from Dexie rate rows. */
export function buildRatesMap(
  rates: readonly EffectiveRateRow[],
): Record<CurrencyCode, number> {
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
}

/** Return positive rate-to-UZS for `currency`, falling back to 1 when missing. */
export function getPositiveRate(
  currency: CurrencyCode,
  ratesMap: Record<CurrencyCode, number>,
): number {
  if (currency === 'UZS') return 1;
  const rate = ratesMap[currency];
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/** Convert an amount in `fromCurrency` minor units into `targetCurrency` minor units, or null if rate missing. */
export function convertCurrencyMinor(
  amountMinor: number,
  fromCurrency: CurrencyCode,
  targetCurrency: CurrencyCode,
  ratesMap: Record<CurrencyCode, number>,
): number | null {
  if (fromCurrency === targetCurrency) return amountMinor;
  const fromRate = fromCurrency === 'UZS' ? 1 : ratesMap[fromCurrency];
  if (!Number.isFinite(fromRate) || fromRate <= 0) return null;
  const uzsMinor =
    fromCurrency === 'UZS' ? amountMinor : convertMinorToUzs(amountMinor, fromRate);
  if (targetCurrency === 'UZS') return uzsMinor;
  const targetRate = ratesMap[targetCurrency];
  if (!Number.isFinite(targetRate) || targetRate <= 0) return null;
  return convertUzsMinorToCurrency(uzsMinor, targetRate);
}

/** Parse a positive minor-unit integer from a user expression string. */
export function parsePositiveMinorFromExpr(expr: string): number | null {
  const major = evaluateAmountExpression(expr);
  if (major === null || !Number.isFinite(major) || major <= 0) return null;
  try {
    const minor = toMinor(major);
    return minor > 0 ? minor : null;
  } catch {
    return null;
  }
}

/** Return true for non-admin members restricted to viewing only their own records. */
export function isRestrictedOwnMember(user: SessionUser | null): boolean {
  return user?.role === 'member' && user?.viewScope === 'own';
}

/** Return true if user can edit/delete a child entry (`debt_payment`, `goal_contribution`, `recurring_instance`). */
export function canModifyChildRecord(
  user: SessionUser | null,
  ownerMemberId: string | null,
): boolean {
  if (!user) return false;
  if (user.role === 'owner' || user.role === 'admin') return true;
  return user.viewScope === 'family' && ownerMemberId === user.memberId;
}

/** Resolve the preferred active category matching `preferredKeys`, falling back to the first active category of `type`. */
export function resolveLinkedCategoryId(
  categories: readonly Category[],
  type: TransactionType,
  preferredKeys: readonly string[],
): string | null {
  const active = categories
    .filter((c) => c.deletedAt === null && c.type === type && !c.isArchived)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  for (const key of preferredKeys) {
    const match = active.find((c) => c.i18nKey === key);
    if (match) return match.id;
  }
  return active[0]?.id ?? null;
}

/** Calm restricted view shown when a non-admin member has `viewScope === 'own'`. */
export function RestrictedPlanningEmptyState(): React.ReactElement {
  const { t } = useI18n();
  return (
    <Card padding="lg">
      <EmptyState
        icon={<Lock size={20} strokeWidth={1.75} />}
        title={t('planning.restrictedTitle')}
        description={t('planning.restrictedDescription')}
      />
    </Card>
  );
}

export interface CurrencyPickerPillsProps {
  value: CurrencyCode;
  onChange: (currency: CurrencyCode) => void;
  label?: string;
  disabled?: boolean;
}

/** Compact 4-currency segmented button row used across planning modals. */
export function CurrencyPickerPills({
  value,
  onChange,
  label,
  disabled = false,
}: CurrencyPickerPillsProps): React.ReactElement {
  const { t } = useI18n();
  return (
    <div className="og-field og-field--full">
      <span className="og-field__label">{label ?? t('tx.currency')}</span>
      <div
        role="group"
        aria-label={label ?? t('tx.currency')}
        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
      >
        {SUPPORTED_CURRENCIES.map((cur) => {
          const active = value === cur;
          return (
            <Button
              key={cur}
              type="button"
              size="sm"
              variant={active ? 'primary' : 'secondary'}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                if (!disabled) onChange(cur);
              }}
            >
              {cur}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

export interface ProgressBarProps {
  percent: number;
  label: string;
  color?: string;
}

/** Accessible flat hairline progress bar with zero shadow. */
export function PlanningProgressBar({
  percent,
  label,
  color = 'var(--accent-editorial)',
}: ProgressBarProps): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div
      style={{
        height: '8px',
        borderRadius: '9999px',
        backgroundColor: 'var(--border-hairline)',
        overflow: 'hidden',
      }}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        style={{
          height: '100%',
          width: `${clamped}%`,
          borderRadius: '9999px',
          backgroundColor: color,
          transition: 'width 180ms ease',
        }}
      />
    </div>
  );
}
