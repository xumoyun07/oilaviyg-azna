import { and, eq, isNull } from 'drizzle-orm';
import type { EffectiveRateRow } from '../../shared/types';
import type { DrizzleD1 } from '../db/client';
import {
  cbuExchangeRates,
  familyExchangeRateOverrides,
  type ForeignCurrencyCode,
} from '../db/schema';
import { logInfo, logWarn } from '../lib/logger';

export const CBU_RATES_URL = 'https://cbu.uz/uz/arkhiv-kursov-valyut/json/';

const TARGET_CURRENCIES: readonly ForeignCurrencyCode[] = ['USD', 'RUB', 'EUR'] as const;

const DEFAULT_FALLBACK_RATES: Record<ForeignCurrencyCode, number> = {
  USD: 12850,
  EUR: 13900,
  RUB: 132,
};

export interface ParsedCbuRate {
  rateToUzs: number;
  effectiveDate: string;
}

export interface GlobalRateRecord {
  currency: ForeignCurrencyCode;
  rateToUzs: number;
  effectiveDate: string;
  updatedAt?: string;
}

export interface FamilyRateOverrideRecord {
  currency: ForeignCurrencyCode;
  rateToUzs: number;
  updatedAt: string;
  deletedAt?: string | null;
}

function normalizeCbuDate(rawDate: string): string {
  const trimmed = rawDate.trim();
  const ddmmyyyy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
  if (ddmmyyyy) {
    const [, day, month, year] = ddmmyyyy;
    return `${year}-${month}-${day}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) {
    return trimmed;
  }
  throw new Error(`Invalid CBU rate date format: ${rawDate}`);
}

export function parseCbuRatesJson(
  payload: unknown,
): Record<ForeignCurrencyCode, ParsedCbuRate> {
  if (!Array.isArray(payload)) {
    throw new Error('CBU rates payload must be an array');
  }

  const result: Partial<Record<ForeignCurrencyCode, ParsedCbuRate>> = {};

  for (const item of payload) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const ccy = record.Ccy;
    if (ccy !== 'USD' && ccy !== 'RUB' && ccy !== 'EUR') continue;

    const rawRate = record.Rate;
    const rate =
      typeof rawRate === 'number'
        ? rawRate
        : typeof rawRate === 'string'
          ? Number(rawRate.replace(',', '.').trim())
          : Number.NaN;

    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Invalid CBU rate value for ${ccy}`);
    }

    const rawDate = record.Date;
    if (typeof rawDate !== 'string' || rawDate.trim().length === 0) {
      throw new Error(`Missing CBU effective date for ${ccy}`);
    }

    result[ccy] = {
      rateToUzs: rate,
      effectiveDate: normalizeCbuDate(rawDate),
    };
  }

  for (const currency of TARGET_CURRENCIES) {
    if (!result[currency]) {
      throw new Error(`Missing required CBU currency: ${currency}`);
    }
  }

  return result as Record<ForeignCurrencyCode, ParsedCbuRate>;
}

export function resolveEffectiveRates(
  globalRates: ReadonlyArray<GlobalRateRecord>,
  familyOverrides: ReadonlyArray<FamilyRateOverrideRecord>,
): EffectiveRateRow[] {
  const globalByCurrency = new Map<ForeignCurrencyCode, GlobalRateRecord>();
  for (const row of globalRates) {
    globalByCurrency.set(row.currency, row);
  }

  const overrideByCurrency = new Map<ForeignCurrencyCode, FamilyRateOverrideRecord>();
  for (const override of familyOverrides) {
    if (override.deletedAt !== null && override.deletedAt !== undefined) {
      continue;
    }
    overrideByCurrency.set(override.currency, override);
  }

  const latestDate =
    globalByCurrency.get('USD')?.effectiveDate ??
    globalRates[0]?.effectiveDate ??
    new Date().toISOString().slice(0, 10);

  const foreignRows: EffectiveRateRow[] = TARGET_CURRENCIES.map((currency) => {
    const override = overrideByCurrency.get(currency);
    const globalRow = globalByCurrency.get(currency);
    const effectiveDate = globalRow?.effectiveDate ?? latestDate;

    if (override && Number.isFinite(override.rateToUzs) && override.rateToUzs > 0) {
      return {
        currency,
        rateToUzs: override.rateToUzs,
        source: 'manual',
        effectiveDate,
        updatedAt: override.updatedAt,
      };
    }

    return {
      currency,
      rateToUzs: globalRow?.rateToUzs ?? DEFAULT_FALLBACK_RATES[currency],
      source: 'cbu',
      effectiveDate,
      updatedAt: globalRow?.updatedAt,
    };
  });

  return [
    {
      currency: 'UZS',
      rateToUzs: 1,
      source: 'cbu',
      effectiveDate: latestDate,
    },
    ...foreignRows,
  ];
}

export async function refreshCbuRates(
  db: DrizzleD1,
  fetcher: typeof fetch = fetch,
): Promise<{ updated: number; fallback: boolean }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;

  try {
    const response = await fetcher(CBU_RATES_URL, {
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });

    if (!response.ok) {
      throw new Error(`CBU HTTP error: ${response.status}`);
    }

    const json = (await response.json()) as unknown;
    const parsed = parseCbuRatesJson(json);
    const nowIso = new Date().toISOString();

    const [usdQuery, rubQuery, eurQuery] = TARGET_CURRENCIES.map((currency) => {
      const entry = parsed[currency];
      return db
        .insert(cbuExchangeRates)
        .values({
          currency,
          rateToUzs: entry.rateToUzs,
          effectiveDate: entry.effectiveDate,
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: cbuExchangeRates.currency,
          set: {
            rateToUzs: entry.rateToUzs,
            effectiveDate: entry.effectiveDate,
            updatedAt: nowIso,
          },
        });
    });

    await db.batch([usdQuery, rubQuery, eurQuery]);

    logInfo('cbu_rates_refreshed', {
      updated: TARGET_CURRENCIES.length,
      effectiveDate: parsed.USD.effectiveDate,
    });

    return { updated: TARGET_CURRENCIES.length, fallback: false };
  } catch (error) {
    logWarn('cbu_rates_refresh_failed', { error });
    return { updated: 0, fallback: true };
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

export async function getEffectiveFamilyRates(
  db: DrizzleD1,
  familyId: string,
): Promise<EffectiveRateRow[]> {
  const [globalRows, overrideRows] = await Promise.all([
    db.select().from(cbuExchangeRates),
    db
      .select()
      .from(familyExchangeRateOverrides)
      .where(
        and(
          eq(familyExchangeRateOverrides.familyId, familyId),
          isNull(familyExchangeRateOverrides.deletedAt),
        ),
      ),
  ]);

  return resolveEffectiveRates(globalRows, overrideRows);
}
