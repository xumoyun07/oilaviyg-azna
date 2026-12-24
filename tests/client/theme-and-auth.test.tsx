// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import App from '../../src/client/App';
import { siteFromSignIn } from '../../src/client/pwa/guest';
import { ThemeProvider, useTheme } from '../../src/client/context/ThemeContext';
import { DisplayCurrencyProvider, useDisplayCurrency } from '../../src/client/context/DisplayCurrencyContext';
import { ToastProvider, useToast } from '../../src/client/components/ui/Toast';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { createLocalDb, type OilaviyLocalDb } from '../../src/client/db/local-db';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import type {
  SessionUser,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
  Transaction,
} from '../../src/shared/types';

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
  memberId: 'mem-member-2',
  familyId: 'fam-1',
  familyCode: 'KRM42X',
  familyName: 'Karimovlar',
  role: 'member',
  viewScope: 'family',
  displayName: 'Madina',
  locale: 'uz',
};

function makeTx(id: string): Transaction {
  const ts = '2026-12-14T10:00:00.000Z';
  return {
    id,
    familyId: 'fam-1',
    memberId: MEMBER_USER.memberId,
    type: 'expense',
    amountMinor: 1500000,
    currency: 'UZS',
    rateToUzs: 1,
    uzsEquivalentMinor: 1500000,
    categoryId: 'cat-groceries',
    occurredOn: '2026-12-14',
    note: `Test expense ${id}`,
    paymentMethod: 'cash',
    sourceType: 'manual',
    sourceId: null,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
}

function makePullResponse(): SyncPullResponse {
  return {
    serverCursor: '2026-12-14T12:00:00.000Z',
    fullBootstrap: true,
    members: [],
    categories: [],
    transactions: [],
    budgets: [],
    debts: [],
    debtPayments: [],
    recurringPayments: [],
    recurringInstances: [],
    savingsGoals: [],
    goalContributions: [],
    rates: [
      { currency: 'UZS', rateToUzs: 1, source: 'cbu', effectiveDate: '2026-12-14' },
      { currency: 'USD', rateToUzs: 12850, source: 'cbu', effectiveDate: '2026-12-14' },
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}


function installMobileMatchMedia(): () => void {
  const original = window.matchMedia;
  const mock = vi.fn((query: string) => ({
    matches: query === '(max-width: 859px)',
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: mock,
  });
  return () => {
    if (original) {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: original,
      });
    } else {
      delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    }
  };
}

describe('Dual-Character Theme System, AppShell, AuthPage & JoinPage', () => {
  const createdDbs: OilaviyLocalDb[] = [];
  const managers: SyncManager[] = [];

  function createTestDb(suffix: string): OilaviyLocalDb {
    const db = createLocalDb(`test-ui-${suffix}-${crypto.randomUUID()}`);
    createdDbs.push(db);
    return db;
  }

  function createManager(
    db: OilaviyLocalDb,
    opts: ConstructorParameters<typeof SyncManager>[1] = {},
  ): SyncManager {
    const manager = new SyncManager(db, {
      debounceMs: 800,
      ...opts,
    });
    managers.push(manager);
    return manager;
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

  it('theme toggle switches document.documentElement.dataset.theme between light and dark and persists preference', async () => {
    const db = createTestDb('theme-toggle');

    function ThemeProbe() {
      const { theme, resolvedTheme, setTheme } = useTheme();
      const { displayCurrency, setDisplayCurrency } = useDisplayCurrency();
      return (
        <div>
          <span data-testid="theme-mode">{theme}</span>
          <span data-testid="resolved-theme">{resolvedTheme}</span>
          <span data-testid="display-currency">{displayCurrency}</span>
          <button
            type="button"
            data-testid="toggle-dark"
            onClick={() => setTheme('dark')}
          >
            Dark
          </button>
          <button
            type="button"
            data-testid="toggle-light"
            onClick={() => setTheme('light')}
          >
            Light
          </button>
          <button
            type="button"
            data-testid="set-usd"
            onClick={() => setDisplayCurrency('USD')}
          >
            USD
          </button>
        </div>
      );
    }

    render(
      <I18nProvider initialLocale="uz">
        <ThemeProvider db={db}>
          <DisplayCurrencyProvider db={db}>
            <ThemeProbe />
          </DisplayCurrencyProvider>
        </ThemeProvider>
      </I18nProvider>,
    );

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('light');

    fireEvent.click(screen.getByTestId('toggle-dark'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByTestId('theme-mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');
    expect(window.localStorage.getItem('oilaviy_theme')).toBe('dark');

    await waitFor(async () => {
      const meta = await db.meta.get('ui_theme');
      expect(meta?.value).toBe('dark');
    });

    fireEvent.click(screen.getByTestId('set-usd'));
    expect(screen.getByTestId('display-currency')).toHaveTextContent('USD');
    await waitFor(async () => {
      const currencyMeta = await db.meta.get('display_currency');
      expect(currencyMeta?.value).toBe('USD');
    });

    fireEvent.click(screen.getByTestId('toggle-light'));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem('oilaviy_theme')).toBe('light');

    await waitFor(async () => {
      const meta = await db.meta.get('ui_theme');
      expect(meta?.value).toBe('light');
    });
  });

  it('cached offline session in IndexedDB renders AppShell immediately without calling network /api/auth/me', async () => {
    const db = createTestDb('cached-offline-session');
    await db.meta.put({
      key: 'session_cache',
      value: JSON.stringify(OWNER_USER),
    });

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      throw new Error(`Unexpected network call while offline: ${url}`);
    });
    const manager = createManager(db, {
      fetcher,
      isOnline: () => false,
    });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('navigation')).toBeInTheDocument();
    });

    expect(screen.getAllByText('Anvar').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Asosiy').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Oflayn rejim').length).toBeGreaterThan(0);

    const meCalls = fetcher.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/me'),
    );
    expect(meCalls).toHaveLength(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('needs_reauth sync status opens ReauthModal over active AppShell without unmounting workspace or clearing outbox', async () => {
    const db = createTestDb('reauth-modal');
    await db.meta.put({
      key: 'session_cache',
      value: JSON.stringify(MEMBER_USER),
    });

    let online = false;
    let authenticated = false;
    const pushedOpIds: string[] = [];

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/login-pin') {
        const body = JSON.parse(String(init?.body)) as {
          familyCode: string;
          displayName: string;
          pin: string;
          turnstileToken?: string;
        };
        expect(body).toEqual({
          familyCode: MEMBER_USER.familyCode,
          displayName: MEMBER_USER.displayName,
          pin: '1234',
          turnstileToken: 'bypass-ok',
        });
        authenticated = true;
        return jsonResponse({ user: MEMBER_USER });
      }
      if (!authenticated) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url.startsWith('/api/sync/push')) {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        pushedOpIds.push(...body.operations.map((o) => o.opId));
        const resp: SyncPushResponse = {
          results: body.operations.map((op) => ({
            opId: op.opId,
            status: 'applied',
          })),
          serverCursor: '2026-12-14T12:00:00.000Z',
        };
        return jsonResponse(resp);
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(makePullResponse());
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => online,
    });

    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: 'tx-unsynced-1',
      action: 'upsert',
      payload: makeTx('tx-unsynced-1'),
    });
    await manager.writeLocalAndQueue({
      entityType: 'transaction',
      entityId: 'tx-unsynced-2',
      action: 'upsert',
      payload: makeTx('tx-unsynced-2'),
    });
    expect(await db.syncOutbox.count()).toBe(2);

    function StatefulWorkspaceProbe() {
      const [draftCount, setDraftCount] = useState(0);
      return (
        <div>
          <span data-testid="workspace-state">{draftCount}</span>
          <button
            type="button"
            data-testid="increment-draft"
            onClick={() => setDraftCount((c) => c + 1)}
          >
            Increment
          </button>
        </div>
      );
    }

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
        workspaceFallback={<StatefulWorkspaceProbe />}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('workspace-state')).toHaveTextContent('0');
    });

    fireEvent.click(screen.getByTestId('increment-draft'));
    expect(screen.getByTestId('workspace-state')).toHaveTextContent('1');

    online = true;
    await act(async () => {
      await manager.syncNow();
    });

    expect(manager.getSnapshot().status).toBe('needs_reauth');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Sessiya muddati tugadi')).toBeInTheDocument();
    // Workspace must remain mounted with local state intact & outbox preserved!
    expect(screen.getByTestId('workspace-state')).toHaveTextContent('1');
    expect(await db.syncOutbox.count()).toBe(2);

    // Re-authenticate inside ReauthModal with PIN
    const pinInput = screen.getByLabelText(/PIN-kod/i);
    fireEvent.change(pinInput, { target: { value: '1234' } });
    const modalSubmit = screen
      .getByRole('dialog')
      .querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(modalSubmit).not.toBeNull();
    fireEvent.click(modalSubmit);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    await waitFor(async () => {
      expect(await db.syncOutbox.count()).toBe(0);
    });
    expect(pushedOpIds).toHaveLength(2);
    expect(screen.getByTestId('workspace-state')).toHaveTextContent('1');
  });

  it('owner registration displays all 6 recovery codes and holds navigation until user confirms saving them', async () => {
    const db = createTestDb('owner-registration');
    const recoveryCodes = [
      'A1B2-C3D4-E5F6-G7H8',
      'J2K3-L4M5-N6P7-Q8R9',
      'S3T4-U5V6-W7X8-Y9Z2',
      'B4C5-D6E7-F8G9-H2J3',
      'K5L6-M7N8-P9Q2-R3S4',
      'T6U7-V8W9-X2Y3-Z4A5',
    ];

    let capturedRegisterBody: Record<string, unknown> | null = null;
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url === '/api/auth/register-owner') {
        capturedRegisterBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({ user: OWNER_USER, recoveryCodes }, 201);
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(makePullResponse());
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Daftarni oching' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Yangi oila ochish' }));

    fireEvent.change(screen.getByLabelText(/Oila nomi/i), {
      target: { value: 'Karimovlar' },
    });
    fireEvent.change(screen.getByLabelText(/Ismingiz/i), {
      target: { value: 'Anvar' },
    });
    fireEvent.change(screen.getByLabelText(/^Login$/i), {
      target: { value: 'anvar' },
    });
    fireEvent.change(screen.getByLabelText(/^Parol$/i), {
      target: { value: 'strong-pass-123' },
    });

    const submitBtn = screen.getByRole('button', { name: 'Yangi oila ochish' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText('Zaxira tiklash kodlari')).toBeInTheDocument();
    });

    expect(capturedRegisterBody).toMatchObject({
      familyName: 'Karimovlar',
      displayName: 'Anvar',
      login: 'anvar',
      password: 'strong-pass-123',
      language: 'uz',
      turnstileToken: 'bypass-ok',
    });

    for (const code of recoveryCodes) {
      expect(screen.getByText(code)).toBeInTheDocument();
    }

    expect(screen.getByRole('button', { name: /Nusxalash/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\.txt/i })).toBeInTheDocument();

    // Navigation to AppShell MUST be held until user clicks confirmation
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Kodlarni saqladim' }));

    await waitFor(() => {
      expect(screen.getByRole('navigation')).toBeInTheDocument();
    });

    const cached = await db.meta.get('session_cache');
    expect(cached?.value).toBeTruthy();
    expect(JSON.parse(cached!.value!)).toMatchObject({
      memberId: OWNER_USER.memberId,
      familyCode: OWNER_USER.familyCode,
    });
  });

  it('mobile auth renders a compact ledger composition, reveals passwords, and surfaces offline state', async () => {
    const restoreMatchMedia = installMobileMatchMedia();
    try {
      const db = createTestDb('mobile-signin');
      const fetcher = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') {
          return jsonResponse({ error: 'Unauthorized' }, 401);
        }
        throw new Error(`Unexpected URL: ${url}`);
      });
      const manager = createManager(db, { fetcher, isOnline: () => true });

      render(
        <App
          db={db}
          syncManagerInstance={manager}
          authApiInstance={createAuthApi(fetcher)}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Daftarni oching' })).toBeInTheDocument();
      });

      expect(screen.queryByRole('tab')).not.toBeInTheDocument();
      expect(screen.queryByText(/4 valyutali oilaviy/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Namuna: dekabr daftari/)).not.toBeInTheDocument();

      const passwordInput = screen.getByLabelText(/^Parol$/i, { selector: 'input' });
      expect(passwordInput).toHaveAttribute('type', 'password');
      fireEvent.click(screen.getByRole('button', { name: "Parolni ko'rsatish" }));
      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(screen.getByRole('button', { name: 'Parolni yashirish' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'PIN orqali kirish' }));
      expect(screen.getByLabelText(/Oila kodi/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Parol orqali kirish' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Parol orqali kirish' }));
      expect(screen.getByLabelText(/^Parol$/i, { selector: 'input' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Parolni unutdingizmi?' }));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Parolni tiklash' })).toBeInTheDocument();
      });
      expect(screen.getByLabelText(/Tiklash kodi/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Yangi parol$/i, { selector: 'input' })).toBeInTheDocument();

      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      await waitFor(() => {
        expect(screen.getByText(/Internet yo'q/)).toBeInTheDocument();
      });
    } finally {
      restoreMatchMedia();
    }
  });

  it('shows a connection-specific error when the auth server is unreachable', async () => {
    const db = createTestDb('auth-network-error');
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url === '/api/auth/login') {
        throw new TypeError('Failed to fetch');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const manager = createManager(db, { fetcher, isOnline: () => true });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Daftarni oching' })).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/^Login$/i), {
      target: { value: 'anvar' },
    });
    fireEvent.change(screen.getByLabelText(/^Parol$/i), {
      target: { value: 'strong-pass-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kirish' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Serverga ulanib bo'lmadi/),
      ).toBeInTheDocument();
    });
  });

  it('mobile registration uses the compact form and the mobile recovery-code ledger', async () => {
    const restoreMatchMedia = installMobileMatchMedia();
    try {
      const db = createTestDb('mobile-register');
      const recoveryCodes = [
        'A1B2-C3D4-E5F6-G7H8',
        'J2K3-L4M5-N6P7-Q8R9',
        'S3T4-U5V6-W7X8-Y9Z2',
        'B4C5-D6E7-F8G9-H2J3',
        'K5L6-M7N8-P9Q2-R3S4',
        'T6U7-V8W9-X2Y3-Z4A5',
      ];
      const fetcher = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') {
          return jsonResponse({ error: 'Unauthorized' }, 401);
        }
        if (url === '/api/auth/register-owner') {
          return jsonResponse({ user: OWNER_USER, recoveryCodes }, 201);
        }
        if (url.startsWith('/api/sync/pull')) {
          return jsonResponse(makePullResponse());
        }
        throw new Error(`Unexpected URL: ${url}`);
      });
      const manager = createManager(db, { fetcher, isOnline: () => true });

      render(
        <App
          db={db}
          syncManagerInstance={manager}
          authApiInstance={createAuthApi(fetcher)}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Daftarni oching' })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: 'Yangi oila ochish' }));

      expect(screen.getByRole('heading', { name: 'Yangi daftar' })).toBeInTheDocument();
      expect(screen.getAllByLabelText('Til')).toHaveLength(1);

      const loginInput = screen.getByLabelText(/^Login$/i);
      const loginHint = screen.getByText(/Bo'sh joylarsiz/);
      expect(loginInput).toHaveAttribute('aria-describedby', loginHint.id);

      fireEvent.change(screen.getByLabelText(/Oila nomi/i), {
        target: { value: 'Karimovlar' },
      });
      fireEvent.change(screen.getByLabelText(/Ismingiz/i), {
        target: { value: 'Anvar' },
      });
      fireEvent.change(screen.getByLabelText(/^Login$/i), {
        target: { value: 'anvar' },
      });
      fireEvent.change(screen.getByLabelText(/^Parol$/i, { selector: 'input' }), {
        target: { value: 'strong-pass-123' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Yangi oila ochish' }));

      await waitFor(() => {
        expect(screen.getByText('Zaxira tiklash kodlari')).toBeInTheDocument();
      });

      for (const code of recoveryCodes) {
        expect(screen.getByText(code)).toBeInTheDocument();
      }
      expect(screen.getByRole('button', { name: /Nusxalash/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /\.txt/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Kodlarni saqladim' })).toBeInTheDocument();
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    } finally {
      restoreMatchMedia();
    }
  });

  it('join route loads invite preview and authenticates member with new PIN', async () => {
    const db = createTestDb('join-route');
    window.history.pushState({}, '', '/join/invite-token-xyz');

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url === '/api/auth/invite/invite-token-xyz') {
        return jsonResponse({
          valid: true,
          familyName: 'Karimovlar',
          displayName: 'Madina',
          purpose: 'reset_pin',
        });
      }
      if (url === '/api/auth/join') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        expect(body).toEqual({ token: 'invite-token-xyz', pin: '5678' });
        return jsonResponse({ user: MEMBER_USER });
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(makePullResponse());
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Karimovlar oilasiga taklifnoma/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Madina')).toBeInTheDocument();
    expect(screen.getByText('PIN tiklash havolasi')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/PIN-kod/i), {
      target: { value: '5678' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'PIN-kodni belgilash' }));

    await waitFor(() => {
      expect(screen.getByRole('navigation')).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/');
  });

  it('AppShell header switches theme, currency, and language, and ToastProvider invokes Undo action', async () => {
    const db = createTestDb('appshell-controls-and-toast');
    await db.meta.put({
      key: 'session_cache',
      value: JSON.stringify(OWNER_USER),
    });

    const fetcher = vi.fn<typeof fetch>();
    const manager = createManager(db, {
      fetcher,
      isOnline: () => false,
    });

    const onUndo = vi.fn();

    function ToastProbe() {
      const { showToast } = useToast();
      return (
        <button
          type="button"
          data-testid="trigger-toast"
          onClick={() =>
            showToast({
              message: 'Amal saqlandi',
              actionLabel: 'Bekor qilish',
              onAction: onUndo,
              durationMs: 5000,
            })
          }
        >
          Show toast
        </button>
      );
    }

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
        workspaceFallback={<ToastProbe />}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('theme-toggle')).toBeInTheDocument();
    });

    // Toggle theme via AppShell button -> dark (Slash)
    fireEvent.click(screen.getByTestId('theme-toggle'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('oilaviy_theme')).toBe('dark');

    // Switch currency via AppShell select -> USD
    fireEvent.change(screen.getByLabelText(/Valyuta/i), {
      target: { value: 'USD' },
    });
    expect(window.localStorage.getItem('oilaviy_display_currency')).toBe('USD');

    // Switch language via AppShell select -> EN
    fireEvent.change(screen.getByLabelText(/Til/i), {
      target: { value: 'en' },
    });
    await waitFor(() => {
      expect(screen.getAllByText('Dashboard').length).toBeGreaterThan(0);
    });

    // Trigger Toast and invoke Undo action
    fireEvent.click(screen.getByTestId('trigger-toast'));
    expect(screen.getByText('Amal saqlandi')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bekor qilish' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Amal saqlandi')).not.toBeInTheDocument();
  });

  it('refreshMe updates session on server viewScope downgrade and runs bootstrapPull to purge out-of-scope Dexie rows', async () => {
    const db = createTestDb('refresh-me-scope-downgrade');
    const downgradedUser: SessionUser = {
      ...MEMBER_USER,
      viewScope: 'own',
    };
    await db.meta.put({
      key: 'session_cache',
      value: JSON.stringify(MEMBER_USER),
    });
    await db.meta.put({
      key: 'last_synced_at',
      value: '2026-12-14T09:00:00.000Z',
    });

    const memberOwnTx = makeTx('tx-own-keep');
    const otherMemberTx: Transaction = {
      ...makeTx('tx-other-purge'),
      memberId: OWNER_USER.memberId,
    };
    await db.transactions.bulkPut([memberOwnTx, otherMemberTx]);
    await db.budgets.put({
      id: 'bud-other-purge',
      familyId: 'fam-1',
      monthKey: '2026-12',
      categoryId: null,
      limitMinor: 50000000,
      currency: 'UZS',
      createdAt: '2026-12-14T08:00:00.000Z',
      updatedAt: '2026-12-14T08:00:00.000Z',
      deletedAt: null,
    });
    await db.debts.put({
      id: 'debt-other-purge',
      familyId: 'fam-1',
      kind: 'i_owe',
      debtType: 'personal',
      counterpartyName: 'Ali',
      title: 'Shared debt',
      totalAmountMinor: 10000000,
      currency: 'UZS',
      paidAmountMinor: 0,
      installmentMonths: null,
      monthlyPaymentMinor: null,
      dueDate: null,
      nextPaymentDate: null,
      status: 'active',
      note: null,
      createdAt: '2026-12-14T08:00:00.000Z',
      updatedAt: '2026-12-14T08:00:00.000Z',
      deletedAt: null,
    });

    let bootstrapPullCalled = false;
    let meCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        meCalls++;
        return jsonResponse({ user: downgradedUser });
      }
      if (url === '/api/sync/pull') {
        bootstrapPullCalled = true;
        return jsonResponse({
          ...makePullResponse(),
          fullBootstrap: true,
          transactions: [memberOwnTx],
          budgets: [],
          debts: [],
        });
      }
      if (url.startsWith('/api/sync/pull?since=')) {
        return jsonResponse({
          ...makePullResponse(),
          fullBootstrap: false,
          transactions: [],
          budgets: [],
          debts: [],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, {
      fetcher,
      isOnline: () => true,
    });

    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await waitFor(async () => {
      expect(meCalls).toBeGreaterThanOrEqual(1);
      expect(bootstrapPullCalled).toBe(true);
      const cached = await db.meta.get('session_cache');
      expect(cached?.value).toBeTruthy();
      expect(JSON.parse(cached!.value!).viewScope).toBe('own');
      expect(await db.transactions.get('tx-other-purge')).toBeUndefined();
      expect(await db.budgets.get('bud-other-purge')).toBeUndefined();
      expect(await db.debts.get('debt-other-purge')).toBeUndefined();
      expect(await db.transactions.get('tx-own-keep')).toBeDefined();
    });
  });

  it('the link «Yangi oila ochish» of the public site opens the form of a new family', async () => {
    const db = createTestDb('open-register');
    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse({ error: 'Unauthorized' }, 401));
    const open = () =>
      render(
        <App
          db={db}
          syncManagerInstance={createManager(db, { fetcher, isOnline: () => true })}
          authApiInstance={createAuthApi(fetcher)}
        />,
      );

    window.history.pushState({}, '', '/kirish?yangi=1');
    const { unmount } = open();
    expect((await screen.findAllByLabelText(/Oila nomi/i)).length).toBeGreaterThan(0);
    // «Orqaga» leads to signing in, so the site is one more step away
    expect(screen.queryByRole('link', { name: 'Gʻazna saytiga' })).toBeNull();
    unmount();

    window.history.pushState({}, '', '/kirish');
    open();
    expect((await screen.findAllByLabelText(/Login/i)).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/Oila nomi/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Gʻazna saytiga' })).toHaveAttribute('href', '/sayt/');

    // The site is not kept on the phone
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.queryByRole('link', { name: 'Gʻazna saytiga' })).toBeNull();
  });

  it('the way back to the site keeps the language', () => {
    expect(siteFromSignIn('ru', '')).toBe('/sayt/ru/');
    expect(siteFromSignIn('en', 'gazna_lang=uz-cyrl')).toBe('/sayt/en/');
    expect(siteFromSignIn('uz', 'a=1; gazna_lang=uz-cyrl')).toBe('/sayt/uz-cyrl/');
    expect(siteFromSignIn('uz', 'gazna_lang=ru')).toBe('/sayt/');
  });

  it('JoinPage offers password setup and a disclosed optional login when invite has no login', async () => {
    const db = createTestDb('join-pin-only');
    window.history.pushState({}, '', '/join/pin-only-token');

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      if (url === '/api/auth/invite/pin-only-token') {
        return jsonResponse({
          valid: true,
          familyName: 'Karimovlar',
          displayName: 'Madina',
          purpose: 'invite',
          hasLogin: false,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const manager = createManager(db, { fetcher, isOnline: () => true });
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    await screen.findByText(/Karimovlar oilasiga taklifnoma/i);
    // Secret single-use invite token must be scrubbed from browser URL bar / history
    expect(window.location.pathname).toBe('/join');
    expect(screen.getByRole('button', { name: "Parol orqali qo'shilish" })).toBeInTheDocument();
    expect(screen.getByLabelText(/PIN-kod/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Login \(ixtiyoriy\)/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: "Login qo'shish" }));
    expect(screen.getByLabelText(/Login \(ixtiyoriy\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: "Parol orqali qo'shilish" }));
    expect(screen.getByLabelText(/^Login$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Parolni belgilash' })).toBeInTheDocument();
  });

  it('AppShell header surfaces failedCount warning badge linking to /family instead of masking with Synced', async () => {
    const db = createTestDb('appshell-failed-sync');
    await db.meta.put({
      key: 'session_cache',
      value: JSON.stringify(OWNER_USER),
    });
    await db.syncOutbox.put({
      opId: 'failed-op-1',
      entityType: 'transaction',
      entityId: 'tx-fail-1',
      action: 'upsert',
      payload: makeTx('tx-fail-1') as unknown as Record<string, unknown>,
      clientUpdatedAt: '2026-12-14T10:00:00.000Z',
      createdAt: '2026-12-14T10:00:00.000Z',
      status: 'failed',
      errorMessage: 'Rejected by server',
    });

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({ user: OWNER_USER });
      }
      if (url.startsWith('/api/sync/pull')) {
        return jsonResponse(makePullResponse());
      }
      return jsonResponse({ ok: true });
    });

    const manager = createManager(db, { fetcher, isOnline: () => true });
    render(
      <App
        db={db}
        syncManagerInstance={manager}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );

    const badges = await screen.findAllByTestId('sync-failed-badge');
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0]).toHaveAttribute('href', '/family');
    expect(badges[0]).toHaveTextContent('Sinxronlash xatosi: 1');
    expect(screen.queryByText('Sinxronlandi')).not.toBeInTheDocument();
  });
});