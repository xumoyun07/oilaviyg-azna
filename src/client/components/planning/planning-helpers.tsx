import React from 'react';
import { Lock } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  convertMinorToUzs,
  convertUzsMinorToCurrency,
  evaluateAmountExpression,
  isSafeMinorAmount,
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
import { Card, EmptyState } from '../ui';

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

/** Return positive rate-to-UZS for `currency`, or `null` when a foreign currency rate is missing. */
export function getPositiveRate(
  currency: CurrencyCode,
  ratesMap: Record<CurrencyCode, number>,
): number | null {
  if (currency === 'UZS') return 1;
  const rate = ratesMap[currency];
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Parse a positive finite rate entered manually by the user, or return `null`. */
export function parsePositiveRateInput(raw: string): number | null {
  const normalized = raw.replace(/\s+/g, '').replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Derive a deterministic RFC 4122 UUIDv4-formatted ID without requiring WebCrypto. */
export function deriveDeterministicUuid(seed: string): string {
  const hashLane = (initial: number, prime: number): number => {
    let h = initial >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, prime) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  };
  const hex =
    hashLane(0x811c9dc5, 0x01000193).toString(16).padStart(8, '0') +
    hashLane(0x9e3779b1, 0x85ebca6b).toString(16).padStart(8, '0') +
    hashLane(0x27d4eb2f, 0xc2b2ae35).toString(16).padStart(8, '0') +
    hashLane(0x165667b1, 0x27d4eb2f).toString(16).padStart(8, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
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
    return isSafeMinorAmount(minor) ? minor : null;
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
        visual="icon"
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
            <button
              key={cur}
              type="button"
              className="og-pill-control tabular-nums"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                if (!disabled) onChange(cur);
              }}
              style={{
                height: '36px',
                padding: '0 14px',
                ...(disabled
                  ? { opacity: active ? 0.75 : 0.45, cursor: 'not-allowed' }
                  : {}),
              }}
            >
              {cur}
            </button>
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

/** Accessible flat hairline progress bar with compositor-only scaleX fill and zero shadow. */
export function PlanningProgressBar({
  percent,
  label,
  color = 'var(--accent-editorial)',
}: ProgressBarProps): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div
      className="og-progress-track"
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="og-progress-fill"
        style={{
          backgroundColor: color,
          transform: `scaleX(${(clamped / 100).toFixed(4)})`,
        }}
      />
    </div>
  );
}
