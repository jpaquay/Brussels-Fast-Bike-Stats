import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r123";
process.env.ADMIN_API_TOKEN = "test-admin-token-r123";

const {
  app,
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
    TypeError,
    decodeURIComponent,
    caches: cachesMock,
    fetch: async (req: any) => {
      fetchCalls.push(typeof req === "string" ? req : req.url);
      return mockFetchImpl(req);
    },
    clients: { async claim() {} },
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
    async dispatchFetch(opts: {
      url: string;
      method?: string;
      headers?: Headers | Record<string, string>;
      mode?: RequestMode;
      cache?: RequestCache;
    }) {
      const handler = listeners.get("fetch");
      assert.ok(handler, "fetch listener must be registered");
      const req = new Request(opts.url, {
        method: opts.method ?? "GET",
        headers: opts.headers,
        cache: opts.cache,
      });
      if (opts.mode) {
        Object.defineProperty(req, "mode", { value: opts.mode });
      }
      let responded = false;
      let responsePromise: Promise<Response> | null = null;
      const waitUntilPromises: Promise<unknown>[] = [];
      const event = {
        request: req,
        respondWith(p: Promise<Response>) {
          responded = true;
          responsePromise = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(Promise.resolve(p));
        },
      };
      handler(event);
      const response = responsePromise ? await responsePromise : null;
      await Promise.allSettled(waitUntilPromises);
      return { responded, response };
    },
  };
}

function createMockAnalyticsHarness(opts: {
  href?: string;
  cookie?: string;
  lang?: string;
} = {}) {
  const analyticsPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(analyticsPath, "utf8");
  const parsedUrl = new URL(opts.href ?? "https://fb.netdev.be/");
  let cookieJar = opts.cookie ?? "";
  const dataLayer: any[] = [];
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const winListeners = new Map<string, Array<(e: any) => void>>();
  const removedWinListeners: string[] = [];
  const replaceStateCalls: string[] = [];
  let clearTimeoutCalls = 0;

  const makeEl = (tag: string) => ({
    tagName: tag.toUpperCase(),
    type: "",
    textContent: "",
    src: "",
    async: false,
    style: { cssText: "", outline: "", outlineOffset: "" },
    attrs: new Map<string, string>(),
    children: [] as any[],
    parentNode: null as any,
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
    removeEventListener(type: string) {
      removedWinListeners.push(type);
    },
    setTimeout: () => 1,
    clearTimeout: () => {
      clearTimeoutCalls += 1;
    },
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
    clearTimeout: () => {
      clearTimeoutCalls += 1;
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/nd-analytics.js" });

  return {
    window: windowMock,
    document: documentMock,
    dataLayer,
    replaceStateCalls,
    removedWinListeners,
    setCookieJar(next: string) {
      cookieJar = next;
    },
    getClearTimeoutCalls: () => clearTimeoutCalls,
    getEvents(name: string) {
      return dataLayer
        .filter((entry) => entry && entry[0] === "event" && entry[1] === name)
        .map((entry) => entry[2]);
    },
  };
}

describe("[BFBS-HARDEN-R123] Deep audit: sw.js, server.ts & nd-analytics.js edges", () => {
  let server: http.Server;
  let baseUrl: string;
  let originalFetch: typeof fetch;
  let originalNodeEnv: string | undefined;

  before(async () => {
    originalFetch = globalThis.fetch;
    originalNodeEnv = process.env.NODE_ENV;
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = originalFetch;
    delete process.env.NODE_ENV;
  });

  describe("1. public/sw.js — invisible chars in Vary/Content-Disposition, proxy-auth headers, +json shell eviction & rollback cancel", () => {
    it("bypasses caching when Vary or Content-Disposition uses invisible characters", () => {
      const sw = createMockSwHarness();

      for (const badVary of ["\u200b*", "Accept, \u00a0*", "\u200bCookie", "Authorization\u2060", "\ufeffx-api-key"]) {
        const res = {
          headers: new Headers({}),
        };
        Object.defineProperty(res, "headers", {
          value: {
            get(name: string) {
              return name.toLowerCase() === "vary" ? badVary : null;
            },
          },
        });
        assert.equal(sw.sandbox.hasUnsafeVary(res), true, `expected unsafe Vary for ${JSON.stringify(badVary)}`);
      }

      const dispRes = {
        headers: {
          get(name: string) {
            return name.toLowerCase() === "content-disposition" ? "attach\u200bment; filename=data.csv" : null;
          },
        },
      };
      assert.equal(sw.sandbox.shouldBypassCacheStorage(dispRes), true);
    });

    it("bypasses reverse-proxy auth token headers on fetch and treats them as unsafe Vary", async () => {
      const headersToBlock = [
        "x-forwarded-access-token",
        "x-auth-request-access-token",
        "x-original-authorization",
      ];
      for (const header of headersToBlock) {
        const sw = createMockSwHarness();
        const res = await sw.dispatchFetch({
          url: "https://fb.netdev.be/api/corridors",
          headers: { [header]: "dummy-token-value" },
        });
        assert.equal(res.responded, false, `expected fetch bypass for ${header}`);

        const varyRes = makeBasicResponse("ok", {
          status: 200,
          headers: { Vary: `Accept-Encoding, ${header}` },
        });
        assert.equal(sw.sandbox.hasUnsafeVary(varyRes), true, `expected unsafe Vary for ${header}`);
      }
    });

    it("evicts +json and text/json poisoned entries from STATIC_CACHE on offline shell fallback", async () => {
      for (const badType of ["application/problem+json", "application/ld+json", "text/json; charset=utf-8"]) {
        const sw = createMockSwHarness();
        const staticStore = new Map<string, Response>();
        staticStore.set(
          "https://fb.netdev.be/",
          makeBasicResponse('{"error":"bad"}', {
            status: 200,
            headers: { "Content-Type": badType },
            url: "https://fb.netdev.be/",
          }),
        );
        sw.cacheStores.set("fb-bxl-static-v4", staticStore);
        sw.setFetch(async () => {
          throw new TypeError("Offline");
        });

        const res = await sw.dispatchFetch({ url: "https://fb.netdev.be/dashboard", mode: "navigate" });
        assert.equal(res.response?.status, 503, `expected 503 instead of ${badType} shell`);
        assert.equal(staticStore.has("https://fb.netdev.be/"), false, `expected eviction for ${badType}`);
      }
    });

    it("cancels previousCached stream if rollback cache.put also rejects in networkFirstApi", async () => {
      const sw = createMockSwHarness();
      let cancelled = false;
      const previousClone = {
        headers: new Headers({
          "Content-Type": "application/json",
          "x-sw-cached-at": String(Date.now()),
        }),
        url: "",
        body: {
          cancel: async () => {
            cancelled = true;
          },
        },
      };
      const existing = {
        clone: () => previousClone,
        body: { cancel: async () => {} },
      };
      sw.sandbox.caches.open = async () => ({
        match: async () => existing,
        delete: async () => true,
        put: async () => {
          throw new Error("QuotaExceededError");
        },
        keys: async () => [],
      });
      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
          url: "https://fb.netdev.be/api/corridors",
        }),
      );

      const res = await sw.dispatchFetch({ url: "https://fb.netdev.be/api/corridors" });
      assert.equal(res.response?.status, 200);
      assert.equal(cancelled, true, "expected previousCached body cancellation when rollback put fails");
    });
  });

  describe("2. server.ts — Unicode whitespace CSV formulas & bounded JSON upstream checks on /bike/api/counts", () => {
    it("neutralizes formula prefixes using Unicode whitespace before tab/CR/LF/VT/FF in sanitizeCsvCell", () => {
      const payloads = [
        "\u2000\t=1+1",
        "\u2028\t=cmd|calc",
        "\u2029\n=SUM(A1:A2)",
        "\u202f\r=1+1",
        "\u3000\t+10",
        "\u1680\f-20",
      ];
      for (const payload of payloads) {
        const sanitized = sanitizeCsvCell(payload);
        assert.ok(sanitized.startsWith(`"'`), `expected neutralized CSV cell for ${JSON.stringify(payload)}, got ${sanitized}`);
      }
      assert.equal(sanitizeCsvCell("Rue de la Loi"), "Rue de la Loi");
    });

    it("rejects active MIME types, oversized/conflicting Content-Length, oversized body, and invalid JSON on /bike/api/counts JSON mode", async () => {
      globalThis.fetch = async () =>
        new Response("<html>bad</html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      const htmlRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(htmlRes.status, 502);
      assert.equal(htmlRes.headers.get("cache-control"), "no-store");

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Length": "10, 20",
          },
        });
      const clRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(clRes.status, 502);
      assert.equal(clRes.headers.get("cache-control"), "no-store");

      globalThis.fetch = async () =>
        new Response("x".repeat(2 * 1024 * 1024 + 128), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      const bigRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(bigRes.status, 502);
      assert.equal(bigRes.headers.get("cache-control"), "no-store");

      globalThis.fetch = async () =>
        new Response("{invalid-json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      const badJsonRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(badJsonRes.status, 502);
      assert.equal(badJsonRes.headers.get("cache-control"), "no-store");

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ data: { CB1101: { day_cnt: 42 } } }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      const okRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(okRes.status, 200);
      assert.deepEqual(await okRes.json(), { data: { CB1101: { day_cnt: 42 } } });
    });

    it("guards resetIdleTimeout after cleanup in server.ts WebSocket handler", () => {
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
      assert.match(serverSrc, /const resetIdleTimeout = \(\) => \{\s*if \(cleanedUp\) return;/);
    });
  });

  describe("3. public/nd-analytics.js — resilient cookie decode, IPv6 label prefix, extended tokens, control-char replaceState & boot cleanup", () => {
    it("continues parsing consent cookies and honors explicit denied when another cookie has malformed percent encoding", () => {
      const harness = createMockAnalyticsHarness({
        cookie: "nd_consent=%E0%A4%A; nd_consent=denied",
      });
      // Denied cookie must suppress the consent banner instead of falling back to null
      assert.equal(harness.document.body.children.length, 0);

      harness.window.ndTrack("cta_click", { cta_id: "should-drop" });
      assert.equal(harness.getEvents("cta_click").length, 0);
    });

    it("redacts label-prefixed IPv6 addresses and percent-encoded emails mixed with invalid percent escapes", () => {
      const harness = createMockAnalyticsHarness({
        cookie: "nd_consent=granted",
      });
      const syntheticEmailEncoded = "sample%ZZuser%40example.invalid";
      harness.window.ndTrack("cta_click", {
        cta_id: "client_ip:2001:db8::1",
        station_id: "CB1101",
      });
      harness.window.ndTrack("cta_click", {
        cta_id: syntheticEmailEncoded,
        station_id: "CB1101",
      });

      const events = harness.getEvents("cta_click");
      assert.equal(events.length, 2);
      assert.equal(events[0].cta_id, undefined);
      assert.equal(events[0].station_id, "cb1101");
      assert.equal(events[1].cta_id, undefined);
      assert.equal(events[1].station_id, "cb1101");
    });

    it("strips control characters before collapsing leading slashes in history.replaceState for nd_internal", () => {
      const analyticsPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
      const code = fs.readFileSync(analyticsPath, "utf8");
      const replaceStateCalls: string[] = [];
      let cookieJar = "nd_consent=denied";
      const docMock = {
        body: { appendChild() {}, children: [] },
        head: { appendChild() {} },
        documentElement: { lang: "en" },
        readyState: "complete",
        get cookie() {
          return cookieJar;
        },
        set cookie(val: string) {
          const first = val.split(";")[0];
          if (first) cookieJar = `${cookieJar}; ${first}`;
        },
        createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {}, appendChild() {} }),
        addEventListener() {},
        removeEventListener() {},
      };
      const winMock = {
        location: {
          href: "https://fb.netdev.be/dashboard?nd_internal=1",
          hostname: "fb.netdev.be",
          pathname: "/\t/dashboard",
          search: "?nd_internal=1",
          hash: "",
        },
        dataLayer: [] as any[],
        history: {
          pushState() {},
          replaceState(_state: unknown, _title: string, url?: string) {
            if (typeof url === "string") replaceStateCalls.push(url);
          },
        },
        localStorage: { getItem: () => null },
        addEventListener() {},
        removeEventListener() {},
        setTimeout: () => 1,
        clearTimeout() {},
        requestIdleCallback: () => 1,
        cancelIdleCallback() {},
      };
      const FakeURL = function (input: string, base?: string) {
        const real = base ? new URL(input, base) : new URL(input);
        return {
          get href() {
            return real.href;
          },
          hostname: real.hostname,
          pathname: "/\t/dashboard",
          get search() {
            return real.search;
          },
          get hash() {
            return real.hash;
          },
          searchParams: real.searchParams,
          protocol: real.protocol,
        };
      };
      vm.runInNewContext(code, {
        window: winMock,
        document: docMock,
        URL: FakeURL,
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
        clearTimeout() {},
      });
      assert.equal(replaceStateCalls.length, 1);
      assert.equal(replaceStateCalls[0], "/dashboard");
    });

    it("cleans up boot triggers if consent is revoked before scheduled idle boot runs", () => {
      const analyticsPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
      const code = fs.readFileSync(analyticsPath, "utf8");
      let jar = "nd_consent=granted";
      const winListeners = new Map<string, Array<() => void>>();
      const removed: string[] = [];
      const docMock = {
        body: null,
        head: { appendChild() {} },
        documentElement: { lang: "en" },
        readyState: "loading",
        get cookie() {
          return jar;
        },
        set cookie(v: string) {
          jar = v;
        },
        createElement: () => ({ style: {}, setAttribute() {}, addEventListener() {} }),
        addEventListener() {},
        removeEventListener() {},
      };
      const winMock = {
        location: { href: "https://fb.netdev.be/", hostname: "fb.netdev.be", pathname: "/", search: "", hash: "" },
        dataLayer: [] as any[],
        history: { pushState() {}, replaceState() {} },
        localStorage: { getItem: () => null },
        addEventListener(type: string, fn: () => void) {
          const list = winListeners.get(type) ?? [];
          list.push(fn);
          winListeners.set(type, list);
        },
        removeEventListener(type: string) {
          removed.push(type);
        },
        setTimeout: () => 1,
        clearTimeout() {},
        requestIdleCallback: () => 1,
        cancelIdleCallback() {},
      };
      vm.runInNewContext(code, {
        window: winMock,
        document: docMock,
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
        clearTimeout() {},
      });

      jar = "nd_consent=denied";
      for (const fn of winListeners.get("load") ?? []) fn();
      assert.ok(removed.includes("load"), "expected load listener cleanup after consent revocation");
      assert.equal(winMock.dataLayer.length, 0);
    });
  });
});
