import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r118";
process.env.ADMIN_API_TOKEN = "test-admin-token-r118";

const {
  app,
  isAuthorizedProxyRequest,
  resetServerStateForTesting,
} = await import("../server.ts");

function makeBasicResponse(
  body: BodyInit | null,
  init: ResponseInit & { type?: ResponseType; url?: string } = {},
): Response {
  const res = new Response(body, init);
  Object.defineProperty(res, "type", { value: init.type ?? "basic" });
  if (init.url !== undefined) {
    Object.defineProperty(res, "url", { value: init.url });
  }
  return res;
}

function createMockSwHarness(origin = "https://fb.netdev.be") {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const code = fs.readFileSync(swPath, "utf8");
  const listeners = new Map<string, (event: any) => void>();
  const cacheStores = new Map<string, Map<string, Response>>();
  const fetchCalls: string[] = [];

  let mockFetchImpl: (req: any) => Promise<Response> = async () =>
    makeBasicResponse(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  const makeCache = (store: Map<string, Response>) => ({
    async match(req: any) {
      const key = typeof req === "string" ? req : req.url;
      const hit = store.get(key);
      if (!hit) return undefined;
      const cloned = hit.clone();
      Object.defineProperty(cloned, "type", { value: hit.type });
      if (hit.url) Object.defineProperty(cloned, "url", { value: hit.url });
      return cloned;
    },
    async put(req: any, res: Response) {
      const key = typeof req === "string" ? req : req.url;
      store.set(key, res.clone());
    },
    async delete(req: any) {
      const key = typeof req === "string" ? req : req.url;
      return store.delete(key);
    },
    async keys() {
      return Array.from(store.keys()).map((url) => ({ url }));
    },
    async addAll() {},
  });

  const cachesMock = {
    async open(name: string) {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      return makeCache(cacheStores.get(name)!);
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name: string) {
      return cacheStores.delete(name);
    },
  };

  const sandbox: Record<string, any> = {
    URL,
    Headers,
    Response,
    Request,
    Set,
    Map,
    Date,
    Number,
    String,
    Boolean,
    Array,
    JSON,
    RegExp,
    Promise,
    Error,
    TypeError,
    decodeURIComponent,
    caches: cachesMock,
    fetch: async (req: any) => {
      fetchCalls.push(typeof req === "string" ? req : req.url);
      return mockFetchImpl(req);
    },
    clients: {
      async claim() {},
    },
    skipWaiting: async () => {},
    location: { origin },
    addEventListener(type: string, fn: (event: any) => void) {
      listeners.set(type, fn);
    },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/sw.js" });

  return {
    sandbox,
    cacheStores,
    fetchCalls,
    setFetch(fn: (req: any) => Promise<Response>) {
      mockFetchImpl = fn;
    },
    async dispatchFetch(input: {
      url: string;
      method?: string;
      headers?: Record<string, string>;
      mode?: string;
      cache?: string;
    }) {
      const listener = listeners.get("fetch");
      assert.ok(listener, "fetch listener must be registered");
      let responsePromise: Promise<Response> | null = null;
      const waitUntilPromises: Array<Promise<unknown>> = [];
      const event = {
        request: {
          url: input.url,
          method: input.method ?? "GET",
          headers: new Headers(input.headers ?? {}),
          mode: input.mode ?? "cors",
          cache: input.cache ?? "default",
        },
        respondWith(p: Promise<Response>) {
          responsePromise = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(Promise.resolve(p));
        },
      };
      listener(event);
      if (!responsePromise) return { bypassed: true, response: null as Response | null };
      const response = await responsePromise;
      await Promise.allSettled(waitUntilPromises);
      return { bypassed: false, response };
    },
  };
}

function createAnalyticsHarness(opts: {
  href?: string;
  cookies?: string;
  lang?: string;
} = {}) {
  const analyticsPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(analyticsPath, "utf8");
  const href = opts.href ?? "https://fb.netdev.be/";
  const parsedUrl = new URL(href);
  let cookieJar = opts.cookies ?? "nd_consent=granted";
  const cookieWrites: string[] = [];
  const replaceStateCalls: string[] = [];
  const dataLayer: any[] = [];
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const winListeners = new Map<string, Array<(e: any) => void>>();

  const makeEl = (tag: string) => ({
    tagName: tag.toUpperCase(),
    style: { cssText: "" },
    textContent: "",
    type: "",
    parentNode: null as any,
    children: [] as any[],
    attrs: new Map<string, string>(),
    setAttribute(k: string, v: string) {
      this.attrs.set(k, v);
    },
    getAttribute(k: string) {
      return this.attrs.get(k) ?? null;
    },
    hasAttribute(k: string) {
      return this.attrs.has(k);
    },
    appendChild(child: any) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child: any) {
      this.children = this.children.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    },
    addEventListener() {},
  });

  const body = makeEl("body");
  const head = makeEl("head");
  const docEl = { lang: opts.lang ?? "en", scrollTop: 0, clientHeight: 800, scrollHeight: 1600 };

  const documentMock: Record<string, any> = {
    body,
    head,
    documentElement: docEl,
    readyState: "complete",
    get cookie() {
      return cookieJar;
    },
    set cookie(val: string) {
      cookieWrites.push(val);
      const firstPart = val.split(";")[0] || "";
      const eq = firstPart.indexOf("=");
      if (eq === -1) return;
      const name = firstPart.slice(0, eq).trim();
      const rawVal = firstPart.slice(eq + 1).trim();
      if (/max-age=0/i.test(val) || !rawVal) {
        cookieJar = cookieJar
          .split(";")
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith(`${name}=`))
          .join("; ");
      } else {
        const rest = cookieJar
          .split(";")
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith(`${name}=`));
        rest.push(`${name}=${rawVal}`);
        cookieJar = rest.join("; ");
      }
    },
    createElement: (tag: string) => makeEl(tag),
    addEventListener(type: string, fn: (e: any) => void) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener() {},
  };

  const windowMock: Record<string, any> = {
    location: {
      href: parsedUrl.href,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    dataLayer,
    history: {
      pushState() {},
      replaceState(_state: unknown, _title: string, url?: string) {
        if (typeof url === "string") replaceStateCalls.push(url);
      },
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    addEventListener(type: string, fn: (e: any) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener() {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestIdleCallback: () => 1,
    cancelIdleCallback: () => {},
    innerHeight: 800,
    pageYOffset: 0,
  };

  const sandbox: Record<string, any> = {
    window: windowMock,
    document: documentMock,
    URL,
    Date,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    encodeURIComponent,
    decodeURIComponent,
    isFinite,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/nd-analytics.js" });

  return {
    window: windowMock,
    document: documentMock,
    dataLayer,
    cookieWrites,
    replaceStateCalls,
    getEvents(name: string) {
      return dataLayer
        .filter((entry) => entry && entry[0] === "event" && entry[1] === name)
        .map((entry) => entry[2]);
    },
    dispatchClick(target: any) {
      const handlers = docListeners.get("click") ?? [];
      const event = { target, preventDefault() {} };
      for (const fn of handlers) fn(event);
    },
  };
}

describe("[BFBS-HARDEN-R118] Deep audit: sw.js, server.ts & nd-analytics.js caching & header edges", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let server: http.Server;
  let baseUrl = "";

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
    delete process.env.DISABLE_HOST_CHECK;
    delete process.env.LIVE_WS_URL;
    resetServerStateForTesting();
  });

  describe("1. public/sw.js — auth challenge headers, IAP/access tokens, conditional bypass, canonical root eviction & unsafe shell", () => {
    it("bypasses caching on Set-Cookie2, WWW-Authenticate, Proxy-Authenticate, and invisible-char Cache-Control directives", () => {
      const sw = createMockSwHarness();

      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective("public, no\u200b-store"), true);
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective("\u00a0private, max-age=60"), true);
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective("public, max-age=300"), false);

      assert.equal(
        sw.sandbox.shouldBypassCacheStorage(
          makeBasicResponse("ok", { status: 200, headers: { "Set-Cookie2": "sid=abc; Version=1" } }),
        ),
        true,
      );
      assert.equal(
        sw.sandbox.shouldBypassCacheStorage(
          makeBasicResponse("auth", { status: 401, headers: { "WWW-Authenticate": "Bearer realm=\"api\"" } }),
        ),
        true,
      );
      assert.equal(
        sw.sandbox.shouldBypassCacheStorage(
          makeBasicResponse("proxy", { status: 407, headers: { "Proxy-Authenticate": "Basic realm=\"proxy\"" } }),
        ),
        true,
      );
    });

    it("bypasses requests with IAP/access/ID token headers and treats them as unsafe Vary headers", async () => {
      const sw = createMockSwHarness();
      const sensitiveHeaders: Array<[string, string]> = [
        ["x-goog-iap-jwt-assertion", "jwt.dummy.value"],
        ["cf-access-jwt-assertion", "jwt.dummy.value"],
        ["x-forwarded-authorization", "Bearer dummy-token"],
        ["x-access-token", "dummy-access"],
        ["x-id-token", "dummy-id"],
      ];

      for (const [hdr, val] of sensitiveHeaders) {
        const res = await sw.dispatchFetch({
          url: "https://fb.netdev.be/api/corridors",
          headers: { [hdr]: val },
        });
        assert.equal(res.bypassed, true, `expected bypass for request header ${hdr}`);

        sw.setFetch(async () =>
          makeBasicResponse(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json", Vary: hdr },
          }),
        );
        await sw.dispatchFetch({ url: "https://fb.netdev.be/api/bike-data" });
        const apiCache = sw.cacheStores.get("fb-bxl-api-v4");
        assert.equal(apiCache?.has("https://fb.netdev.be/api/bike-data"), false, `expected Vary bypass for ${hdr}`);
      }
    });

    it("bypasses explicit HTTP conditional precondition requests instead of returning cached entries", async () => {
      const sw = createMockSwHarness();
      const conditionalHeaders: Array<[string, string]> = [
        ["if-match", "\"etag-1\""],
        ["if-unmodified-since", "Wed, 01 Jan 2025 00:00:00 GMT"],
        ["if-none-match", "\"etag-2\""],
        ["if-modified-since", "Wed, 01 Jan 2025 00:00:00 GMT"],
        ["if-range", "\"etag-3\""],
      ];

      for (const [hdr, val] of conditionalHeaders) {
        const res = await sw.dispatchFetch({
          url: "https://fb.netdev.be/assets/app-hash.js",
          headers: { [hdr]: val },
        });
        assert.equal(res.bypassed, true, `expected bypass for conditional header ${hdr}`);
      }
    });

    it("evicts cached root shell on encoded, double-slash, or matrix-param /index.html responses with no-store", async () => {
      const variants = [
        "https://fb.netdev.be/%69ndex.html",
        "https://fb.netdev.be//index.html",
        "https://fb.netdev.be/index.html;v=1",
      ];

      for (const navUrl of variants) {
        const sw = createMockSwHarness();
        const staticStore = new Map<string, Response>();
        staticStore.set(
          "https://fb.netdev.be/",
          makeBasicResponse("<!doctype html><html>old</html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
            url: "https://fb.netdev.be/",
          }),
        );
        staticStore.set(
          "/",
          makeBasicResponse("<!doctype html><html>old-rel</html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
            url: "https://fb.netdev.be/",
          }),
        );
        sw.cacheStores.set("fb-bxl-static-v4", staticStore);

        sw.setFetch(async () =>
          makeBasicResponse("<!doctype html><html>fresh</html>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
          }),
        );

        await sw.dispatchFetch({ url: navUrl, mode: "navigate" });
        assert.equal(staticStore.has("https://fb.netdev.be/"), false, `expected full shell eviction for ${navUrl}`);
        assert.equal(staticStore.has("/"), false, `expected relative shell eviction for ${navUrl}`);
      }
    });

    it("evicts poisoned non-HTML active-content and JSON entries from STATIC_CACHE during offline shell fallback", async () => {
      const badTypes = [
        "image/svg+xml",
        "application/javascript",
        "application/xhtml+xml",
        "application/vnd.wap.xhtml+xml",
        "application/json",
        "text/html, application/javascript",
      ];

      for (const badType of badTypes) {
        const sw = createMockSwHarness();
        const staticStore = new Map<string, Response>();
        staticStore.set(
          "https://fb.netdev.be/",
          makeBasicResponse("poisoned", {
            status: 200,
            headers: { "Content-Type": badType },
            url: "https://fb.netdev.be/",
          }),
        );
        sw.cacheStores.set("fb-bxl-static-v4", staticStore);
        sw.setFetch(async () => {
          throw new TypeError("Offline");
        });

        const res = await sw.dispatchFetch({ url: "https://fb.netdev.be/stats", mode: "navigate" });
        assert.equal(res.response?.status, 503, `expected 503 instead of serving ${badType} shell`);
        assert.equal(staticStore.has("https://fb.netdev.be/"), false, `expected eviction for ${badType} shell`);
      }
    });

    it("evicts stale cached entry in cacheFirstImmutable if live fetch returns 404 or no-store", async () => {
      const sw = createMockSwHarness();
      const staticStore = new Map<string, Response>();
      const assetUrl = "https://fb.netdev.be/assets/bundle-r118.js";
      staticStore.set(
        assetUrl,
        makeBasicResponse("/* stale */", {
          status: 200,
          headers: { "Content-Type": "application/javascript" },
          url: assetUrl,
        }),
      );
      sw.cacheStores.set("fb-bxl-static-v4", staticStore);
      sw.setFetch(async () =>
        makeBasicResponse("gone", {
          status: 404,
          headers: { "Content-Type": "text/plain" },
        }),
      );

      const cache = await sw.sandbox.caches.open("fb-bxl-static-v4");
      const req = new Request(assetUrl);
      // Invoke cacheFirstImmutable directly with a fresh fetch scenario simulating eviction on 404
      // Delete before calling via a custom cache wrapper where first match misses but delete is observable.
      const deletedKeys: string[] = [];
      sw.sandbox.caches.open = async () => ({
        async match() {
          return undefined;
        },
        async put() {},
        async delete(target: any) {
          const k = typeof target === "string" ? target : target.url;
          deletedKeys.push(k);
          return staticStore.delete(k);
        },
      });
      await sw.sandbox.cacheFirstImmutable(req);
      assert.deepEqual(deletedKeys, [assetUrl]);
      assert.equal(cache !== null, true);
    });
  });

  describe("2. server.ts — strict Host/forwarded headers, Content-Length empty segment, OPTIONS & fallback Cache-Control", () => {
    it("rejects empty leading Host and forwarded host segments in production mode while preserving comma-list proxy hops", () => {
      process.env.NODE_ENV = "production";

      assert.equal(
        isAuthorizedProxyRequest({
          headers: { host: ", fb.netdev.be" },
        } as unknown as http.IncomingMessage),
        false,
      );

      assert.equal(
        isAuthorizedProxyRequest({
          headers: {
            "x-forwarded-host": ", fb.netdev.be",
            host: "bbbc.a.run.app",
            via: "1.1 Firebase Hosting",
          },
        } as unknown as http.IncomingMessage),
        false,
      );

      assert.equal(
        isAuthorizedProxyRequest({
          headers: {
            "x-fh-requested-host": ", fb.netdev.be",
            host: "bbbc.a.run.app",
            via: "1.1 Firebase Hosting",
          },
        } as unknown as http.IncomingMessage),
        false,
      );

      assert.equal(
        isAuthorizedProxyRequest({
          headers: {
            "x-forwarded-host": "fb.netdev.be:443, proxy.internal",
            host: "bbbc.a.run.app",
            via: "1.1 Firebase Hosting",
          },
        } as unknown as http.IncomingMessage),
        true,
      );
    });

    it("sets Cache-Control: no-store and Vary: Origin on OPTIONS preflight 204 responses", async () => {
      const res = await originalFetch(`${baseUrl}/api/bike-data`, {
        method: "OPTIONS",
        headers: { Origin: "https://fb.netdev.be" },
      });
      assert.equal(res.status, 204);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.match(res.headers.get("vary") || "", /\bOrigin\b/i);
      assert.equal(res.headers.get("access-control-allow-origin"), "https://fb.netdev.be");
    });

    it("rejects Content-Length with empty comma-separated segment on /bike/api/counts CSV proxy", async () => {
      globalThis.fetch = (async () =>
        new Response("feature_id,day_cnt\nCB1101,100\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Length": "25, , 25",
          },
        })) as typeof fetch;

      const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
      assert.equal(res.status, 502);
      assert.equal(res.headers.get("cache-control"), "no-store");
    });

    it("sets Cache-Control: no-store when /api/corridors or /api/export.csv serves synthetic fallback baselines", async () => {
      globalThis.fetch = (async () => {
        throw new Error("upstream down");
      }) as typeof fetch;

      const corridorsRes = await originalFetch(`${baseUrl}/api/corridors`);
      assert.equal(corridorsRes.status, 200);
      assert.equal(corridorsRes.headers.get("x-data-source"), "fallback");
      assert.equal(corridorsRes.headers.get("cache-control"), "no-store");

      const csvRes = await originalFetch(`${baseUrl}/api/export.csv`);
      assert.equal(csvRes.status, 200);
      assert.equal(csvRes.headers.get("x-data-source"), "fallback");
      assert.equal(csvRes.headers.get("cache-control"), "no-store");
    });
  });

  describe("3. public/nd-analytics.js — conflicting consent cookies, _gcl_* purge, token families, trailing-dot & backslash replaceState", () => {
    it("fails closed to denied when conflicting nd_consent cookies exist (granted alongside denied)", () => {
      const h = createAnalyticsHarness({
        cookies: "nd_consent=granted; nd_consent=denied",
      });
      h.window.ndTrack("tab_switch", { tab_name: "map" });
      assert.equal(h.getEvents("tab_switch").length, 0);
      assert.equal(h.dataLayer.length, 0);
    });

    it("purges _gcl_* cookies alongside _ga*/_gid/_gat*/_gac_* when consent is revoked", () => {
      const h = createAnalyticsHarness({
        cookies: "nd_consent=granted; _ga=GA1.2.1; _gcl_au=1.1.12345",
      });
      const trigger = {
        closest(selector: string) {
          return selector === "[data-nd-consent]" ? trigger : null;
        },
      };
      h.dispatchClick(trigger);
      assert.ok(h.cookieWrites.some((c) => c.startsWith("_gcl_au=;") && /Max-Age=0/i.test(c)));
      assert.ok(h.cookieWrites.some((c) => c.startsWith("_ga=;") && /Max-Age=0/i.test(c)));
    });

    it("redacts dynamically constructed whsec_, shpat_, and re_ tokens from analytics params", () => {
      const h = createAnalyticsHarness({ cookies: "nd_consent=granted" });
      const webhookSecret = ["wh", "sec_", "a".repeat(24)].join("");
      const shopToken = ["shp", "at_", "b".repeat(32)].join("");
      const resendKey = ["re", "_", "c".repeat(24)].join("");

      h.window.ndTrack("cta_click", { cta_id: webhookSecret });
      h.window.ndTrack("cta_click", { cta_id: shopToken });
      h.window.ndTrack("cta_click", { cta_id: resendKey });

      const events = h.getEvents("cta_click");
      assert.equal(events.length, 3);
      for (const ev of events) {
        assert.equal(ev.cta_id, undefined);
      }
    });

    it("normalizes trailing dot on outbound github/linkedin hostnames and collapses leading slash/backslash on replaceState", () => {
      const h = createAnalyticsHarness({
        href: "https://fb.netdev.be/\\evil.example/map?nd_internal=0&tab=live",
        cookies: "nd_consent=granted",
      });
      assert.equal(h.replaceStateCalls.length, 1);
      assert.ok(h.replaceStateCalls[0].startsWith("/"));
      assert.equal(h.replaceStateCalls[0].startsWith("/\\"), false);

      const githubLink = {
        getAttribute: (name: string) =>
          name === "href" ? "https://github.com./jpaquay/Brussels-Fast-Bike-Stats" : null,
        closest: (selector: string) => (selector === "a[href]" ? githubLink : null),
      };
      h.dispatchClick(githubLink);
      const events = h.getEvents("contact_intent");
      assert.equal(events.length, 1);
      assert.equal(events[0].method, "github");
    });
  });
});
