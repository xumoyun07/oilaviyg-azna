import { convertUzsMinorToCurrency } from '../../../shared/money';
import type { CurrencyCode, Locale } from '../../../shared/types';
import type { BadgeTone } from '../ui';

export interface ResolvedDisplayCurrency {
  currency: CurrencyCode;
  rateToUzs: number;
}

/**
 * Resolve requested display currency against family rates, safely falling back
 * to UZS if a foreign currency rate is unavailable or non-positive.
 */
export function resolveDisplayCurrencyState(
  requestedCurrency: CurrencyCode,
  ratesMap: Record<CurrencyCode, number>,
): ResolvedDisplayCurrency {
  if (requestedCurrency === 'UZS') {
    return { currency: 'UZS', rateToUzs: 1 };
  }
  const rate = ratesMap[requestedCurrency];
  if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
    return { currency: requestedCurrency, rateToUzs: rate };
  }
  return { currency: 'UZS', rateToUzs: 1 };
}

/**
 * Convert an amount in UZS minor units into minor units of `currency`.
 */
export function convertUzsMinorForDisplay(
  uzsMinor: number,
  currency: CurrencyCode,
  rateToUzs: number,
): number {
  if (!Number.isFinite(uzsMinor)) return 0;
  if (currency === 'UZS' || !Number.isFinite(rateToUzs) || rateToUzs <= 0) {
    return Math.round(uzsMinor);
  }
  return convertUzsMinorToCurrency(uzsMinor, rateToUzs);
}

function formatShortDecimal(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100) return String(Math.round(value));
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Format compact Y-axis ticks for SVG charts (e.g., "12.5M", "$1.2K", "500K").
 */
export function formatCompactAxisAmount(
  amountMinor: number,
  currency: CurrencyCode,
  _locale: Locale,
): string {
  const major = amountMinor / 100;
  const abs = Math.abs(major);
  const sign = major < 0 ? '-' : '';
  const prefix = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '';
  const suffix = currency === 'RUB' ? ' ₽' : '';

  if (abs >= 1_000_000_000) {
    return `${sign}${prefix}${formatShortDecimal(abs / 1_000_000_000)}B${suffix}`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${prefix}${formatShortDecimal(abs / 1_000_000)}M${suffix}`;
  }
  if (abs >= 1_000) {
    return `${sign}${prefix}${formatShortDecimal(abs / 1_000)}K${suffix}`;
  }
  if (currency === 'UZS') {
    return `${sign}${Math.round(abs)}`;
  }
  const integerOrOneDec = abs > 0 && abs < 10 ? abs.toFixed(1) : String(Math.round(abs));
  return `${sign}${prefix}${integerOrOneDec}${suffix}`;
}

/**
 * Format Month-over-Month expense delta % and choose restrained semantic badge tone.
 * Lower expenses than previous month are positive; higher expenses are warning/danger.
 */
export function formatExpenseMomDelta(deltaPct: number | null): {
  label: string;
  tone: BadgeTone;
} | null {
  if (deltaPct === null || !Number.isFinite(deltaPct)) {
    return null;
  }
  const rounded = Math.round(deltaPct * 10) / 10;
  const formatted = Number.isInteger(rounded) ? `${rounded}.0` : rounded.toFixed(1);
  if (rounded > 0) {
    return {
      label: `+${formatted}%`,
      tone: rounded >= 25 ? 'danger' : 'warning',
    };
  }
  if (rounded < 0) {
    return {
      label: `${formatted}%`,
      tone: 'positive',
    };
  }
  return {
    label: '0.0%',
    tone: 'neutral',
  };
}

/** Step of the clay, 1 to 4. The root keeps small days apart when one day of the month is huge. */
export function getSpendLevel(expense: number, max: number): number {
  if (expense <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil(Math.sqrt(expense / max) * 4)));
}
