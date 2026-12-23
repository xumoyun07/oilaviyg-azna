import {
  GUEST_CACHE,
  GUEST_MARK,
  normalizePrecacheManifest,
  routeNavigation,
  shouldFetchPrecacheEntry,
  toStorableResponse,
  type PrecacheEntry,
} from './sw-precache';

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends Event {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface SwScope {
  __WB_MANIFEST: PrecacheEntry[];
  location: Location;
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
  };
  addEventListener(
    type: 'install' | 'activate',
    listener: (event: SwExtendableEvent) => void,
  ): void;
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void;
}

declare global {
  interface Window {
    __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  }
}

const sw = self as unknown as SwScope;
const CACHE_NAME = 'oilaviy-gazna-precache-v2';
const PRECACHE_REVISIONS_PATH = '/__precache_revisions__';

const PRECACHE_ENTRIES = normalizePrecacheManifest(self.__WB_MANIFEST);
const PRECACHE_URLS = Array.from(new Set(PRECACHE_ENTRIES.map((e) => e.url)));
const PRECACHE_SET = new Set(PRECACHE_URLS);

async function readPreviousRevisions(
  cache: Cache,
): Promise<Record<string, string | null>> {
  try {
    const cached = await cache.match(PRECACHE_REVISIONS_PATH);
    if (!cached) return {};
    const parsed: unknown = await cached.json();
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, string | null>)
      : {};
  } catch {
    return {};
  }
}

async function precacheAll(cache: Cache): Promise<void> {
  const prevRevisions = await readPreviousRevisions(cache);
  const nextRevisions: Record<string, string | null> = {};

  await Promise.all(
    PRECACHE_ENTRIES.map(async (entry) => {
      nextRevisions[entry.url] = entry.revision;
      const existing = await cache.match(entry.url);
      if (
        !shouldFetchPrecacheEntry(
          entry,
          Boolean(existing),
          prevRevisions[entry.url],
        )
      ) {
        return;
      }
      const response = await fetch(new Request(entry.url, { cache: 'reload' }));
      if (!response.ok) {
        throw new Error(
          `Precache fetch failed for ${entry.url}: ${response.status}`,
        );
      }
      await cache.put(entry.url, await toStorableResponse(response));
    }),
  );

  await cache.put(
    PRECACHE_REVISIONS_PATH,
    new Response(JSON.stringify(nextRevisions), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

async function cleanupCaches(): Promise<void> {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key !== CACHE_NAME && key !== GUEST_CACHE)
      .map((key) => caches.delete(key)),
  );

  const cache = await caches.open(CACHE_NAME);
  const cachedRequests = await cache.keys();
  await Promise.all(
    cachedRequests.map((req) => {
      const { pathname } = new URL(req.url);
      if (pathname !== PRECACHE_REVISIONS_PATH && !PRECACHE_SET.has(pathname)) {
        return cache.delete(req);
      }
      return Promise.resolve(false);
    }),
  );
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => precacheAll(cache))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(cleanupCaches().then(() => sw.clients.claim()));
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === PRECACHE_REVISIONS_PATH) return;

  if (request.mode === 'navigate') {
    if (routeNavigation(url.pathname, false) === 'passthrough') return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        if (url.pathname === '/') {
          const isGuest = Boolean(await (await caches.open(GUEST_CACHE)).match(GUEST_MARK));
          if (routeNavigation(url.pathname, isGuest) === 'site') {
            const page = await fetch(request).catch(() => null);
            if (page?.ok) return page;
          }
        }
        // The stored page first: it opens at once on a dead or crawling network and fits the stored scripts.
        // A new release arrives as a new service worker.
        return (await cache.match('/index.html')) ?? fetch(request);
      })(),
    );
    return;
  }

  if (PRECACHE_SET.has(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          void cache.put(url.pathname, response.clone());
        }
        return response;
      }),
    );
  }
});
