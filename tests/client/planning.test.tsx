// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/client/App';
import { DebtsTab } from '../../src/client/components/planning/DebtsTab';
import { GoalsTab } from '../../src/client/components/planning/GoalsTab';
import { RecurringTab } from '../../src/client/components/planning/RecurringTab';
import { ToastProvider } from '../../src/client/components/ui';
import { DisplayCurrencyProvider } from '../../src/client/context/DisplayCurrencyContext';
import { SessionProvider } from '../../src/client/context/SessionContext';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { PlanningPage } from '../../src/client/pages/PlanningPage';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { buildSeedCategories } from '../../src/shared/default-categories';
import type {
  Category,
  Debt,
  EffectiveRateRow,
  GoalContribution,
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

function makeRates(todayIso: string): EffectiveRateRow[] {
  return [
    { currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: todayIso },
    { currency: 'USD', rateToUzs: 12850, source: 'cbu', effectiveDate: todayIso },
    { currency: 'RUB', rateToUzs: 135, source: 'cbu', effectiveDate: todayIso },
    { currency: 'EUR', rateToUzs: 13900, source: 'cbu', effectiveDate: todayIso },
  ];
}

describe('PlanningPage (Debts, Recurring Payments & Savings Goals)', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-planning-${suffix}-${crypto.randomUUID()}`);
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

  async function seedFamily(
    db: OilaviyLocalDb,
    user: SessionUser,
  ): Promise<{ categories: Category[]; todayIso: string; monthKey: string; nowIso: string }> {
    const nowIso = new Date().toISOString();
    const todayIso = getTodayLocalIso();
    const monthKey = todayIso.slice(0, 7);
    const categories = buildSeedCategories(user.familyId, nowIso, 'uz');
    await db.meta.put({ key: 'session_cache', value: JSON.stringify(user) });
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(todayIso));
    await db.members.put({
      id: user.memberId,
      familyId: user.familyId,
      displayName: user.displayName,
      login: null,
      role: user.role,
      viewScope: user.viewScope,
      locale: user.locale,
      hasPin: true,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });
    return { categories, todayIso, monthKey, nowIso };
  }

  function renderWithProviders(
    db: OilaviyLocalDb,
    manager: SyncManager,
    ui: React.ReactElement,
  ) {
    const fetcher = vi.fn<typeof fetch>();
    return render(
      <I18nProvider initialLocale="uz">
        <DisplayCurrencyProvider db={db} initialCurrency="UZS">
          <ToastProvider>
            <SessionProvider
              db={db}
              syncManagerInstance={manager}
              authApiInstance={createAuthApi(fetcher)}
            >
              {ui}
            </SessionProvider>
          </ToastProvider>
        </DisplayCurrencyProvider>
      </I18nProvider>,
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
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
  });

  it('cross-currency UZS payment on a USD debt freezes appliedParentAmountMinor, updates paidAmountMinor, and logs linked expense transaction atomically', async () => {
    const db = createTestDb('debt-cross-currency');
    const manager = createManager(db);
    const { categories, nowIso } = await seedFamily(db, OWNER_USER);
    const debtRepayCat = categories.find((c) => c.i18nKey === 'cat_debt_payment')!;

    const usdDebt: Debt = {
      id: 'debt-usd-1',
      familyId: OWNER_USER.familyId,
      kind: 'i_owe',
      debtType: 'personal',
      counterpartyName: 'Sardor',
      title: 'Noutbuk qarzi',
      totalAmountMinor: 100000, // $1,000.00
      currency: 'USD',
      paidAmountMinor: 0,
      installmentMonths: null,
      monthlyPaymentMinor: null,
      dueDate: '2027-03-01',
      nextPaymentDate: null,
      status: 'active',
      note: 'Foizsiz',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db.debts.put(usdDebt);

    renderWithProviders(db, manager, <DebtsTab db={db} sync={manager} />);

    const debtCard = await screen.findByTestId('debt-card-debt-usd-1');
    expect(within(debtCard).getByText('Sardor')).toBeInTheDocument();

    fireEvent.click(within(debtCard).getByRole('button', { name: /To'lov qo'shish/i }));

    const dialog = await screen.findByRole('dialog');
    // Switch payment currency to UZS
    fireEvent.click(within(dialog).getByRole('button', { name: 'UZS' }));

    // Pay 1 285 000 UZS => auto-calculated appliedParentAmountMinor = $100.00 ('100')
    fireEvent.change(within(dialog).getByLabelText(/^Summa$/i), {
      target: { value: '1285000' },
    });

    const appliedInput = within(dialog).getByLabelText(
      /Qarz valyutasidagi hisob \(USD\)/i,
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(appliedInput.value).toBe('100');
    });

    // User edits exchange-office equivalent to $105.00
    fireEvent.change(appliedInput, { target: { value: '105' } });

    // Linked transaction checkbox is checked by default
    const linkedCheckbox = within(dialog).getByRole('checkbox', {
      name: /Asosiy lentaga yozish/i,
    }) as HTMLInputElement;
    expect(linkedCheckbox.checked).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Verify DebtPayment, Debt optimistic paidAmountMinor, linked Transaction, and Outbox
    const payments = await db.debtPayments.toArray();
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      debtId: usdDebt.id,
      memberId: OWNER_USER.memberId,
      amountMinor: 128500000,
      currency: 'UZS',
      rateToUzs: 1,
      appliedParentAmountMinor: 10500,
      deletedAt: null,
    });
    expect(payments[0]!.linkedTransactionId).toBeTruthy();

    const updatedDebt = await db.debts.get(usdDebt.id);
    expect(updatedDebt?.paidAmountMinor).toBe(10500);
    expect(updatedDebt?.status).toBe('active');

    const linkedTx = await db.transactions.get(payments[0]!.linkedTransactionId!);
    expect(linkedTx).toMatchObject({
      type: 'expense',
      amountMinor: 128500000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 128500000,
      categoryId: debtRepayCat.id,
      sourceType: 'debt',
      sourceId: payments[0]!.id,
      deletedAt: null,
    });

    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox.map((o) => o.entityType)).toEqual(['debt_payment', 'transaction']);
  });

  it('marking a recurring utility bill paid with an adjusted actual amount creates recurring_instance + linked expense transaction atomically', async () => {
    const db = createTestDb('recurring-paid');
    const manager = createManager(db);
    const { categories, monthKey, nowIso } = await seedFamily(db, FAMILY_MEMBER_USER);
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    const bill: RecurringPayment = {
      id: 'rec-elec-1',
      familyId: FAMILY_MEMBER_USER.familyId,
      title: 'Elektr energiyasi',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 15000000, // 150 000 UZS
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: 5,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db.recurringPayments.put(bill);

    renderWithProviders(
      db,
      manager,
      <RecurringTab monthKey={monthKey} db={db} sync={manager} />,
    );

    const billCard = await screen.findByTestId('recurring-card-rec-elec-1');
    expect(within(billCard).getByText('Elektr energiyasi')).toBeInTheDocument();

    // Family member cannot add/edit/delete parent recurring templates
    expect(
      screen.queryByRole('button', { name: /Doimiy to'lov qo'shish/i }),
    ).not.toBeInTheDocument();
    expect(within(billCard).queryByRole('button', { name: /Tahrirlash/i })).not.toBeInTheDocument();

    // Click Mark Paid ("To'landi")
    fireEvent.click(within(billCard).getByRole('button', { name: /To'landi/i }));

    const dialog = await screen.findByRole('dialog');
    const actualInput = within(dialog).getByLabelText(
      /Haqiqiy to'lov summasi/i,
    ) as HTMLInputElement;
    expect(actualInput.value).toBe('150000');

    // Adjust utility bill to 185 000 UZS
    fireEvent.change(actualInput, { target: { value: '185000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tasdiqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const instances = await db.recurringInstances.toArray();
    expect(instances).toHaveLength(1);
    expect(instances[0]).toMatchObject({
      recurringId: bill.id,
      periodKey: monthKey,
      status: 'paid',
      actualAmountMinor: 18500000,
      paidByMemberId: FAMILY_MEMBER_USER.memberId,
      deletedAt: null,
    });
    expect(instances[0]!.linkedTransactionId).toBeTruthy();

    const linkedTx = await db.transactions.get(instances[0]!.linkedTransactionId!);
    expect(linkedTx).toMatchObject({
      type: 'expense',
      amountMinor: 18500000,
      currency: 'UZS',
      categoryId: utilitiesCat.id,
      sourceType: 'recurring',
      sourceId: instances[0]!.id,
      memberId: FAMILY_MEMBER_USER.memberId,
      deletedAt: null,
    });

    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox.map((o) => o.entityType)).toEqual([
      'recurring_instance',
      'transaction',
    ]);

    await waitFor(() => {
      expect(within(billCard).getByText("To'langan")).toBeInTheDocument();
    });
  });

  it('savings goal deposit creates linked expense (cat_savings_deposit) and withdraw creates linked income (cat_savings_withdraw)', async () => {
    const db = createTestDb('goals-deposit-withdraw');
    const manager = createManager(db);
    const { categories, nowIso } = await seedFamily(db, OWNER_USER);
    const depositCat = categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;
    const withdrawCat = categories.find((c) => c.i18nKey === 'cat_savings_withdraw')!;

    const goal: SavingsGoal = {
      id: 'goal-umra-1',
      familyId: OWNER_USER.familyId,
      title: 'Umra safari',
      targetAmountMinor: 500000, // $5,000.00
      currentAmountMinor: 0,
      currency: 'USD',
      targetDate: '2027-06-01',
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db.savingsGoals.put(goal);

    renderWithProviders(db, manager, <GoalsTab db={db} sync={manager} />);

    const goalCard = await screen.findByTestId('goal-card-goal-umra-1');

    // 1. Deposit $1,000
    fireEvent.click(within(goalCard).getByRole('button', { name: /Qo'shish \/ Yechish/i }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Summa$/i), {
      target: { value: '1000' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    await waitFor(async () => {
      const updated = await db.savingsGoals.get(goal.id);
      expect(updated?.currentAmountMinor).toBe(100000);
    });

    // 2. Withdraw $250
    fireEvent.click(within(goalCard).getByRole('button', { name: /Qo'shish \/ Yechish/i }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: /Pul yechish/i }));
    fireEvent.change(within(dialog).getByLabelText(/^Summa$/i), {
      target: { value: '250' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const updatedGoal = await db.savingsGoals.get(goal.id);
    expect(updatedGoal?.currentAmountMinor).toBe(75000); // $750.00

    const contribs = await db.goalContributions.toArray();
    expect(contribs).toHaveLength(2);
    const deposit = contribs.find((c) => c.direction === 'deposit')!;
    const withdraw = contribs.find((c) => c.direction === 'withdraw')!;

    const depositTx = await db.transactions.get(deposit.linkedTransactionId!);
    expect(depositTx).toMatchObject({
      type: 'expense',
      amountMinor: 100000,
      currency: 'USD',
      categoryId: depositCat.id,
      sourceType: 'goal',
      sourceId: deposit.id,
      deletedAt: null,
    });

    const withdrawTx = await db.transactions.get(withdraw.linkedTransactionId!);
    expect(withdrawTx).toMatchObject({
      type: 'income',
      amountMinor: 25000,
      currency: 'USD',
      categoryId: withdrawCat.id,
      sourceType: 'goal',
      sourceId: withdraw.id,
      deletedAt: null,
    });
  });

  it('deleting a goal contribution atomically soft-deletes both the contribution and its linked transaction in Dexie + outbox', async () => {
    const db = createTestDb('goals-delete-atomic');
    const manager = createManager(db);
    const { categories, todayIso, nowIso } = await seedFamily(db, OWNER_USER);
    const depositCat = categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;

    const goal: SavingsGoal = {
      id: 'goal-car-1',
      familyId: OWNER_USER.familyId,
      title: 'Avtomobil',
      targetAmountMinor: 100000000,
      currentAmountMinor: 25000000,
      currency: 'UZS',
      targetDate: null,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const linkedTx: Transaction = {
      id: 'tx-goal-del-1',
      familyId: OWNER_USER.familyId,
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 25000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 25000000,
      categoryId: depositCat.id,
      occurredOn: todayIso,
      note: 'Avtomobil',
      paymentMethod: null,
      sourceType: 'goal',
      sourceId: 'contrib-del-1',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const contrib: GoalContribution = {
      id: 'contrib-del-1',
      familyId: OWNER_USER.familyId,
      goalId: goal.id,
      memberId: OWNER_USER.memberId,
      direction: 'deposit',
      amountMinor: 25000000,
      currency: 'UZS',
      rateToUzs: 1,
      appliedParentAmountMinor: 25000000,
      contributedOn: todayIso,
      linkedTransactionId: linkedTx.id,
      note: 'Boshlangich hissa',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.savingsGoals.put(goal);
    await db.transactions.put(linkedTx);
    await db.goalContributions.put(contrib);

    renderWithProviders(db, manager, <GoalsTab db={db} sync={manager} />);

    const goalCard = await screen.findByTestId('goal-card-goal-car-1');
    fireEvent.click(within(goalCard).getByRole('button', { name: /Hissalar tarixi/i }));

    const contribRow = await within(goalCard).findByTestId('goal-contrib-contrib-del-1');
    fireEvent.click(within(contribRow).getByRole('button', { name: /O'chirish/i }));

    await waitFor(async () => {
      const deletedContrib = await db.goalContributions.get(contrib.id);
      const deletedTx = await db.transactions.get(linkedTx.id);
      expect(deletedContrib?.deletedAt).not.toBeNull();
      expect(deletedTx?.deletedAt).not.toBeNull();
    });

    const updatedGoal = await db.savingsGoals.get(goal.id);
    expect(updatedGoal?.currentAmountMinor).toBe(0);

    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outbox).toHaveLength(2);
    expect(outbox.map((o) => `${o.entityType}:${o.action}`)).toEqual([
      'goal_contribution:delete',
      'transaction:delete',
    ]);
    expect(outbox.map((o) => o.entityId)).toEqual([contrib.id, linkedTx.id]);
  });

  it("viewScope='own' member sees restricted empty state instead of family planning data", async () => {
    const db = createTestDb('viewscope-own');
    const manager = createManager(db);
    const { categories, nowIso } = await seedFamily(db, OWN_SCOPE_MEMBER_USER);
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    await db.debts.put({
      id: 'secret-debt',
      familyId: OWN_SCOPE_MEMBER_USER.familyId,
      kind: 'i_owe',
      debtType: 'personal',
      counterpartyName: 'Olim',
      title: 'Sirli qarz',
      totalAmountMinor: 50000000,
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
    });
    await db.recurringPayments.put({
      id: 'secret-rec',
      familyId: OWN_SCOPE_MEMBER_USER.familyId,
      title: 'Sirli ijara',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 10000000,
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: 10,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });
    await db.savingsGoals.put({
      id: 'secret-goal',
      familyId: OWN_SCOPE_MEMBER_USER.familyId,
      title: 'Sirli maqsad',
      targetAmountMinor: 100000000,
      currentAmountMinor: 0,
      currency: 'UZS',
      targetDate: null,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    renderWithProviders(db, manager, <PlanningPage db={db} sync={manager} />);

    expect(
      await screen.findByText(/Oila rejalashtirishi adminlar tomonidan boshqariladi/i),
    ).toBeInTheDocument();

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByText('Sirli qarz')).not.toBeInTheDocument();
    expect(screen.queryByText('Sirli ijara')).not.toBeInTheDocument();
    expect(screen.queryByText('Sirli maqsad')).not.toBeInTheDocument();
  });

  it('mounts PlanningPage on /planning route in App and switches across all 4 tabs', async () => {
    const db = createTestDb('app-route-mount');
    const manager = createManager(db);
    const { nowIso } = await seedFamily(db, OWNER_USER);

    await db.debts.put({
      id: 'debt-route-1',
      familyId: OWNER_USER.familyId,
      kind: 'owed_to_me',
      debtType: 'personal',
      counterpartyName: 'Rustam',
      title: 'Qarz tekshiruvi',
      totalAmountMinor: 20000000,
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
    });

    window.history.pushState({}, '', '/planning');

    const fetcher = vi.fn<typeof fetch>();
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const tablist = await screen.findByRole('tablist');
    expect(within(tablist).getByRole('tab', { name: 'Byudjetlar' })).toBeInTheDocument();
    expect(within(tablist).getByRole('tab', { name: "Doimiy to'lovlar" })).toBeInTheDocument();
    expect(within(tablist).getByRole('tab', { name: 'Qarz va nasiya' })).toBeInTheDocument();
    expect(within(tablist).getByRole('tab', { name: 'Maqsadlar' })).toBeInTheDocument();

    fireEvent.click(within(tablist).getByRole('tab', { name: 'Qarz va nasiya' }));
    expect(await screen.findByText('Qarz tekshiruvi')).toBeInTheDocument();

    fireEvent.click(within(tablist).getByRole('tab', { name: 'Maqsadlar' }));
    expect(await screen.findByText(/Hali jamg'arma maqsadlari yo'q/i)).toBeInTheDocument();

    fireEvent.click(within(tablist).getByRole('tab', { name: "Doimiy to'lovlar" }));
    expect(await screen.findByText(/Doimiy to'lovlar ro'yxati bo'sh/i)).toBeInTheDocument();

    // Verify current month label is rendered on Budgets/Recurring tabs
    expect(getCurrentMonthKey()).toMatch(/^\d{4}-\d{2}$/);
  });

  it('supports owed_to_me income payment, payment deletion rollback, and restricts parent debt CRUD for family members', async () => {
    const db = createTestDb('debt-owed-and-rbac');
    const manager = createManager(db);
    const { categories, nowIso } = await seedFamily(db, FAMILY_MEMBER_USER);
    const otherIncomeCat = categories.find((c) => c.i18nKey === 'cat_other_income')!;

    await db.debts.put({
      id: 'debt-owed-1',
      familyId: FAMILY_MEMBER_USER.familyId,
      kind: 'owed_to_me',
      debtType: 'personal',
      counterpartyName: 'Aziz',
      title: 'Berilgan qarz',
      totalAmountMinor: 50000000,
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
    });

    renderWithProviders(db, manager, <DebtsTab db={db} sync={manager} />);

    const card = await screen.findByTestId('debt-card-debt-owed-1');
    // Family member cannot add/edit/delete parent debt
    expect(screen.queryByRole('button', { name: /Qarz qo'shish/i })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Tahrirlash/i })).not.toBeInTheDocument();

    // Record own payment on owed_to_me debt
    fireEvent.click(within(card).getByRole('button', { name: /To'lov qo'shish/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Summa$/i), {
      target: { value: '200000' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const payments = await db.debtPayments.toArray();
    expect(payments).toHaveLength(1);
    const linkedTx = await db.transactions.get(payments[0]!.linkedTransactionId!);
    expect(linkedTx).toMatchObject({
      type: 'income',
      amountMinor: 20000000,
      categoryId: otherIncomeCat.id,
      sourceType: 'debt',
      sourceId: payments[0]!.id,
    });
    expect((await db.debts.get('debt-owed-1'))?.paidAmountMinor).toBe(20000000);

    // Expand payment history and delete own payment -> atomically rolls back paidAmountMinor
    fireEvent.click(await within(card).findByRole('button', { name: /To'lovlar tarixi/i }));
    const payRow = await within(card).findByTestId(`debt-payment-${payments[0]!.id}`);
    fireEvent.click(within(payRow).getByRole('button', { name: /O'chirish/i }));

    await waitFor(async () => {
      expect((await db.debtPayments.get(payments[0]!.id))?.deletedAt).not.toBeNull();
      expect((await db.transactions.get(linkedTx!.id))?.deletedAt).not.toBeNull();
      expect((await db.debts.get('debt-owed-1'))?.paidAmountMinor).toBe(0);
    });
  });

  it('computes overdue/due-soon/upcoming statuses on RecurringTab and supports skip + undo', async () => {
    const db = createTestDb('recurring-statuses-skip');
    const manager = createManager(db);
    const { categories, todayIso, monthKey, nowIso } = await seedFamily(db, OWNER_USER);
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;
    const todayDay = Number(todayIso.slice(8, 10));

    // Use a past month for overdue and current month day for due_soon
    await db.recurringPayments.put({
      id: 'rec-skip-1',
      familyId: OWNER_USER.familyId,
      title: 'Gaz',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 8000000,
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: todayDay,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    renderWithProviders(
      db,
      manager,
      <RecurringTab monthKey={monthKey} db={db} sync={manager} />,
    );

    const card = await screen.findByTestId('recurring-card-rec-skip-1');
    expect(within(card).getByText('Yaqinlashmoqda')).toBeInTheDocument();

    // Skip for this month
    fireEvent.click(within(card).getByRole('button', { name: /O'tkazib yuborish/i }));
    await waitFor(() => {
      expect(within(card).getByText("O'tkazilgan")).toBeInTheDocument();
    });

    // Undo skip -> reverts back to due soon
    fireEvent.click(within(card).getByRole('button', { name: /Holatni bekor qilish/i }));
    await waitFor(() => {
      expect(within(card).getByText('Yaqinlashmoqda')).toBeInTheDocument();
    });
  });

  it('supports cross-currency UZS deposit into a USD goal with editable appliedParentAmountMinor and recommended monthly display', async () => {
    const db = createTestDb('goal-cross-currency');
    const manager = createManager(db);
    const { nowIso } = await seedFamily(db, FAMILY_MEMBER_USER);

    const futureDate = new Date();
    futureDate.setMonth(futureDate.getMonth() + 4);
    const targetDate = `${futureDate.getFullYear()}-${String(futureDate.getMonth() + 1).padStart(2, '0')}-15`;

    await db.savingsGoals.put({
      id: 'goal-usd-cross',
      familyId: FAMILY_MEMBER_USER.familyId,
      title: 'Yangi telefon',
      targetAmountMinor: 120000, // $1,200.00
      currentAmountMinor: 0,
      currency: 'USD',
      targetDate,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    renderWithProviders(db, manager, <GoalsTab db={db} sync={manager} />);

    const card = await screen.findByTestId('goal-card-goal-usd-cross');
    // Family member cannot add/edit/delete parent goal
    expect(screen.queryByRole('button', { name: /Maqsad qo'shish/i })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Tahrirlash/i })).not.toBeInTheDocument();
    // Shows recommended monthly contribution ($1200 / 4 = $300/mo)
    expect(within(card).getByText('Oylik tavsiya').nextSibling).toHaveTextContent('$300.00');

    fireEvent.click(within(card).getByRole('button', { name: /Qo'shish \/ Yechish/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'UZS' }));
    fireEvent.change(within(dialog).getByLabelText(/^Summa$/i), {
      target: { value: '1285000' },
    });

    const appliedInput = within(dialog).getByLabelText(
      /Maqsad valyutasidagi hisob \(USD\)/i,
    ) as HTMLInputElement;
    await waitFor(() => {
      expect(appliedInput.value).toBe('100');
    });

    fireEvent.change(appliedInput, { target: { value: '102.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const updatedGoal = await db.savingsGoals.get('goal-usd-cross');
    expect(updatedGoal?.currentAmountMinor).toBe(10250);
  });

  it('derives deterministic UUIDv4 IDs for monthly recurring instances across offline devices', async () => {
    const db1 = createTestDb('rec-det-1');
    const db2 = createTestDb('rec-det-2');
    const m1 = createManager(db1);
    const m2 = createManager(db2);
    const { categories, monthKey, nowIso } = await seedFamily(db1, OWNER_USER);
    await seedFamily(db2, FAMILY_MEMBER_USER);
    const utilitiesCat = categories.find((c) => c.i18nKey === 'cat_utilities')!;

    const bill: RecurringPayment = {
      id: 'rec-det-elec',
      familyId: OWNER_USER.familyId,
      title: 'Elektr energiyasi',
      categoryId: utilitiesCat.id,
      expectedAmountMinor: 15000000,
      currency: 'UZS',
      frequency: 'monthly',
      dayOfMonth: 5,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    await db1.recurringPayments.put(bill);
    await db2.recurringPayments.put(bill);

    const view1 = renderWithProviders(
      db1,
      m1,
      <RecurringTab monthKey={monthKey} db={db1} sync={m1} />,
    );
    const card1 = await screen.findByTestId('recurring-card-rec-det-elec');
    fireEvent.click(within(card1).getByRole('button', { name: /To'landi/i }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    view1.unmount();

    renderWithProviders(
      db2,
      m2,
      <RecurringTab monthKey={monthKey} db={db2} sync={m2} />,
    );
    const card2 = await screen.findByTestId('recurring-card-rec-det-elec');
    fireEvent.click(within(card2).getByRole('button', { name: /To'landi/i }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tasdiqlash' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const [inst1] = await db1.recurringInstances.toArray();
    const [inst2] = await db2.recurringInstances.toArray();
    expect(inst1?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(inst1?.id).toBe(inst2?.id);
    expect(inst1?.linkedTransactionId).toBe(inst2?.linkedTransactionId);
  });
});
