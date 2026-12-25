/* Brussels Fast Bike Stats — Service Worker
 * Strategy:
 * - Never cache non-GET requests (POST/PUT/DELETE/PATCH).
 * - Never cache AI endpoints (/api/ai, /api/chat, /api/gemini, /api/gracq, /api/assistant)
 *   or live WebSocket/streaming endpoints (/live) or runtime Maps bootstrap (/api/maps-loader.js).
 * - Network-first with stale fallback for read-only GET /api/* endpoints.
 * - Cache-first with network fallback for static assets (/assets/*, /images/*, icons, manifest).
 */

const STATIC_CACHE = 'fb-bxl-static-v3';
const API_CACHE = 'fb-bxl-api-v3';
const CACHE_ALLOWLIST = [STATIC_CACHE, API_CACHE];

const PRECACHE_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
];

const NEVER_CACHE_PATTERNS = [
  /^\/live(\/|$)/i,
  /^\/api\/(ai|chat|gemini|gracq|assistant)(\/|$)/i,
  /^\/api\/maps-loader\.js$/i,
  /^\/nd-analytics\.js$/i,
  /^\/sw\.js$/i,
];

const STATIC_ASSET_PATTERN =
  /^\/(assets|images)\/|\.(?:js|css|webp|png|jpg|jpeg|svg|ico|woff|woff2|webmanifest)$/i;

function isBypassedPath(pathname) {
  return NEVER_CACHE_PATTERNS.some((pattern) => pattern.test(pathname));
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
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) {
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

async function cacheFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    cache.put(request, response.clone());
  }
  return response;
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

  // Never cache /live, AI endpoints, or dynamic runtime loaders
  if (isBypassedPath(url.pathname)) {
    return;
  }

  // Network-first with stale cache fallback for read-only GET API calls
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstApi(request));
    return;
  }

  // Cache-first for static assets
  if (STATIC_ASSET_PATTERN.test(url.pathname)) {
    event.respondWith(cacheFirstStatic(request));
  }
});
