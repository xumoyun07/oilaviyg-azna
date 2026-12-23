// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import App from '../../src/client/App';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { buildSeedCategories } from '../../src/shared/default-categories';
import type {
  Category,
  EffectiveRateRow,
  Member,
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

const ADMIN_USER: SessionUser = {
  memberId: 'mem-admin-2',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'admin',
  viewScope: 'family',
  displayName: 'Dilnoza',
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
      id: ADMIN_USER.memberId,
      familyId: 'fam-1',
      displayName: 'Dilnoza',
      login: 'dilnoza',
      role: 'admin',
      viewScope: 'family',
      locale: 'uz',
      hasPin: true,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    },
    {
      id: MEMBER_USER.memberId,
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

describe('QuickEntryModal & FeedPage (Lenta)', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-feed-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(
    db: OilaviyLocalDb,
    opts: ConstructorParameters<typeof SyncManager>[1] = {},
  ): SyncManager {
    const manager = new SyncManager(db, {
      debounceMs: 800,
      isOnline: () => false,
      ...opts,
    });
    managers.push(manager);
    return manager;
  }

  async function seedBaseFamilyData(
    db: OilaviyLocalDb,
    user: SessionUser,
  ): Promise<{ categories: Category[]; todayIso: string }> {
    const nowIso = new Date().toISOString();
    const todayIso = getTodayLocalIso();
    const categories = buildSeedCategories(user.familyId, nowIso, 'uz');
    await db.meta.put({ key: 'session_cache', value: JSON.stringify(user) });
    await db.members.bulkPut(makeMembers(nowIso));
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(makeRates(todayIso));
    return { categories, todayIso };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.dataset.theme = 'light';
    window.history.pushState({}, '', '/feed');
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

  it('quick-entry evaluates inline math "45000 + 15000", saves 6000000 minor UZS offline to Dexie + outbox, and Undo soft-deletes it', async () => {
    const db = createTestDb('math-and-undo');
    const { todayIso } = await seedBaseFamilyData(db, OWNER_USER);
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Amallar tarixi')).toBeInTheDocument();
    });

    // Open QuickEntryModal from AppShell's Add button
    const addButtons = screen.getAllByRole('button', { name: /Qo'shish/i });
    fireEvent.click(addButtons[0]!);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Tezkor kiritish')).toBeInTheDocument();

    // Enter inline math expression
    const amountInput = within(dialog).getByLabelText(/Summa/i);
    fireEvent.change(amountInput, { target: { value: '45000 + 15000' } });

    // Live evaluated preview should show 60 000 so'm
    expect(within(dialog).getByText(/=\s*60 000 so'm/)).toBeInTheDocument();

    // Pick category "Transport va benzin" and payment method "Naqd", add note
    const transportBtn = await within(dialog).findByRole('button', {
      name: /Transport va benzin/i,
    });
    fireEvent.click(transportBtn);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Naqd' }));
    fireEvent.change(within(dialog).getByLabelText(/Izoh/i), {
      target: { value: 'Taksi va yoqilgi' },
    });

    // Save
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Verify saved offline in Dexie transactions + syncOutbox
    const savedTxs = await db.transactions.toArray();
    expect(savedTxs).toHaveLength(1);
    const createdTx = savedTxs[0]!;
    expect(createdTx).toMatchObject({
      familyId: OWNER_USER.familyId,
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 6000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 6000000,
      occurredOn: todayIso,
      note: 'Taksi va yoqilgi',
      paymentMethod: 'cash',
      sourceType: 'manual',
      deletedAt: null,
    });

    const outboxAfterCreate = await db.syncOutbox.toArray();
    expect(outboxAfterCreate).toHaveLength(1);
    expect(outboxAfterCreate[0]).toMatchObject({
      entityType: 'transaction',
      entityId: createdTx.id,
      action: 'upsert',
    });

    // Visible on FeedPage right away
    expect(await screen.findByText('Taksi va yoqilgi')).toBeInTheDocument();

    // 5-second Undo toast should appear; clicking Undo soft-deletes it
    const undoBtn = await screen.findByRole('button', { name: 'Bekor qilish' });
    fireEvent.click(undoBtn);

    await waitFor(async () => {
      const txAfterUndo = await db.transactions.get(createdTx.id);
      expect(txAfterUndo).toBeUndefined();
    });

    const outboxAfterUndo = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outboxAfterUndo).toHaveLength(0);

    // Feed no longer displays the soft-deleted transaction
    await waitFor(() => {
      expect(screen.queryByText('Taksi va yoqilgi')).not.toBeInTheDocument();
    });
  });

  it('foreign USD entry snapshots active rate from local rates table and supports manual custom rate override', async () => {
    const db = createTestDb('usd-rate-override');
    const { categories, todayIso } = await seedBaseFamilyData(db, OWNER_USER);
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Amallar tarixi')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /Qo'shish/i })[0]!);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: /Oziq-ovqat/i });

    // Switch to Income and USD
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Daromad' }));
    await within(dialog).findByRole('button', { name: /Oylik maosh/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'USD' }));

    // Active rate from local rates table (12850) must display
    expect(within(dialog).getByText(/12\s?850/)).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Summa/i), {
      target: { value: '100' },
    });

    // UZS equivalent preview at 12850 -> 1 285 000 so'm
    expect(within(dialog).getByText(/1 285 000 so'm/)).toBeInTheDocument();

    // Open collapsible rate override and set custom bazaar rate 13000
    fireEvent.click(within(dialog).getByRole('button', { name: /Kursni o'zgartirish/i }));
    const customRateInput = within(dialog).getByLabelText(/Maxsus kurs/i);
    fireEvent.change(customRateInput, { target: { value: '13000' } });

    // Equivalent updates to 1 300 000 so'm
    expect(within(dialog).getByText(/1 300 000 so'm/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const txs = await db.transactions.toArray();
    expect(txs).toHaveLength(1);
    const usdTx = txs[0]!;
    expect(usdTx.currency).toBe('USD');
    expect(usdTx.amountMinor).toBe(10000);
    expect(usdTx.rateToUzs).toBe(13000);
    expect(usdTx.uzsEquivalentMinor).toBe(130000000);

    // Editing occurredOn on an existing transaction preserves saved rateToUzs unless user edits rate
    const txRow = await screen.findByTestId(`tx-row-${usdTx.id}`);
    fireEvent.click(txRow);
    const editDialog = await screen.findByRole('dialog');
    const dateInput = within(editDialog).getByLabelText(/Sana/i);
    const otherDay = todayIso.endsWith('01')
      ? `${todayIso.slice(0, 8)}02`
      : `${todayIso.slice(0, 8)}01`;
    fireEvent.change(dateInput, { target: { value: otherDay } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const updated = await db.transactions.get(usdTx.id);
    expect(updated?.occurredOn).toBe(otherDay);
    expect(updated?.rateToUzs).toBe(13000);
    expect(updated?.uzsEquivalentMinor).toBe(130000000);
    expect(categories.length).toBeGreaterThan(0);
  });

  it('feed filters transactions offline by search text, type, category, member, currency, and payment tag', async () => {
    const db = createTestDb('feed-filters');
    const { categories, todayIso } = await seedBaseFamilyData(db, OWNER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const transportCat = categories.find((c) => c.i18nKey === 'cat_transport')!;
    const salaryCat = categories.find((c) => c.i18nKey === 'cat_salary')!;
    const nowIso = new Date().toISOString();

    const txs: Transaction[] = [
      {
        id: 'tx-1',
        familyId: 'fam-1',
        memberId: OWNER_USER.memberId,
        type: 'expense',
        amountMinor: 5000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 5000000,
        categoryId: groceriesCat.id,
        occurredOn: todayIso,
        note: 'Chorsu bozor mevalar',
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'tx-2',
        familyId: 'fam-1',
        memberId: MEMBER_USER.memberId,
        type: 'expense',
        amountMinor: 2500,
        currency: 'USD',
        rateToUzs: 12850,
        uzsEquivalentMinor: 32125000,
        categoryId: transportCat.id,
        occurredOn: todayIso,
        note: 'Yandex Go safari',
        paymentMethod: 'card',
        sourceType: 'manual',
        sourceId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'tx-3',
        familyId: 'fam-1',
        memberId: OWNER_USER.memberId,
        type: 'income',
        amountMinor: 500000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 500000000,
        categoryId: salaryCat.id,
        occurredOn: todayIso,
        note: 'Dekabr avans',
        paymentMethod: 'card',
        sourceType: 'manual',
        sourceId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'tx-deleted',
        familyId: 'fam-1',
        memberId: OWNER_USER.memberId,
        type: 'expense',
        amountMinor: 100000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 100000,
        categoryId: groceriesCat.id,
        occurredOn: todayIso,
        note: 'Yashirin ochirilgan',
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: nowIso,
      },
    ];
    await db.transactions.bulkPut(txs);

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Chorsu bozor mevalar')).toBeInTheDocument();
    });
    expect(screen.getByText('Yandex Go safari')).toBeInTheDocument();
    expect(screen.getByText('Dekabr avans')).toBeInTheDocument();
    // Soft-deleted tombstone must NEVER render
    expect(screen.queryByText('Yashirin ochirilgan')).not.toBeInTheDocument();

    // 1. Filter by search text
    const searchInput = screen.getByPlaceholderText(/Izoh yoki kategoriya/i);
    fireEvent.change(searchInput, { target: { value: 'Yandex' } });
    expect(screen.getByText('Yandex Go safari')).toBeInTheDocument();
    expect(screen.queryByText('Chorsu bozor mevalar')).not.toBeInTheDocument();
    expect(screen.queryByText('Dekabr avans')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: '' } });
    expect(screen.getByText('Chorsu bozor mevalar')).toBeInTheDocument();

    // 2. Filter by type -> Income
    const typeGroup = screen.getByRole('group', { name: 'Tur' });
    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Daromad' }));
    expect(screen.getByText('Dekabr avans')).toBeInTheDocument();
    expect(screen.queryByText('Chorsu bozor mevalar')).not.toBeInTheDocument();

    fireEvent.click(within(typeGroup).getByRole('button', { name: 'Barchasi' }));

    // Secondary filters live in the filter sheet, matching the mobile pattern.
    fireEvent.click(screen.getByRole('button', { name: 'Filtr' }));

    // 3. Filter by category -> Groceries
    fireEvent.change(screen.getByLabelText('Kategoriya'), {
      target: { value: groceriesCat.id },
    });
    expect(screen.getByText('Chorsu bozor mevalar')).toBeInTheDocument();
    expect(screen.queryByText('Yandex Go safari')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kategoriya'), { target: { value: '' } });

    // 4. Filter by member -> Madina
    fireEvent.change(screen.getByLabelText("Oila a'zosi"), {
      target: { value: MEMBER_USER.memberId },
    });
    expect(screen.getByText('Yandex Go safari')).toBeInTheDocument();
    expect(screen.queryByText('Chorsu bozor mevalar')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Oila a'zosi"), { target: { value: '' } });

    // 5. Filter by currency -> USD
    const currencyGroup = screen.getByRole('group', { name: 'Valyuta' });
    fireEvent.click(within(currencyGroup).getByRole('button', { name: 'USD' }));
    expect(screen.getByText('Yandex Go safari')).toBeInTheDocument();
    expect(screen.queryByText('Dekabr avans')).not.toBeInTheDocument();
    fireEvent.click(within(currencyGroup).getByRole('button', { name: 'Barchasi' }));

    // 6. Filter by payment tag -> Naqd
    const paymentGroup = screen.getByRole('group', { name: "To'lov turi" });
    fireEvent.click(within(paymentGroup).getByRole('button', { name: 'Naqd' }));
    expect(screen.getByText('Chorsu bozor mevalar')).toBeInTheDocument();
    expect(screen.queryByText('Yandex Go safari')).not.toBeInTheDocument();
    expect(screen.queryByText('Dekabr avans')).not.toBeInTheDocument();

    // Ensure current month key helper is valid
    expect(getCurrentMonthKey()).toMatch(/^\d{4}-\d{2}$/);
  });

  it("member sees no edit/delete actions on another member's transaction while admin can edit and soft-delete it", async () => {
    const db = createTestDb('rbac-feed');
    const { categories, todayIso } = await seedBaseFamilyData(db, MEMBER_USER);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const nowIso = new Date().toISOString();

    const ownerTx: Transaction = {
      id: 'tx-owner-1',
      familyId: 'fam-1',
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 4000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 4000000,
      categoryId: groceriesCat.id,
      occurredOn: todayIso,
      note: 'Anvar xaridi',
      paymentMethod: 'card',
      sourceType: 'manual',
      sourceId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    const memberOwnTx: Transaction = {
      id: 'tx-member-1',
      familyId: 'fam-1',
      memberId: MEMBER_USER.memberId,
      type: 'expense',
      amountMinor: 2000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 2000000,
      categoryId: groceriesCat.id,
      occurredOn: todayIso,
      note: 'Madina xaridi',
      paymentMethod: 'cash',
      sourceType: 'manual',
      sourceId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.transactions.bulkPut([ownerTx, memberOwnTx]);

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    const { unmount } = render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Anvar xaridi')).toBeInTheDocument();
      expect(screen.getByText('Madina xaridi')).toBeInTheDocument();
    });

    const ownerRow = screen.getByTestId('tx-row-tx-owner-1');
    const ownRow = screen.getByTestId('tx-row-tx-member-1');

    // Member sees NO edit/delete controls on owner's transaction
    expect(within(ownerRow).queryByRole('button', { name: 'Tahrirlash' })).not.toBeInTheDocument();
    expect(within(ownerRow).queryByRole('button', { name: "O'chirish" })).not.toBeInTheDocument();

    // Clicking owner's row as member does NOT open edit modal
    fireEvent.click(ownerRow);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Member DOES see edit/delete controls on her own transaction
    expect(within(ownRow).getByRole('button', { name: 'Tahrirlash' })).toBeInTheDocument();
    expect(within(ownRow).getByRole('button', { name: "O'chirish" })).toBeInTheDocument();

    unmount();

    // Switch session to ADMIN_USER
    await db.meta.put({ key: 'session_cache', value: JSON.stringify(ADMIN_USER) });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('tx-row-tx-owner-1')).toBeInTheDocument();
    });

    const ownerRowAsAdmin = screen.getByTestId('tx-row-tx-owner-1');
    // Admin can edit owner's transaction
    fireEvent.click(within(ownerRowAsAdmin).getByRole('button', { name: 'Tahrirlash' }));
    const editDialog = await screen.findByRole('dialog');
    expect(within(editDialog).getByText('Amalni tahrirlash')).toBeInTheDocument();
    fireEvent.change(within(editDialog).getByLabelText(/Izoh/i), {
      target: { value: 'Admin tahrirladi' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Admin tahrirladi')).toBeInTheDocument();

    // Admin can soft-delete owner's transaction
    const updatedOwnerRow = screen.getByTestId('tx-row-tx-owner-1');
    fireEvent.click(within(updatedOwnerRow).getByRole('button', { name: "O'chirish" }));

    await waitFor(async () => {
      const deleted = await db.transactions.get('tx-owner-1');
      expect(deleted?.deletedAt).not.toBeNull();
    });
    await waitFor(() => {
      expect(screen.queryByText('Admin tahrirladi')).not.toBeInTheDocument();
    });
  });

  it('UZS shortcut chips (+000, 50 000) work, linked transaction deletion prompts confirmation, and viewScope=own hides other members', async () => {
    const db = createTestDb('chips-linked-viewscope');
    const ownScopeMember: SessionUser = {
      ...MEMBER_USER,
      viewScope: 'own',
    };
    const { categories, todayIso } = await seedBaseFamilyData(db, ownScopeMember);
    const groceriesCat = categories.find((c) => c.i18nKey === 'cat_groceries')!;
    const nowIso = new Date().toISOString();

    await db.transactions.bulkPut([
      {
        id: 'tx-other-hidden',
        familyId: 'fam-1',
        memberId: OWNER_USER.memberId,
        type: 'expense',
        amountMinor: 3000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 3000000,
        categoryId: groceriesCat.id,
        occurredOn: todayIso,
        note: 'Boshqa azo yozuvi',
        paymentMethod: 'cash',
        sourceType: 'manual',
        sourceId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
      {
        id: 'tx-linked-goal',
        familyId: 'fam-1',
        memberId: ownScopeMember.memberId,
        type: 'expense',
        amountMinor: 5000000,
        currency: 'UZS',
        rateToUzs: 1,
        uzsEquivalentMinor: 5000000,
        categoryId: groceriesCat.id,
        occurredOn: todayIso,
        note: 'Maqsadga otkazma',
        paymentMethod: 'card',
        sourceType: 'goal',
        sourceId: 'goal-1',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      },
    ]);

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Maqsadga otkazma')).toBeInTheDocument();
    });
    // viewScope=own hides other member's transaction AND hides Member filter select
    expect(screen.queryByText('Boshqa azo yozuvi')).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Oila a'zosi")).not.toBeInTheDocument();

    // Deleting a linked transaction opens confirmation dialog instead of deleting immediately
    const linkedRow = screen.getByTestId('tx-row-tx-linked-goal');
    fireEvent.click(within(linkedRow).getByRole('button', { name: "O'chirish" }));
    const confirmDialog = await screen.findByRole('dialog');
    expect(within(confirmDialog).getByText(/Maqsad/)).toBeInTheDocument();
    expect((await db.transactions.get('tx-linked-goal'))?.deletedAt).toBeNull();

    // Confirming soft-deletes it
    fireEvent.click(within(confirmDialog).getByRole('button', { name: "O'chirish" }));
    await waitFor(async () => {
      expect((await db.transactions.get('tx-linked-goal'))?.deletedAt).not.toBeNull();
    });

    // Test +000 and 50 000 UZS shortcut chips in QuickEntryModal
    fireEvent.click(screen.getAllByRole('button', { name: /Qo'shish/i })[0]!);
    const entryDialog = await screen.findByRole('dialog');
    await within(entryDialog).findByRole('button', { name: /Oziq-ovqat/i });

    const amountInput = within(entryDialog).getByLabelText(/Summa/i) as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '25' } });
    fireEvent.click(within(entryDialog).getByRole('button', { name: '+000' }));
    expect(amountInput.value).toBe('25000');

    fireEvent.click(within(entryDialog).getByRole('button', { name: '50 000' }));
    expect(amountInput.value).toBe('50000');

    fireEvent.click(within(entryDialog).getByRole('button', { name: 'Saqlash' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const memberTxs = await db.transactions
      .filter((tx) => tx.deletedAt === null && tx.memberId === ownScopeMember.memberId)
      .toArray();
    expect(memberTxs).toHaveLength(1);
    expect(memberTxs[0]?.amountMinor).toBe(5000000);
  });

  it('deleting a goal-linked expense atomically soft-deletes both transaction and goal_contribution and Undo restores both', async () => {
    const db = createTestDb('linked-goal-atomic-delete-undo');
    const { categories, todayIso } = await seedBaseFamilyData(db, OWNER_USER);
    const savingsCat =
      categories.find((c) => c.i18nKey === 'cat_savings_deposit') ??
      categories.find((c) => c.type === 'expense')!;
    const nowIso = new Date().toISOString();

    await db.savingsGoals.put({
      id: 'goal-parent-1',
      familyId: 'fam-1',
      title: 'Taʼtil',
      targetAmountMinor: 10000000,
      currentAmountMinor: 5000000,
      currency: 'UZS',
      targetDate: null,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    await db.goalContributions.put({
      id: 'contrib-goal-1',
      familyId: 'fam-1',
      goalId: 'goal-parent-1',
      memberId: OWNER_USER.memberId,
      direction: 'deposit',
      amountMinor: 5000000,
      currency: 'UZS',
      rateToUzs: 1,
      appliedParentAmountMinor: 5000000,
      contributedOn: todayIso,
      linkedTransactionId: 'tx-goal-1',
      note: 'Taʼtil jamgʻarmasi',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    await db.transactions.put({
      id: 'tx-goal-1',
      familyId: 'fam-1',
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 5000000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 5000000,
      categoryId: savingsCat.id,
      occurredOn: todayIso,
      note: 'Taʼtil jamgʻarmasi',
      paymentMethod: null,
      sourceType: 'goal',
      sourceId: 'contrib-goal-1',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const row = await screen.findByTestId('tx-row-tx-goal-1');
    fireEvent.click(within(row).getByRole('button', { name: "O'chirish" }));

    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: "O'chirish" }));

    await waitFor(async () => {
      const tx = await db.transactions.get('tx-goal-1');
      const contrib = await db.goalContributions.get('contrib-goal-1');
      const goal = await db.savingsGoals.get('goal-parent-1');
      expect(tx?.deletedAt).not.toBeNull();
      expect(contrib?.deletedAt).not.toBeNull();
      expect(goal?.currentAmountMinor).toBe(0);
    });

    const undoBtn = await screen.findByRole('button', { name: 'Bekor qilish' });
    fireEvent.click(undoBtn);

    await waitFor(async () => {
      const tx = await db.transactions.get('tx-goal-1');
      const contrib = await db.goalContributions.get('contrib-goal-1');
      const goal = await db.savingsGoals.get('goal-parent-1');
      expect(tx?.deletedAt).toBeNull();
      expect(contrib?.deletedAt).toBeNull();
      expect(goal?.currentAmountMinor).toBe(5000000);
    });

    const outbox = await db.syncOutbox.orderBy('createdAt').toArray();
    expect(outbox.map((o) => `${o.action}:${o.entityType}:${o.entityId}`)).toEqual([
      'upsert:transaction:tx-goal-1',
      'upsert:goal_contribution:contrib-goal-1',
    ]);
  });

  it('locks financial fields when editing a goal-linked transaction while permitting note edits', async () => {
    const db = createTestDb('linked-edit-lock');
    const { categories, todayIso } = await seedBaseFamilyData(db, OWNER_USER);
    const savingsCat =
      categories.find((c) => c.i18nKey === 'cat_savings_deposit') ??
      categories.find((c) => c.type === 'expense')!;
    const nowIso = new Date().toISOString();

    await db.transactions.put({
      id: 'tx-goal-edit-1',
      familyId: 'fam-1',
      memberId: OWNER_USER.memberId,
      type: 'expense',
      amountMinor: 7500000,
      currency: 'UZS',
      rateToUzs: 1,
      uzsEquivalentMinor: 7500000,
      categoryId: savingsCat.id,
      occurredOn: todayIso,
      note: 'Old goal note',
      paymentMethod: 'card',
      sourceType: 'goal',
      sourceId: 'contrib-goal-edit-1',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    });

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const row = await screen.findByTestId('tx-row-tx-goal-edit-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Tahrirlash' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('linked-tx-edit-hint')).toBeInTheDocument();

    const amountInput = within(dialog).getByLabelText(/Summa/i) as HTMLInputElement;
    expect(amountInput).toBeDisabled();
    expect(within(dialog).getByRole('tab', { name: 'Xarajat' })).toBeDisabled();
    expect(within(dialog).getByRole('tab', { name: 'Daromad' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'USD' })).toBeDisabled();

    // Note remains editable
    const noteInput = within(dialog).getByLabelText(/Izoh/i);
    fireEvent.change(noteInput, { target: { value: 'New goal note' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const updated = await db.transactions.get('tx-goal-edit-1');
    expect(updated?.note).toBe('New goal note');
    expect(updated?.amountMinor).toBe(7500000);
    expect(updated?.type).toBe('expense');
    expect(updated?.currency).toBe('UZS');
  });

  it('opens the digits keyboard with math operator chips and blocks missing foreign currency rate fallback to 1', async () => {
    const db = createTestDb('operators-and-missing-rate');
    await seedBaseFamilyData(db, OWNER_USER);
    // Remove USD rate to simulate missing CBU rate
    await db.rates.delete('USD');

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Amallar tarixi')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /Qo'shish/i })[0]!);
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: /Oziq-ovqat/i });

    const amountInput = within(dialog).getByLabelText(/Summa/i) as HTMLInputElement;
    expect(amountInput).toHaveAttribute('inputmode', 'decimal');

    // Use operator chips to build "10 + 5"
    fireEvent.change(amountInput, { target: { value: '10' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '+' }));
    fireEvent.change(amountInput, { target: { value: `${amountInput.value}5` } });
    expect(within(dialog).getByText(/=\s*15 so'm/)).toBeInTheDocument();

    // Switch to USD with missing rate -> custom rate input auto-expands and submit is blocked
    fireEvent.click(within(dialog).getByRole('button', { name: 'USD' }));
    const customRateInput = await within(dialog).findByLabelText(/Maxsus kurs \(1 USD/i);
    expect(customRateInput).toHaveValue('');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /USD uchun 0 dan katta kurs kiriting/i,
    );
    expect(await db.transactions.count()).toBe(0);

    // Provide a valid positive custom rate -> saves with 12900, never 1
    fireEvent.change(customRateInput, { target: { value: '12900' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const saved = await db.transactions.toArray();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.currency).toBe('USD');
    expect(saved[0]?.rateToUzs).toBe(12900);
    expect(saved[0]?.uzsEquivalentMinor).toBe(19350000);
  });

  it('shows why a sum was not saved right at the field, and keeps what was typed when the form is closed by accident', async () => {
    const db = createTestDb('draft-and-error');
    await seedBaseFamilyData(db, OWNER_USER);
    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, { fetcher, isOnline: () => false });
    render(
      <App db={db} syncManagerInstance={manager} authApiInstance={createAuthApi(fetcher)} />,
    );
    await screen.findByText('Amallar tarixi');
    const openEntry = () =>
      fireEvent.click(screen.getAllByRole('button', { name: /Qo'shish/i })[0]!);

    openEntry();
    let dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: /Oziq-ovqat/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText('Summa')).toHaveAttribute('aria-invalid', 'true');
    });
    expect(within(dialog).getByLabelText('Summa')).toHaveFocus();

    fireEvent.change(within(dialog).getByLabelText('Summa'), { target: { value: '45000' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    openEntry();
    dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText('Summa')).toHaveValue('45000'));

    // «Bekor qilish» is a decision: the next form is empty
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bekor qilish' }));
    openEntry();
    dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText('Summa')).toHaveValue(''));
  });
});
