// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import App from '../../src/client/App';
import { ToastProvider } from '../../src/client/components/ui';
import { DisplayCurrencyProvider } from '../../src/client/context/DisplayCurrencyContext';
import { SessionProvider } from '../../src/client/context/SessionContext';
import { ThemeProvider } from '../../src/client/context/ThemeContext';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { FamilyPage } from '../../src/client/pages/FamilyPage';
import {
  normalizePrecacheManifest,
  shouldFetchPrecacheEntry,
} from '../../src/client/sw-precache';
import { createAuthApi, createFamilyApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { buildSeedCategories } from '../../src/shared/default-categories';
import type {
  EffectiveRateRow,
  Member,
  SessionUser,
} from '../../src/shared/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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
  memberId: 'mem-admin-1',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'admin',
  viewScope: 'family',
  displayName: 'Dilnoza',
  locale: 'uz',
};

const MEMBER_USER: SessionUser = {
  memberId: 'mem-member-1',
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
      login: null,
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

function makeRates(todayIso = '2026-12-19'): EffectiveRateRow[] {
  return [
    { currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: todayIso },
    { currency: 'USD', rateToUzs: 12850, source: 'cbu', effectiveDate: todayIso },
    { currency: 'RUB', rateToUzs: 135, source: 'cbu', effectiveDate: todayIso },
    { currency: 'EUR', rateToUzs: 13900, source: 'cbu', effectiveDate: todayIso },
  ];
}

describe('FamilyPage (Oila & Sozlamalar)', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-family-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(
    db: OilaviyLocalDb,
    online = true,
    fetcher: typeof fetch = vi.fn<typeof fetch>(),
  ): SyncManager {
    const manager = new SyncManager(db, {
      debounceMs: 800,
      fetcher,
      isOnline: () => online,
    });
    managers.push(manager);
    return manager;
  }

  async function seedUser(db: OilaviyLocalDb, user: SessionUser) {
    const nowIso = '2026-12-19T08:00:00.000Z';
    const categories = buildSeedCategories(user.familyId, nowIso, 'uz');
    const members = makeMembers(nowIso);
    const rates = makeRates();

    await db.meta.put({ key: 'session_cache', value: JSON.stringify(user) });
    await db.members.bulkPut(members);
    await db.categories.bulkPut(categories);
    await db.rates.bulkPut(rates);
    return { nowIso, categories, members, rates };
  }

  function renderFamilyPage(
    db: OilaviyLocalDb,
    manager: SyncManager,
    familyFetcher: typeof fetch,
    authFetcher: typeof fetch = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true })),
  ) {
    return render(
      <I18nProvider initialLocale="uz">
        <ThemeProvider db={db} initialTheme="light">
          <DisplayCurrencyProvider db={db} initialCurrency="UZS">
            <ToastProvider>
              <SessionProvider
                db={db}
                syncManagerInstance={manager}
                authApiInstance={createAuthApi(authFetcher)}
              >
                <FamilyPage
                  db={db}
                  sync={manager}
                  familyApiInstance={createFamilyApi(familyFetcher)}
                />
              </SessionProvider>
            </ToastProvider>
          </DisplayCurrencyProvider>
        </ThemeProvider>
      </I18nProvider>,
    );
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

  it('member sees personal preferences (language, theme, currency, sync, logout) but NO admin member management, invite, rate override, or recovery code controls', async () => {
    const db = createTestDb('member-view');
    await seedUser(db, MEMBER_USER);
    const manager = createManager(db, false);
    const familyFetcher = vi.fn<typeof fetch>();
    const authFetcher = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));

    renderFamilyPage(db, manager, familyFetcher, authFetcher);

    // Wait for session hydration and Family info badge
    await screen.findByText('Karimovlar');
    expect(screen.getByText("A'zo")).toBeInTheDocument();
    expect(screen.getByText('Butun oila')).toBeInTheDocument();

    // Personal preferences visible: Language, Theme, Display Currency
    expect(screen.getByLabelText('Til')).toBeInTheDocument();
    expect(screen.getByLabelText("Ko'rinish")).toBeInTheDocument();
    expect(screen.getByLabelText('Valyuta')).toBeInTheDocument();

    // Theme & Display Currency work
    fireEvent.click(
      within(screen.getByLabelText("Ko'rinish")).getByRole('button', { name: "Qorong'i" }),
    );
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark');
    });

    const usd = within(screen.getByLabelText('Valyuta')).getByRole('button', { name: 'USD' });
    fireEvent.click(usd);
    expect(usd).toHaveAttribute('aria-pressed', 'true');

    // Sync & Logout buttons visible
    const syncBtn = screen.getByRole('button', { name: 'Hozir sinxronlash' });
    expect(syncBtn).toBeInTheDocument();
    const syncSpy = vi.spyOn(manager, 'syncNow');
    fireEvent.click(syncBtn);
    expect(syncSpy).toHaveBeenCalledTimes(1);

    const logoutBtn = screen.getByRole('button', { name: 'Chiqish' });
    expect(logoutBtn).toBeInTheDocument();

    // NO admin member management, invite, category management, rate override, or recovery code controls
    expect(screen.queryByText("A'zo taklif qilish")).not.toBeInTheDocument();
    expect(screen.queryByText("Oila a'zolari")).not.toBeInTheDocument();
    expect(screen.queryByText('Kursni saqlash')).not.toBeInTheDocument();
    expect(screen.queryByText('Tiklash kodlarini yangilash')).not.toBeInTheDocument();
    expect(screen.queryByText("Kategoriya qo'shish")).not.toBeInTheDocument();
  });

  it('admin can invite a member, toggle a member viewScope (family <-> own), and generate a PIN reset link, while controls on the owner row remain protected/disabled and owner recovery codes section is hidden', async () => {
    const db = createTestDb('admin-rbac');
    const { members } = await seedUser(db, ADMIN_USER);
    let serverMembers = [...members];

    const manager = createManager(db, false);
    const familyFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/family/members' && method === 'GET') {
        return jsonResponse({ members: serverMembers });
      }
      if (url === '/api/family/rates' && method === 'GET') {
        return jsonResponse({ rates: makeRates() });
      }
      if (url === '/api/family/members' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          displayName: string;
          role: 'member' | 'admin';
          viewScope: 'family' | 'own';
        };
        const invited: Member = {
          id: 'mem-invited-4',
          familyId: 'fam-1',
          displayName: body.displayName,
          login: null,
          role: body.role,
          viewScope: body.viewScope,
          locale: 'uz',
          hasPin: false,
          isActive: true,
          createdAt: '2026-12-19T10:00:00.000Z',
          updatedAt: '2026-12-19T10:00:00.000Z',
          deletedAt: null,
        };
        serverMembers = [...serverMembers, invited];
        return jsonResponse(
          {
            member: invited,
            inviteToken: 'tok_invite_xyz',
            invitePath: '/join/tok_invite_xyz',
          },
          201,
        );
      }
      if (url === `/api/family/members/${MEMBER_USER.memberId}` && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as Partial<Member>;
        serverMembers = serverMembers.map((m) =>
          m.id === MEMBER_USER.memberId ? { ...m, ...body } : m,
        );
        return jsonResponse({
          member: serverMembers.find((m) => m.id === MEMBER_USER.memberId),
        });
      }
      if (
        url === `/api/family/members/${MEMBER_USER.memberId}/reset-pin` &&
        method === 'POST'
      ) {
        return jsonResponse({
          resetToken: 'tok_reset_123',
          invitePath: '/join/tok_reset_123',
        });
      }
      return jsonResponse({ error: 'Unhandled mock request' }, 500);
    });

    renderFamilyPage(db, manager, familyFetcher);

    // Owner Recovery Codes section MUST be hidden for admin
    await screen.findByText('Anvar');
    expect(screen.queryByText('Tiklash kodlarini yangilash')).not.toBeInTheDocument();

    // Family code is masked by default and reveals/hides on toggle
    const codeDisplay = screen.getByTestId('family-code-value');
    expect(codeDisplay.textContent).not.toContain(ADMIN_USER.familyCode);
    expect(codeDisplay.textContent).toBe('••••••');
    fireEvent.click(screen.getByRole('button', { name: "Kodni ko'rsatish" }));
    expect(codeDisplay.textContent).toBe(ADMIN_USER.familyCode);
    fireEvent.click(screen.getByRole('button', { name: 'Kodni yashirish' }));
    expect(codeDisplay.textContent).toBe('••••••');

    // Owner row controls must remain protected/disabled for admin
    const ownerRow = screen.getByTestId(`member-row-${OWNER_USER.memberId}`);
    const ownerRoleSelect = within(ownerRow).queryByLabelText('Rol');
    const ownerScopeSelect = within(ownerRow).queryByLabelText("Ko'rish huquqi");
    const ownerResetBtn = within(ownerRow).queryByRole('button', { name: /PIN/i });
    const ownerRemoveBtn = within(ownerRow).queryByRole('button', {
      name: /o'chirish/i,
    });
    if (ownerRoleSelect) expect(ownerRoleSelect).toBeDisabled();
    if (ownerScopeSelect) expect(ownerScopeSelect).toBeDisabled();
    if (ownerResetBtn) expect(ownerResetBtn).toBeDisabled();
    expect(ownerRemoveBtn).toBeNull();

    // Admin invites a new member
    fireEvent.click(screen.getByRole('button', { name: "A'zo taklif qilish" }));
    const inviteNameInput = await screen.findByLabelText("A'zo ismi");
    fireEvent.change(inviteNameInput, { target: { value: 'Jasur' } });
    fireEvent.change(screen.getByLabelText("Ko'rish huquqi", { selector: '#invite-scope' }), {
      target: { value: 'own' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tasdiqlash' }));

    // Invite link is masked by default and reveals on toggle
    const inviteLinkEl = await screen.findByTestId('generated-link-value');
    expect(inviteLinkEl.textContent).toContain('/join/••••••••');
    expect(inviteLinkEl.textContent).not.toContain('tok_invite_xyz');
    fireEvent.click(screen.getByRole('button', { name: "Havolani ko'rsatish" }));
    expect(inviteLinkEl.textContent).toContain('/join/tok_invite_xyz');
    expect(screen.getByText('Jasur')).toBeInTheDocument();

    // Admin toggles Madina's viewScope (family -> own)
    const madinaRow = screen.getByTestId(`member-row-${MEMBER_USER.memberId}`);
    const madinaScopeSelect = within(madinaRow).getByLabelText("Ko'rish huquqi");
    fireEvent.change(madinaScopeSelect, { target: { value: 'own' } });

    await waitFor(async () => {
      const updated = await db.members.get(MEMBER_USER.memberId);
      expect(updated?.viewScope).toBe('own');
      const ops = await db.syncOutbox.toArray();
      expect(
        ops.some(
          (op) =>
            op.entityType === 'member_role' &&
            op.entityId === MEMBER_USER.memberId &&
            (op.payload as { viewScope?: string }).viewScope === 'own',
        ),
      ).toBe(true);
    });

    // Admin generates PIN reset link for Madina (wait until patch finishes)
    const resetPinBtn = within(madinaRow).getByRole('button', {
      name: /PIN tiklash/i,
    });
    await waitFor(() => {
      expect(resetPinBtn).not.toBeDisabled();
    });
    fireEvent.click(resetPinBtn);

    // PIN reset link is masked by default and reveals on toggle
    await waitFor(() => {
      expect(screen.getByTestId('generated-link-value').textContent).toContain(
        '/join/••••••••',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: "Havolani ko'rsatish" }));
    await screen.findByText(/\/join\/tok_reset_123/);
    expect(familyFetcher).toHaveBeenCalledWith(
      `/api/family/members/${MEMBER_USER.memberId}/reset-pin`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('owner/admin manual exchange rate override calls PUT /api/family/rates/:currency, updates local Dexie rates table, and reset-to-CBU calls DELETE /api/family/rates/:currency', async () => {
    const db = createTestDb('rates-override');
    await seedUser(db, OWNER_USER);
    const manager = createManager(db, false);

    let currentRates: EffectiveRateRow[] = makeRates();

    const familyFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/family/members' && method === 'GET') {
        return jsonResponse({ members: makeMembers('2026-12-19T08:00:00.000Z') });
      }
      if (url === '/api/family/rates' && method === 'GET') {
        return jsonResponse({ rates: currentRates });
      }
      if (url === '/api/family/rates/USD' && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { rateToUzs: number };
        currentRates = currentRates.map((r) =>
          r.currency === 'USD'
            ? { ...r, rateToUzs: body.rateToUzs, source: 'manual' }
            : r,
        );
        return jsonResponse({ rates: currentRates });
      }
      if (url === '/api/family/rates/USD' && method === 'DELETE') {
        currentRates = makeRates();
        return jsonResponse({ rates: currentRates });
      }
      return jsonResponse({ error: 'Unhandled' }, 500);
    });

    renderFamilyPage(db, manager, familyFetcher);

    const usdCard = await screen.findByTestId('rate-row-USD');
    const usdInput = within(usdCard).getByLabelText(/USD/i);
    fireEvent.change(usdInput, { target: { value: '13100' } });
    fireEvent.click(within(usdCard).getByRole('button', { name: 'Kursni saqlash' }));

    await waitFor(async () => {
      const storedUsd = await db.rates.get('USD');
      expect(storedUsd?.rateToUzs).toBe(13100);
      expect(storedUsd?.source).toBe('manual');
    });
    const rateOps = await db.syncOutbox.toArray();
    expect(
      rateOps.some(
        (op) =>
          op.entityType === 'rate_override' &&
          op.entityId === 'USD' &&
          op.action === 'upsert' &&
          (op.payload as { rateToUzs?: number }).rateToUzs === 13100,
      ),
    ).toBe(true);

    const resetBtn = await within(usdCard).findByRole('button', {
      name: 'MB kursiga qaytarish',
    });
    fireEvent.click(resetBtn);

    await waitFor(async () => {
      const storedUsd = await db.rates.get('USD');
      expect(storedUsd?.rateToUzs).toBe(12850);
      expect(storedUsd?.source).toBe('cbu');
    });
    expect(await db.syncOutbox.count()).toBe(0);
  });

  it('owner can create/archive custom categories offline via syncManager and regenerate 6 owner recovery codes', async () => {
    const db = createTestDb('owner-categories-recovery');
    await seedUser(db, OWNER_USER);
    const manager = createManager(db, false);

    const regeneratedCodes = [
      'ABCD-1111',
      'EFGH-2222',
      'IJKL-3333',
      'MNOP-4444',
      'QRST-5555',
      'UVWX-6666',
    ];

    const familyFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/family/members' && method === 'GET') {
        return jsonResponse({ members: makeMembers('2026-12-19T08:00:00.000Z') });
      }
      if (url === '/api/family/rates' && method === 'GET') {
        return jsonResponse({ rates: makeRates() });
      }
      if (url === '/api/family/recovery-codes/regenerate' && method === 'POST') {
        return jsonResponse({ recoveryCodes: regeneratedCodes });
      }
      return jsonResponse({ error: 'Unhandled' }, 500);
    });

    renderFamilyPage(db, manager, familyFetcher);

    // Create custom category offline
    await screen.findByText('Kategoriyalar');
    fireEvent.click(screen.getByRole('button', { name: "Kategoriya qo'shish" }));
    const catNameInput = await screen.findByLabelText('Kategoriya nomi');
    fireEvent.change(catNameInput, { target: { value: 'Sport zali' } });
    fireEvent.click(screen.getByRole('button', { name: 'Saqlash' }));

    await screen.findByText('Sport zali', undefined, { timeout: 5000 });
    const createdCats = await db.categories
      .filter((c) => c.name === 'Sport zali')
      .toArray();
    expect(createdCats).toHaveLength(1);
    expect(createdCats[0].isArchived).toBe(false);
    expect(createdCats[0].i18nKey).toBeNull();

    const outboxAfterCreate = await db.syncOutbox
      .where('entityType')
      .equals('category')
      .toArray();
    expect(outboxAfterCreate.length).toBeGreaterThanOrEqual(1);

    // Archive the custom category offline
    const sportRow = screen.getByTestId(`category-row-${createdCats[0].id}`);
    fireEvent.click(within(sportRow).getByRole('button', { name: 'Arxivlash' }));

    await waitFor(async () => {
      const archived = await db.categories.get(createdCats[0].id);
      expect(archived?.isArchived).toBe(true);
    });

    // Regenerate 6 owner recovery codes (masked by default, revealed on toggle)
    fireEvent.click(
      screen.getByRole('button', { name: 'Tiklash kodlarini yangilash' }),
    );
    const revealCodesBtn = await screen.findByRole('button', {
      name: "Kodlarni ko'rsatish",
    });
    expect(screen.queryByText(regeneratedCodes[0])).not.toBeInTheDocument();
    fireEvent.click(revealCodesBtn);
    for (const code of regeneratedCodes) {
      await screen.findByText(code);
    }
    expect(screen.getByRole('button', { name: 'Nusxalash' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Yuklab olish/i }),
    ).toBeInTheDocument();
  });

  it('mounts FamilyPage at /family inside App', async () => {
    const db = createTestDb('app-route');
    await seedUser(db, OWNER_USER);
    const manager = createManager(db, false);
    const authFetcher = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));

    window.history.pushState({}, '', '/family');
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(authFetcher)}
      />,
    );

    await screen.findByRole('heading', { name: 'Oila boshqaruvi' });
    expect(screen.getByTestId('family-code-value')).toHaveTextContent('••••••');
    fireEvent.click(screen.getByRole('button', { name: "Kodni ko'rsatish" }));
    expect(screen.getByText('KRM42X')).toBeInTheDocument();
  });

  it('soft-deletes removed member locally in Dexie so historical transactions retain displayName', async () => {
    const db = createTestDb('soft-delete-member');
    const { members } = await seedUser(db, ADMIN_USER);
    let serverMembers = [...members];
    const manager = createManager(db, false);

    const familyFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/family/members' && method === 'GET') {
        return jsonResponse({ members: serverMembers });
      }
      if (url === '/api/family/rates' && method === 'GET') {
        return jsonResponse({ rates: makeRates() });
      }
      if (url === `/api/family/members/${MEMBER_USER.memberId}` && method === 'DELETE') {
        serverMembers = serverMembers.filter((m) => m.id !== MEMBER_USER.memberId);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ error: 'Unhandled' }, 500);
    });

    renderFamilyPage(db, manager, familyFetcher);

    const madinaRow = await screen.findByTestId(`member-row-${MEMBER_USER.memberId}`);
    fireEvent.click(
      within(madinaRow).getByRole('button', { name: "A'zoni o'chirish" }),
    );

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: "O'chirish" }));

    await waitFor(() => {
      expect(
        screen.queryByTestId(`member-row-${MEMBER_USER.memberId}`),
      ).not.toBeInTheDocument();
    });

    const softDeleted = await db.members.get(MEMBER_USER.memberId);
    expect(softDeleted).toBeDefined();
    expect(softDeleted?.displayName).toBe('Madina');
    expect(softDeleted?.isActive).toBe(false);
    expect(softDeleted?.deletedAt).not.toBeNull();
  });

  it('precache manifest normalization deduplicates duplicate URLs and honors revision updates', () => {
    const normalized = normalizePrecacheManifest([
      { url: 'favicon.svg', revision: 'rev-old' },
      { url: '/favicon.svg', revision: 'rev-new' },
      { url: 'icons/icon-192.png', revision: 'rev-icon-1' },
      { url: '/icons/icon-192.png', revision: null },
      { url: 'assets/app-abc123.js', revision: null },
    ]);

    expect(normalized).toEqual([
      { url: '/favicon.svg', revision: 'rev-new' },
      { url: '/icons/icon-192.png', revision: 'rev-icon-1' },
      { url: '/assets/app-abc123.js', revision: null },
    ]);

    expect(
      shouldFetchPrecacheEntry({ url: '/assets/app-abc123.js', revision: null }, true),
    ).toBe(false);
    expect(
      shouldFetchPrecacheEntry({ url: '/assets/app-abc123.js', revision: null }, false),
    ).toBe(true);
    expect(
      shouldFetchPrecacheEntry({ url: '/index.html', revision: 'rev-2' }, true, 'rev-1'),
    ).toBe(true);
    expect(
      shouldFetchPrecacheEntry({ url: '/index.html', revision: 'rev-2' }, true, 'rev-2'),
    ).toBe(false);
    expect(
      shouldFetchPrecacheEntry({ url: '/index.html', revision: 'rev-2' }, true, undefined),
    ).toBe(true);
  });

  it('editing a seeded category icon without changing its name preserves i18nKey non-null in Dexie', async () => {
    const db = createTestDb('preserve-i18n-key');
    const { categories } = await seedUser(db, OWNER_USER);
    const savingsCat = categories.find((c) => c.i18nKey === 'cat_savings_deposit')!;
    const manager = createManager(db, false);
    const familyFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/family/members' && method === 'GET') {
        return jsonResponse({ members: makeMembers('2026-12-19T08:00:00.000Z') });
      }
      if (url === '/api/family/rates' && method === 'GET') {
        return jsonResponse({ rates: makeRates() });
      }
      return jsonResponse({ error: 'Unhandled' }, 500);
    });

    renderFamilyPage(db, manager, familyFetcher);

    const catRow = await screen.findByTestId(`category-row-${savingsCat.id}`);
    fireEvent.click(within(catRow).getByRole('button', { name: 'Tahrirlash' }));

    const dialog = await screen.findByRole('dialog');
    // Pick a different icon without modifying the category name
    fireEvent.change(within(dialog).getByLabelText('Belgi'), {
      target: { value: 'Wallet' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(async () => {
      const updated = await db.categories.get(savingsCat.id);
      expect(updated?.icon).toBe('Wallet');
      expect(updated?.i18nKey).toBe('cat_savings_deposit');
    });

    // Explicitly renaming DOES clear i18nKey to null
    const updatedRow = await screen.findByTestId(`category-row-${savingsCat.id}`);
    fireEvent.click(within(updatedRow).getByRole('button', { name: 'Tahrirlash' }));
    const renameDialog = await screen.findByRole('dialog');
    fireEvent.change(within(renameDialog).getByLabelText('Kategoriya nomi'), {
      target: { value: 'Mening jamgarmam' },
    });
    fireEvent.click(within(renameDialog).getByRole('button', { name: 'Saqlash' }));

    await waitFor(async () => {
      const renamed = await db.categories.get(savingsCat.id);
      expect(renamed?.name).toBe('Mening jamgarmam');
      expect(renamed?.i18nKey).toBeNull();
    });
  });
});