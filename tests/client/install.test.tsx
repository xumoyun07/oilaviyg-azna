// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InstallCard } from '../../src/client/components/layout/InstallApp';
import { ToastProvider } from '../../src/client/components/ui';
import { I18nProvider } from '../../src/client/i18n/use-i18n';
import { detectInstallWay, watchInstall } from '../../src/client/pwa/install';
import { mayReloadForMissingFile } from '../../src/client/pwa/register';
import { toStorableResponse } from '../../src/client/sw-precache';

const phone = { platform: 'Linux armv8l', maxTouchPoints: 5, standalone: false, hasPrompt: false, wasInstalled: false };
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

function renderCard() {
  return render(
    <I18nProvider>
      <ToastProvider>
        <InstallCard />
      </ToastProvider>
    </I18nProvider>,
  );
}

describe('which way the app is installed', () => {
  it.each([
    ['Android Chrome with its own window', { userAgent: CHROME, hasPrompt: true }, 'prompt'],
    ['Android browser without it', { userAgent: CHROME }, 'menu'],
    ['iPhone Safari', { userAgent: SAFARI, platform: 'iPhone' }, 'ios'],
    ['iPad that calls itself a Mac', { userAgent: SAFARI.replace('iPhone; CPU iPhone', 'Macintosh; Intel Mac'), platform: 'MacIntel' }, 'ios'],
    ['Telegram on Android', { userAgent: CHROME.replace('Android 14', 'Android 14; Pixel; wv') }, 'inapp'],
    ['a page inside an iPhone app', { userAgent: SAFARI.replace(' Safari/604.1', ''), platform: 'iPhone' }, 'inapp'],
    ['already an app', { userAgent: SAFARI, platform: 'iPhone', standalone: true }, 'installed'],
    ['installed earlier, opened in the browser', { userAgent: CHROME, wasInstalled: true }, 'installed'],
    ['removed since then', { userAgent: CHROME, wasInstalled: true, hasPrompt: true }, 'prompt'],
  ])('%s', (_name, env, way) => {
    expect(detectInstallWay({ ...phone, ...env })).toBe(way);
  });
});

describe('InstallCard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('oilaviy_gazna_locale', 'uz');
  });
  afterEach(cleanup);

  it('opens the install window of the browser and leaves after the install', async () => {
    watchInstall();
    renderCard();
    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    act(() => void window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: "O'rnatish" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    act(() => void window.dispatchEvent(new Event('appinstalled')));
    await waitFor(() => expect(screen.queryByTestId('install-card')).not.toBeInTheDocument());
  });

  it('shows the steps when the browser has no install window', async () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: "O'rnatish" }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Brauzer menyusini oching');
  });

  it('stays hidden after «Later»', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Keyinroq' }));
    expect(screen.queryByTestId('install-card')).not.toBeInTheDocument();
    cleanup();
    renderCard();
    expect(screen.queryByTestId('install-card')).not.toBeInTheDocument();
  });
});

describe('opening without internet and after a release', () => {
  it('stores a redirected page as a plain one, or the browser refuses to open it', async () => {
    const redirected = new Response('<html>', { headers: { 'Content-Type': 'text/html', 'Content-Encoding': 'br' } });
    Object.defineProperty(redirected, 'redirected', { value: true });
    const stored = await toStorableResponse(redirected);
    expect(stored.redirected).toBe(false);
    expect(stored.headers.get('Content-Type')).toBe('text/html');
    expect(stored.headers.has('Content-Encoding')).toBe(false);
    expect(await stored.text()).toBe('<html>');
  });

  it('reloads once for a missing file, never in a circle', () => {
    window.sessionStorage.clear();
    expect(mayReloadForMissingFile(window.sessionStorage, 1_000_000)).toBe(true);
    expect(mayReloadForMissingFile(window.sessionStorage, 1_005_000)).toBe(false);
    expect(mayReloadForMissingFile(window.sessionStorage, 1_040_000)).toBe(true);
  });
});
