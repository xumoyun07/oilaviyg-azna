import { PUBLIC_SITE_PATH } from '../shared/paths';

export interface PrecacheEntry {
  url: string;
  revision: string | null;
}

/** Normalize a precache manifest URL to start with a leading slash. */
export function toPrecacheUrl(entryUrl: string): string {
  return entryUrl.startsWith('/') ? entryUrl : `/${entryUrl}`;
}

/**
 * Deduplicate precache manifest entries by normalized pathname while
 * honoring revision updates (later or updated non-null revisions replace older ones).
 */
export function normalizePrecacheManifest(
  entries: readonly PrecacheEntry[],
): PrecacheEntry[] {
  const byUrl = new Map<string, string | null>();
  for (const entry of entries) {
    const normalizedUrl = toPrecacheUrl(entry.url);
    const prevRevision = byUrl.get(normalizedUrl);
    if (prevRevision === undefined) {
      byUrl.set(normalizedUrl, entry.revision);
    } else if (entry.revision !== null || prevRevision === null) {
      byUrl.set(normalizedUrl, entry.revision);
    }
  }
  return Array.from(byUrl.entries()).map(([url, revision]) => ({
    url,
    revision,
  }));
}

/**
 * Determine whether a precache entry should be re-fetched during SW install.
 * Unhashed entries (non-null revision) or missing entries are always re-fetched
 * with `{ cache: 'reload' }` so browser HTTP disk cache cannot serve stale files.
 */
export function shouldFetchPrecacheEntry(
  entry: PrecacheEntry,
  hasCachedCopy: boolean,
  previousRevision?: string | null,
): boolean {
  if (!hasCachedCopy) return true;
  if (entry.revision === null) return false;
  if (previousRevision === undefined) return true;
  return previousRevision !== entry.revision;
}

/**
 * The host answers /index.html with a redirect to /. A browser refuses to open a page from a response that was
 * redirected, so the copy for the cache is a fresh response with the same body.
 */
export async function toStorableResponse(response: Response): Promise<Response> {
  if (!response.redirected) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(await response.arrayBuffer(), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** A mark the app leaves while nobody is signed in on this device. The service worker cannot see the sign-in cookie. */
export const GUEST_CACHE = 'gazna-guest';
export const GUEST_MARK = '/__guest__';

/** app: the stored page of the app. site: the network decides. passthrough: not a page of the app. */
export function routeNavigation(pathname: string, isGuest: boolean): 'app' | 'site' | 'passthrough' {
  if (`${pathname}/`.startsWith(PUBLIC_SITE_PATH)) return 'passthrough';
  return pathname === '/' && isGuest ? 'site' : 'app';
}
