import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r108";
process.env.ADMIN_API_TOKEN = "test-admin-token-r108";

const {
  app,
  isAuthorizedProxyRequest,
  isTrustedFastlyProxyIp,
  getClientIp,
  resolveLiveWsUrl,
  sanitizeCsvCell,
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
    async activate() {
      const fn = listeners.get("activate");
      assert.ok(fn, "activate listener registered");
      let waiter: Promise<unknown> = Promise.resolve();
      fn({
        waitUntil(p: Promise<unknown>) {
          waiter = p;
        },
      });
      await waiter;
    },
    async dispatchFetch(req: Record<string, any>): Promise<{
      handled: boolean;
      response?: Response;
      waitUntilPromises: Promise<unknown>[];
    }> {
      const fn = listeners.get("fetch");
      assert.ok(fn, "fetch listener registered");
      let handled = false;
      let respPromise: Promise<Response> | undefined;
      const waitUntilPromises: Promise<unknown>[] = [];
      fn({
        request: req,
        respondWith(p: Promise<Response>) {
          handled = true;
          respPromise = p;
        },
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(p);
        },
      });
      const response = respPromise ? await respPromise : undefined;
      return { handled, response, waitUntilPromises };
    },
  };
}

function createNdAnalyticsHarness(opts: {
  hostname?: string;
  pathname?: string;
  cookies?: string;
  lang?: string;
} = {}) {
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const cookieMap = new Map<string, string>();
  const rawCookies = opts.cookies ?? "nd_consent=granted";
  if (rawCookies) {
    for (const part of rawCookies.split(";")) {
      const eq = part.indexOf("=");
      if (eq > -1) cookieMap.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  const hostname = opts.hostname ?? "fb.netdev.be";
  const pathname = opts.pathname ?? "/";
  const href = `https://${hostname}${pathname}`;
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const winListeners = new Map<string, Array<(e: any) => void>>();
  const appended: any[] = [];
  const dataLayer: any[] = [];

  const makeEl = (tag: string) => {
    const attrs = new Map<string, string>();
    const elListeners = new Map<string, Array<(e: any) => void>>();
    const node: any = {
      tagName: tag.toUpperCase(),
      type: "",
      textContent: "",
      style: { cssText: "" },
      parentNode: null,
      children: [] as any[],
      setAttribute(k: string, v: string) {
        attrs.set(k, String(v));
      },
      getAttribute(k: string) {
        return attrs.has(k) ? attrs.get(k)! : null;
      },
      hasAttribute(k: string) {
        return attrs.has(k);
      },
      appendChild(child: any) {
        child.parentNode = node;
        node.children.push(child);
        appended.push(child);
        return child;
      },
      removeChild(child: any) {
        node.children = node.children.filter((c: any) => c !== child);
        child.parentNode = null;
      },
      addEventListener(type: string, fn: (e: any) => void) {
        const list = elListeners.get(type) ?? [];
        list.push(fn);
        elListeners.set(type, list);
      },
    };
    return node;
  };

  const body = makeEl("body");
  const head = makeEl("head");
  const docEl = { lang: opts.lang ?? "en", scrollTop: 0, clientHeight: 800, scrollHeight: 1000 };

  const documentMock: any = {
    body,
    head,
    documentElement: docEl,
    readyState: "complete",
    get cookie() {
      return Array.from(cookieMap.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    set cookie(val: string) {
      const first = val.split(";")[0];
      const eq = first.indexOf("=");
      if (eq === -1) return;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (/max-age=0\b/i.test(val)) cookieMap.delete(name);
      else cookieMap.set(name, value);
    },
    createElement: makeEl,
    addEventListener(type: string, fn: (e: any) => void) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  const windowMock: any = {
    location: { href, hostname, pathname },
    dataLayer,
    history: {
      replaceState() {},
      pushState() {},
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener(type: string, fn: (e: any) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      const list = winListeners.get(type);
      if (list) winListeners.set(type, list.filter((f) => f !== fn));
    },
    setTimeout,
    clearTimeout,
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
    Math,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(code, sandbox, { filename: "nd-analytics.js" });

  return {
    window: windowMock,
    document: documentMock,
    body,
    dataLayer,
    clickLink(hrefVal: string) {
      const link = {
        getAttribute: (name: string) => (name === "href" ? hrefVal : null),
        hasAttribute: (name: string) => name === "href",
        closest: (sel: string) => (sel === "a[href]" ? link : null),
      };
      for (const fn of docListeners.get("click") ?? []) {
        fn({ target: link, preventDefault() {} });
      }
    },
    getEvents(name?: string): Array<[string, string, Record<string, unknown>]> {
      return dataLayer
        .map((args) => Array.from(args) as [string, string, Record<string, unknown>])
        .filter((a) => a[0] === "event" && (!name || a[1] === name));
    },
  };
}

describe("[BFBS-HARDEN-R108] Deep audit: public/sw.js, server.ts & public/nd-analytics.js edge cases", () => {
  let server: http.Server;
  let baseUrl: string;
  const origFetch = globalThis.fetch;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = origFetch;
  });

  describe("1. public/sw.js — multi-slash creds, cached entry safety, SSE/auth headers & opaque origins", () => {
    it("rejects multi-slash, backslash, single-slash, and zero-slash credential URLs in hasEmbeddedOrEmptyCredentials", () => {
      const sw = createMockSwHarness();
      const fn = sw.sandbox.hasEmbeddedOrEmptyCredentials;
      assert.equal(fn("https:///@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https:////@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https://\\@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https:/@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https:@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("///@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("\\\\@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https://fb.netdev.be/profile/@handle", null), false);
      assert.equal(fn("/profile/@handle", null), false);
    });

    it("evicts poisoned API_CACHE entries (no-store, Set-Cookie, Vary: x-auth-token, cross-origin url) on fallback & activate", async () => {
      const sw = createMockSwHarness();
      const apiUrl = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);

      const poisonedVariants: Array<Response> = [
        makeBasicResponse(JSON.stringify({ secret: 1 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "x-sw-cached-at": String(Date.now()),
          },
          url: apiUrl,
        }),
        makeBasicResponse(JSON.stringify({ secret: 2 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": "sid=abc; HttpOnly",
            "x-sw-cached-at": String(Date.now()),
          },
          url: apiUrl,
        }),
        makeBasicResponse(JSON.stringify({ secret: 3 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            Vary: "X-Auth-Token",
            "x-sw-cached-at": String(Date.now()),
          },
          url: apiUrl,
        }),
        makeBasicResponse(JSON.stringify({ secret: 4 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-sw-cached-at": String(Date.now()),
          },
          url: "https://other.example.com/api/bike-data",
        }),
      ];

      for (const poisoned of poisonedVariants) {
        apiStore.set(apiUrl, poisoned);
        const origFetchErr = async () => {
          throw new Error("offline");
        };
        sw.setFetch(origFetchErr);
        const res = await sw.dispatchFetch({
          method: "GET",
          url: apiUrl,
          cache: "default",
          mode: "cors",
          headers: new Headers(),
        });
        assert.equal(res.handled, true);
        assert.equal(res.response?.status, 503, "poisoned API cache entry must never be served offline");
        assert.equal(apiStore.has(apiUrl), false, "poisoned API cache entry must be evicted");
      }

      // Cross-origin response.url also gets swept on activate.
      apiStore.set(
        apiUrl,
        makeBasicResponse(JSON.stringify({ stale: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-sw-cached-at": String(Date.now()),
          },
          url: "https://evil.example.com/api/bike-data",
        }),
      );
      await sw.activate();
      assert.equal(apiStore.has(apiUrl), false, "cross-origin API_CACHE entry must be pruned on activate");
    });

    it("evicts unsafe cached entries in STATIC_CACHE for navigate shell, cache-first immutable, and SWR static", async () => {
      const sw = createMockSwHarness();
      const staticStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-static-v4", staticStore);

      const shellUrl = "https://fb.netdev.be/";
      staticStore.set(
        shellUrl,
        makeBasicResponse("<html>bad</html>", {
          status: 200,
          headers: { "Content-Type": "text/html", "Set-Cookie": "s=1" },
          url: shellUrl,
        }),
      );
      sw.setFetch(async () => {
        throw new Error("offline");
      });
      const navRes = await sw.dispatchFetch({
        method: "GET",
        url: "https://fb.netdev.be/dashboard",
        cache: "default",
        mode: "navigate",
        headers: new Headers(),
      });
      assert.equal(navRes.response?.status, 503);
      assert.equal(staticStore.has(shellUrl), false, "shell with Set-Cookie must be evicted");

      const assetUrl = "https://fb.netdev.be/assets/app-123.js";
      staticStore.set(
        assetUrl,
        makeBasicResponse("console.log('old')", {
          status: 200,
          headers: { "Content-Type": "application/javascript", Vary: "X-Firebase-AppCheck" },
          url: assetUrl,
        }),
      );
      sw.setFetch(async () =>
        makeBasicResponse("console.log('fresh')", {
          status: 200,
          headers: { "Content-Type": "application/javascript" },
          url: assetUrl,
        }),
      );
      const assetRes = await sw.dispatchFetch({
        method: "GET",
        url: assetUrl,
        cache: "default",
        mode: "no-cors",
        headers: new Headers(),
      });
      assert.equal(await assetRes.response?.text(), "console.log('fresh')");

      const imgUrl = "https://fb.netdev.be/images/logo.png";
      staticStore.set(
        imgUrl,
        makeBasicResponse("old-img", {
          status: 200,
          headers: { "Content-Type": "image/png", "Cache-Control": "private" },
          url: imgUrl,
        }),
      );
      sw.setFetch(async () =>
        makeBasicResponse("fresh-img", {
          status: 200,
          headers: { "Content-Type": "image/png" },
          url: imgUrl,
        }),
      );
      const swrRes = await sw.dispatchFetch({
        method: "GET",
        url: imgUrl,
        cache: "default",
        mode: "no-cors",
        headers: new Headers(),
      });
      assert.equal(await swrRes.response?.text(), "fresh-img");
    });

    it("bypasses x-auth-token / x-firebase-appcheck requests, opaque origins, and blocks SSE/entity active MIME types", async () => {
      const sw = createMockSwHarness();
      for (const [k, v] of [
        ["x-auth-token", "tok-dummy"],
        ["x-firebase-appcheck", "appcheck-dummy"],
      ]) {
        const res = await sw.dispatchFetch({
          method: "GET",
          url: "https://fb.netdev.be/api/bike-data",
          cache: "default",
          mode: "cors",
          headers: new Headers({ [k]: v }),
        });
        assert.equal(res.handled, false, `${k} request must bypass SW`);
      }

      const apiUrl = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      for (const mime of [
        "text/event-stream",
        "application/xml-external-parsed-entity",
        "text/xml-external-parsed-entity",
        "application/x-silverlight-app",
        "application/vnd.wap.xhtml+xml",
      ]) {
        sw.setFetch(async () =>
          makeBasicResponse("data: ping\n\n", {
            status: 200,
            headers: { "Content-Type": mime },
            url: apiUrl,
          }),
        );
        await sw.dispatchFetch({
          method: "GET",
          url: apiUrl,
          cache: "default",
          mode: "cors",
          headers: new Headers(),
        });
        assert.equal(apiStore.has(apiUrl), false, `MIME ${mime} must not be stored in API_CACHE`);
      }

      // Opaque origin self.location.origin === "null" must not intercept requests.
      const opaqueSw = createMockSwHarness("null");
      const opaqueRes = await opaqueSw.dispatchFetch({
        method: "GET",
        url: "https://fb.netdev.be/api/bike-data",
        cache: "default",
        mode: "cors",
        headers: new Headers(),
      });
      assert.equal(opaqueRes.handled, false);
    });

    it("cancels unused 5xx response body when serving API or navigation fallback", async () => {
      const sw = createMockSwHarness();
      const apiUrl = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      apiStore.set(
        apiUrl,
        makeBasicResponse(JSON.stringify({ cached: true }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-sw-cached-at": String(Date.now()) },
          url: apiUrl,
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);

      let apiCancelled = false;
      const api500 = makeBasicResponse("upstream down", { status: 502, url: apiUrl });
      Object.defineProperty(api500, "body", {
        value: {
          cancel: async () => {
            apiCancelled = true;
          },
        },
      });
      sw.setFetch(async () => api500);
      const apiRes = await sw.dispatchFetch({
        method: "GET",
        url: apiUrl,
        cache: "default",
        mode: "cors",
        headers: new Headers(),
      });
      assert.equal(apiRes.response?.status, 200);
      assert.equal(apiCancelled, true);
    });
  });

  describe("2. server.ts — malformed Host fail-closed, IPv6 mapped prefix, creds, Content-Length & Cache-Control", () => {
    it("fails closed in isAuthorizedProxyRequest when Host header is malformed even with spoofed X-Forwarded-Host", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevDisable = process.env.DISABLE_HOST_CHECK;
      process.env.NODE_ENV = "production";
      delete process.env.DISABLE_HOST_CHECK;
      try {
        for (const badHost of [
          "bbbc-backend.a.run.app:99999",
          "bbbc..a.run.app",
          "evil@bbbc-backend.a.run.app",
          "bbbc-backend.a.run.app bad",
        ]) {
          assert.equal(
            isAuthorizedProxyRequest({
              headers: {
                host: badHost,
                "x-forwarded-host": "fb.netdev.be",
              },
            } as unknown as http.IncomingMessage),
            false,
            `malformed Host ${badHost} must fail closed`,
          );
        }
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: "bbbc-backend.a.run.app",
              "x-forwarded-host": "fb.netdev.be",
              via: "1.1 Firebase Hosting",
            },
          } as unknown as http.IncomingMessage),
          true,
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevDisable === undefined) delete process.env.DISABLE_HOST_CHECK;
        else process.env.DISABLE_HOST_CHECK = prevDisable;
      }
    });

    it("rejects concatenated IPv6 groups before ffff: in isTrustedFastlyProxyIp and getClientIp", () => {
      assert.equal(isTrustedFastlyProxyIp("0:0:0:0:000ffff:23.235.32.1"), false);
      assert.equal(isTrustedFastlyProxyIp("::000ffff:23.235.32.1"), false);
      assert.equal(isTrustedFastlyProxyIp("::ffff:23.235.32.1"), true);
      assert.equal(
        getClientIp({
          headers: { "x-forwarded-for": "198.51.100.10, ::000ffff:23.235.32.1" },
          socket: { remoteAddress: "127.0.0.1" },
        } as unknown as http.IncomingMessage),
        "::000ffff:23.235.32.1",
      );
    });

    it("rejects multi-slash, backslash, and single-slash credential LIVE_WS_URL values", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevWs = process.env.LIVE_WS_URL;
      process.env.NODE_ENV = "production";
      try {
        for (const badWs of [
          "wss:///@bbbc.a.run.app/live",
          "wss://\\@bbbc.a.run.app/live",
          "wss:/@bbbc.a.run.app/live",
          "wss:@bbbc.a.run.app/live",
        ]) {
          process.env.LIVE_WS_URL = badWs;
          assert.equal(resolveLiveWsUrl(), null, `must reject ${badWs}`);
        }
        process.env.LIVE_WS_URL = "wss://bbbc.a.run.app/live";
        assert.equal(resolveLiveWsUrl(), "wss://bbbc.a.run.app/live");
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevWs === undefined) delete process.env.LIVE_WS_URL;
        else process.env.LIVE_WS_URL = prevWs;
      }
    });

    it("rejects conflicting/malformed Content-Length and SSE MIME on /bike/api/counts CSV proxy", async () => {
      for (const cl of ["10, 20", "-5", "abc", String(3 * 1024 * 1024)]) {
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (u.startsWith("https://data.mobility.brussels/")) {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ "Content-Type": "text/csv", "Content-Length": cl }),
              text: async () => "col1,col2\n1,2\n",
              body: null,
            } as unknown as Response;
          }
          return origFetch(input, init);
        }) as typeof fetch;
        const resp = await origFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
        assert.equal(resp.status, 502, `must reject Content-Length ${cl}`);
        assert.equal(resp.headers.get("cache-control"), "no-store");
      }

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (u.startsWith("https://data.mobility.brussels/")) {
          return new Response("data: hi\n\n", {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        return origFetch(input, init);
      }) as typeof fetch;
      const sseResp = await origFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
      assert.equal(sseResp.status, 502);
      assert.equal(sseResp.headers.get("cache-control"), "no-store");
    });

    it("sets Cache-Control: no-store on /api/bike-history-query 400s and AI POST route 400s", async () => {
      for (const qs of [
        "featureID=INVALID_ID",
        "startDate=2025-01-01",
        "endDate=bad",
      ]) {
        const resp = await fetch(`${baseUrl}/api/bike-history-query?${qs}`);
        assert.equal(resp.status, 400);
        assert.equal(resp.headers.get("cache-control"), "no-store");
      }

      for (const route of ["/api/chat", "/api/maps-chat", "/api/image", "/api/stats-analysis"]) {
        const resp = await fetch(`${baseUrl}${route}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 TestAgent",
          },
          body: JSON.stringify({}),
        });
        assert.equal(resp.status, 400, `${route} empty payload returns 400`);
        assert.equal(resp.headers.get("cache-control"), "no-store", `${route} must set no-store`);
      }
    });

    it("handles null-prototype and throwing toString objects safely in sanitizeCsvCell", () => {
      assert.equal(sanitizeCsvCell(Object.create(null)), "");
      assert.equal(
        sanitizeCsvCell({
          toString() {
            throw new Error("boom");
          },
        }),
        "",
      );
      assert.equal(sanitizeCsvCell("ok-value"), "ok-value");
    });
  });

  describe("3. public/nd-analytics.js — multi-slash link creds, token families & invisible lang/search", () => {
    it("ignores multi-slash, backslash, and single-slash credential anchor links", () => {
      const h = createNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      for (const badHref of [
        "https:///@blog.netdev.be/",
        "///@blog.netdev.be/",
        "https://\\@blog.netdev.be/",
        "https:/@blog.netdev.be/",
        "https:@blog.netdev.be/",
        "https:///@github.com/jpaquay",
      ]) {
        h.clickLink(badHref);
      }
      assert.equal(h.getEvents("showcase_open").length, 0);
      assert.equal(h.getEvents("contact_intent").length, 0);

      h.clickLink("https://blog.netdev.be/post");
      assert.equal(h.getEvents("showcase_open").length, 1);
    });

    it("redacts dynamically constructed payment, OAuth client-secret & Slack refresh tokens", () => {
      const h = createNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      const livePayKey = ["sk", "_live_", "a1b2c3d4e5f6g7h8i9j0"].join("");
      const testRestKey = ["rk", "_test_", "z9y8x7w6v5u4t3s2r1q0"].join("");
      const oauthSecret = ["GO", "CSPX-", "AbCdEfGhIjKlMnOpQrStUvWx"].join("");
      const slackCfgTok = ["xo", "xe-", "1234567890-abcdef"].join("");

      for (const tok of [livePayKey, testRestKey, oauthSecret, slackCfgTok]) {
        h.window.ndTrack("cta_click", { cta_id: tok });
      }
      const events = h.getEvents("cta_click");
      assert.equal(events.length, 4);
      for (const ev of events) {
        assert.equal(ev[2].cta_id, undefined, "token-shaped value must be redacted");
      }
    });

    it("strips invisible characters in ndSetLang and map_filter_change search filter_value", () => {
      const h = createNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      h.window.ndSetLang("\u200bfr-BE");
      h.window.ndTrack("cta_click", { cta_id: "hero" });
      const ctaEvents = h.getEvents("cta_click");
      assert.equal(ctaEvents[0][2].ui_lang, "fr");

      h.window.ndTrack("map_filter_change", { filter_type: "search", filter_value: "\u200b\u00ad " });
      h.window.ndTrack("map_filter_change", { filter_type: "search", filter_value: "c\u200bleared" });
      h.window.ndTrack("map_filter_change", { filter_type: "search", filter_value: "louise" });
      const filterEvents = h.getEvents("map_filter_change");
      assert.equal(filterEvents.length, 3);
      assert.equal(filterEvents[0][2].filter_value, "cleared");
      assert.equal(filterEvents[1][2].filter_value, "cleared");
      assert.equal(filterEvents[2][2].filter_value, "active");
    });
  });
});
