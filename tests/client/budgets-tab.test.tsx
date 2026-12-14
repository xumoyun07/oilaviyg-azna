// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BudgetsTab } from '../../src/client/components/planning/BudgetsTab';
import { ToastProvider } from '../../src/client/components/ui';
import { SessionProvider } from '../../src/client/context/SessionContext';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { getPreviousMonthKey } from '../../src/shared/analytics';
import { buildSeedCategories } from '../../src/shared/default-categories';
import type { Budget, EffectiveRateRow, SessionUser, Transaction } from '../../src/shared/types';

function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const OWNER_USER: SessionUser = {
  memberId: 'mem-owner-1',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'owner',
  viewScope: 'family',
  displayName: 'Anvar',
  locale: 'uz',
};

const MEMBER_USER: SessionUser = {
  memberId: 'mem-member-3',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'member',
  viewScope: 'family',
  displayName: 'Madina',
  locale: 'uz',
};

function makeRates(todayIso: string): EffectiveRateRow[] {
  return [
    { currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: todayIso },
    { currency: 'USD', rateToUzs: 12850, source: 'cbu', effectiveDate: todayIso },
    { currency: 'RUB', rateToUzs: 135, source: 'cbu', effectiveDate: todayIso },
    { currency: 'EUR', rateToUzs: 13900, source: 'cbu', effectiveDate: todayIso },
  ];
}

describe('BudgetsTab (Byudjetlar)', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-budgets-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(db: OilaviyLocalDb): SyncManager {
    const fetcher = vi.fn<typeof fetch>();
    const manager = new SyncManager(db, {
      debounceMs: 800,
      fetcher,
      isOnline: () => false,
    });
    managers.push(manager);
    return manager;
  }

  function renderBudgetsTab(
    db: OilaviyLocalDb,
    manager: SyncManager,
    monthKey: string,
  ) {
    const fetcher = vi.fn<typeof fetch>();
    return render(
      <I18nProvider initialLocale="uz">
        <ToastProvider>
          <SessionProvider
            db={db}
            syncManagerInstance={manager}
            authApiInstance={createAuthApi(fetcher)}
          >
            <BudgetsTab monthKey={monthKey} db={db} sync={manager} />
          </SessionProvider>
        </ToastProvider>
      </I18nProvider>,
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(async () => {
    cleanup();
    for (const m of managers) {
      m.dispose();
    }
    managers.length = 0;
    for (const db of createdDbs) {
      await db.delete();
    }
    createdDbs.length = 0;
  });

  it('allows owner to create a USD budget, displays native USD Plan vs Fact with pacing marker, and deletes it', async () => {
    const db = createTestDb('owner-crud');
    const manager = createManager(db);
    const monthKey = getCurrentMonthKey();
    const todayIso = `${monthKey}-05`;
    const nowIso = new Date().toISOString();
    const categories = buildSeedCategories(OWNER_USER.familyId, nowIso, 'uz');
    const housingCat = categories.find((c) => c.i18nKey === 'cat_housing')!;

    await db.meta.put({ key: 'session_cache', value: JSON.stringify(OWNER_USER) });
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(todayIso));

    const rentTx: Transaction = {
      id: 'tx-rent-1',
      familyId: OWNER_USER.familyId,
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 50000, // $500.00
      currency: 'USD',
      rateToUzs: 12000,
      uzsEquivalentMinor: 600000000,
      categoryId: housingCat.id,
      occurredOn: todayIso,
      note: 'Ijara',
      paymentMethod: 'cash',
      sourceType: 'manual',
      sourceId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db.transactions.put(rentTx);

    renderBudgetsTab(db, manager, monthKey);

    // Wait for Dexie data to load and add button to be enabled
    const addButtons = await screen.findAllByRole('button', { name: /Limit qo'shish/i });
    await waitFor(() => {
      expect(addButtons[0]).toBeEnabled();
    });
    fireEvent.click(addButtons[0]!);

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('option', { name: /Uy-joy va ijara/i });
    // Select housing category
    const targetSelect = within(dialog).getByLabelText(/Yo'nalish/i);
    fireEvent.change(targetSelect, { target: { value: housingCat.id } });

    // Select USD currency
    fireEvent.click(within(dialog).getByRole('button', { name: 'USD' }));

    // Enter $500 limit
    fireEvent.change(within(dialog).getByLabelText(/Limit/i), {
      target: { value: '500' },
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Verify Dexie budget + outbox
    const savedBudgets = await db.budgets.toArray();
    expect(savedBudgets).toHaveLength(1);
    expect(savedBudgets[0]).toMatchObject({
      categoryId: housingCat.id,
      monthKey,
      limitMinor: 50000,
      currency: 'USD',
      deletedAt: null,
    });

    // Card shows 100% spent ($500.00 / $500.00), USD badge, and elapsed marker
    const card = await screen.findByTestId(`budget-card-${savedBudgets[0]!.id}`);
    expect(within(card).getByText('USD')).toBeInTheDocument();
    expect(within(card).getByText(/100%/)).toBeInTheDocument();
    expect(
      within(card).getByTestId(`elapsed-marker-${savedBudgets[0]!.id}`),
    ).toBeInTheDocument();

    // Edit budget to $400 => 125% spent => Limitdan oshdi (exceeded)
    fireEvent.click(within(card).getByRole('button', { name: /Tahrirlash/i }));
    const editDialog = await screen.findByRole('dialog');
    fireEvent.change(within(editDialog).getByLabelText(/Limit/i), {
      target: { value: '400' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    await waitFor(() => {
      expect(within(card).getByText(/125%/)).toBeInTheDocument();
      expect(within(card).getByText('Limitdan oshdi')).toBeInTheDocument();
    });

    // Delete budget
    fireEvent.click(within(card).getByRole('button', { name: /O'chirish/i }));
    await waitFor(async () => {
      const deleted = await db.budgets.get(savedBudgets[0]!.id);
      expect(deleted?.deletedAt).not.toBeNull();
    });
  });

  it('copies previous month budgets preserving currency & limitMinor while skipping existing categories', async () => {
    const db = createTestDb('copy-prev');
    const manager = createManager(db);
    const monthKey = getCurrentMonthKey();
    const prevMonthKey = getPreviousMonthKey(monthKey);
    const nowIso = new Date().toISOString();
    const categories = buildSeedCategories(OWNER_USER.familyId, nowIso, 'uz');
    const foodCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const housingCat = categories.find((c) => c.i18nKey === 'cat_housing')!;

    await db.meta.put({ key: 'session_cache', value: JSON.stringify(OWNER_USER) });
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(`${monthKey}-05`));

    // Previous month: overall cap + food (UZS) + housing (USD)
    const prevBudgets: Budget[] = [
      {
        id: 'prev-overall',
        familyId: OWNER_USER.familyId,
        monthKey: prevMonthKey,
        categoryId: null,
        limitMinor: 500000000,
        currency: 'UZS',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'prev-food',
        familyId: OWNER_USER.familyId,
        monthKey: prevMonthKey,
        categoryId: foodCat.id,
        limitMinor: 200000000,
        currency: 'UZS',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'prev-housing',
        familyId: OWNER_USER.familyId,
        monthKey: prevMonthKey,
        categoryId: housingCat.id,
        limitMinor: 60000, // $600.00
        currency: 'USD',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
    ];
    // Current month already has food budget with different limit (should NOT be overwritten)
    const currentFoodBudget: Budget = {
      id: 'curr-food',
      familyId: OWNER_USER.familyId,
      monthKey,
      categoryId: foodCat.id,
      limitMinor: 250000000,
      currency: 'UZS',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.budgets.bulkPut([...prevBudgets, currentFoodBudget]);

    renderBudgetsTab(db, manager, monthKey);

    await screen.findByTestId('budget-card-curr-food');

    const copyBtn = await screen.findByRole('button', {
      name: /O'tgan oydan nusxalash/i,
    });
    fireEvent.click(copyBtn);

    await waitFor(async () => {
      const currentBudgets = await db.budgets
        .filter((b) => b.deletedAt === null && b.monthKey === monthKey)
        .toArray();
      expect(currentBudgets).toHaveLength(3);
    });

    const currentBudgets = await db.budgets
      .filter((b) => b.deletedAt === null && b.monthKey === monthKey)
      .toArray();
    const copiedOverall = currentBudgets.find((b) => b.categoryId === null);
    const copiedHousing = currentBudgets.find((b) => b.categoryId === housingCat.id);
    const keptFood = currentBudgets.find((b) => b.categoryId === foodCat.id);

    expect(copiedOverall?.limitMinor).toBe(500000000);
    expect(copiedOverall?.currency).toBe('UZS');
    expect(copiedHousing?.limitMinor).toBe(60000);
    expect(copiedHousing?.currency).toBe('USD');
    expect(keptFood?.limitMinor).toBe(250000000);

    const outbox = await db.syncOutbox.toArray();
    expect(outbox).toHaveLength(2);
  });

  it('renders read-only view for member role with no create/edit/delete/copy buttons', async () => {
    const db = createTestDb('member-readonly');
    const manager = createManager(db);
    const monthKey = getCurrentMonthKey();
    const nowIso = new Date().toISOString();
    const categories = buildSeedCategories(MEMBER_USER.familyId, nowIso, 'uz');
    const foodCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;

    await db.meta.put({ key: 'session_cache', value: JSON.stringify(MEMBER_USER) });
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(`${monthKey}-05`));
    await db.budgets.put({
      id: 'b-food-member',
      familyId: MEMBER_USER.familyId,
      monthKey,
      categoryId: foodCat.id,
      limitMinor: 150000000,
      currency: 'UZS',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    renderBudgetsTab(db, manager, monthKey);

    await screen.findByTestId('budget-card-b-food-member');

    expect(
      screen.queryByRole('button', { name: /Limit qo'shish/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /O'tgan oydan nusxalash/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Tahrirlash/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /O'chirish/i }),
    ).not.toBeInTheDocument();
  });
});
