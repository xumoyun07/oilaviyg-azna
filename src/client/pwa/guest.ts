import { PUBLIC_SITE_PATH, SITE_LANGUAGE_COOKIE, publicSitePath } from '../../shared/paths';
import type { Locale } from '../../shared/types';
import { GUEST_CACHE, GUEST_MARK } from '../sw-precache';

/** Tells the service worker whether the address / belongs to the public site or to the family book. */
export async function rememberGuest(isGuest: boolean): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    if (!isGuest) {
      await caches.delete(GUEST_CACHE);
      return;
    }
    const cache = await caches.open(GUEST_CACHE);
    await cache.put(GUEST_MARK, new Response('1'));
  } catch {
    // Without the mark the service worker opens the app, and the app sends a guest to the site itself
  }
}

/** The site in the language of the sign-in page. The app has no Cyrillic, so a reader of it is known by the cookie of the site. */
export function siteFromSignIn(locale: Locale, cookies: string = document.cookie): string {
  if (locale !== 'uz') return publicSitePath(locale);
  const cyrillic = cookies.split('; ').includes(`${SITE_LANGUAGE_COOKIE}=uz-cyrl`);
  return publicSitePath(cyrillic ? 'uz-cyrl' : undefined);
}

export interface GuestEnvironment {
  pathname: string;
  online: boolean;
  standalone: boolean;
}

/** A guest who got the app at / (an old service worker, a dead cookie) belongs on the public site. */
export function belongsOnPublicSite(env: GuestEnvironment): boolean {
  return env.pathname === '/' && env.online && !env.standalone;
}

/** A phone often thinks it is online on a dead network, so the site is asked first. False: stay in the app. */
export async function openPublicSite(
  fetcher: typeof fetch = fetch,
  leave: (path: string) => void = (path) => window.location.replace(path),
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const answer = await fetcher(PUBLIC_SITE_PATH, { method: 'HEAD', signal: controller.signal });
    if (!answer.ok) return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
  leave(PUBLIC_SITE_PATH);
  return true;
}
