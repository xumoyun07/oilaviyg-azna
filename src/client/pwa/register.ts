/** Keeps the service worker fresh and brings a page that outlived a release back to life. */

const RELOAD_KEY = 'gazna_chunk_reload_at';
const RELOAD_PAUSE_MS = 30_000;
const UPDATE_PAUSE_MS = 60 * 60 * 1000;

/** True once per half a minute, so a file that is really missing cannot make the page reload for ever. */
export function mayReloadForMissingFile(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  now = Date.now(),
): boolean {
  try {
    const last = Number(storage.getItem(RELOAD_KEY) ?? 0);
    if (now - last < RELOAD_PAUSE_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** After a release the files of the old version are gone. Vite reports the miss, the page loads the new version. */
export function recoverFromMissingFiles(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (!mayReloadForMissingFile(window.sessionStorage)) return;
    event.preventDefault();
    window.location.reload();
  });
}

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;

  let touched = false;
  const markTouched = () => {
    touched = true;
  };
  window.addEventListener('pointerdown', markTouched, { once: true, capture: true });
  window.addEventListener('keydown', markTouched, { once: true, capture: true });

  // A new version took over while nobody has touched the page yet: show it at once.
  // A page in use keeps its version till the next launch, so no form is ever lost.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || touched || reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        let checkedAt = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' || !navigator.onLine) return;
          if (Date.now() - checkedAt < UPDATE_PAUSE_MS) return;
          checkedAt = Date.now();
          registration.update().catch(() => undefined);
        });
      })
      .catch(() => undefined);
  });
}

/**
 * Entries made without internet live only on this device until they are sent, so the browser is asked not to clear them.
 * Firefox answers with a question to the person, so there it is asked only in the installed app.
 */
export async function keepLocalData(): Promise<boolean> {
  const storage = navigator.storage;
  if (!storage?.persist || !storage.persisted) return false;
  try {
    if (await storage.persisted()) return true;
    const installed = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
    if (/firefox/i.test(navigator.userAgent) && !installed) return false;
    return await storage.persist();
  } catch {
    return false;
  }
}
