import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  parseCbuRatesJson,
  resolveEffectiveRates,
  refreshCbuRates,
  getEffectiveFamilyRates,
} from '../../src/worker/services/rates';
import {
  DEFAULT_CATEGORIES,
  buildSeedCategories,
} from '../../src/shared/default-categories';
import { createMockD1 } from '../helpers/mock-d1';
import { createDb } from '../../src/worker/db/client';
import {
  cbuExchangeRates,
  families,
  familyExchangeRateOverrides,
} from '../../src/worker/db/schema';
import { logInfo } from '../../src/worker/lib/logger';

describe('exchange rates, schema, and default categories', () => {
  it('parses CBU official JSON for USD, RUB, EUR and ignores unknown currencies', () => {
    const sample = [
      { Ccy: 'USD', Rate: '12850.50', Date: '14.12.2026' },
      { Ccy: 'EUR', Rate: '13920.00', Date: '14.12.2026' },
      { Ccy: 'RUB', Rate: '132.40', Date: '14.12.2026' },
      { Ccy: 'GBP', Rate: '16200.00', Date: '14.12.2026' },
    ];

    const parsed = parseCbuRatesJson(sample);
    expect(parsed.USD.rateToUzs).toBe(12850.5);
    expect(parsed.EUR.rateToUzs).toBe(13920);
    expect(parsed.RUB.rateToUzs).toBe(132.4);
    expect(parsed.USD.effectiveDate).toBe('2026-12-14');
  });

  it('throws cleanly on invalid CBU payloads', () => {
    expect(() => parseCbuRatesJson(null)).toThrow();
    expect(() => parseCbuRatesJson({ Ccy: 'USD' })).toThrow();
    expect(() =>
      parseCbuRatesJson([{ Ccy: 'USD', Rate: '12850.50', Date: '14.12.2026' }]),
    ).toThrow();
    expect(() =>
      parseCbuRatesJson([
        { Ccy: 'USD', Rate: '-10', Date: '14.12.2026' },
        { Ccy: 'EUR', Rate: '13920.00', Date: '14.12.2026' },
        { Ccy: 'RUB', Rate: '132.40', Date: '14.12.2026' },
      ]),
    ).toThrow();
  });

  it('isolates manual family overrides so Family A override never affects Family B', () => {
    const globalRates = [
      { currency: 'USD' as const, rateToUzs: 12800, effectiveDate: '2026-12-14' },
      { currency: 'EUR' as const, rateToUzs: 13900, effectiveDate: '2026-12-14' },
      { currency: 'RUB' as const, rateToUzs: 130, effectiveDate: '2026-12-14' },
    ];
    const familyAOverrides = [
      {
        currency: 'USD' as const,
        rateToUzs: 12950,
        updatedAt: '2026-12-14T08:00:00Z',
        deletedAt: null,
      },
      {
        currency: 'EUR' as const,
        rateToUzs: 14100,
        updatedAt: '2026-12-14T08:00:00Z',
        deletedAt: '2026-12-14T09:00:00Z', // soft-deleted override must be ignored
      },
    ];

    const ratesA = resolveEffectiveRates(globalRates, familyAOverrides);
    const ratesB = resolveEffectiveRates(globalRates, []);

    expect(ratesA.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12950);
    expect(ratesA.find((r) => r.currency === 'USD')?.source).toBe('manual');
    expect(ratesA.find((r) => r.currency === 'EUR')?.rateToUzs).toBe(13900);
    expect(ratesA.find((r) => r.currency === 'EUR')?.source).toBe('cbu');
    expect(ratesB.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
    expect(ratesB.find((r) => r.currency === 'USD')?.source).toBe('cbu');
  });

  it('upserts 3 global CBU rows into SQLite D1 and falls back gracefully on fetch error', async () => {
    const mockD1 = createMockD1();
    const db = createDb(mockD1);

    const okFetcher = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { Ccy: 'USD', Rate: '12850.50', Date: '14.12.2026' },
          { Ccy: 'EUR', Rate: '13920.00', Date: '14.12.2026' },
          { Ccy: 'RUB', Rate: '132.40', Date: '14.12.2026' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const firstRun = await refreshCbuRates(db, okFetcher);
    expect(firstRun).toEqual({ updated: 3, fallback: false });

    const stored = await db.select().from(cbuExchangeRates);
    expect(stored).toHaveLength(3);
    expect(stored.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12850.5);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failingFetcher = vi.fn(async () => {
      throw new Error('network timeout');
    }) as unknown as typeof fetch;

    const fallbackRun = await refreshCbuRates(db, failingFetcher);
    expect(fallbackRun).toEqual({ updated: 0, fallback: true });
    expect(warnSpy).toHaveBeenCalled();

    // Existing stored rates remain intact after failed refresh
    const afterFailure = await db.select().from(cbuExchangeRates);
    expect(afterFailure).toHaveLength(3);
    expect(afterFailure.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12850.5);
    warnSpy.mockRestore();
  });

  it('reads global CBU rates + family overrides from D1 with strict family_id isolation and FK enforcement', async () => {
    const mockD1 = createMockD1();
    const db = createDb(mockD1);
    const now = '2026-12-14T08:00:00Z';

    await db.insert(families).values([
      {
        id: 'fam_a',
        name: 'Family A',
        familyCode: 'AAAAAA',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'fam_b',
        name: 'Family B',
        familyCode: 'BBBBBB',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(cbuExchangeRates).values([
      { currency: 'USD', rateToUzs: 12800, effectiveDate: '2026-12-14', updatedAt: now },
      { currency: 'EUR', rateToUzs: 13900, effectiveDate: '2026-12-14', updatedAt: now },
      { currency: 'RUB', rateToUzs: 130, effectiveDate: '2026-12-14', updatedAt: now },
    ]);

    await db.insert(familyExchangeRateOverrides).values({
      familyId: 'fam_a',
      currency: 'USD',
      rateToUzs: 13000,
      updatedAt: now,
      serverUpdatedAt: now,
      deletedAt: null,
    });

    // FK enforcement check: non-existent family_id must fail
    await expect(
      db.insert(familyExchangeRateOverrides).values({
        familyId: 'fam_missing',
        currency: 'USD',
        rateToUzs: 13000,
        updatedAt: now,
        serverUpdatedAt: now,
        deletedAt: null,
      }),
    ).rejects.toThrow();

    const ratesA = await getEffectiveFamilyRates(db, 'fam_a');
    const ratesB = await getEffectiveFamilyRates(db, 'fam_b');

    expect(ratesA.find((r) => r.currency === 'USD')?.rateToUzs).toBe(13000);
    expect(ratesA.find((r) => r.currency === 'USD')?.source).toBe('manual');
    expect(ratesB.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
    expect(ratesB.find((r) => r.currency === 'USD')?.source).toBe('cbu');

    // Soft-deleting Family A override reverts Family A to CBU rate
    await db
      .update(familyExchangeRateOverrides)
      .set({ deletedAt: now })
      .where(eq(familyExchangeRateOverrides.familyId, 'fam_a'));

    const ratesAAfterReset = await getEffectiveFamilyRates(db, 'fam_a');
    expect(ratesAAfterReset.find((r) => r.currency === 'USD')?.rateToUzs).toBe(12800);
    expect(ratesAAfterReset.find((r) => r.currency === 'USD')?.source).toBe('cbu');
  });

  it('includes 13 expense + 5 income localized UZ/RU/EN defaults including Jamg\'arma categories', () => {
    const expenses = DEFAULT_CATEGORIES.filter((c) => c.type === 'expense');
    const incomes = DEFAULT_CATEGORIES.filter((c) => c.type === 'income');

    expect(expenses).toHaveLength(13);
    expect(incomes).toHaveLength(5);
    expect(
      DEFAULT_CATEGORIES.some(
        (c) => c.i18nKey === 'cat_savings_deposit' && c.type === 'expense',
      ),
    ).toBe(true);
    expect(
      DEFAULT_CATEGORIES.some(
        (c) => c.i18nKey === 'cat_savings_withdraw' && c.type === 'income',
      ),
    ).toBe(true);

    for (const c of DEFAULT_CATEGORIES) {
      expect(c.names.uz.trim().length).toBeGreaterThan(0);
      expect(c.names.ru.trim().length).toBeGreaterThan(0);
      expect(c.names.en.trim().length).toBeGreaterThan(0);
      expect(c.icon.trim().length).toBeGreaterThan(0);
    }

    const seeded = buildSeedCategories('fam_123', '2026-12-14T08:00:00Z');
    expect(seeded).toHaveLength(18);
    expect(seeded.every((c) => c.familyId === 'fam_123')).toBe(true);
    expect(seeded.every((c) => c.deletedAt === null && c.isArchived === false)).toBe(true);
  });

  it('redacts sensitive fields in structured JSON logs and preserves batch atomicity in MockD1', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    logInfo('auth_event', {
      familyId: 'fam_1',
      pin: '1234',
      password: 'secret-password',
      sessionToken: 'tok_abc',
      note: 'private note',
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(infoSpy.mock.calls[0]?.[0]));
    expect(logged.event).toBe('auth_event');
    expect(logged.familyId).toBe('fam_1');
    expect(logged.pin).toBe('[REDACTED]');
    expect(logged.password).toBe('[REDACTED]');
    expect(logged.sessionToken).toBe('[REDACTED]');
    expect(logged.note).toBe('[REDACTED]');
    infoSpy.mockRestore();

    const mockD1 = createMockD1();
    const db = createDb(mockD1);
    const now = '2026-12-14T08:00:00Z';

    await expect(
      db.batch([
        db.insert(families).values({
          id: 'fam_batch',
          name: 'Batch Family',
          familyCode: 'BATCH1',
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(familyExchangeRateOverrides).values({
          familyId: 'fam_nonexistent',
          currency: 'USD',
          rateToUzs: 12900,
          updatedAt: now,
          serverUpdatedAt: now,
          deletedAt: null,
        }),
      ]),
    ).rejects.toThrow();

    // First statement in failed batch must have rolled back
    const remainingFamilies = await db.select().from(families);
    expect(remainingFamilies).toHaveLength(0);
  });
});
