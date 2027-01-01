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
  '/boot.css',
  '/manifest.webmanifest',
  '/favicon.png',
];

const NEVER_CACHE_PATTERNS = [
  /^\/live(\/|$)/i,
  /^\/docs(\/|$)/i,
  /^\/api-docs(\/|$)/i,
  /^\/api\/(ai|chat|maps-chat|image|stats-analysis|gemini|gracq|assistant)(\/|$)/i,
  /^\/api\/admin(\/|$)/i,
  /^\/api\/healthz(\/|$)/i,
  /^\/api\/export\.csv(\/|$)/i,
  /^\/api\/voice-config(\/|$)/i,
  /^\/api\/maps-loader\.js(\/|$)/i,
  /^\/bike\/api(\/|$)/i,
  /^\/nd-analytics\.js(\/|$)/i,
  /^\/sw\.js(\/|$)/i,
];

const IMMUTABLE_ASSET_PATTERN = /^\/(?:assets|vendor\/swagger-ui)\//i;
const STATIC_ASSET_PATTERN =
  /^\/(?:assets|images|vendor)\/|\.(?:js|css|webp|png|jpg|jpeg|svg|ico|woff|woff2|webmanifest)$/i;
const NO_CACHE_DIRECTIVE_PATTERN = /^(?:no-store|private)\s*(?:=|$)/i;
const EVICT_STATUS_CODES = new Set([401, 403, 404, 410, 451]);

function shouldEvictStatus(status) {
  return EVICT_STATUS_CODES.has(status);
}

function cancelBodySafe(response) {
  try {
    if (response && response.body && typeof response.body.cancel === 'function') {
      response.body.cancel().catch(() => {});
    }
  } catch {
    // Ignore stream cancel errors
  }
}

function resolveDotSegments(pathname) {
  const normalized = pathname.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const hadLeadingSlash = normalized.startsWith('/');
  const hadTrailingSlash = normalized.length > 1 && normalized.endsWith('/');
  const segments = normalized.split('/');
  const resolved = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  const joined = (hadLeadingSlash ? '/' : '') + resolved.join('/');
  if (hadTrailingSlash && joined !== '/') {
    return `${joined}/`;
  }
  return joined || (hadLeadingSlash ? '/' : '');
}

function trimPathSegments(pathname) {
  return pathname
    .split('/')
    .map((seg) => seg.trim())
    .join('/');
}

function stripMatrixParams(pathname) {
  return pathname
    .split('/')
    .map((seg) => {
      const semi = seg.indexOf(';');
      return semi === -1 ? seg : seg.slice(0, semi);
    })
    .join('/');
}

function hasEmbeddedOrEmptyCredentials(rawUrl, parsed) {
  if (parsed && (parsed.username || parsed.password)) return true;
  if (typeof rawUrl !== 'string') return false;
  // Match WHATWG URL preprocessing: strip leading/trailing C0 controls & space and remove ASCII tabs/newlines
  const preprocessed = rawUrl
    .replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')
    .replace(/[\t\r\n]+/g, '');
  const prefixMatch = /^(?:https?|wss?):[/\\]*|^[/\\]{2,}/i.exec(preprocessed);
  if (!prefixMatch) return false;
  const rest = preprocessed.slice(prefixMatch[0].length);
  const authorityEnd = rest.search(/[/?#\\]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  return authority.includes('@');
}

function isBypassedPath(pathname) {
  if (typeof pathname !== 'string') return true;
  const addPathCandidates = (set, value) => {
    const cutIdx = value.search(/[?#]/);
    const stripped = cutIdx === -1 ? value : value.slice(0, cutIdx);
    const collapsed = stripped.replace(/\/{2,}/g, '/');
    const trimmed = trimPathSegments(collapsed);
    const dematrixed = stripMatrixParams(collapsed);
    const dematrixedTrimmed = trimPathSegments(stripMatrixParams(trimmed));
    set.add(value);
    set.add(stripped);
    set.add(collapsed);
    set.add(resolveDotSegments(stripped));
    set.add(trimmed);
    set.add(resolveDotSegments(trimmed));
    set.add(dematrixed);
    set.add(resolveDotSegments(dematrixed));
    set.add(dematrixedTrimmed);
    set.add(resolveDotSegments(dematrixedTrimmed));
  };
  const candidates = new Set();
  addPathCandidates(candidates, pathname);
  let current = pathname;
  for (let pass = 0; pass < 5; pass++) {
    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    addPathCandidates(candidates, decoded);
    if (decoded === current) break;
    current = decoded;
    if (pass === 4) {
      // Fail closed if path still changes after repeated decoding passes.
      try {
        if (decodeURIComponent(current) !== current) return true;
      } catch {
        return true;
      }
    }
  }
  for (const candidate of candidates) {
    if (NEVER_CACHE_PATTERNS.some((pattern) => pattern.test(candidate))) {
      return true;
    }
  }
  return false;
}

function hasEncodedTraversal(pathname) {
  if (typeof pathname !== 'string') return true;
  let current = pathname;
  for (let pass = 0; pass < 5; pass++) {
    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (decoded.includes('\\') || /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/.test(decoded)) return true;
    const collapsed = decoded.replace(/\/{2,}/g, '/');
    const trimmed = trimPathSegments(collapsed);
    const dematrixedTrimmed = trimPathSegments(stripMatrixParams(trimmed));
    if (
      resolveDotSegments(decoded) !== collapsed ||
      resolveDotSegments(trimmed) !== trimmed ||
      resolveDotSegments(dematrixedTrimmed) !== dematrixedTrimmed
    ) {
      return true;
    }
    if (decoded === current) return false;
    current = decoded;
  }
  return true;
}

const INVISIBLE_CACHE_HEADER_CHARS =
  /[\x00-\x1f\x7f-\x9f\u00a0\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g;

function hasNoStoreOrPrivateDirective(cacheControl) {
  if (!cacheControl) return false;
  let inQuotes = false;
  let escaped = false;
  let token = '';
  const flush = () => {
    const trimmed = token.replace(INVISIBLE_CACHE_HEADER_CHARS, '').trim();
    token = '';
    return Boolean(trimmed && NO_CACHE_DIRECTIVE_PATTERN.test(trimmed));
  };
  for (let i = 0; i < cacheControl.length; i++) {
    const ch = cacheControl[i];
    if (escaped) {
      token += ch;
      escaped = false;
      continue;
    }
    if (inQuotes) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      if (flush()) return true;
      continue;
    }
    token += ch;
  }
  if (inQuotes) return true;
  return flush();
}

function shouldBypassCacheStorage(response) {
  if (!response || !response.headers) return false;
  try {
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (hasNoStoreOrPrivateDirective(cacheControl)) return true;
    const contentDisposition = (response.headers.get('Content-Disposition') || '').replace(
      INVISIBLE_CACHE_HEADER_CHARS,
      '',
    );
    if (/\battachment\b/i.test(contentDisposition)) return true;
    const setCookie = response.headers.get('Set-Cookie');
    if (setCookie && setCookie.trim().length > 0) return true;
    const setCookie2 = response.headers.get('Set-Cookie2');
    if (setCookie2 && setCookie2.trim().length > 0) return true;
    const wwwAuth = response.headers.get('WWW-Authenticate');
    if (wwwAuth && wwwAuth.trim().length > 0) return true;
    const proxyAuth = response.headers.get('Proxy-Authenticate');
    if (proxyAuth && proxyAuth.trim().length > 0) return true;
    return false;
  } catch {
    return true;
  }
}

function hasVaryStar(response) {
  try {
    const vary = response?.headers?.get('Vary') || '';
    return vary
      .split(',')
      .some((token) => token.replace(INVISIBLE_CACHE_HEADER_CHARS, '').trim() === '*');
  } catch {
    return true;
  }
}

const UNSAFE_VARY_HEADERS = new Set([
  'cookie',
  'cookie2',
  'authorization',
  'proxy-authorization',
  'x-admin-token',
  'x-api-key',
  'x-goog-api-key',
  'x-auth-token',
  'x-firebase-appcheck',
  'x-csrf-token',
  'x-xsrf-token',
  'x-session-token',
  'x-refresh-token',
  'x-goog-iap-jwt-assertion',
  'cf-access-jwt-assertion',
  'x-forwarded-authorization',
  'x-forwarded-access-token',
  'x-auth-request-access-token',
  'x-original-authorization',
  'x-access-token',
  'x-id-token',
]);

function hasUnsafeVary(response) {
  if (hasVaryStar(response)) return true;
  try {
    const vary = response?.headers?.get('Vary') || '';
    return vary
      .split(',')
      .some((token) =>
        UNSAFE_VARY_HEADERS.has(token.replace(INVISIBLE_CACHE_HEADER_CHARS, '').trim().toLowerCase()),
      );
  } catch {
    return true;
  }
}

function safeGetHeader(headers, name) {
  if (!headers || typeof headers.get !== 'function') return { ok: true, value: null };
  try {
    return { ok: true, value: headers.get(name) };
  } catch {
    return { ok: false, value: null };
  }
}

async function trimApiCache(cache) {
  if (!cache) return;
  let keys;
  try {
    keys = await cache.keys();
  } catch {
    return;
  }
  if (!Array.isArray(keys) || keys.length <= MAX_API_CACHE_ENTRIES) return;
  const excess = keys.length - MAX_API_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]).catch(() => false);
  }
}

function isFreshEnough(response) {
  if (!response || !response.headers) return false;
  let cachedAtHeader;
  try {
    cachedAtHeader = response.headers.get('x-sw-cached-at');
  } catch {
    return false;
  }
  if (!cachedAtHeader || !cachedAtHeader.trim()) return false;
  const trimmedHeader = cachedAtHeader.trim();
  if (!/^\d+$/.test(trimmedHeader)) return false;
  const cachedAt = Number(trimmedHeader);
  if (!Number.isFinite(cachedAt) || cachedAt <= 0) return false;
  const age = Date.now() - cachedAt;
  return age >= -60_000 && age <= API_CACHE_MAX_AGE_MS;
}

function isHtmlResponse(response) {
  try {
    const contentType = (response?.headers?.get('Content-Type') || '').toLowerCase();
    return (
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType.includes('application/vnd.wap.xhtml+xml')
    );
  } catch {
    return true;
  }
}

const ACTIVE_API_CONTENT_TYPE_PATTERN =
  /\b(?:text\/html|application\/xhtml\+xml|application\/vnd\.wap\.xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|application\/xml-dtd|text\/xml-external-parsed-entity|application\/xml-external-parsed-entity|application\/rdf\+xml|application\/mathml\+xml|application\/rss\+xml|application\/atom\+xml|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript|application\/x-javascript|application\/x-ecmascript|application\/x-jscript|text\/jscript|text\/vbscript|text\/livescript|text\/xsl|application\/xslt\+xml|text\/cache-manifest|text\/event-stream|multipart\/x-mixed-replace|application\/x-silverlight-app|application\/wasm)\b/i;

function isUnsafeApiResponse(response) {
  try {
    const contentType = response?.headers?.get('Content-Type') || '';
    return ACTIVE_API_CONTENT_TYPE_PATTERN.test(contentType);
  } catch {
    return true;
  }
}

function isSameOriginResponseUrl(response) {
  try {
    const resUrl = response?.url;
    if (typeof resUrl !== 'string' || !resUrl) return true;
    const origin = self?.location?.origin;
    if (!origin || origin === 'null') return false;
    const parsed = new URL(resUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (hasEmbeddedOrEmptyCredentials(resUrl, parsed)) return false;
    return parsed.origin === origin;
  } catch {
    return false;
  }
}

function isCacheableBasicResponse(response) {
  return Boolean(
    response &&
      response.ok &&
      response.type === 'basic' &&
      !response.redirected &&
      isSameOriginResponseUrl(response) &&
      response.status !== 204 &&
      response.status !== 205 &&
      response.status !== 206,
  );
}

async function pruneExpiredApiEntries(cache) {
  if (!cache) return;
  let keys;
  try {
    keys = await cache.keys();
  } catch {
    return;
  }
  if (!Array.isArray(keys)) return;
  for (const key of keys) {
    try {
      const cached = await cache.match(key);
      if (
        cached &&
        (!isFreshEnough(cached) ||
          isUnsafeApiResponse(cached) ||
          shouldBypassCacheStorage(cached) ||
          hasUnsafeVary(cached) ||
          !isSameOriginResponseUrl(cached))
      ) {
        cancelBodySafe(cached);
        await cache.delete(key).catch(() => false);
      }
    } catch {
      // Skip unreadable entry and continue sweeping remaining keys
    }
  }
}

function offlineResponse(message, isJson) {
  if (isJson) {
    return new Response(
      JSON.stringify({ error: message }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
  return new Response(message, {
    status: 503,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function openCacheSafe(name) {
  try {
    return await caches.open(name);
  } catch {
    return null;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    openCacheSafe(STATIC_CACHE)
      .then((cache) => (cache ? cache.addAll(PRECACHE_ASSETS) : undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .catch(() => [])
      .then(async (keys) => {
        await Promise.all(
          keys
            .filter((key) => !CACHE_ALLOWLIST.includes(key))
            .map((key) => caches.delete(key).catch(() => false)),
        );
        if (keys.includes(API_CACHE)) {
          const apiCache = await openCacheSafe(API_CACHE);
          await pruneExpiredApiEntries(apiCache);
        }
      })
      .then(() => self.clients.claim()),
  );
});

async function matchApiFallback(cache, request) {
  if (!cache) return null;
  try {
    const cached = await cache.match(request);
    if (!cached) return null;
    if (
      isFreshEnough(cached) &&
      !isUnsafeApiResponse(cached) &&
      !shouldBypassCacheStorage(cached) &&
      !hasUnsafeVary(cached) &&
      isSameOriginResponseUrl(cached)
    ) {
      return cached;
    }
    cancelBodySafe(cached);
    await cache.delete(request).catch(() => {});
  } catch {
    // Ignore cache read failures and fall through to 503
  }
  return null;
}

async function networkFirstApi(request) {
  const cache = await openCacheSafe(API_CACHE);
  try {
    const response = await fetch(request);
    if (!response) {
      const fallback = await matchApiFallback(cache, request);
      return fallback || offlineResponse('Offline and no cached data available.', true);
    }
    if (cache && (shouldBypassCacheStorage(response) || hasUnsafeVary(response) || shouldEvictStatus(response.status))) {
      await cache.delete(request).catch(() => {});
    } else if (cache && isCacheableBasicResponse(response) && !isUnsafeApiResponse(response)) {
      let stamped = null;
      let cloned = null;
      let previousCached = null;
      let existing = null;
      let deletedPrevious = false;
      try {
        existing = await cache.match(request).catch(() => null);
        if (existing && typeof existing.clone === 'function') {
          previousCached = existing.clone();
        }
        const headers = new Headers(response.headers);
        headers.delete('content-encoding');
        headers.delete('content-length');
        headers.set('x-sw-cached-at', String(Date.now()));
        cloned = response.clone();
        stamped = new Response(cloned.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
        cloned = null;
        // Delete existing key first so re-insertion refreshes LRU order.
        await cache.delete(request).catch(() => {});
        deletedPrevious = true;
        await cache.put(request, stamped);
        stamped = null;
        cancelBodySafe(previousCached);
        previousCached = null;
        cancelBodySafe(existing);
        existing = null;
        await trimApiCache(cache);
      } catch {
        // Cancel unused cloned streams and restore previous cached entry if put failed (e.g. quota).
        cancelBodySafe(cloned);
        cancelBodySafe(stamped);
        cancelBodySafe(existing);
        if (
          deletedPrevious &&
          previousCached &&
          isFreshEnough(previousCached) &&
          !isUnsafeApiResponse(previousCached) &&
          !shouldBypassCacheStorage(previousCached) &&
          !hasUnsafeVary(previousCached) &&
          isSameOriginResponseUrl(previousCached)
        ) {
          await cache.put(request, previousCached).catch(() => {
            cancelBodySafe(previousCached);
          });
        } else {
          cancelBodySafe(previousCached);
        }
      }
    } else if (response && response.status >= 500) {
      const fallback = await matchApiFallback(cache, request);
      if (fallback) {
        cancelBodySafe(response);
        return fallback;
      }
    }
    return response;
  } catch {
    const fallback = await matchApiFallback(cache, request);
    if (fallback) {
      return fallback;
    }
    return offlineResponse('Offline and no cached data available.', true);
  }
}

function isUnsafeShellResponse(response) {
  try {
    const contentType = (response?.headers?.get('Content-Type') || '').replace(
      INVISIBLE_CACHE_HEADER_CHARS,
      '',
    );
    const mediaType = contentType.split(';')[0].trim().toLowerCase();
    if (!mediaType || mediaType === 'text/html') return false;
    if (
      mediaType === 'application/json' ||
      mediaType === 'text/json' ||
      mediaType.endsWith('+json')
    ) {
      return true;
    }
    return ACTIVE_API_CONTENT_TYPE_PATTERN.test(contentType);
  } catch {
    return true;
  }
}

async function matchShellFallback(cache) {
  if (!cache) return null;
  const checkShell = async (key) => {
    const candidate = await cache.match(key);
    if (!candidate) return null;
    if (
      isUnsafeShellResponse(candidate) ||
      shouldBypassCacheStorage(candidate) ||
      hasUnsafeVary(candidate) ||
      !isSameOriginResponseUrl(candidate)
    ) {
      cancelBodySafe(candidate);
      await cache.delete(key).catch(() => {});
      return null;
    }
    return candidate;
  };
  let shell = null;
  try {
    const shellUrl = new URL('/', self.location.origin).href;
    shell = await checkShell(shellUrl);
  } catch {
    // Fall through to relative root shell key
  }
  if (!shell) {
    try {
      shell = await checkShell('/');
    } catch {
      // Ignore cache read failures
    }
  }
  return shell || null;
}

async function networkFirstNavigate(request, canonicalPath) {
  const cache = await openCacheSafe(STATIC_CACHE);
  try {
    const response = await fetch(request);
    if (!response) {
      const shell = await matchShellFallback(cache);
      return shell || offlineResponse('Offline and no cached app shell available.', false);
    }
    if (response.status >= 500) {
      const shell = await matchShellFallback(cache);
      if (shell) {
        cancelBodySafe(response);
        return shell;
      }
      return response;
    }
    let isRootNav = false;
    try {
      let navPath = typeof canonicalPath === 'string' && canonicalPath
        ? canonicalPath
        : new URL(request.url).pathname;
      if (typeof canonicalPath !== 'string' || !canonicalPath) {
        navPath = resolveDotSegments(trimPathSegments(stripMatrixParams(trimPathSegments(navPath))));
      }
      isRootNav = navPath === '/' || navPath.toLowerCase() === '/index.html';
    } catch {
      isRootNav = false;
    }
    if (
      cache &&
      isRootNav &&
      (shouldBypassCacheStorage(response) || hasUnsafeVary(response) || shouldEvictStatus(response.status))
    ) {
      try {
        const shellUrl = new URL('/', self.location.origin).href;
        await cache.delete(shellUrl).catch(() => {});
        await cache.delete('/').catch(() => {});
      } catch {
        // Ignore shell eviction errors; still return live navigation response.
      }
    } else {
      const ctResult = safeGetHeader(response.headers, 'Content-Type');
      const mediaType = ctResult.ok ? (ctResult.value || '').split(';')[0].trim().toLowerCase() : '';
      if (
        cache &&
        ctResult.ok &&
        isCacheableBasicResponse(response) &&
        !shouldBypassCacheStorage(response) &&
        !hasUnsafeVary(response) &&
        mediaType === 'text/html'
      ) {
        try {
          const shellUrl = new URL('/', self.location.origin).href;
          await cache.put(shellUrl, response.clone()).catch(() => {});
        } catch {
          // Ignore clone/storage errors; still return live navigation response.
        }
      }
    }
    return response;
  } catch {
    const shell = await matchShellFallback(cache);
    if (shell) {
      return shell;
    }
    return offlineResponse('Offline and no cached app shell available.', false);
  }
}

async function cacheFirstImmutable(request) {
  const cache = await openCacheSafe(STATIC_CACHE);
  if (cache) {
    try {
      const cached = await cache.match(request);
      if (cached) {
        if (
          isHtmlResponse(cached) ||
          shouldBypassCacheStorage(cached) ||
          hasUnsafeVary(cached) ||
          !isSameOriginResponseUrl(cached)
        ) {
          cancelBodySafe(cached);
          await cache.delete(request).catch(() => {});
        } else {
          return cached;
        }
      }
    } catch {
      // Ignore cache read failures
    }
  }
  try {
    const response = await fetch(request);
    if (!response) {
      return offlineResponse('Offline and asset not cached.', false);
    }
    if (
      cache &&
      (shouldBypassCacheStorage(response) || hasUnsafeVary(response) || shouldEvictStatus(response.status))
    ) {
      await cache.delete(request).catch(() => {});
    } else if (
      cache &&
      isCacheableBasicResponse(response) &&
      !isHtmlResponse(response)
    ) {
      try {
        await cache.put(request, response.clone()).catch(() => {});
      } catch {
        // Ignore clone/storage errors; still return live asset response.
      }
    }
    return response;
  } catch {
    return offlineResponse('Offline and asset not cached.', false);
  }
}

async function staleWhileRevalidateStatic(request, event) {
  const cache = await openCacheSafe(STATIC_CACHE);
  let cached;
  if (cache) {
    try {
      const matched = await cache.match(request);
      if (
        matched &&
        (isHtmlResponse(matched) ||
          shouldBypassCacheStorage(matched) ||
          hasUnsafeVary(matched) ||
          !isSameOriginResponseUrl(matched))
      ) {
        cancelBodySafe(matched);
        await cache.delete(request).catch(() => {});
      } else {
        cached = matched;
      }
    } catch {
      cached = undefined;
    }
  }
  const networkPromise = fetch(request)
    .then(async (response) => {
      if (!response) {
        return cached || offlineResponse('Offline and static asset not cached.', false);
      }
      if (cache && (shouldBypassCacheStorage(response) || hasUnsafeVary(response) || shouldEvictStatus(response.status))) {
        await cache.delete(request).catch(() => {});
      } else if (cache && isCacheableBasicResponse(response) && !isHtmlResponse(response)) {
        try {
          await cache.put(request, response.clone()).catch(() => {});
        } catch {
          // Ignore clone/storage errors; still return live static response.
        }
      }
      return response;
    })
    .catch(() => cached || offlineResponse('Offline and static asset not cached.', false));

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

  // Let browser handle partial byte-range and explicit conditional precondition requests directly
  const rangeHeader = safeGetHeader(request.headers, 'range');
  const ifMatchHeader = safeGetHeader(request.headers, 'if-match');
  const ifUnmodifiedSinceHeader = safeGetHeader(request.headers, 'if-unmodified-since');
  const ifNoneMatchHeader = safeGetHeader(request.headers, 'if-none-match');
  const ifModifiedSinceHeader = safeGetHeader(request.headers, 'if-modified-since');
  const ifRangeHeader = safeGetHeader(request.headers, 'if-range');
  if (
    !rangeHeader.ok ||
    rangeHeader.value ||
    !ifMatchHeader.ok ||
    ifMatchHeader.value ||
    !ifUnmodifiedSinceHeader.ok ||
    ifUnmodifiedSinceHeader.value ||
    !ifNoneMatchHeader.ok ||
    ifNoneMatchHeader.value ||
    !ifModifiedSinceHeader.ok ||
    ifModifiedSinceHeader.value ||
    !ifRangeHeader.ok ||
    ifRangeHeader.value
  ) {
    return;
  }

  // Never cache or serve shared cache entries for explicit no-store/reload, cross-origin only-if-cached,
  // Authorization, Proxy-Authorization, admin-token, auth-token, App Check, CSRF/session/refresh, IAP/access, or API-key requests
  const authHeader = safeGetHeader(request.headers, 'authorization');
  const proxyAuthHeader = safeGetHeader(request.headers, 'proxy-authorization');
  const adminTokenHeader = safeGetHeader(request.headers, 'x-admin-token');
  const apiKeyHeader = safeGetHeader(request.headers, 'x-api-key');
  const googApiKeyHeader = safeGetHeader(request.headers, 'x-goog-api-key');
  const authTokenHeader = safeGetHeader(request.headers, 'x-auth-token');
  const appCheckHeader = safeGetHeader(request.headers, 'x-firebase-appcheck');
  const csrfTokenHeader = safeGetHeader(request.headers, 'x-csrf-token');
  const xsrfTokenHeader = safeGetHeader(request.headers, 'x-xsrf-token');
  const sessionTokenHeader = safeGetHeader(request.headers, 'x-session-token');
  const refreshTokenHeader = safeGetHeader(request.headers, 'x-refresh-token');
  const iapJwtHeader = safeGetHeader(request.headers, 'x-goog-iap-jwt-assertion');
  const cfAccessJwtHeader = safeGetHeader(request.headers, 'cf-access-jwt-assertion');
  const forwardedAuthHeader = safeGetHeader(request.headers, 'x-forwarded-authorization');
  const forwardedAccessTokenHeader = safeGetHeader(request.headers, 'x-forwarded-access-token');
  const authRequestAccessTokenHeader = safeGetHeader(request.headers, 'x-auth-request-access-token');
  const originalAuthHeader = safeGetHeader(request.headers, 'x-original-authorization');
  const accessTokenHeader = safeGetHeader(request.headers, 'x-access-token');
  const idTokenHeader = safeGetHeader(request.headers, 'x-id-token');
  if (
    request.cache === 'no-store' ||
    request.cache === 'reload' ||
    (request.cache === 'only-if-cached' && request.mode !== 'same-origin') ||
    !authHeader.ok ||
    authHeader.value ||
    !proxyAuthHeader.ok ||
    proxyAuthHeader.value ||
    !adminTokenHeader.ok ||
    adminTokenHeader.value ||
    !apiKeyHeader.ok ||
    apiKeyHeader.value ||
    !googApiKeyHeader.ok ||
    googApiKeyHeader.value ||
    !authTokenHeader.ok ||
    authTokenHeader.value ||
    !appCheckHeader.ok ||
    appCheckHeader.value ||
    !csrfTokenHeader.ok ||
    csrfTokenHeader.value ||
    !xsrfTokenHeader.ok ||
    xsrfTokenHeader.value ||
    !sessionTokenHeader.ok ||
    sessionTokenHeader.value ||
    !refreshTokenHeader.ok ||
    refreshTokenHeader.value ||
    !iapJwtHeader.ok ||
    iapJwtHeader.value ||
    !cfAccessJwtHeader.ok ||
    cfAccessJwtHeader.value ||
    !forwardedAuthHeader.ok ||
    forwardedAuthHeader.value ||
    !forwardedAccessTokenHeader.ok ||
    forwardedAccessTokenHeader.value ||
    !authRequestAccessTokenHeader.ok ||
    authRequestAccessTokenHeader.value ||
    !originalAuthHeader.ok ||
    originalAuthHeader.value ||
    !accessTokenHeader.ok ||
    accessTokenHeader.value ||
    !idTokenHeader.ok ||
    idTokenHeader.value
  ) {
    return;
  }

  if (typeof request.url !== 'string' || !request.url) {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Only handle same-origin HTTP(S) requests without opaque origins or embedded/empty URL credentials
  const selfOrigin = self?.location?.origin;
  if (
    !selfOrigin ||
    selfOrigin === 'null' ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.origin !== selfOrigin ||
    hasEmbeddedOrEmptyCredentials(request.url, url)
  ) {
    return;
  }

  // Never cache /live, AI endpoints, admin, healthz, CSV export, voice-config, docs, dynamic loaders,
  // or encoded traversal/backslash paths (prevents route-confusion cache poisoning into Cache-First buckets)
  if (isBypassedPath(url.pathname) || hasEncodedTraversal(url.pathname)) {
    return;
  }

  // Canonicalize decoded/collapsed pathname for routing so //api/* or /%61pi/* cannot bypass API strategy
  let canonicalPath = url.pathname;
  for (let pass = 0; pass < 5; pass++) {
    let decoded;
    try {
      decoded = decodeURIComponent(canonicalPath);
    } catch {
      return;
    }
    if (decoded === canonicalPath) break;
    canonicalPath = decoded;
  }
  canonicalPath = resolveDotSegments(trimPathSegments(stripMatrixParams(trimPathSegments(canonicalPath))));

  // Network-first with bounded stale cache fallback for read-only GET API calls
  if (/^\/api\//i.test(canonicalPath)) {
    event.respondWith(networkFirstApi(request));
    return;
  }

  // Network-first SPA shell fallback for offline navigation
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigate(request, canonicalPath));
    return;
  }

  // Cache-first strictly for immutable content-hashed/versioned assets; SWR for unhashed static files
  if (IMMUTABLE_ASSET_PATTERN.test(canonicalPath)) {
    event.respondWith(cacheFirstImmutable(request));
    return;
  }

  if (STATIC_ASSET_PATTERN.test(canonicalPath)) {
    event.respondWith(staleWhileRevalidateStatic(request, event));
  }
});
