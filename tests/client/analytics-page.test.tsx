// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/client/App';
import { ToastProvider } from '../../src/client/components/ui';
import { DisplayCurrencyProvider } from '../../src/client/context/DisplayCurrencyContext';
import { SessionProvider } from '../../src/client/context/SessionContext';
import { ThemeProvider } from '../../src/client/context/ThemeContext';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { AnalyticsPage, type MonthlyExportContext } from '../../src/client/pages/AnalyticsPage';
import { DashboardPage } from '../../src/client/pages/DashboardPage';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { getPreviousMonthKey } from '../../src/shared/analytics';
import { buildSeedCategories } from '../../src/shared/default-categories';
import { addDaysIso, getWeekStart } from '../../src/shared/week';
import type {
  Budget,
  Category,
  Debt,
  EffectiveRateRow,
  Member,
  RecurringPayment,
  SavingsGoal,
  SessionUser,
  Transaction,
} from '../../src/shared/types';

function getTodayLocalIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthKey(): string {
  return getTodayLocalIso().slice(0, 7);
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

const FAMILY_MEMBER_USER: SessionUser = {
  memberId: 'mem-member-2',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'member',
  viewScope: 'family',
  displayName: 'Madina',
  locale: 'uz',
};

const OWN_SCOPE_MEMBER_USER: SessionUser = {
  memberId: 'mem-member-3',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'member',
  viewScope: 'own',
  displayName: 'Jasur',
  locale: 'uz',
};

function makeMembers(nowIso: string): Member[] {
  return [
    {
      id: OWNER_USER.memberId,
      familyId: 'fam-1',
      displayName: 'Anvar',
      login: 'anvar',
      role: 'owner',
      viewScope: 'family',
      locale: 'uz',
      hasPin: false,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    },
    {
      id: FAMILY_MEMBER_USER.memberId,
      familyId: 'fam-1',
      displayName: 'Madina',
      login: null,
      role: 'member',
      viewScope: 'family',
      locale: 'uz',
      hasPin: true,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    },
    {
      id: OWN_SCOPE_MEMBER_USER.memberId,
      familyId: 'fam-1',
      displayName: 'Jasur',
      login: null,
      role: 'member',
      viewScope: 'own',
      locale: 'uz',
      hasPin: true,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    },
  ];
}

function makeRates(todayIso: string): EffectiveRateRow[] {
  return [
    { currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: todayIso },
    { currency: 'USD', rateToUzs: 12850, source: 'cbu', effectiveDate: todayIso },
    { currency: 'RUB', rateToUzs: 135, source: 'cbu', effectiveDate: todayIso },
    { currency: 'EUR', rateToUzs: 13900, source: 'cbu', effectiveDate: todayIso },
  ];
}

function makeTx(overrides: Partial<Transaction> & { id: string }): Transaction {
  const todayIso = getTodayLocalIso();
  const nowIso = new Date().toISOString();
  return {
    familyId: 'fam-1',
    memberId: OWNER_USER.memberId,
    type: 'expense',
    amountMinor: 10000000,
    currency: 'UZS',
    rateToUzs: 1,
    uzsEquivalentMinor: 10000000,
    categoryId: 'cat-food',
    occurredOn: todayIso,
    note: null,
    paymentMethod: 'card',
    sourceType: 'manual',
    sourceId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    ...overrides,
  };
}

describe('DashboardPage (Asosiy), AnalyticsPage (Tahlil) & Theme-Aware SVG Charts', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-analytics-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(
    db: OilaviyLocalDb,
    fetcher = vi.fn<typeof fetch>(),
  ): SyncManager {
    const manager = new SyncManager(db, {
      debounceMs: 800,
      fetcher,
      isOnline: () => false,
    });
    managers.push(manager);
    return manager;
  }

  async function seedBaseFamilyData(
    db: OilaviyLocalDb,
    user: SessionUser,
  ): Promise<{
    categories: Category[];
    todayIso: string;
    monthKey: string;
    prevMonthKey: string;
    nowIso: string;
  }> {
    const nowIso = new Date().toISOString();
    const todayIso = getTodayLocalIso();
    const monthKey = getCurrentMonthKey();
    const prevMonthKey = getPreviousMonthKey(monthKey);
    const categories = buildSeedCategories(user.familyId, nowIso, 'uz');
    await db.meta.put({ key: 'session_cache', value: JSON.stringify(user) });
    await db.members.bulkPut(makeMembers(nowIso));
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(todayIso));
    return { categories, todayIso, monthKey, prevMonthKey, nowIso };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.dataset.theme = 'light';
    window.history.pushState({}, '', '/');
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
    window.history.pushState({}, '', '/');
  });

  it('analytics page switches display currency (UZS -> USD) and recalculates KPI figures accurately', async () => {
    const db = createTestDb('currency-switch');
    const { categories, monthKey, prevMonthKey } = await seedBaseFamilyData(
      db,
      OWNER_USER,
    );
    const salaryCat = categories.find((c) => c.i18nKey === 'cat_salary')!;
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const savingsCat = categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-inc',
        type: 'income',
        categoryId: salaryCat.id,
        amountMinor: 1285000000, // 12 850 000 so'm => $1,000.00
        uzsEquivalentMinor: 1285000000,
        occurredOn: `${monthKey}-01`,
        note: 'Oylik',
      }),
      makeTx({
        id: 'tx-exp-food',
        type: 'expense',
        categoryId: groceriesCat.id,
        amountMinor: 192750000, // 1 927 500 so'm => $150.00
        uzsEquivalentMinor: 192750000,
        occurredOn: `${monthKey}-04`,
        note: 'Bozorlik',
      }),
      makeTx({
        id: 'tx-exp-goal',
        type: 'expense',
        categoryId: savingsCat.id,
        amountMinor: 64250000, // 642 500 so'm => $50.00
        uzsEquivalentMinor: 64250000,
        occurredOn: `${monthKey}-06`,
        sourceType: 'goal',
        sourceId: 'goal-1',
        note: 'Jamgarmaga',
      }),
      makeTx({
        id: 'tx-prev-exp',
        type: 'expense',
        categoryId: groceriesCat.id,
        amountMinor: 128500000, // 1 285 000 so'm => +100% MoM
        uzsEquivalentMinor: 128500000,
        occurredOn: `${prevMonthKey}-10`,
        note: 'Otgan oy',
      }),
    ]);

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const kpiStrip = await screen.findByTestId('analytics-kpi-strip');
    await waitFor(() => {
      expect(within(kpiStrip).getByText("12 850 000 so'm")).toBeInTheDocument();
    });
    expect(within(kpiStrip).getByText("2 570 000 so'm")).toBeInTheDocument();
    expect(within(kpiStrip).getByText("10 280 000 so'm")).toBeInTheDocument();
    expect(within(kpiStrip).getByText(/shundan maqsadlarga:\s*642 500 so'm/i)).toBeInTheDocument();
    expect(within(kpiStrip).getByText(/\+100(?:\.0)?%/)).toBeInTheDocument();

    // Switch currency in AnalyticsPage toolbar from UZS -> USD
    const currencyGroup = screen.getByTestId('analytics-currency-switcher');
    fireEvent.click(within(currencyGroup).getByRole('button', { name: 'USD' }));

    await waitFor(() => {
      expect(within(kpiStrip).getByText('$1 000.00')).toBeInTheDocument();
    });
    expect(within(kpiStrip).getByText('$200.00')).toBeInTheDocument();
    expect(within(kpiStrip).getByText('$800.00')).toBeInTheDocument();
    expect(within(kpiStrip).getByText(/shundan maqsadlarga:\s*\$50\.00/i)).toBeInTheDocument();
  });

  it('clicking a category row opens filtered category drill-down showing matching transactions', async () => {
    const db = createTestDb('category-drilldown');
    const { categories, monthKey } = await seedBaseFamilyData(db, OWNER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const transportCat = categories.find((c) => c.i18nKey === 'cat_transport')!;

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-groc-1',
        categoryId: groceriesCat.id,
        amountMinor: 12000000,
        uzsEquivalentMinor: 12000000,
        occurredOn: `${monthKey}-03`,
        note: 'Chorsu bozor',
      }),
      makeTx({
        id: 'tx-groc-2',
        categoryId: groceriesCat.id,
        amountMinor: 8000000,
        uzsEquivalentMinor: 8000000,
        occurredOn: `${monthKey}-07`,
        note: 'Korzinka xarid',
      }),
      makeTx({
        id: 'tx-groc-deleted',
        categoryId: groceriesCat.id,
        amountMinor: 9900000,
        uzsEquivalentMinor: 9900000,
        occurredOn: `${monthKey}-08`,
        note: 'Ochirib tashlangan bozor',
        deletedAt: new Date().toISOString(),
      }),
      makeTx({
        id: 'tx-trans-1',
        categoryId: transportCat.id,
        amountMinor: 5000000,
        uzsEquivalentMinor: 5000000,
        occurredOn: `${monthKey}-05`,
        note: 'Metro chiptasi',
      }),
    ]);

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const groceriesRow = await screen.findByTestId(
      `analytics-category-row-${groceriesCat.id}`,
    );
    fireEvent.click(groceriesRow);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Chorsu bozor')).toBeInTheDocument();
    expect(within(dialog).getByText('Korzinka xarid')).toBeInTheDocument();
    expect(within(dialog).queryByText('Metro chiptasi')).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText('Ochirib tashlangan bozor'),
    ).not.toBeInTheDocument();
  });

  it('clicking a day in MonthCalendarGrid displays the itemized transactions for that date', async () => {
    const db = createTestDb('calendar-day-click');
    const { categories, monthKey } = await seedBaseFamilyData(db, OWNER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-day5-1',
        categoryId: groceriesCat.id,
        amountMinor: 5000000, // 50 000 so'm
        uzsEquivalentMinor: 5000000,
        occurredOn: `${monthKey}-05`,
        note: 'Nonushta',
      }),
      makeTx({
        id: 'tx-day5-2',
        categoryId: groceriesCat.id,
        amountMinor: 3000000, // 30 000 so'm
        uzsEquivalentMinor: 3000000,
        occurredOn: `${monthKey}-05`,
        note: 'Qahva',
      }),
      makeTx({
        id: 'tx-day12-1',
        categoryId: utilitiesCat.id,
        amountMinor: 12000000, // 120 000 so'm
        uzsEquivalentMinor: 12000000,
        occurredOn: `${monthKey}-12`,
        note: 'Uy interneti',
      }),
    ]);

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const day5Btn = await screen.findByTestId(`calendar-day-${monthKey}-05`);
    await waitFor(() => {
      expect(day5Btn).toHaveAccessibleName(expect.stringContaining("80 000 so'm"));
    });

    const day12Btn = screen.getByTestId(`calendar-day-${monthKey}-12`);
    expect(day12Btn).toHaveAccessibleName(expect.stringContaining("120 000 so'm"));

    fireEvent.click(day5Btn);

    const dayPanel = await screen.findByTestId('calendar-day-transactions');
    expect(within(dayPanel).getByText('Nonushta')).toBeInTheDocument();
    expect(within(dayPanel).getByText('Qahva')).toBeInTheDocument();
    expect(within(dayPanel).queryByText('Uy interneti')).not.toBeInTheDocument();

    fireEvent.click(day12Btn);
    await waitFor(() => {
      expect(within(dayPanel).getByText('Uy interneti')).toBeInTheDocument();
    });
    expect(within(dayPanel).queryByText('Nonushta')).not.toBeInTheDocument();
  });

  it('switches the calendar to a week, crosses the edge of a month and remembers the choice', async () => {
    window.localStorage.removeItem('oilaviy_gazna_calendar_view');
    const db = createTestDb('calendar-week');
    const { categories, monthKey } = await seedBaseFamilyData(db, OWNER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const weekStart = getWeekStart(`${monthKey}-01`);
    const dayBefore = addDaysIso(weekStart, -1);
    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-week-monday',
        categoryId: groceriesCat.id,
        amountMinor: 123456700,
        uzsEquivalentMinor: 123456700,
        occurredOn: weekStart,
        note: 'Dushanba bozori',
      }),
      makeTx({
        id: 'tx-week-before',
        categoryId: groceriesCat.id,
        amountMinor: 7700000,
        uzsEquivalentMinor: 7700000,
        occurredOn: dayBefore,
        note: 'Yakshanba bozori',
      }),
    ]);

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const { unmount } = render(
      <App
        db={db}
        syncManagerInstance={createManager(db, fetcher)}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    // The week that opens is the one of the chosen day
    fireEvent.click(await screen.findByTestId(`calendar-day-${monthKey}-01`));
    fireEvent.click(screen.getByRole('button', { name: 'Hafta' }));
    expect(screen.getByRole('button', { name: 'Hafta' })).toHaveAttribute('aria-pressed', 'true');

    const card = screen.getByTestId('analytics-calendar-card');
    expect(within(card).getAllByTestId(/^calendar-day-/)).toHaveLength(7);
    const monday = await screen.findByTestId(`calendar-day-${weekStart}`);
    await waitFor(() => {
      expect(monday).toHaveAccessibleName(expect.stringContaining("1 234 567 so'm"));
    });

    // The first day of the week can lie in the month before, its entries open all the same
    fireEvent.click(monday);
    expect(
      await within(await screen.findByTestId('calendar-day-transactions')).findByText('Dushanba bozori'),
    ).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Oldingi hafta' }));
    await waitFor(() => {
      expect(screen.getByTestId(`calendar-day-${dayBefore}`)).toHaveAccessibleName(
        expect.stringContaining("77 000 so'm"),
      );
    });
    expect(screen.queryByTestId('calendar-day-transactions')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Keyingi hafta' }));
    expect(await screen.findByTestId(`calendar-day-${weekStart}`)).toBeInTheDocument();

    unmount();
    expect(window.localStorage.getItem('oilaviy_gazna_calendar_view')).toBe('week');
    window.localStorage.removeItem('oilaviy_gazna_calendar_view');
  });

  it('own-scoped non-admin member sees only own totals and has no member filter or member breakdown table', async () => {
    const db = createTestDb('own-scope');
    const { categories, monthKey, nowIso } = await seedBaseFamilyData(
      db,
      OWN_SCOPE_MEMBER_USER,
    );
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-owner-secret',
        memberId: OWNER_USER.memberId,
        categoryId: groceriesCat.id,
        amountMinor: 100000000, // 1 000 000 so'm
        uzsEquivalentMinor: 100000000,
        occurredOn: `${monthKey}-02`,
        note: 'Anvar maxfiy xaridi',
      }),
      makeTx({
        id: 'tx-jasur-own',
        memberId: OWN_SCOPE_MEMBER_USER.memberId,
        categoryId: groceriesCat.id,
        amountMinor: 20000000, // 200 000 so'm
        uzsEquivalentMinor: 20000000,
        occurredOn: `${monthKey}-03`,
        note: 'Jasur shaxsiy xaridi',
      }),
    ]);

    const secretBudget: Budget = {
      id: 'b-secret',
      familyId: 'fam-1',
      monthKey,
      categoryId: groceriesCat.id,
      limitMinor: 10000000,
      currency: 'UZS',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    const secretBill: RecurringPayment = {
      id: 'rec-secret',
      familyId: 'fam-1',
      title: 'Sirli kommunal',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 15000000,
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: 20,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    const secretGoal: SavingsGoal = {
      id: 'goal-secret',
      familyId: 'fam-1',
      title: 'Sirli jamgarma',
      targetAmountMinor: 500000000,
      currentAmountMinor: 100000000,
      currency: 'UZS',
      targetDate: null,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.budgets.put(secretBudget);
    await db.recurringPayments.put(secretBill);
    await db.savingsGoals.put(secretGoal);

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    const { unmount } = render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const kpiStrip = await screen.findByTestId('analytics-kpi-strip');
    await waitFor(() => {
      expect(within(kpiStrip).getByText("200 000 so'm")).toBeInTheDocument();
    });
    expect(screen.queryByTestId('analytics-member-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('analytics-member-breakdown')).not.toBeInTheDocument();
    expect(screen.queryByText('Anvar maxfiy xaridi')).not.toBeInTheDocument();

    unmount();

    // Verify DashboardPage also enforces own scope and hides family planning widgets
    window.history.pushState({}, '', '/');
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const dashKpis = await screen.findByTestId('dashboard-kpi-strip');
    await waitFor(() => {
      expect(within(dashKpis).getByText("200 000 so'm")).toBeInTheDocument();
    });
    expect(screen.getByText('Jasur shaxsiy xaridi')).toBeInTheDocument();
    expect(screen.queryByText('Anvar maxfiy xaridi')).not.toBeInTheDocument();
    expect(screen.queryByText('Sirli kommunal')).not.toBeInTheDocument();
    expect(screen.queryByText('Sirli jamgarma')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-highlights-row')).not.toBeInTheDocument();
  });

  it('DashboardPage renders the KPI band, a token-driven SVG trend chart, and recent 5 transactions offline', async () => {
    const db = createTestDb('dashboard-dark-offline');
    const { categories, monthKey, nowIso } = await seedBaseFamilyData(db, OWNER_USER);
    const salaryCat = categories.find((c) => c.i18nKey === 'cat_salary')!;
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;
    const savingsCat = categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;

    document.documentElement.dataset.theme = 'dark';
    window.localStorage.setItem('oilaviy_theme', 'dark');

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-d1',
        type: 'income',
        categoryId: salaryCat.id,
        amountMinor: 1000000000, // 10 000 000 so'm
        uzsEquivalentMinor: 1000000000,
        occurredOn: `${monthKey}-01`,
        createdAt: `${monthKey}-01T09:00:00.000Z`,
        note: 'Eng eski maosh (6-chi)',
      }),
      makeTx({
        id: 'tx-d2',
        categoryId: groceriesCat.id,
        amountMinor: 10000000,
        uzsEquivalentMinor: 10000000,
        occurredOn: `${monthKey}-02`,
        createdAt: `${monthKey}-02T09:00:00.000Z`,
        note: 'Amal 2',
      }),
      makeTx({
        id: 'tx-d3',
        categoryId: groceriesCat.id,
        amountMinor: 20000000,
        uzsEquivalentMinor: 20000000,
        occurredOn: `${monthKey}-03`,
        createdAt: `${monthKey}-03T09:00:00.000Z`,
        note: 'Amal 3',
      }),
      makeTx({
        id: 'tx-d4',
        categoryId: groceriesCat.id,
        amountMinor: 30000000,
        uzsEquivalentMinor: 30000000,
        occurredOn: `${monthKey}-04`,
        createdAt: `${monthKey}-04T09:00:00.000Z`,
        note: 'Amal 4',
      }),
      makeTx({
        id: 'tx-d5',
        categoryId: groceriesCat.id,
        amountMinor: 40000000,
        uzsEquivalentMinor: 40000000,
        occurredOn: `${monthKey}-05`,
        createdAt: `${monthKey}-05T09:00:00.000Z`,
        note: 'Amal 5',
      }),
      makeTx({
        id: 'tx-d6',
        categoryId: savingsCat.id,
        amountMinor: 50000000, // 500 000 so'm savings deposit
        uzsEquivalentMinor: 50000000,
        occurredOn: `${monthKey}-06`,
        createdAt: `${monthKey}-06T09:00:00.000Z`,
        sourceType: 'goal',
        sourceId: 'goal-1',
        note: 'Amal 6 maqsad',
      }),
      makeTx({
        id: 'tx-d-deleted',
        categoryId: groceriesCat.id,
        amountMinor: 99900000,
        uzsEquivalentMinor: 99900000,
        occurredOn: `${monthKey}-07`,
        createdAt: `${monthKey}-07T09:00:00.000Z`,
        note: 'Ochirib tashlangan amal',
        deletedAt: nowIso,
      }),
    ]);

    await db.budgets.put({
      id: 'b-overall',
      familyId: 'fam-1',
      monthKey,
      categoryId: null,
      limitMinor: 600000000, // 6 000 000 so'm overall cap
      currency: 'UZS',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    await db.recurringPayments.put({
      id: 'rec-internet',
      familyId: 'fam-1',
      title: 'Uztelecom internet',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 15000000,
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: 28,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    await db.savingsGoals.put({
      id: 'goal-1',
      familyId: 'fam-1',
      title: 'Umra jamgarmasi',
      targetAmountMinor: 200000000,
      currentAmountMinor: 50000000,
      currency: 'UZS',
      targetDate: null,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new Error('Must remain 100% offline');
    });
    const manager = createManager(db, fetcher);

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const kpiStrip = await screen.findByTestId('dashboard-kpi-strip');
    await waitFor(() => {
      expect(within(kpiStrip).getByText("10 000 000 so'm")).toBeInTheDocument();
    });
    // Total expense = 100k + 200k + 300k + 400k + 500k = 1 500 000 so'm
    expect(within(kpiStrip).getByText("1 500 000 so'm")).toBeInTheDocument();
    // Net balance = 10 000 000 - 1 500 000 = 8 500 000 so'm
    expect(within(kpiStrip).getByText("8 500 000 so'm")).toBeInTheDocument();
    // Savings sub-caption
    expect(
      within(kpiStrip).getByText(/shundan maqsadlarga:\s*500 000 so'm/i),
    ).toBeInTheDocument();
    // Safe Daily Allowance label from overall budget
    expect(within(kpiStrip).getByText('Kunlik xavfsiz limit')).toBeInTheDocument();

    // The chart stroke is driven by the theme token instead of a hard-coded gradient.
    const chartSvg = await screen.findByTestId('spending-trend-svg');
    expect(chartSvg.querySelector('linearGradient')).toBeNull();
    const actualPath = chartSvg.querySelector('[data-testid="spending-trend-actual-line"]');
    expect(actualPath).not.toBeNull();
    expect(actualPath?.getAttribute('stroke')).toBe('var(--chart-stroke)');

    fireEvent.click(screen.getByTestId('theme-toggle'));
    await waitFor(() => {
      expect(actualPath?.getAttribute('stroke')).toBe('var(--chart-stroke)');
    });

    // Recent 5 transactions only (excludes 6th oldest & soft-deleted)
    const recentCard = screen.getByTestId('dashboard-recent-transactions');
    expect(within(recentCard).getByText('Amal 6 maqsad')).toBeInTheDocument();
    expect(within(recentCard).getByText('Amal 5')).toBeInTheDocument();
    expect(within(recentCard).getByText('Amal 4')).toBeInTheDocument();
    expect(within(recentCard).getByText('Amal 3')).toBeInTheDocument();
    expect(within(recentCard).getByText('Amal 2')).toBeInTheDocument();
    expect(
      within(recentCard).queryByText('Eng eski maosh (6-chi)'),
    ).not.toBeInTheDocument();
    expect(
      within(recentCard).queryByText('Ochirib tashlangan amal'),
    ).not.toBeInTheDocument();

    // Highlights show recurring bill & active goal
    expect(screen.getByText('Uztelecom internet')).toBeInTheDocument();
    expect(screen.getByText('Umra jamgarmasi')).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();

    // Suppress unused import warning on DashboardPage while verifying standalone export exists
    expect(typeof DashboardPage).toBe('function');
  });

  it('passes complete MonthlyExportContext to onExportExcel and onExportPdf callbacks', async () => {
    const db = createTestDb('export-context');
    const { categories, monthKey, nowIso } = await seedBaseFamilyData(db, OWNER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;

    await db.transactions.put(
      makeTx({
        id: 'tx-exp-ctx',
        categoryId: groceriesCat.id,
        amountMinor: 25000000,
        uzsEquivalentMinor: 25000000,
        occurredOn: `${monthKey}-10`,
        note: 'Eksport test',
      }),
    );

    const debt: Debt = {
      id: 'debt-ctx-1',
      familyId: 'fam-1',
      kind: 'i_owe',
      debtType: 'personal',
      counterpartyName: 'Vali',
      title: 'Qarz',
      totalAmountMinor: 10000000,
      currency: 'UZS',
      paidAmountMinor: 0,
      installmentMonths: null,
      monthlyPaymentMinor: null,
      dueDate: null,
      nextPaymentDate: null,
      status: 'active',
      note: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db.debts.put(debt);

    const onExportExcel = vi.fn<(ctx: MonthlyExportContext) => void>();
    const onExportPdf = vi.fn<(ctx: MonthlyExportContext) => void>();

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    render(
      <I18nProvider initialLocale="uz">
        <ThemeProvider db={db} initialTheme="light">
          <DisplayCurrencyProvider db={db} initialCurrency="UZS">
            <ToastProvider>
              <SessionProvider
                db={db}
                syncManagerInstance={manager}
                authApiInstance={createAuthApi(fetcher)}
              >
                <AnalyticsPage
                  db={db}
                  onExportExcel={onExportExcel}
                  onExportPdf={onExportPdf}
                />
              </SessionProvider>
            </ToastProvider>
          </DisplayCurrencyProvider>
        </ThemeProvider>
      </I18nProvider>,
    );

    const excelBtn = await screen.findByRole('button', { name: /Excel/i });
    const pdfBtn = screen.getByRole('button', { name: /PDF/i });
    await waitFor(() => {
      expect(excelBtn).toBeEnabled();
      expect(pdfBtn).toBeEnabled();
    });

    fireEvent.click(excelBtn);
    fireEvent.click(pdfBtn);

    expect(onExportExcel).toHaveBeenCalledTimes(1);
    expect(onExportPdf).toHaveBeenCalledTimes(1);

    const ctx = onExportExcel.mock.calls[0]![0];
    expect(ctx.monthKey).toBe(monthKey);
    expect(ctx.displayCurrency).toBe('UZS');
    expect(ctx.ratesMap.USD).toBe(12850);
    expect(ctx.summary.totalExpenseUzsMinor).toBe(25000000);
    expect(ctx.transactions).toHaveLength(1);
    expect(ctx.categories.length).toBeGreaterThan(0);
    expect(ctx.members).toHaveLength(3);
    expect(ctx.debts).toHaveLength(1);
    expect(ctx.user?.memberId).toBe(OWNER_USER.memberId);
    expect(ctx.locale).toBe('uz');
  });

  it('filters by member and navigates months on AnalyticsPage, and safely falls back to UZS when currency rate is missing', async () => {
    const db = createTestDb('member-filter-month-fallback');
    const { categories, monthKey, prevMonthKey, nowIso } = await seedBaseFamilyData(
      db,
      OWNER_USER,
    );
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;

    // Remove USD rate to test graceful fallback to UZS when USD is selected
    await db.rates.delete('USD');

    await db.transactions.bulkPut([
      makeTx({
        id: 'tx-anvar',
        memberId: OWNER_USER.memberId,
        categoryId: groceriesCat.id,
        amountMinor: 40000000, // 400 000 so'm
        uzsEquivalentMinor: 40000000,
        occurredOn: `${monthKey}-04`,
        note: 'Anvar bozor',
      }),
      makeTx({
        id: 'tx-madina',
        memberId: FAMILY_MEMBER_USER.memberId,
        categoryId: groceriesCat.id,
        amountMinor: 15000000, // 150 000 so'm
        uzsEquivalentMinor: 15000000,
        occurredOn: `${monthKey}-05`,
        note: 'Madina bozor',
      }),
      makeTx({
        id: 'tx-prev-madina',
        memberId: FAMILY_MEMBER_USER.memberId,
        categoryId: groceriesCat.id,
        amountMinor: 9000000, // 90 000 so'm
        uzsEquivalentMinor: 9000000,
        occurredOn: `${prevMonthKey}-11`,
        note: 'Madina otgan oy',
      }),
    ]);

    // Also verify budget alert appears on DashboardPage when spending exceeds budget
    await db.budgets.put({
      id: 'b-groc-alert',
      familyId: 'fam-1',
      monthKey,
      categoryId: groceriesCat.id,
      limitMinor: 30000000, // 300 000 so'm limit vs 550 000 so'm spent -> exceeded
      currency: 'UZS',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    window.history.pushState({}, '', '/analytics');
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, fetcher);

    const { unmount } = render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const kpiStrip = await screen.findByTestId('analytics-kpi-strip');
    await waitFor(() => {
      expect(within(kpiStrip).getByText("550 000 so'm")).toBeInTheDocument();
    });

    // Clicking USD without a rate safely falls back to UZS (zero NaN/crash)
    const currencyGroup = screen.getByTestId('analytics-currency-switcher');
    fireEvent.click(within(currencyGroup).getByRole('button', { name: 'USD' }));
    expect(within(kpiStrip).getByText("550 000 so'm")).toBeInTheDocument();

    // Filter by Madina
    const memberGroup = screen.getByTestId('analytics-member-filter');
    fireEvent.click(within(memberGroup).getByRole('button', { name: 'Madina' }));
    await waitFor(() => {
      expect(within(kpiStrip).getByText("150 000 so'm")).toBeInTheDocument();
    });

    // Navigate to previous month -> shows 90 000 so'm for Madina
    fireEvent.click(screen.getAllByRole('button', { name: 'Oldingi oy' })[0]!);
    await waitFor(() => {
      expect(within(kpiStrip).getByText("90 000 so'm")).toBeInTheDocument();
    });

    unmount();

    // Verify exceeded budget alert renders on DashboardPage
    window.history.pushState({}, '', '/');
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const highlights = await screen.findByTestId('dashboard-highlights-row');
    await waitFor(() => {
      expect(within(highlights).getByText(/Limitdan oshdi/i)).toBeInTheDocument();
    });
  });
});
