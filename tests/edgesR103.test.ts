import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r103";
process.env.ADMIN_API_TOKEN = "test-admin-token-r103";

const {
  app,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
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
      return hit ? hit.clone() : undefined;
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
    decodeURIComponent,
    caches: cachesMock,
    fetch: async (req: any) => {
      const u = typeof req === "string" ? req : req.url;
      fetchCalls.push(u);
      return mockFetchImpl(req);
    },
    self: {
      location: { origin },
      addEventListener: (type: string, fn: (event: any) => void) => {
        listeners.set(type, fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };

  vm.runInNewContext(code, sandbox, { filename: "sw.js" });

  return {
    sandbox,
    cacheStores,
    fetchCalls,
    setFetch(fn: (req: any) => Promise<Response>) {
      mockFetchImpl = fn;
    },
    setCacheOverride(name: string, override: Record<string, any>) {
      const origOpen = cachesMock.open;
      cachesMock.open = async (n: string) => {
        const base = await origOpen(n);
        if (n === name) return { ...base, ...override };
        return base;
      };
    },
    async activate() {
      const fn = listeners.get("activate");
      assert.ok(fn, "activate listener registered");
      let pending: Promise<unknown> | undefined;
      fn({
        waitUntil(p: Promise<unknown>) {
          pending = p;
        },
      });
      await pending;
    },
    async dispatchFetch(reqInit: {
      url: string;
      method?: string;
      mode?: string;
      cache?: string;
      headers?: Record<string, string> | { get: (k: string) => string | null };
    }) {
      const fn = listeners.get("fetch");
      assert.ok(fn, "fetch listener registered");
      const headers =
        reqInit.headers && typeof (reqInit.headers as any).get === "function"
          ? reqInit.headers
          : new Headers(reqInit.headers as Record<string, string> | undefined);
      let responded: Promise<Response> | null = null;
      const waitUntilPromises: Promise<unknown>[] = [];
      fn({
        request: {
          url: reqInit.url,
          method: reqInit.method ?? "GET",
          mode: reqInit.mode ?? "same-origin",
          cache: reqInit.cache ?? "default",
          headers,
        },
        respondWith(p: Promise<Response>) {
          responded = p;
        },
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(p);
        },
      });
      const response = responded ? await responded : null;
      await Promise.all(waitUntilPromises);
      return response;
    },
  };
}

function loadAnalyticsHarness(opts: {
  hostname?: string;
  pathname?: string;
  search?: string;
  cookies?: string;
  readyState?: string;
} = {}) {
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const hostname = opts.hostname ?? "fb.netdev.be";
  const pathname = opts.pathname ?? "/";
  const search = opts.search ?? "";
  const docListeners = new Map<string, Array<(ev: any) => void>>();
  const winListeners = new Map<string, Array<(ev: any) => void>>();
  const cookieJar = new Map<string, string>();
  const cookieWrites: string[] = [];

  if (opts.cookies) {
    for (const part of opts.cookies.split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0) cookieJar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }

  const documentMock: any = {
    readyState: opts.readyState ?? "complete",
    documentElement: { lang: "en", scrollTop: 0, clientHeight: 800, scrollHeight: 1000, appendChild() {} },
    head: { appendChild() {} },
    body: { appendChild() {} },
    createElement: (tag: string) => ({
      tagName: tag.toUpperCase(),
      style: {},
      setAttribute() {},
      addEventListener() {},
      appendChild() {},
    }),
    addEventListener(type: string, fn: (ev: any) => void) {
      const arr = docListeners.get(type) || [];
      arr.push(fn);
      docListeners.set(type, arr);
    },
    removeEventListener(type: string, fn: (ev: any) => void) {
      const arr = docListeners.get(type);
      if (arr) docListeners.set(type, arr.filter((f) => f !== fn));
    },
  };

  Object.defineProperty(documentMock, "cookie", {
    get() {
      return Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    set(raw: string) {
      cookieWrites.push(raw);
      const first = raw.split(";")[0];
      const eq = first.indexOf("=");
      if (eq <= 0) return;
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (/max-age=0\b/i.test(raw) || v === "") cookieJar.delete(k);
      else cookieJar.set(k, v);
    },
  });

  const locationMock: any = {
    hostname,
    pathname,
    search,
    href: `https://${hostname}${pathname}${search}`,
  };

  const windowMock: any = {
    location: locationMock,
    dataLayer: [],
    pageYOffset: 0,
    innerHeight: 800,
    history: {
      pushState(_s: any, _t: string, url?: string) {
        if (url) {
          const parsed = new URL(url, locationMock.href);
          locationMock.pathname = parsed.pathname;
          locationMock.search = parsed.search;
          locationMock.href = parsed.href;
        }
      },
      replaceState(_s: any, _t: string, url?: string) {
        if (url) {
          const parsed = new URL(url, locationMock.href);
          locationMock.pathname = parsed.pathname;
          locationMock.search = parsed.search;
          locationMock.href = parsed.href;
        }
      },
    },
    localStorage: { getItem: () => null },
    addEventListener(type: string, fn: (ev: any) => void) {
      const arr = winListeners.get(type) || [];
      arr.push(fn);
      winListeners.set(type, arr);
    },
    removeEventListener(type: string, fn: (ev: any) => void) {
      const arr = winListeners.get(type);
      if (arr) winListeners.set(type, arr.filter((f) => f !== fn));
    },
  };

  let fakeNow = 1_700_000_000_000;
  const FakeDate: any = function (...args: any[]) {
    return new Date(...(args as [any]));
  };
  FakeDate.now = () => fakeNow;

  const sandbox: Record<string, any> = {
    window: windowMock,
    document: documentMock,
    URL,
    Date: FakeDate,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Math,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };

  vm.runInNewContext(code, sandbox, { filename: "nd-analytics.js" });

  return {
    window: windowMock,
    document: documentMock,
    cookieJar,
    cookieWrites,
    advanceTime(ms: number) {
      fakeNow += ms;
    },
    triggerDocClick(target: any) {
      const arr = docListeners.get("click") || [];
      for (const fn of arr) fn({ target, preventDefault() {} });
    },
    triggerWinEvent(type: string) {
      const arr = winListeners.get(type) || [];
      for (const fn of arr) fn({});
    },
    getEvents(name: string) {
      return windowMock.dataLayer
        .map((entry: any) => Array.from(entry))
        .filter((args: any[]) => args[0] === "event" && args[1] === name)
        .map((args: any[]) => args[2]);
    },
  };
}

describe("[BFBS-HARDEN-R103] Deep audit: public/sw.js, server.ts & public/nd-analytics.js edge cases", () => {
  describe("1. public/sw.js — quoted Cache-Control, API-key bypass/Vary, active MIME, stale restore & root eviction", () => {
    it("fails closed on unclosed quotes and whitespace before '=' in Cache-Control directives", () => {
      const sw = createMockSwHarness();
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective('public, foo="unclosed, no-store'), true);
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective('private = "Set-Cookie"'), true);
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective('no-store = "x"'), true);
      assert.equal(sw.sandbox.hasNoStoreOrPrivateDirective('public, max-age=60, foo="a, private"'), false);
    });

    it("rejects scheme-relative empty-credential URLs in hasEmbeddedOrEmptyCredentials", () => {
      const sw = createMockSwHarness();
      assert.equal(sw.sandbox.hasEmbeddedOrEmptyCredentials("//:@fb.netdev.be/api/bike-data", null), true);
      assert.equal(sw.sandbox.hasEmbeddedOrEmptyCredentials("//user@fb.netdev.be/api/bike-data", null), true);
      assert.equal(sw.sandbox.hasEmbeddedOrEmptyCredentials("//fb.netdev.be/api/bike-data", null), false);
    });

    it("bypasses requests with x-api-key / x-goog-api-key headers and treats them as unsafe Vary headers", async () => {
      const sw = createMockSwHarness();
      const apiKeyRes = await sw.dispatchFetch({
        url: "https://fb.netdev.be/api/bike-data",
        headers: { "x-api-key": "dummy-api-key-value" },
      });
      assert.equal(apiKeyRes, null);

      const googKeyRes = await sw.dispatchFetch({
        url: "https://fb.netdev.be/api/bike-data",
        headers: { "x-goog-api-key": "dummy-goog-key-value" },
      });
      assert.equal(googKeyRes, null);

      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json", Vary: "X-API-Key" },
        }),
      );
      await sw.dispatchFetch({ url: "https://fb.netdev.be/api/corridors" });
      const apiCache = sw.cacheStores.get("fb-bxl-api-v4");
      assert.equal(apiCache?.has("https://fb.netdev.be/api/corridors"), false);
    });

    it("blocks extended active MIME types (vbscript, x-ecmascript, rss+xml, cache-manifest) and evicts bypassed entries on activate", async () => {
      const sw = createMockSwHarness();
      const unsafeMimes = [
        "text/vbscript",
        "application/x-ecmascript",
        "application/x-jscript",
        "text/livescript",
        "application/xml-dtd",
        "application/rdf+xml",
        "application/mathml+xml",
        "application/rss+xml",
        "application/atom+xml",
        "text/cache-manifest",
      ];
      for (const mime of unsafeMimes) {
        const res = makeBasicResponse("payload", { status: 200, headers: { "Content-Type": mime } });
        assert.equal(sw.sandbox.isUnsafeApiResponse(res), true, `Expected ${mime} to be rejected`);
      }

      const apiStore = new Map<string, Response>();
      apiStore.set(
        "https://fb.netdev.be/api/private-old",
        makeBasicResponse(JSON.stringify({ secret: 1 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private",
            "x-sw-cached-at": String(Date.now()),
          },
        }),
      );
      apiStore.set(
        "https://fb.netdev.be/api/vary-old",
        makeBasicResponse(JSON.stringify({ ok: 1 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            Vary: "X-Goog-Api-Key",
            "x-sw-cached-at": String(Date.now()),
          },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      await sw.activate();
      assert.equal(apiStore.size, 0);
    });

    it("does not resurrect expired previous API entry when cache.put fails in networkFirstApi", async () => {
      const sw = createMockSwHarness();
      const url = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      apiStore.set(
        url,
        makeBasicResponse(JSON.stringify({ old: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-sw-cached-at": String(Date.now() - 2 * 60 * 60 * 1000),
          },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      sw.setCacheOverride("fb-bxl-api-v4", {
        async put() {
          throw new Error("QuotaExceededError");
        },
      });
      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ fresh: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const res = await sw.dispatchFetch({ url });
      assert.equal(res?.status, 200);
      assert.equal(apiStore.has(url), false);
    });

    it("evicts cached root shell when /index.html returns Cache-Control: no-store", async () => {
      const sw = createMockSwHarness();
      const staticStore = new Map<string, Response>();
      staticStore.set(
        "https://fb.netdev.be/",
        makeBasicResponse("<html>cached</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
      );
      sw.cacheStores.set("fb-bxl-static-v4", staticStore);
      sw.setFetch(async () =>
        makeBasicResponse("<html>fresh</html>", {
          status: 200,
          headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
        }),
      );
      await sw.dispatchFetch({ url: "https://fb.netdev.be/index.html", mode: "navigate" });
      assert.equal(staticStore.has("https://fb.netdev.be/"), false);
    });
  });

  describe("2. server.ts — strict proxy host parsing, guard normalization, JSON 404 & active CSV MIME", () => {
    let server: http.Server;
    let baseUrl: string;
    const origNodeEnv = process.env.NODE_ENV;
    const origFetch = globalThis.fetch;

    before(async () => {
      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      globalThis.fetch = origFetch;
      process.env.NODE_ENV = origNodeEnv;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    beforeEach(() => {
      resetServerStateForTesting();
      globalThis.fetch = origFetch;
      process.env.NODE_ENV = "test";
    });

    it("rejects malformed ports and consecutive dots in isAuthorizedProxyRequest and isAuthorizedLiveWsRequest", () => {
      process.env.NODE_ENV = "production";
      assert.equal(
        isAuthorizedProxyRequest({ headers: { host: "fb.netdev.be:99999" } } as unknown as http.IncomingMessage),
        false,
      );
      assert.equal(
        isAuthorizedProxyRequest({ headers: { host: "fb.netdev.be:abc" } } as unknown as http.IncomingMessage),
        false,
      );
      assert.equal(
        isAuthorizedProxyRequest({ headers: { "x-forwarded-host": "fb.netdev.be:70000", host: "bbbc.a.run.app", via: "1.1 Firebase Hosting" } } as unknown as http.IncomingMessage),
        false,
      );
      assert.equal(
        isAuthorizedProxyRequest({ headers: { "x-fh-requested-host": "fb.netdev.be:443", host: "bbbc.a.run.app", via: "1.1 Firebase Hosting" } } as unknown as http.IncomingMessage),
        true,
      );
      process.env.LIVE_WS_URL = "wss://fb.netdev.be/live";
      assert.equal(
        isAuthorizedLiveWsRequest({ headers: { host: "fb..netdev.be:443" } } as unknown as http.IncomingMessage),
        false,
      );
      delete process.env.LIVE_WS_URL;
    });

    it("returns JSON 404 with Cache-Control: no-store for unknown /api/* routes instead of Express HTML", async () => {
      const res = await origFetch(`${baseUrl}/api/nonexistent-r103-route`);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.match(res.headers.get("content-type") || "", /application\/json/i);
      const body = await res.json();
      assert.deepEqual(body, { error: "Not Found" });
    });

    it("sets Cache-Control: no-store on /bike/api/counts 400 errors and blocks extended active CSV MIME types", async () => {
      const badRes = await origFetch(`${baseUrl}/bike/api/counts?request=invalid-r103`);
      assert.equal(badRes.status, 400);
      assert.equal(badRes.headers.get("cache-control"), "no-store");

      for (const mime of ["application/rss+xml", "application/atom+xml", "application/xml-dtd", "text/cache-manifest", "text/livescript"]) {
        resetServerStateForTesting();
        globalThis.fetch = async () =>
          new Response("a,b\n1,2\n", {
            status: 200,
            headers: { "Content-Type": mime },
          });
        const res = await origFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
        assert.equal(res.status, 502, `Expected 502 for CSV MIME ${mime}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
      }
    });

    it("enforces publicAgentGuard on deeply encoded /api/image paths without crashing", async () => {
      const deeplyEncoded = "/api/" + "%25".repeat(5) + "69mage";
      const res = await origFetch(`${baseUrl}${deeplyEncoded}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
        body: JSON.stringify({ prompt: "bike" }),
      });
      assert.equal(res.status, 404);
      assert.match(res.headers.get("content-type") || "", /application\/json/i);
    });
  });

  describe("3. public/nd-analytics.js — scheme-relative creds, invisible mailto, tokens, nested encoding & consent gating", () => {
    it("ignores scheme-relative empty-credential links and handles invisible-char prefixed mailto links", () => {
      const h = loadAnalyticsHarness({
        hostname: "netdev.be",
        pathname: "/",
        cookies: "nd_consent=granted",
      });
      const makeAnchor = (href: string) => ({
        closest: (sel: string) =>
          sel === "a[href]" ? { getAttribute: () => href } : null,
      });

      h.triggerDocClick(makeAnchor("//:@fb.netdev.be/map"));
      h.triggerDocClick(makeAnchor("//user@fb.netdev.be/map"));
      assert.equal(h.getEvents("showcase_open").length, 0);

      h.triggerDocClick(makeAnchor("\u200bmailto:contact@example.com"));
      assert.equal(h.getEvents("contact_intent").length, 1);
      assert.equal(h.getEvents("contact_intent")[0].method, "email");
    });

    it("redacts dynamically constructed npm_/hf_ tokens and fails closed on deeply nested percent encoding", () => {
      const h = loadAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "/",
        cookies: "nd_consent=granted",
      });
      const npmToken = ["np", "m_"].join("") + "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6";
      const hfToken = ["h", "f_"].join("") + "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6";
      const deepEncoded = "a" + "%25252525252540" + "example.com";

      h.window.ndTrack("ai_ask", { cta_id: npmToken, lab_id: hfToken, source_surface: deepEncoded });
      const events = h.getEvents("ai_ask");
      assert.equal(events.length, 1);
      assert.equal(events[0].cta_id, undefined);
      assert.equal(events[0].lab_id, undefined);
      assert.equal(events[0].source_surface, undefined);
    });

    it("does not latch blog_read_complete before consent is granted and purges _gat_*/_gac_* cookies on revoke", () => {
      const h = loadAnalyticsHarness({
        hostname: "blog.netdev.be",
        pathname: "/2026-01-01-cycling-post",
        cookies: "_ga=1.2; _gat_gtag_TEST=1; _gac_gb_123=1",
      });
      h.document.documentElement.scrollHeight = 1000;
      h.window.pageYOffset = 400;
      h.advanceTime(20_000);
      h.triggerWinEvent("scroll");
      assert.equal(h.getEvents("blog_read_complete").length, 0);

      // Grant consent later and scroll again: should fire once now.
      h.document.cookie = "nd_consent=granted; Path=/";
      h.triggerWinEvent("scroll");
      assert.equal(h.getEvents("blog_read_complete").length, 1);

      // Revoke via data-nd-consent trigger and confirm _gat_* and _gac_* are purged.
      h.triggerDocClick({
        closest: (sel: string) => (sel === "[data-nd-consent]" ? {} : null),
      });
      assert.equal(h.cookieJar.has("_ga"), false);
      assert.equal(h.cookieJar.has("_gat_gtag_TEST"), false);
      assert.equal(h.cookieJar.has("_gac_gb_123"), false);
    });
  });
});
