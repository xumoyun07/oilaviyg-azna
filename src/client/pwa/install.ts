import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * installed: runs as an app or was installed from this browser.
 * prompt: the browser has its own install window. ios: the Share menu. inapp: opened inside Telegram or Instagram.
 * menu: everything else, the person does it from the browser menu.
 */
export type InstallWay = 'installed' | 'prompt' | 'ios' | 'inapp' | 'menu';

export interface InstallEnvironment {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasPrompt: boolean;
  wasInstalled: boolean;
}

export function isIos(env: Pick<InstallEnvironment, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  // An iPad calls itself a Mac, only the fingers give it away
  return (
    /iPad|iPhone|iPod/.test(env.userAgent) ||
    (env.platform === 'MacIntel' && env.maxTouchPoints > 1)
  );
}

export function detectInstallWay(env: InstallEnvironment): InstallWay {
  if (env.standalone) return 'installed';
  if (env.hasPrompt) return 'prompt';
  if (env.wasInstalled) return 'installed';
  const ios = isIos(env);
  const insideApp =
    /; wv\)|Telegram|Instagram|FBAN|FBAV/.test(env.userAgent) ||
    (ios && !/Safari\//.test(env.userAgent));
  if (insideApp) return 'inapp';
  return ios ? 'ios' : 'menu';
}

const INSTALLED_KEY = 'gazna_installed';
const LATER_KEY = 'gazna_install_later';
const LATER_MS = 30 * 24 * 60 * 60 * 1000;

let promptEvent: BeforeInstallPromptEvent | null = null;
let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version += 1;
  listeners.forEach((listener) => listener());
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Private mode: the card simply comes back next time
  }
}

/** The browser offers the install window once, often before the dashboard is loaded, so it is caught at the start. */
export function watchInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    promptEvent = event as BeforeInstallPromptEvent;
    write(INSTALLED_KEY, null);
    changed();
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    write(INSTALLED_KEY, '1');
    changed();
  });
}

export function currentInstallWay(): InstallWay {
  return detectInstallWay({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone:
      (window.matchMedia?.('(display-mode: standalone)').matches ?? false) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    hasPrompt: promptEvent !== null,
    wasInstalled: read(INSTALLED_KEY) === '1',
  });
}

/** Opens the install window of the browser. It can be shown only once per event. */
export async function askToInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = promptEvent;
  if (!event) return 'unavailable';
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  } finally {
    promptEvent = null;
    changed();
  }
}

export function isInstallPutOff(now = Date.now()): boolean {
  const at = Number(read(LATER_KEY) ?? 0);
  return at > 0 && now - at < LATER_MS;
}

export function putOffInstall(): void {
  write(LATER_KEY, String(Date.now()));
  changed();
}

export function useInstall(): { way: InstallWay; putOff: boolean } {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
  return { way: currentInstallWay(), putOff: isInstallPutOff() };
}
