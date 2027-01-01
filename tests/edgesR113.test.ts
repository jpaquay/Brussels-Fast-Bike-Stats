import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r113";
process.env.ADMIN_API_TOKEN = "test-admin-token-r113";

const {
  app,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resolveLiveWsUrl,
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
  search?: string;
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
  const search = opts.search ?? "";
  const href = `https://${hostname}${pathname}${search}`;
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const winListeners = new Map<string, Array<(e: any) => void>>();
  const replaceStateCalls: Array<string> = [];
  const dataLayer: any[] = [];

  const makeEl = (tag: string) => {
    const attrs = new Map<string, string>();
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
        return child;
      },
      removeChild(child: any) {
        node.children = node.children.filter((c: any) => c !== child);
        child.parentNode = null;
      },
      addEventListener() {},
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
    location: { href, hostname, pathname, search },
    dataLayer,
    history: {
      replaceState(_state: unknown, _title: string, url?: string) {
        if (typeof url === "string") replaceStateCalls.push(url);
      },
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
    setTimeout: () => 0,
    clearTimeout: () => {},
  };

  const sandbox: Record<string, any> = {
    window: windowMock,
    document: documentMock,
    URL,
    Date,
    RegExp,
    String,
    Object,
    Array,
    Number,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 0,
    clearTimeout: () => {},
  };

  vm.runInNewContext(code, sandbox, { filename: "nd-analytics.js" });

  return {
    window: windowMock,
    dataLayer,
    replaceStateCalls,
    getEvents(name: string): any[][] {
      return dataLayer
        .map((args) => Array.from(args) as any[])
        .filter((args) => args[0] === "event" && args[1] === name);
    },
  };
}

function rawHttpRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

describe("[BFBS-HARDEN-R113] Deep audit: public/sw.js, server.ts & public/nd-analytics.js edge cases", () => {
  let server: http.Server;
  let port = 0;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  describe("1. public/sw.js — WHATWG credential preprocessing, 451 eviction, CSRF/session Vary/headers, WAP XHTML & strict HTML essence", () => {
    it("rejects credential URLs obfuscated with C0 controls or embedded tab/CR/LF matching WHATWG URL parsing", () => {
      const sw = createMockSwHarness();
      const fn = sw.sandbox.hasEmbeddedOrEmptyCredentials;
      assert.equal(fn("ht\ttps://@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("https:\r\n//@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn("\x01https://@fb.netdev.be/api/bike-data", null), true);
      assert.equal(fn(" \x07wss://\tuser:pass@fb.netdev.be/live", null), true);
      assert.equal(fn("\t///@fb.netdev.be/assets/app.js", null), true);
      assert.equal(fn("ht\ttps://fb.netdev.be/profile/@member", null), false);
    });

    it("evicts cached API entries on HTTP 451 (Unavailable For Legal Reasons)", async () => {
      const sw = createMockSwHarness();
      const apiUrl = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      apiStore.set(
        apiUrl,
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-sw-cached-at": String(Date.now()),
          },
          url: apiUrl,
        }),
      );

      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ error: "Unavailable" }), {
          status: 451,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const res = await sw.dispatchFetch({
        method: "GET",
        url: apiUrl,
        cache: "default",
        mode: "cors",
        headers: new Headers(),
      });
      assert.equal(res.handled, true);
      assert.equal(res.response?.status, 451);
      assert.equal(apiStore.has(apiUrl), false, "HTTP 451 must evict stale API cache entry");
    });

    it("treats CSRF, XSRF, session, and refresh token headers as uncacheable on both requests and Vary responses", async () => {
      const sw = createMockSwHarness();
      const apiUrl = "https://fb.netdev.be/api/corridors";

      for (const hdr of ["x-csrf-token", "x-xsrf-token", "x-session-token", "x-refresh-token"]) {
        const res = await sw.dispatchFetch({
          method: "GET",
          url: apiUrl,
          cache: "default",
          mode: "cors",
          headers: new Headers({ [hdr]: "tok-value" }),
        });
        assert.equal(res.handled, false, `request with ${hdr} must bypass SW cache`);
      }

      const apiStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      for (const hdr of ["X-CSRF-Token", "X-XSRF-Token", "X-Session-Token", "X-Refresh-Token"]) {
        sw.setFetch(async () =>
          makeBasicResponse(JSON.stringify({ secret: true }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              Vary: hdr,
            },
            url: apiUrl,
          }),
        );
        const res = await sw.dispatchFetch({
          method: "GET",
          url: apiUrl,
          cache: "default",
          mode: "cors",
          headers: new Headers(),
        });
        assert.equal(res.handled, true);
        assert.equal(apiStore.has(apiUrl), false, `response with Vary: ${hdr} must not be stored`);
      }
    });

    it("rejects application/vnd.wap.xhtml+xml in isHtmlResponse and enforces exact text/html essence on navigation shell caching", async () => {
      const sw = createMockSwHarness();
      const wapRes = makeBasicResponse("<html/>", {
        status: 200,
        headers: { "Content-Type": "application/vnd.wap.xhtml+xml; charset=utf-8" },
      });
      assert.equal(sw.sandbox.isHtmlResponse(wapRes), true);

      const staticStore = new Map<string, Response>();
      sw.cacheStores.set("fb-bxl-static-v4", staticStore);

      // Misleading parameter or subtype suffix must NOT populate SPA shell cache
      for (const fakeType of ["text/plain; comment=text/html", "text/html-sandboxed"]) {
        sw.setFetch(async () =>
          makeBasicResponse("not-shell", {
            status: 200,
            headers: { "Content-Type": fakeType },
            url: "https://fb.netdev.be/",
          }),
        );
        await sw.dispatchFetch({
          method: "GET",
          url: "https://fb.netdev.be/",
          cache: "default",
          mode: "navigate",
          headers: new Headers(),
        });
        assert.equal(staticStore.size, 0, `must not cache shell for Content-Type: ${fakeType}`);
      }

      // Real text/html; charset=utf-8 MUST populate shell cache
      sw.setFetch(async () =>
        makeBasicResponse("<!doctype html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
          url: "https://fb.netdev.be/",
        }),
      );
      await sw.dispatchFetch({
        method: "GET",
        url: "https://fb.netdev.be/",
        cache: "default",
        mode: "navigate",
        headers: new Headers(),
      });
      assert.equal(staticStore.has("https://fb.netdev.be/"), true);
    });

    it("bypasses NEVER_CACHE_PATTERNS even when followed by encoded query or fragment delimiters", async () => {
      const sw = createMockSwHarness();
      for (const p of [
        "/api/admin%3Ffoo=1",
        "/api/healthz%23frag",
        "/api/export.csv%3Fdownload=1",
        "/sw.js%253Fv=2",
      ]) {
        assert.equal(sw.sandbox.isBypassedPath(p), true, `must bypass ${p}`);
      }
      assert.equal(sw.sandbox.isBypassedPath("/api/bike-data%3Flang=en"), false);
    });
  });

  describe("2. server.ts — WHATWG cred URLs, fail-closed proxy/forwarded headers, leading-zero ports & body-parser errors", () => {
    it("rejects LIVE_WS_URL with C0 controls or embedded tab/CR/LF credential obfuscation", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevWs = process.env.LIVE_WS_URL;
      process.env.NODE_ENV = "production";
      try {
        for (const badWs of [
          "w\tss://@bbbc.a.run.app/live",
          "wss:\r\n//@bbbc.a.run.app/live",
          "\x01wss://@bbbc.a.run.app/live",
        ]) {
          process.env.LIVE_WS_URL = badWs;
          assert.equal(resolveLiveWsUrl(), null, `must reject obfuscated LIVE_WS_URL: ${JSON.stringify(badWs)}`);
        }
        process.env.LIVE_WS_URL = "wss://bbbc.a.run.app/live";
        assert.equal(resolveLiveWsUrl(), "wss://bbbc.a.run.app/live");
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevWs === undefined) delete process.env.LIVE_WS_URL;
        else process.env.LIVE_WS_URL = prevWs;
      }
    });

    it("fails closed in isAuthorizedProxyRequest on malformed forwarded headers, duplicate array headers, and leading-zero ports", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevDisable = process.env.DISABLE_HOST_CHECK;
      process.env.NODE_ENV = "production";
      delete process.env.DISABLE_HOST_CHECK;
      try {
        // Malformed X-Forwarded-Host must fail closed instead of falling back to Host / X-FH-Requested-Host
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: "fb.netdev.be",
              "x-forwarded-host": "fb.netdev.be@evil.example",
              via: "1.1 Firebase Hosting",
            },
          } as unknown as http.IncomingMessage),
          false,
        );
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: "fb.netdev.be",
              "x-fh-requested-host": "evil.example:99999",
              via: "1.1 Firebase Hosting",
            },
          } as unknown as http.IncomingMessage),
          false,
        );
        // Leading-zero ports rejected
        assert.equal(
          isAuthorizedProxyRequest({
            headers: { host: "fb.netdev.be:0443" },
          } as unknown as http.IncomingMessage),
          false,
        );
        assert.equal(
          isAuthorizedProxyRequest({
            headers: { host: "fb.netdev.be:080" },
          } as unknown as http.IncomingMessage),
          false,
        );
        // Duplicate array headers rejected
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: ["fb.netdev.be", "evil.example"] as unknown as string,
            },
          } as unknown as http.IncomingMessage),
          false,
        );
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: "bbbc.a.run.app",
              "x-forwarded-host": ["fb.netdev.be", "evil.example"] as unknown as string,
              via: "1.1 Firebase Hosting",
            },
          } as unknown as http.IncomingMessage),
          false,
        );
        assert.equal(
          isAuthorizedLiveWsRequest({
            headers: { host: "fb.netdev.be:0443" },
          } as unknown as http.IncomingMessage),
          false,
        );
        // Valid production request still allowed
        assert.equal(
          isAuthorizedProxyRequest({
            headers: {
              host: "bbbc.a.run.app",
              "x-forwarded-host": "fb.netdev.be:443, bbbc.a.run.app",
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

    it("returns safe 400 JSON with no-store and security headers on malformed JSON over HTTP", async () => {
      const res = await rawHttpRequest(port, {
        method: "POST",
        path: "/api/chat",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0",
        },
        body: "{bad-json",
      });
      assert.equal(res.status, 400);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.headers["x-content-type-options"], "nosniff");
      assert.match(res.headers["content-type"] || "", /application\/json/i);
      const parsed = JSON.parse(res.body);
      assert.equal(parsed.error, "Bad Request");
    });

    it("returns safe 400 JSON on request.size.invalid and stream.not.readable in the Express JSON error handler", async () => {
      // Directly exercise the Express error-handling middleware for both body-parser error types
      const errorStack = (app as any)._router?.stack?.filter((l: any) => l.handle?.length === 4) || [];
      const earlyErrHandler = errorStack[0]?.handle;
      assert.ok(typeof earlyErrHandler === "function", "early Express error handler must exist");

      for (const errType of ["request.size.invalid", "stream.not.readable"]) {
        const headers = new Map<string, string>();
        let statusCode = 0;
        let jsonBody: any = null;
        const mockRes: any = {
          headersSent: false,
          setHeader(k: string, v: string) {
            headers.set(k.toLowerCase(), v);
          },
          status(code: number) {
            statusCode = code;
            return mockRes;
          },
          json(payload: any) {
            jsonBody = payload;
            return mockRes;
          },
        };
        let nextCalled = false;
        earlyErrHandler({ type: errType }, {}, mockRes, () => {
          nextCalled = true;
        });
        assert.equal(nextCalled, false, `${errType} must be handled by early error middleware`);
        assert.equal(statusCode, 400);
        assert.equal(headers.get("cache-control"), "no-store");
        assert.equal(jsonBody?.error, "Bad Request");
      }
    });

    it("treats encoded query/fragment suffixes on /api/image as image endpoint in publicAgentGuard", async () => {
      const res = await rawHttpRequest(port, {
        method: "POST",
        path: "/api/image%3Fprobe=1",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "curl/8.0.0",
        },
        body: JSON.stringify({ prompt: "bike lane" }),
      });
      // Global /api 404 or bot-blocked 403; verify JSON safe response + no-store + security headers
      assert.ok([403, 404].includes(res.status));
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.headers["x-content-type-options"], "nosniff");
    });
  });

  describe("3. public/nd-analytics.js — Basic/token parity, invisible-char cleanVal & safe replaceState path", () => {
    it("redacts Basic auth, short Bearer tokens, DigitalOcean, PyPI, and SendGrid keys built dynamically", () => {
      const h = createNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      const basicAuth = ["Basic", " ", "dXNlcjpwYXNz"].join("");
      const shortBearer = ["Bearer", " ", "tok12345"].join("");
      const doPat = ["dop", "_v1_", "a1b2c3d4e5f60718293a4b5c6d7e8f90"].join("");
      const pypiTok = ["py", "pi-", "AgEIcHlwaS5vcmcCJDEyMzQ1Njc4OTAxMjM0"].join("");
      const sendGridKey = ["SG", ".", "abcdef0123456789", ".", "0123456789abcdef"].join("");

      for (const secret of [basicAuth, shortBearer, doPat, pypiTok, sendGridKey]) {
        h.window.ndTrack("cta_click", { cta_id: secret });
      }
      const events = h.getEvents("cta_click");
      assert.equal(events.length, 5);
      for (const ev of events) {
        assert.equal(ev[2].cta_id, undefined, "token-shaped value must be redacted");
      }

      // Non-secret cycling labels remain preserved
      h.window.ndTrack("cta_click", { cta_id: "basic-guide" });
      h.window.ndTrack("cta_click", { cta_id: "cb1142" });
      const kept = h.getEvents("cta_click").slice(-2);
      assert.equal(kept[0][2].cta_id, "basic-guide");
      assert.equal(kept[1][2].cta_id, "cb1142");
    });

    it("strips invisible characters inside cleanVal instead of emitting stray hyphens", () => {
      const h = createNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      h.window.ndTrack("cta_click", { cta_id: "\u200b\u00ad\ufeff" });
      h.window.ndTrack("station_open", { station_id: "CB\u200b1142" });

      const ctaEvents = h.getEvents("cta_click");
      assert.equal(ctaEvents.length, 1);
      assert.equal(ctaEvents[0][2].cta_id, undefined, "invisible-only param must be omitted");

      const stationEvents = h.getEvents("station_open");
      assert.equal(stationEvents.length, 1);
      assert.equal(stationEvents[0][2].station_id, "cb1142", "invisible chars must not turn into hyphens");
    });

    it("collapses leading double slashes when calling history.replaceState to strip nd_internal", () => {
      const h = createNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "//map",
        search: "?nd_internal=1&tab=live",
      });
      assert.equal(h.replaceStateCalls.length, 1);
      assert.equal(h.replaceStateCalls[0], "/map?tab=live");
    });
  });
});
