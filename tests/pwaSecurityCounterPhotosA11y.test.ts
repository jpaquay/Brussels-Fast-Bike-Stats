import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import * as vm from "node:vm";
import type { AddressInfo } from "node:net";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "audit-test-key";
process.env.ADMIN_API_TOKEN = "audit-test-admin";

import App from "../src/App";
import { I18nProvider } from "../src/i18n/useI18n";
import { COUNTER_PHOTOS } from "../src/data/counterPhotos";
import { STATIONS, VALID_COUNTERS } from "../src/data/stations";

const serverModule = await import("../server.ts");
const { app } = serverModule;

const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const COUNTERS_IMG_DIR = path.join(PUBLIC_DIR, "images", "counters");

function parseCspDirectives(csp: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx === -1) {
      map.set(trimmed.toLowerCase(), "");
    } else {
      map.set(trimmed.slice(0, spaceIdx).toLowerCase(), trimmed.slice(spaceIdx + 1).trim());
    }
  }
  return map;
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngMagic = "89504e470d0a1a0a";
  assert.ok(buf.length >= 24, `PNG file too small: ${filePath}`);
  assert.equal(buf.subarray(0, 8).toString("hex"), pngMagic, `Invalid PNG magic header: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function createSwHarness() {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;
  const fetchCalls: string[] = [];

  const getBucket = (name: string) => {
    let bucket = store.get(name);
    if (!bucket) {
      bucket = new Map<string, Response>();
      store.set(name, bucket);
    }
    return bucket;
  };

  const toKey = (req: string | { url: string }) => (typeof req === "string" ? req : req.url);

  const cachesMock = {
    async open(name: string) {
      const bucket = getBucket(name);
      return {
        async addAll(urls: string[]) {
          for (const url of urls) {
            const res = await fetchImpl(new Request(`https://fb.netdev.be${url}`));
            bucket.set(`https://fb.netdev.be${url}`, res.clone());
          }
        },
        async keys() {
          return Array.from(bucket.keys()).map((url) => ({ url }));
        },
        async match(req: string | { url: string }) {
          const hit = bucket.get(toKey(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req: string | { url: string }, res: Response) {
          bucket.set(toKey(req), res.clone());
        },
        async delete(req: string | { url: string }) {
          return bucket.delete(toKey(req));
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  let fetchImpl: (req: Request) => Promise<Response> = async (req) => {
    fetchCalls.push(req.url);
    return new Response(`body:${req.url}`, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  };

  const makeBasicResponse = (body: BodyInit | null, init?: ResponseInit) => {
    const res = new Response(body, init);
    Object.defineProperty(res, "type", { value: "basic", configurable: true });
    return res;
  };

  const sandbox = {
    self: {
      location: { origin: "https://fb.netdev.be" },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      skipWaiting() {
        skipWaitingCalled = true;
        return Promise.resolve();
      },
      clients: {
        claim() {
          clientsClaimCalled = true;
          return Promise.resolve();
        },
      },
    },
    caches: cachesMock,
    fetch: (req: Request) => {
      fetchCalls.push(req.url);
      return fetchImpl(req);
    },
    Headers,
    Response,
    URL,
    Date,
    Number,
  };

  const swCode = fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8");
  vm.runInNewContext(swCode, sandbox, { filename: "public/sw.js" });

  return {
    store,
    fetchCalls,
    makeBasicResponse,
    setFetchImpl(fn: (req: Request) => Promise<Response>) {
      fetchImpl = fn;
    },
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get clientsClaimCalled() {
      return clientsClaimCalled;
    },
    async dispatchInstall() {
      const handler = listeners.get("install");
      assert.ok(handler, "sw.js must register install listener");
      const waits: Promise<unknown>[] = [];
      handler({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
    async dispatchActivate() {
      const handler = listeners.get("activate");
      assert.ok(handler, "sw.js must register activate listener");
      const waits: Promise<unknown>[] = [];
      handler({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
      await Promise.all(waits);
    },
    async dispatchFetch(url: string, method = "GET", opts?: { mode?: RequestMode }) {
      const handler = listeners.get("fetch");
      assert.ok(handler, "sw.js must register fetch listener");
      let respondedWith: Promise<Response> | null = null;
      const waits: Promise<unknown>[] = [];
      const req = new Request(url, { method });
      if (opts?.mode) {
        Object.defineProperty(req, "mode", { value: opts.mode, configurable: true });
      }
      handler({
        request: req,
        respondWith: (p: Promise<Response>) => {
          respondedWith = p;
        },
        waitUntil: (p: Promise<unknown>) => waits.push(p),
      });
      const response = respondedWith ? await respondedWith : null;
      await Promise.all(waits);
      return response;
    },
    cachesMock,
    sandbox,
  };
}

describe("PWA manifest, service worker & registration audit", () => {
  it("manifest.webmanifest declares valid PNG dimensions, purposes, theme parity, and routed shortcuts", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "manifest.webmanifest"), "utf8"));
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
    const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "firebase.json"), "utf8"));
    const rewriteSources = new Set<string>(
      (fbConfig.hosting[0].rewrites as Array<{ source: string }>).map((r) => r.source),
    );

    assert.equal(manifest.scope, "/");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.lang, "en");
    assert.ok(typeof manifest.orientation === "string" && manifest.orientation.length > 0);
    assert.ok(Array.isArray(manifest.categories) && manifest.categories.length > 0);

    const metaTheme = /<meta\s+name="theme-color"\s+content="(#[0-9a-fA-F]{6})"\s*\/>/.exec(indexHtml)?.[1];
    assert.equal(manifest.theme_color, metaTheme, "manifest.theme_color must match index.html meta theme-color");

    const allowedPurposes = new Set(["any", "maskable", "monochrome"]);
    for (const icon of manifest.icons as Array<{ src: string; sizes: string; type: string; purpose?: string }>) {
      assert.match(icon.src, /^\/[A-Za-z0-9_./-]+$/);
      assert.equal(icon.type, "image/png");
      const sizeMatch = /^(\d+)x(\d+)$/.exec(icon.sizes);
      assert.ok(sizeMatch, `Invalid icon sizes format: ${icon.sizes}`);
      const diskPath = path.join(PUBLIC_DIR, icon.src.slice(1));
      assert.ok(fs.existsSync(diskPath), `Missing manifest icon: ${icon.src}`);
      const dims = readPngDimensions(diskPath);
      assert.equal(dims.width, Number(sizeMatch[1]), `Icon width mismatch for ${icon.src}`);
      assert.equal(dims.height, Number(sizeMatch[2]), `Icon height mismatch for ${icon.src}`);

      if (icon.purpose) {
        for (const token of icon.purpose.trim().split(/\s+/)) {
          assert.ok(allowedPurposes.has(token), `Unsupported icon purpose '${token}' in ${icon.src}`);
        }
      }
    }

    for (const shortcut of manifest.shortcuts as Array<{ name: string; url: string; icons?: Array<{ src: string }> }>) {
      assert.ok(shortcut.name.trim().length > 0);
      assert.ok(shortcut.url.startsWith("/") && !shortcut.url.startsWith("//"));
      assert.ok(rewriteSources.has(shortcut.url), `Shortcut URL '${shortcut.url}' must match a firebase.json SPA rewrite`);
      for (const icon of shortcut.icons ?? []) {
        assert.ok(fs.existsSync(path.join(PUBLIC_DIR, icon.src.slice(1))), `Missing shortcut icon: ${icon.src}`);
      }
    }
  });

  it("public/sw.js precaches existing assets, prunes stale caches, and calls lifecycle hooks", async () => {
    const swSource = fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8");
    const precacheBlock = /const PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\];/.exec(swSource)?.[1] ?? "";
    const precachePaths = Array.from(precacheBlock.matchAll(/['"]([^'"]+)['"]/g), (m) => m[1]);
    assert.ok(precachePaths.includes("/"));
    assert.ok(precachePaths.includes("/manifest.webmanifest"));
    assert.ok(precachePaths.includes("/favicon.png"));

    for (const asset of precachePaths) {
      if (asset === "/") {
        assert.ok(fs.existsSync(path.join(ROOT_DIR, "index.html")));
      } else {
        assert.ok(fs.existsSync(path.join(PUBLIC_DIR, asset.slice(1))), `Missing precache asset: ${asset}`);
      }
    }

    const sw = createSwHarness();
    sw.store.set("fb-bxl-static-v3", new Map());
    sw.store.set("fb-bxl-api-v3", new Map());
    sw.store.set("fb-bxl-static-v4", new Map());

    await sw.dispatchInstall();
    assert.equal(sw.skipWaitingCalled, true, "install must call self.skipWaiting()");
    const staticCache = sw.store.get("fb-bxl-static-v4");
    assert.ok(staticCache);
    for (const asset of precachePaths) {
      assert.ok(staticCache.has(`https://fb.netdev.be${asset}`), `Asset not precached: ${asset}`);
    }

    await sw.dispatchActivate();
    assert.equal(sw.clientsClaimCalled, true, "activate must call self.clients.claim()");
    assert.equal(sw.store.has("fb-bxl-static-v3"), false, "stale static cache must be pruned");
    assert.equal(sw.store.has("fb-bxl-api-v3"), false, "stale api cache must be pruned");
    assert.equal(sw.store.has("fb-bxl-static-v4"), true, "current static cache must be preserved");
  });

  it("public/sw.js bypasses non-GET, cross-origin, AI, admin, docs, /live, healthz, CSV, analytics, and sw.js", async () => {
    const sw = createSwHarness();

    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await sw.dispatchFetch("https://fb.netdev.be/api/bikes", method);
      assert.equal(res, null, `sw.js must ignore ${method} requests`);
    }

    assert.equal(
      await sw.dispatchFetch("https://evil.example/api/bikes"),
      null,
      "sw.js must ignore cross-origin requests",
    );

    const bypassedPaths = [
      "/live",
      "/live/socket",
      "/docs",
      "/docs/",
      "/api-docs",
      "/api-docs/swagger-init.js",
      "/api/ai",
      "/api/ai/stream",
      "/api/chat",
      "/api/maps-chat",
      "/api/image",
      "/api/stats-analysis",
      "/api/gemini",
      "/api/gracq",
      "/api/assistant",
      "/api/admin/cache",
      "/api/healthz",
      "/api/export.csv",
      "/api/maps-loader.js",
      "/nd-analytics.js",
      "/sw.js",
    ];

    for (const p of bypassedPaths) {
      const res = await sw.dispatchFetch(`https://fb.netdev.be${p}`);
      assert.equal(res, null, `sw.js must bypass path: ${p}`);
    }
    assert.equal(sw.fetchCalls.length, 0, "Bypassed requests must not trigger SW fetch()");
  });

  it("public/sw.js enforces network-first API caching with no-store opt-out, TTL expiry, and 40-entry LRU bound", async () => {
    const sw = createSwHarness();

    // 1. Network-first caches ok + basic GET /api/* responses
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const liveRes = await sw.dispatchFetch("https://fb.netdev.be/api/bikes");
    assert.ok(liveRes && liveRes.status === 200);
    const apiCache = sw.store.get("fb-bxl-api-v4");
    assert.ok(apiCache?.has("https://fb.netdev.be/api/bikes"));
    assert.ok(apiCache.get("https://fb.netdev.be/api/bikes")?.headers.get("x-sw-cached-at"));

    // 2. Respects Cache-Control: no-store
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ secret: false }), {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }),
    );
    await sw.dispatchFetch("https://fb.netdev.be/api/weather");
    assert.equal(apiCache.has("https://fb.netdev.be/api/weather"), false, "no-store responses must not be cached");

    // 3. Serves fresh cached fallback when offline
    sw.setFetchImpl(async () => {
      throw new TypeError("Network offline");
    });
    const fallbackRes = await sw.dispatchFetch("https://fb.netdev.be/api/bikes");
    assert.ok(fallbackRes && fallbackRes.status === 200);
    assert.deepEqual(await fallbackRes.json(), { ok: true });

    // 4. Rejects stale cached entry (>1h) with 503 JSON
    const staleHeaders = new Headers({
      "Content-Type": "application/json",
      "x-sw-cached-at": String(Date.now() - 61 * 60 * 1000),
    });
    apiCache.set("https://fb.netdev.be/api/stale", new Response("{}", { status: 200, headers: staleHeaders }));
    const staleRes = await sw.dispatchFetch("https://fb.netdev.be/api/stale");
    assert.ok(staleRes && staleRes.status === 503);
    assert.match((await staleRes.json()).error, /Offline/i);

    // 5. Missing entry while offline returns 503 JSON
    const missRes = await sw.dispatchFetch("https://fb.netdev.be/api/missing");
    assert.ok(missRes && missRes.status === 503);

    // 6. Enforces MAX_API_CACHE_ENTRIES = 40
    apiCache.clear();
    sw.setFetchImpl(async (req) =>
      sw.makeBasicResponse(req.url, { status: 200, headers: { "Content-Type": "text/plain" } }),
    );
    for (let i = 0; i < 45; i++) {
      await sw.dispatchFetch(`https://fb.netdev.be/api/item-${i}`);
    }
    assert.equal(apiCache.size, 40, "API cache must stay bounded at 40 entries");
    assert.equal(apiCache.has("https://fb.netdev.be/api/item-0"), false, "oldest entry must be evicted");
    assert.equal(apiCache.has("https://fb.netdev.be/api/item-44"), true, "newest entry must be retained");
  });

  it("public/sw.js uses cache-first for immutable assets and SWR for unhashed static files", async () => {
    const sw = createSwHarness();

    let immutableFetches = 0;
    sw.setFetchImpl(async () => {
      immutableFetches += 1;
      return sw.makeBasicResponse("asset-v1", { status: 200 });
    });

    const a1 = await sw.dispatchFetch("https://fb.netdev.be/assets/app-abc123.js");
    const a2 = await sw.dispatchFetch("https://fb.netdev.be/assets/app-abc123.js");
    assert.equal(await a1?.text(), "asset-v1");
    assert.equal(await a2?.text(), "asset-v1");
    assert.equal(immutableFetches, 1, "immutable /assets/* should only hit network once");

    let staticVersion = 1;
    sw.setFetchImpl(async () => sw.makeBasicResponse(`img-v${staticVersion++}`, { status: 200 }));
    const s1 = await sw.dispatchFetch("https://fb.netdev.be/images/counters/CB1101.webp");
    assert.equal(await s1?.text(), "img-v1");
    const s2 = await sw.dispatchFetch("https://fb.netdev.be/images/counters/CB1101.webp");
    assert.equal(await s2?.text(), "img-v1", "SWR must serve cached copy immediately");
    const s3 = await sw.dispatchFetch("https://fb.netdev.be/images/counters/CB1101.webp");
    assert.equal(await s3?.text(), "img-v2", "SWR must refresh cache in background");
  });

  it("public/sw.js handles offline cache misses, 5xx fallback, 4xx passthrough, 204 responses, clock skew, and CacheStorage failures", async () => {
    const sw = createSwHarness();
    await sw.dispatchInstall();
    const apiCache = sw.store.get("fb-bxl-api-v4") ?? new Map<string, Response>();
    sw.store.set("fb-bxl-api-v4", apiCache);

    // 1. Offline immutable & SWR misses return 503 instead of rejecting/undefined
    sw.setFetchImpl(async () => {
      throw new TypeError("Offline");
    });
    const immMiss = await sw.dispatchFetch("https://fb.netdev.be/assets/missing-hash.js");
    assert.equal(immMiss?.status, 503);
    const swrMiss = await sw.dispatchFetch("https://fb.netdev.be/images/counters/MISSING.webp");
    assert.equal(swrMiss?.status, 503);

    // 2. SPA navigation falls back to cached '/' when offline, while bypassed /docs is ignored
    const navFallback = await sw.dispatchFetch("https://fb.netdev.be/map", "GET", { mode: "navigate" });
    assert.equal(navFallback?.status, 200);
    assert.match(await navFallback!.text(), /body:https:\/\/fb\.netdev\.be\//);
    const docsBypass = await sw.dispatchFetch("https://fb.netdev.be/docs", "GET", { mode: "navigate" });
    assert.equal(docsBypass, null);

    // 3. Network-first falls back to fresh cached copy on upstream 503, but passes through 404
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ ok: "cached-v1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await sw.dispatchFetch("https://fb.netdev.be/api/corridors");

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ error: "Upstream down" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const degradedRes = await sw.dispatchFetch("https://fb.netdev.be/api/corridors");
    assert.equal(degradedRes?.status, 200);
    assert.deepEqual(await degradedRes?.json(), { ok: "cached-v1" });

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const notFoundRes = await sw.dispatchFetch("https://fb.netdev.be/api/corridors");
    assert.equal(notFoundRes?.status, 404);

    // 4. 204 No Content response passes through cleanly without throwing during cache stamping
    sw.setFetchImpl(async () => sw.makeBasicResponse(null, { status: 204 }));
    const noContentRes = await sw.dispatchFetch("https://fb.netdev.be/api/ping-empty");
    assert.equal(noContentRes?.status, 204);
    assert.equal(apiCache.has("https://fb.netdev.be/api/ping-empty"), false);

    // 5. Corrupt or far-future x-sw-cached-at timestamps are rejected when offline
    sw.setFetchImpl(async () => {
      throw new TypeError("Offline");
    });
    apiCache.set(
      "https://fb.netdev.be/api/corrupt-ts",
      new Response("{}", {
        status: 200,
        headers: { "Content-Type": "application/json", "x-sw-cached-at": "not-a-number" },
      }),
    );
    assert.equal((await sw.dispatchFetch("https://fb.netdev.be/api/corrupt-ts"))?.status, 503);
    apiCache.set(
      "https://fb.netdev.be/api/future-ts",
      new Response("{}", {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-sw-cached-at": String(Date.now() + 24 * 60 * 60 * 1000),
        },
      }),
    );
    assert.equal((await sw.dispatchFetch("https://fb.netdev.be/api/future-ts"))?.status, 503);

    // 6. LRU refresh: re-fetching item-0 moves it to MRU so item-1 is evicted instead
    apiCache.clear();
    sw.setFetchImpl(async (req) =>
      sw.makeBasicResponse(req.url, { status: 200, headers: { "Content-Type": "text/plain" } }),
    );
    for (let i = 0; i < 40; i++) {
      await sw.dispatchFetch(`https://fb.netdev.be/api/lru-${i}`);
    }
    await sw.dispatchFetch("https://fb.netdev.be/api/lru-0"); // refresh item-0
    await sw.dispatchFetch("https://fb.netdev.be/api/lru-40"); // trigger eviction
    assert.equal(apiCache.size, 40);
    assert.equal(apiCache.has("https://fb.netdev.be/api/lru-0"), true, "MRU refreshed entry must remain");
    assert.equal(apiCache.has("https://fb.netdev.be/api/lru-1"), false, "LRU entry must be evicted");

    // 7. Disabled/throwing CacheStorage degrades gracefully to live fetch
    const origOpen = sw.cachesMock.open;
    sw.cachesMock.open = async () => {
      throw new Error("QuotaExceededError");
    };
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ live: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const bypassCacheRes = await sw.dispatchFetch("https://fb.netdev.be/api/bike-data");
    assert.equal(bypassCacheRes?.status, 200);
    assert.deepEqual(await bypassCacheRes?.json(), { live: true });
    sw.cachesMock.open = origOpen;
  });

  it("src/main.tsx registers /sw.js scoped to '/' strictly in production builds", () => {
    const mainSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "main.tsx"), "utf8");
    assert.match(mainSrc, /import\.meta\.env\.PROD\s*&&\s*typeof window !== 'undefined'\s*&&\s*'serviceWorker' in navigator/);
    assert.match(mainSrc, /navigator\.serviceWorker\.register\('\/sw\.js',\s*\{\s*scope:\s*'\/'\s*\}\)/);
  });
});

describe("CSP, HTTP security headers & server.ts / firebase.json parity", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it("maintains exact CSP and security header parity between server.ts and firebase.json", async () => {
    const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "firebase.json"), "utf8"));
    const headerRules = fbConfig.hosting[0].headers as Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    const wildcardRule = headerRules.find((r) => r.source === "**");
    assert.ok(wildcardRule, "firebase.json must define '**' security header rule");
    const fbHeaders = new Map(wildcardRule.headers.map((h) => [h.key.toLowerCase(), h.value]));

    const swRule = headerRules.find((r) => r.source === "/sw.js");
    assert.ok(swRule, "firebase.json must define '/sw.js' header rule");
    const fbSwCacheControl = swRule.headers.find((h) => h.key.toLowerCase() === "cache-control")?.value;
    assert.equal(fbSwCacheControl, "no-cache, must-revalidate");
    assert.match(
      fs.readFileSync(path.join(ROOT_DIR, "server.ts"), "utf8"),
      /if\s*\(base === "sw\.js"\)[\s\S]*?Cache-Control["'],\s*["']no-cache, must-revalidate["']/,
    );

    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-powered-by"), null);

    // Non-HTTPS test request should not emit HSTS
    assert.equal(res.headers.get("strict-transport-security"), null);

    // Exact parity for hardening headers
    for (const key of [
      "x-content-type-options",
      "x-frame-options",
      "referrer-policy",
      "permissions-policy",
      "cross-origin-opener-policy",
      "cross-origin-resource-policy",
    ]) {
      assert.equal(
        res.headers.get(key),
        fbHeaders.get(key),
        `Header '${key}' drifted between server.ts and firebase.json`,
      );
    }

    // Exact HSTS parity on HTTPS forwarded request
    const httpsRes = await fetch(`${baseUrl}/api/healthz`, {
      headers: { "x-forwarded-proto": "https" },
    });
    assert.equal(
      httpsRes.headers.get("strict-transport-security"),
      fbHeaders.get("strict-transport-security"),
    );

    // Exact directive-by-directive CSP parity
    const serverCspRaw = res.headers.get("content-security-policy") ?? "";
    const fbCspRaw = fbHeaders.get("content-security-policy") ?? "";
    const serverCsp = parseCspDirectives(serverCspRaw);
    const fbCsp = parseCspDirectives(fbCspRaw);

    assert.deepEqual(
      Array.from(serverCsp.entries()).sort(([a], [b]) => a.localeCompare(b)),
      Array.from(fbCsp.entries()).sort(([a], [b]) => a.localeCompare(b)),
      "server.ts and firebase.json CSP directives must match exactly",
    );

    // Strict directive hygiene
    assert.equal(serverCsp.has("style-src"), false, "Must split style-src into style-src-elem and style-src-attr");
    assert.equal(serverCsp.get("object-src"), "'none'");
    assert.equal(serverCsp.get("base-uri"), "'self'");
    assert.equal(serverCsp.get("form-action"), "'self'");
    assert.equal(serverCsp.get("frame-ancestors"), "'none'");
    assert.equal(serverCsp.get("worker-src"), "'self'");
    assert.equal(serverCsp.get("manifest-src"), "'self'");
    assert.ok(serverCsp.has("upgrade-insecure-requests"));

    const scriptSrc = serverCsp.get("script-src") ?? "";
    assert.equal(scriptSrc.includes("'unsafe-inline'"), false);
    assert.equal(scriptSrc.includes("'unsafe-eval'"), false);
    assert.equal(scriptSrc.includes(" *"), false);

    const styleSrcElem = serverCsp.get("style-src-elem") ?? "";
    assert.equal(styleSrcElem.includes("'unsafe-inline'"), false);
    assert.match(styleSrcElem, /'sha256-[A-Za-z0-9+/]{43}='/, "style-src-elem must use a valid base64 SHA-256 hash");

    const permissionsPolicy = res.headers.get("permissions-policy") ?? "";
    assert.match(permissionsPolicy, /camera=\(\)/);
    assert.match(permissionsPolicy, /payment=\(\)/);
    assert.match(permissionsPolicy, /usb=\(\)/);
    assert.match(permissionsPolicy, /browsing-topics=\(\)/);
  });

  it("blocks disallowed HTTP methods with 405 and returns safe JSON on malformed/oversized payloads", async () => {
    for (const method of ["PUT", "DELETE", "PATCH"]) {
      const res = await fetch(`${baseUrl}/api/healthz`, { method });
      assert.equal(res.status, 405, `Expected 405 for ${method}`);
      assert.equal(res.headers.get("allow"), "GET, HEAD, POST, OPTIONS");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.ok(res.headers.get("content-security-policy"));
    }

    const badJsonRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get("content-type") ?? "", /application\/json/i);
    const badJson = await badJsonRes.json();
    assert.equal(badJson.error, "Bad Request");
    assert.equal(JSON.stringify(badJson).includes("SyntaxError"), false);

    const hugeBody = JSON.stringify({ prompt: "x".repeat(40_000) });
    const hugeRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: hugeBody,
    });
    assert.equal(hugeRes.status, 413);
    assert.match(hugeRes.headers.get("content-type") ?? "", /application\/json/i);
    const hugeJson = await hugeRes.json();
    assert.equal(hugeJson.error, "Payload Too Large");
  });

  it("ships RFC 9116 security.txt with valid future Expires timestamp and HTTPS endpoints", () => {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, ".well-known", "security.txt"), "utf8");
    const fields = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));

    const getAll = (name: string) =>
      fields
        .filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))
        .map((l) => l.slice(name.length + 1).trim());

    const contacts = getAll("Contact");
    assert.ok(contacts.length >= 1);
    assert.ok(contacts.every((c) => c.startsWith("mailto:") || c.startsWith("https://")));

    const canonical = getAll("Canonical");
    assert.equal(canonical.length, 1);
    assert.match(canonical[0], /^https:\/\/fb\.netdev\.be\/\.well-known\/security\.txt$/);

    const policy = getAll("Policy");
    assert.ok(policy.length >= 1 && policy[0].startsWith("https://"));

    const expires = getAll("Expires");
    assert.equal(expires.length, 1);
    const expiresMs = Date.parse(expires[0]);
    assert.ok(Number.isFinite(expiresMs) && expiresMs > Date.now(), "security.txt Expires must be in the future");

    assert.ok(getAll("Preferred-Languages").length === 1);
  });
});

describe("src/data/counterPhotos.ts integrity", () => {
  it("has exact bidirectional parity with stations.ts, zero unsafe keys, and zero duplicate photos", () => {
    const photoKeys = Object.keys(COUNTER_PHOTOS);
    const stationIds = STATIONS.map((s) => s.id);
    const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

    assert.equal(photoKeys.length, STATIONS.length);
    assert.equal(photoKeys.length, VALID_COUNTERS.size);
    assert.deepEqual([...photoKeys].sort(), [...stationIds].sort());

    const lowerSeen = new Set<string>();
    const photoUrlSeen = new Set<string>();

    for (const key of photoKeys) {
      assert.equal(forbiddenKeys.has(key), false, `Forbidden key in COUNTER_PHOTOS: ${key}`);
      assert.match(key, /^[A-Z0-9]+$/, `Counter key must be uppercase alphanumeric: ${key}`);
      const lower = key.toLowerCase();
      assert.equal(lowerSeen.has(lower), false, `Case-insensitive duplicate key: ${key}`);
      lowerSeen.add(lower);

      const entry = COUNTER_PHOTOS[key];
      assert.equal(photoUrlSeen.has(entry.photo), false, `Duplicate photo path across counters: ${entry.photo}`);
      photoUrlSeen.add(entry.photo);
    }

    // AnalyticsTab.tsx uses CB1142 as default fallback key
    assert.ok(Object.prototype.hasOwnProperty.call(COUNTER_PHOTOS, "CB1142"));
  });

  it("uses valid same-origin WebP paths (or strict HTTPS URLs) backed by real WebP files with no orphans", () => {
    const referencedFiles = new Set<string>();

    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      if (/^https:\/\//i.test(info.photo)) {
        const parsed = new URL(info.photo);
        assert.equal(parsed.protocol, "https:");
        assert.equal(parsed.username, "");
        assert.equal(parsed.password, "");
        assert.equal(parsed.search, "");
        assert.equal(parsed.hash, "");
      } else {
        assert.equal(
          info.photo,
          `/images/counters/${id}.webp`,
          `Photo path for ${id} must match its own station file without traversal or external HTTP`,
        );
        assert.equal(info.photo.includes(".."), false);
        assert.equal(info.photo.startsWith("//"), false);
        assert.equal(/^http:\/\//i.test(info.photo), false);

        const fileName = `${id}.webp`;
        referencedFiles.add(fileName);
        const diskPath = path.join(COUNTERS_IMG_DIR, fileName);
        assert.ok(fs.existsSync(diskPath), `Missing counter photo file: ${diskPath}`);
        const buf = fs.readFileSync(diskPath);
        assert.ok(buf.length >= 12, `Counter photo file is truncated: ${diskPath}`);
        assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF", `Invalid RIFF header in ${fileName}`);
        assert.equal(buf.subarray(8, 12).toString("ascii"), "WEBP", `Invalid WEBP signature in ${fileName}`);
      }

      // Metadata & coordinate integrity
      assert.ok(info.caption.trim().length >= 5, `Empty/short caption for ${id}`);
      assert.ok(info.district.trim().length >= 2, `Empty/short district for ${id}`);
      assert.match(info.speedAvg, /^\d+(?:\.\d+)?\s+km\/h$/);
      assert.match(info.peakHour, /^\d+\s+bikes\/h\s+\(\d{2}:\d{2}\s+(?:AM|PM)\)$/);
      assert.match(info.peakDay, /^\d{1,3}(?:,\d{3})*\s+bikes$/);
      assert.ok(Number.isFinite(info.lat) && info.lat >= 50.75 && info.lat <= 50.95);
      assert.ok(Number.isFinite(info.lng) && info.lng >= 4.25 && info.lng <= 4.5);
    }

    // Verify no unreferenced orphan images exist in public/images/counters/
    const diskFiles = fs.readdirSync(COUNTERS_IMG_DIR).sort();
    assert.deepEqual(diskFiles, Array.from(referencedFiles).sort(), "public/images/counters/ must have zero orphan files");
  });
});

describe("WCAG focus & ARIA invariants in index.html and src/App.tsx", () => {
  it("index.html boot shell preserves zoom, language, landmarks, live status, and single h1", () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");

    assert.match(html, /<html\s+lang="[a-z]{2}(?:-[A-Z]{2})?"/);
    const viewport = /<meta\s+name="viewport"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    assert.ok(viewport.includes("width=device-width"));
    assert.equal(/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0+)?\b/i.test(viewport), false, "Viewport must not disable zoom (WCAG 1.4.4)");

    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1]?.trim() ?? "";
    assert.ok(title.length > 0, "index.html must define a non-empty <title>");
    assert.match(html, /<main\b[^>]*aria-label="[^"]+"/);
    assert.match(html, /role="status"[^>]*aria-live="polite"[^>]*aria-label="[^"]+"/);
    assert.equal((html.match(/<h1\b/g) || []).length, 1, "Boot shell must contain exactly one <h1>");

    const sections = html.match(/<section\b[^>]*>/g) || [];
    assert.ok(sections.length >= 2);
    for (const sec of sections) {
      assert.match(sec, /aria-label="[^"]+"/, `Boot <section> lacks aria-label: ${sec}`);
    }

    const skeletonBars = html.match(/<div\s+class="fb-boot-bar[^"]*"[^>]*>/g) || [];
    assert.ok(skeletonBars.length > 0);
    for (const bar of skeletonBars) {
      assert.match(bar, /aria-hidden="true"/, `Decorative boot bar must set aria-hidden="true": ${bar}`);
    }
  });

  it("src/App.tsx wires skip link, focus traps, labeled selects/images, and valid modal ARIA relationships", () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, "src", "App.tsx"), "utf8");

    const skipIdx = src.indexOf('href="#main-content"');
    const headerIdx = src.indexOf("<header");
    assert.ok(skipIdx > 0 && headerIdx > skipIdx, "Skip link must appear before <header>");
    assert.match(src, /href="#main-content"[\s\S]{0,200}sr-only focus:not-sr-only/);
    assert.match(src, /<main\s+id="main-content"\s+tabIndex=\{-1\}/);

    // Both modals use useFocusTrap and reference existing heading IDs
    assert.match(src, /useFocusTrap\(\{\s*isOpen:\s*showInfoModal,\s*containerRef:\s*infoModalRef,\s*onClose:\s*closeInfoModal/);
    assert.match(src, /useFocusTrap\(\{\s*isOpen:\s*isPrivacyOpen,\s*containerRef:\s*privacyDialogRef,\s*onClose:\s*closePrivacyDialog/);
    for (const headingId of ["info-modal-title", "fb-privacy-dialog-title"]) {
      assert.match(src, new RegExp(`aria-modal="true"[\\s\\S]{0,120}aria-labelledby="${headingId}"`));
      assert.match(src, new RegExp(`<h2[\\s\\S]{0,80}id="${headingId}"`));
    }

    // Rendered <select> and <img> checks happen in the renderToStaticMarkup test below
    assert.match(src, /aria-current=\{isActive \? 'page' : undefined\}/);
  });

  it("rendered App markup has unique DOM IDs, valid aria-labelledby targets, labeled selects/images, and focus rings", () => {
    const html = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(App)),
    );

    const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]);
    assert.ok(ids.length >= 2);
    const idSet = new Set<string>();
    for (const id of ids) {
      assert.equal(idSet.has(id), false, `Duplicate DOM id detected in rendered App: #${id}`);
      idSet.add(id);
    }

    const labelledByRefs = Array.from(html.matchAll(/\baria-labelledby="([^"]+)"/g), (m) => m[1]);
    assert.ok(labelledByRefs.length >= 1);
    for (const ref of labelledByRefs) {
      for (const token of ref.trim().split(/\s+/)) {
        assert.ok(idSet.has(token), `aria-labelledby references missing id '#${token}'`);
      }
    }

    const selects = html.match(/<select\b[^>]*>/g) || [];
    assert.equal(selects.length, 2, "Expected desktop and mobile counter <select> controls");
    for (const sel of selects) {
      assert.match(sel, /\baria-label="[^"]+"/);
      assert.match(sel, /focus-visible:ring-2/);
    }

    const imgs = html.match(/<img\b[^>]*>/g) || [];
    assert.ok(imgs.length >= 19, "Expected logo + 18 station images in rendered App");
    for (const img of imgs) {
      assert.match(img, /\balt="[^"]+"/, `<img> missing non-empty alt attribute: ${img}`);
    }

    const navMatches = html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/g) || [];
    assert.equal(navMatches.length, 1);
    assert.match(navMatches[0], /aria-label="[^"]+"/);
    assert.equal((navMatches[0].match(/aria-current="page"/g) || []).length, 1);

    const skipPos = html.indexOf('href="#main-content"');
    const headerPos = html.indexOf("<header");
    assert.ok(skipPos > 0 && headerPos > skipPos);
    assert.equal((html.match(/<main\b/g) || []).length, 1);
  });
});
