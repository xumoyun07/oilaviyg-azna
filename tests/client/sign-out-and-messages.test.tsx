// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { SessionProvider, useSession } from '../../src/client/context/SessionContext';
import { ThemeProvider } from '../../src/client/context/ThemeContext';
import { createLocalDb } from '../../src/client/db/local-db';
import { serverErrorText } from '../../src/client/i18n/server-error';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { ApiError, createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';

const USER = {
  memberId: 'm', familyId: 'f', familyName: 'Sinov', familyCode: 'ABCDEF', displayName: 'Anvar', login: 'anvar',
  role: 'owner', viewScope: 'family', locale: 'uz', theme: 'light',
};

describe('signing out without internet', () => {
  afterEach(cleanup);

  it('does not sign the person in again when the network returns', async () => {
    window.localStorage.clear();
    const db = createLocalDb(`sign-out-${crypto.randomUUID()}`);
    await db.meta.put({ key: 'session_cache', value: JSON.stringify(USER) });
    let online = false;
    const calls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (!online) throw new TypeError('Failed to fetch');
      calls.push(String(input));
      return new Response(JSON.stringify(String(input).includes('/logout') ? { ok: true } : { user: USER }), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    let session!: ReturnType<typeof useSession>;
    const Probe = () => {
      session = useSession();
      return null;
    };
    const manager = new SyncManager(db, { fetcher, isOnline: () => online });
    const mount = () =>
      render(
        <I18nProvider>
          <ThemeProvider>
            <SessionProvider db={db} syncManagerInstance={manager} authApiInstance={createAuthApi(fetcher)}>
              <Probe />
            </SessionProvider>
          </ThemeProvider>
        </I18nProvider>,
      );
    mount();
    await waitFor(() => expect(session.user?.displayName).toBe('Anvar'));
    await act(() => session.logout());
    expect(session.user).toBeNull();
    cleanup();

    online = true;
    mount();
    await waitFor(() => expect(calls.some((url) => url.includes('/logout'))).toBe(true));
    expect(calls[0]).toContain('/logout');
    manager.dispose();
  });
});

describe('answers of the server in the language of the person', () => {
  const t = (key: string) => key;
  it.each([
    [new ApiError(400, 'PIN must be 4 to 6 digits'), 'errors.pinInvalid'],
    [new ApiError(401, 'Invalid password'), 'auth.invalidCredentials'],
    [new ApiError(401, 'Authentication required'), 'errors.unauthorized'],
    [new ApiError(409, 'Login is already taken'), 'errors.loginTaken'],
    [new ApiError(500, 'Internal Server Error'), 'sync.serverError'],
    [new ApiError(418, 'Something in English'), 'errors.generic'],
    [new TypeError('Failed to fetch'), 'auth.networkError'],
  ])('%s', (error, key) => {
    expect(serverErrorText(error, t as Parameters<typeof serverErrorText>[1])).toBe(key);
  });
});
