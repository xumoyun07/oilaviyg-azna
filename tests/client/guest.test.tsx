// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/client/App';
import { createLocalDb } from '../../src/client/db/local-db';
import { belongsOnPublicSite, openPublicSite } from '../../src/client/pwa/guest';
import { createAuthApi } from '../../src/client/sync/api-client';
import { SyncManager } from '../../src/client/sync/sync-manager';
import { routeNavigation } from '../../src/client/sw-precache';

describe('where a page opens', () => {
  it.each([
    ['/', true, 'site'],
    ['/', false, 'app'],
    ['/kirish', true, 'app'],
    ['/join/abc', true, 'app'],
    ['/feed', true, 'app'],
    ['/sayt/', false, 'passthrough'],
    ['/sayt', false, 'passthrough'],
  ] as const)('%s, guest %s: %s', (path, isGuest, page) => {
    expect(routeNavigation(path, isGuest)).toBe(page);
  });

  it('sends only a guest in the browser with internet to the public site', () => {
    const guest = { pathname: '/', online: true, standalone: false };
    expect(belongsOnPublicSite(guest)).toBe(true);
    expect(belongsOnPublicSite({ ...guest, online: false })).toBe(false);
    expect(belongsOnPublicSite({ ...guest, standalone: true })).toBe(false);
    expect(belongsOnPublicSite({ ...guest, pathname: '/kirish' })).toBe(false);
  });
});

describe('leaving for the public site', () => {
  it('happens only when the site answers', async () => {
    const leave = vi.fn();
    expect(await openPublicSite(vi.fn<typeof fetch>().mockRejectedValue(new TypeError('no')), leave)).toBe(false);
    expect(leave).not.toHaveBeenCalled();
    expect(await openPublicSite(vi.fn<typeof fetch>().mockResolvedValue(new Response()), leave)).toBe(true);
    expect(leave).toHaveBeenCalledWith('/sayt/');
  });
});

describe('/kirish', () => {
  afterEach(cleanup);
  const USER = {
    memberId: 'm', familyId: 'f', familyName: 'Sinov', familyCode: 'ABCDEF', displayName: 'Anvar', login: 'anvar',
    role: 'owner', viewScope: 'family', locale: 'uz', theme: 'light',
  };
  async function open(user: typeof USER | null) {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/kirish');
    const db = createLocalDb(`guest-${crypto.randomUUID()}`);
    if (user) await db.meta.put({ key: 'session_cache', value: JSON.stringify(user) });
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    render(
      <App
        db={db}
        syncManagerInstance={new SyncManager(db, { fetcher, isOnline: () => false })}
        authApiInstance={createAuthApi(fetcher)}
      />,
    );
  }

  it('is the sign-in page for a guest', async () => {
    await open(null);
    expect(await screen.findByRole('button', { name: 'Yangi oila ochish' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/kirish');
  });

  it('is the dashboard for a signed-in person: the installed app starts here', async () => {
    await open(USER);
    expect(await screen.findByRole('heading', { name: 'Asosiy' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });
});
