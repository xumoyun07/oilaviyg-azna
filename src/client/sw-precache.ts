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
