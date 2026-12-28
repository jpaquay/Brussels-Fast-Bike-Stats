/* Brussels Fast Bike Stats — Service Worker
 * Strategy:
 * - Never cache non-GET requests (POST/PUT/DELETE/PATCH).
 * - Never cache AI endpoints (/api/ai, /api/chat, /api/maps-chat, /api/image, /api/stats-analysis,
 *   /api/gemini, /api/gracq, /api/assistant), admin (/api/admin/*), operational (/api/healthz),
 *   CSV downloads (/api/export.csv), live WebSocket (/live), docs (/docs, /api-docs), or analytics/SW scripts.
 * - Network-first with bounded LRU/TTL stale fallback for read-only GET /api/* endpoints.
 * - Cache-first for immutable hashed /assets/* & /vendor/swagger-ui/*; Stale-While-Revalidate for unhashed static files.
 */

const STATIC_CACHE = 'fb-bxl-static-v4';
const API_CACHE = 'fb-bxl-api-v4';
const CACHE_ALLOWLIST = [STATIC_CACHE, API_CACHE];
const MAX_API_CACHE_ENTRIES = 40;
const API_CACHE_MAX_AGE_MS = 60 * 60 * 1000;

const PRECACHE_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
];

const NEVER_CACHE_PATTERNS = [
  /^\/live(\/|$)/i,
  /^\/docs(\/|$)/i,
  /^\/api-docs(\/|$)/i,
  /^\/api\/(ai|chat|maps-chat|image|stats-analysis|gemini|gracq|assistant)(\/|$)/i,
  /^\/api\/admin(\/|$)/i,
  /^\/api\/healthz$/i,
  /^\/api\/export\.csv$/i,
  /^\/api\/maps-loader\.js$/i,
  /^\/nd-analytics\.js$/i,
  /^\/sw\.js$/i,
];

const IMMUTABLE_ASSET_PATTERN = /^\/(?:assets|vendor\/swagger-ui)\//i;
const STATIC_ASSET_PATTERN =
  /^\/(?:assets|images|vendor)\/|\.(?:js|css|webp|png|jpg|jpeg|svg|ico|woff|woff2|webmanifest)$/i;

function isBypassedPath(pathname) {
  return NEVER_CACHE_PATTERNS.some((pattern) => pattern.test(pathname));
}

async function trimApiCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_API_CACHE_ENTRIES) return;
  const excess = keys.length - MAX_API_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

function isFreshEnough(response) {
  const cachedAtHeader = response.headers.get('x-sw-cached-at');
  if (!cachedAtHeader) return true;
  const cachedAt = Number(cachedAtHeader);
  return Number.isFinite(cachedAt) && Date.now() - cachedAt <= API_CACHE_MAX_AGE_MS;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !CACHE_ALLOWLIST.includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function networkFirstApi(request) {
  const cache = await caches.open(API_CACHE);
  try {
    const response = await fetch(request);
    const cacheControl = (response.headers.get('Cache-Control') || '').toLowerCase();
    if (response && response.ok && response.type === 'basic' && !cacheControl.includes('no-store')) {
      const headers = new Headers(response.headers);
      headers.set('x-sw-cached-at', String(Date.now()));
      const stamped = new Response(response.clone().body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
      await cache.put(request, stamped).catch(() => {});
      await trimApiCache(cache).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached && isFreshEnough(cached)) {
      return cached;
    }
    return new Response(
      JSON.stringify({ error: 'Offline and no cached data available.' }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }
}

async function cacheFirstImmutable(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function staleWhileRevalidateStatic(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then(async (response) => {
      if (response && response.ok && response.type === 'basic') {
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => cached);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }
  return networkPromise;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never cache POST, PUT, DELETE, or other non-GET methods
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Only handle same-origin HTTP(S) requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache /live, AI endpoints, admin, healthz, CSV export, docs, or dynamic runtime loaders
  if (isBypassedPath(url.pathname)) {
    return;
  }

  // Network-first with bounded stale cache fallback for read-only GET API calls
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstApi(request));
    return;
  }

  // Cache-first strictly for immutable content-hashed/versioned assets; SWR for unhashed static files
  if (IMMUTABLE_ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(cacheFirstImmutable(request));
    return;
  }

  if (STATIC_ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(staleWhileRevalidateStatic(request, event));
  }
});
