import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r93";
process.env.ADMIN_API_TOKEN = "test-admin-token-r93";

const {
  app,
  getClientIp,
  isTrustedFastlyProxyIp,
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
    Array,
    Boolean,
    String,
    RegExp,
    JSON,
    caches: cachesMock,
    fetch: async (req: any) => {
      const url = typeof req === "string" ? req : req.url;
      fetchCalls.push(url);
      return mockFetchImpl(req);
    },
    self: {
      location: { origin },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type: string, fn: (event: any) => void) => {
        listeners.set(type, fn);
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/sw.js" });

  async function dispatchFetch(
    urlPath: string,
    opts?: {
      method?: string;
      mode?: string;
      cache?: string;
      headers?: Headers | Record<string, string>;
    },
  ) {
    const fetchHandler = listeners.get("fetch");
    assert.ok(fetchHandler, "SW must register fetch listener");
    const url = urlPath.startsWith("http") ? urlPath : `${origin}${urlPath}`;
    const headers =
      opts?.headers && typeof (opts.headers as Headers).get === "function"
        ? (opts.headers as Headers)
        : new Headers((opts?.headers as Record<string, string>) || {});
    const req = {
      url,
      method: opts?.method || "GET",
      mode: opts?.mode || "cors",
      cache: opts?.cache || "default",
      headers,
    };
    let responsePromise: Promise<Response> | null = null;
    const waitUntilPromises: Promise<unknown>[] = [];
    fetchHandler({
      request: req,
      respondWith(p: Promise<Response>) {
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(Promise.resolve(p));
      },
    });
    const response = responsePromise ? await responsePromise : null;
    await Promise.allSettled(waitUntilPromises);
    return { handled: responsePromise !== null, response };
  }

  async function dispatchActivate() {
    const activateHandler = listeners.get("activate");
    assert.ok(activateHandler, "SW must register activate listener");
    const waitUntilPromises: Promise<unknown>[] = [];
    activateHandler({
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(Promise.resolve(p));
      },
    });
    await Promise.all(waitUntilPromises);
  }

  return {
    cacheStores,
    fetchCalls,
    sandbox,
    setFetch(fn: (req: any) => Promise<Response>) {
      mockFetchImpl = fn;
    },
    dispatchFetch,
    dispatchActivate,
  };
}

function loadNdAnalyticsHarness(opts?: {
  hostname?: string;
  pathname?: string;
  search?: string;
  cookie?: string;
  readyState?: string;
}) {
  const hostname = opts?.hostname ?? "fb.netdev.be";
  const pathname = opts?.pathname ?? "/";
  const search = opts?.search ?? "";
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const noop = () => {};
  const timerIds: Array<ReturnType<typeof setTimeout>> = [];
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const winListeners = new Map<string, Array<(e: any) => void>>();
  const removedWinListeners: Array<{ event: string; fn: any }> = [];
  const cookieJar = new Map<string, string>();
  for (const part of (opts?.cookie ?? "nd_consent=granted").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq > -1) cookieJar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }

  const doc = {
    get cookie() {
      return Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    set cookie(val: string) {
      const first = val.split(";")[0];
      const eq = first.indexOf("=");
      if (eq > -1) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1);
        if (/max-age=0\b/i.test(val)) {
          cookieJar.delete(k);
        } else {
          cookieJar.set(k, v);
        }
      }
    },
    readyState: opts?.readyState ?? "complete",
    documentElement: { lang: "en", appendChild: noop, scrollTop: 0, clientHeight: 800, scrollHeight: 800 },
    head: { appendChild: noop },
    body: null,
    addEventListener: (event: string, fn: (e: any) => void) => {
      const list = docListeners.get(event) ?? [];
      list.push(fn);
      docListeners.set(event, list);
    },
    createElement: () => ({ setAttribute: noop, appendChild: noop, addEventListener: noop, style: {} }),
  };

  const mockWindow: any = {
    location: {
      hostname,
      pathname,
      href: `https://${hostname}${pathname}${search}`,
      search,
      hash: "",
    },
    history: {
      replaceState: noop,
      pushState(_state: unknown, _title: string, nextUrl?: string | URL | null) {
        if (nextUrl) {
          const parsed = new URL(String(nextUrl), `https://${hostname}`);
          mockWindow.location.pathname = parsed.pathname;
          mockWindow.location.search = parsed.search;
          mockWindow.location.href = parsed.href;
        }
      },
    },
    localStorage: { getItem: () => null, setItem: noop },
    addEventListener: (event: string, fn: (e: any) => void) => {
      const list = winListeners.get(event) ?? [];
      list.push(fn);
      winListeners.set(event, list);
    },
    removeEventListener: (event: string, fn: (e: any) => void) => {
      removedWinListeners.push({ event, fn });
    },
    dataLayer: [],
  };

  const sandbox: Record<string, any> = {
    window: mockWindow,
    document: doc,
    URL,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Math,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn: () => void, ms?: number) => {
      const id = setTimeout(fn, ms);
      timerIds.push(id);
      return id;
    },
    clearTimeout,
    console,
  };

  vm.runInNewContext(code, sandbox, { filename: "public/nd-analytics.js" });

  const getEvents = (eventName: string) =>
    mockWindow.dataLayer
      .filter((entry: ArrayLike<any>) => entry[0] === "event" && entry[1] === eventName)
      .map((entry: ArrayLike<any>) => ({ name: entry[1], params: entry[2] }));

  const dispatchDocClick = (target: any) => {
    for (const fn of docListeners.get("click") ?? []) {
      fn({ target, preventDefault: noop });
    }
  };

  const cleanup = () => {
    for (const id of timerIds) clearTimeout(id);
  };

  return { window: mockWindow, doc, winListeners, removedWinListeners, getEvents, dispatchDocClick, cleanup };
}

describe("[BFBS-HARDEN-R93] Deep audit: public/sw.js, server.ts & public/nd-analytics.js", () => {
  describe("1. public/sw.js — zero-width/bidi traversal, canonical routing, Vary/MIME/origin & header safety", () => {
    it("bypasses encoded zero-width/bidi format paths and /bike/api/* proxy routes", async () => {
      const sw = createMockSwHarness();
      for (const p of [
        "/%e2%80%8bapi/bike-data",
        "/api/%e2%80%aebike-data",
        "/assets/%e2%81%a0app.js",
        "/bike/api/counts?request=live",
      ]) {
        const res = await sw.dispatchFetch(p);
        assert.equal(res.handled, false, `Expected SW to bypass ${p}`);
      }
      assert.equal(sw.fetchCalls.length, 0);
    });

    it("routes matrix-parameterized and whitespace-padded API/asset paths canonically", async () => {
      const sw = createMockSwHarness();
      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ source: "api" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const apiRes = await sw.dispatchFetch("/api;v=1/bike-data.js");
      assert.equal(apiRes.handled, true);
      assert.equal(apiRes.response?.status, 200);
      assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size ?? 0, 1);
      assert.equal(sw.cacheStores.get("fb-bxl-static-v4")?.size ?? 0, 0);

      const spaceApiRes = await sw.dispatchFetch("/%20api/stats.js");
      assert.equal(spaceApiRes.handled, true);
      assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size ?? 0, 2);
      assert.equal(sw.cacheStores.get("fb-bxl-static-v4")?.size ?? 0, 0);

      const assetRes = await sw.dispatchFetch("/assets;v=2/app.js");
      assert.equal(assetRes.handled, true);
      assert.equal(sw.cacheStores.get("fb-bxl-static-v4")?.size ?? 0, 1);
    });

    it("refuses to cache responses with Vary: Cookie or Vary: Authorization and evicts stale entries", async () => {
      const sw = createMockSwHarness();
      const url = "https://fb.netdev.be/api/bike-data";
      const apiStore = new Map<string, Response>();
      apiStore.set(
        url,
        makeBasicResponse(JSON.stringify({ stale: true }), {
          status: 200,
          headers: { "Content-Type": "application/json", "x-sw-cached-at": String(Date.now()) },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);

      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ privateData: true }), {
          status: 200,
          headers: { "Content-Type": "application/json", Vary: "Origin, Cookie" },
        }),
      );
      const r1 = await sw.dispatchFetch(url);
      assert.equal(r1.response?.status, 200);
      assert.equal(apiStore.has(url), false, "Vary: Cookie must evict existing API cache entry");

      sw.setFetch(async () =>
        makeBasicResponse("/* asset */", {
          status: 200,
          headers: { "Content-Type": "application/javascript", Vary: "Authorization" },
        }),
      );
      const r2 = await sw.dispatchFetch("/assets/main.hash.js");
      assert.equal(r2.response?.status, 200);
      assert.equal(sw.cacheStores.get("fb-bxl-static-v4")?.size ?? 0, 0);

      // Vary: Origin alone remains cacheable
      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json", Vary: "Origin" },
        }),
      );
      await sw.dispatchFetch(url);
      assert.equal(apiStore.has(url), true);
    });

    it("blocks active XML/SVG/JS MIME types in API_CACHE, evicts them on activate, and rejects cross-origin response.url", async () => {
      const sw = createMockSwHarness();
      const apiStore = new Map<string, Response>();
      const svgUrl = "https://fb.netdev.be/api/poison-svg";
      const jsUrl = "https://fb.netdev.be/api/poison-js";
      apiStore.set(
        svgUrl,
        makeBasicResponse("<svg/>", {
          status: 200,
          headers: { "Content-Type": "image/svg+xml", "x-sw-cached-at": String(Date.now()) },
        }),
      );
      apiStore.set(
        jsUrl,
        makeBasicResponse("alert(1)", {
          status: 200,
          headers: { "Content-Type": "application/javascript", "x-sw-cached-at": String(Date.now()) },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);

      await sw.dispatchActivate();
      assert.equal(apiStore.has(svgUrl), false);
      assert.equal(apiStore.has(jsUrl), false);

      sw.setFetch(async () =>
        makeBasicResponse("<xml/>", {
          status: 200,
          headers: { "Content-Type": "application/xml" },
        }),
      );
      await sw.dispatchFetch("/api/xml-test");
      assert.equal(apiStore.size, 0);

      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          type: "basic",
          url: "https://evil.example/api/bike-data",
          headers: { "Content-Type": "application/json" },
        }),
      );
      await sw.dispatchFetch("/api/cross-origin-url");
      assert.equal(apiStore.size, 0);
    });

    it("rejects non-decimal x-sw-cached-at timestamps and fails closed if request.headers.get throws", async () => {
      const sw = createMockSwHarness();
      assert.equal(
        sw.sandbox.isFreshEnough(
          new Response("{}", { headers: { "x-sw-cached-at": `0x${Date.now().toString(16)}` } }),
        ),
        false,
      );
      assert.equal(
        sw.sandbox.isFreshEnough(
          new Response("{}", { headers: { "x-sw-cached-at": String(Date.now()) } }),
        ),
        true,
      );

      const hostileHeaders = {
        get() {
          throw new Error("hostile header getter");
        },
      } as unknown as Headers;
      const res = await sw.dispatchFetch("/api/bike-data", { headers: hostileHeaders });
      assert.equal(res.handled, false);
    });
  });

  describe("2. server.ts — hex IPv4-mapped IPv6, CSV controls, Vary on 405, CSV bounds & token guard", () => {
    let server: http.Server;
    let baseUrl = "";
    const originalFetch = globalThis.fetch;
    const originalAdminToken = process.env.ADMIN_API_TOKEN;

    before(async () => {
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    after(async () => {
      globalThis.fetch = originalFetch;
      if (originalAdminToken === undefined) delete process.env.ADMIN_API_TOKEN;
      else process.env.ADMIN_API_TOKEN = originalAdminToken;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    beforeEach(() => {
      resetServerStateForTesting();
      globalThis.fetch = originalFetch;
      process.env.ADMIN_API_TOKEN = "test-admin-token-r93";
    });

    it("normalizes canonical hex IPv4-mapped IPv6 in isTrustedFastlyProxyIp and getClientIp", () => {
      // 23.235.32.10 === 0x17eb200a (Fastly CIDR 23.235.32.0/20)
      assert.equal(isTrustedFastlyProxyIp("::ffff:17eb:200a"), true);
      // 198.51.100.77 === 0xc633644d
      assert.equal(
        getClientIp({
          headers: { "x-forwarded-for": "::ffff:c633:644d, ::ffff:17eb:200a" },
          socket: { remoteAddress: "127.0.0.1" },
        } as any),
        "198.51.100.77",
      );
      // Non-Fastly hex IPv4-mapped IPv6 must not unwrap
      assert.equal(isTrustedFastlyProxyIp("::ffff:cb00:7105"), false);
      assert.equal(
        getClientIp({
          headers: { "x-forwarded-for": "198.51.100.77, ::ffff:cb00:7105" },
          socket: { remoteAddress: "127.0.0.1" },
        } as any),
        "203.0.113.5",
      );
    });

    it("neutralizes leading ASCII control chars, soft hyphen, CGJ, and MVS before formula triggers", () => {
      assert.equal(sanitizeCsvCell("\x00=1+1"), `"'\x00=1+1"`);
      assert.equal(sanitizeCsvCell("\x01+2"), `"'\x01+2"`);
      assert.equal(sanitizeCsvCell("\x7f@SUM(A1)"), `"'\x7f@SUM(A1)"`);
      assert.equal(sanitizeCsvCell("\u00ad=CMD()"), `"'\u00ad=CMD()"`);
      assert.equal(sanitizeCsvCell("\u034f-1"), `"'\u034f-1"`);
      assert.equal(sanitizeCsvCell("\u180e=1+1"), `"'\u180e=1+1"`);
    });

    it("emits Vary: Origin on early 405 responses and rejects whitespace-only ADMIN_API_TOKEN", async () => {
      const r405 = await fetch(`${baseUrl}/api/healthz`, { method: "DELETE" });
      assert.equal(r405.status, 405);
      assert.match(r405.headers.get("vary") || "", /\bOrigin\b/i);
      assert.equal(r405.headers.get("cache-control"), "no-store");

      process.env.ADMIN_API_TOKEN = "   ";
      const r401 = await fetch(`${baseUrl}/api/admin/backfill`, {
        method: "POST",
        headers: { "X-Admin-Token": "   " },
      });
      assert.equal(r401.status, 401);
      assert.equal(r401.headers.get("cache-control"), "no-store");
    });

    it("rejects active script/XSLT CSV MIME types and oversized CSV payloads on /bike/api/counts", async () => {
      for (const ct of [
        "text/ecmascript",
        "application/x-javascript",
        "application/xslt+xml",
        "multipart/x-mixed-replace",
      ]) {
        let cancelled = false;
        globalThis.fetch = (async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": ct }),
          body: {
            cancel: async () => {
              cancelled = true;
            },
          },
          text: async () => "a,b\n1,2",
        })) as unknown as typeof fetch;

        const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
        assert.equal(res.status, 502, `Expected 502 for ${ct}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(cancelled, true, `Expected upstream body cancel for ${ct}`);
      }

      let oversizedCancelled = false;
      globalThis.fetch = (async () => ({
        ok: true,
        status: 200,
        headers: new Headers({
          "content-type": "text/csv",
          "content-length": String(3 * 1024 * 1024),
        }),
        body: {
          cancel: async () => {
            oversizedCancelled = true;
          },
        },
        text: async () => "a,b\n1,2",
      })) as unknown as typeof fetch;

      const overRes = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
      assert.equal(overRes.status, 502);
      assert.equal(oversizedCancelled, true);
    });
  });

  describe("3. public/nd-analytics.js — underscore boundaries, partial percent decode, invisible filter_type & host check", () => {
    it("redacts underscore-adjacent IPv4/tokens/JWTs, bearer+ secrets, and encoded PII alongside malformed %ZZ", () => {
      const h = loadNdAnalyticsHarness({
        pathname: "/trace/user_192.0.2.9_end/tok_bearer%20abcdefghijklmnop%ZZ/normal",
      });
      try {
        h.window.ndTrack("ai_ask", { cta_id: "prefix_198.51.100.7_end" });
        const pv = h.getEvents("page_view")[0];
        assert.equal(pv.params.page_path, "/trace/[redacted]/[redacted]/normal");
        h.window.ndTrack("ai_ask", { cta_id: "key_ghp_1234567890abcdefghij" });
        h.window.ndTrack("ai_ask", { cta_id: "tok_github_pat_1234567890abcdefghij" });
        h.window.ndTrack("ai_ask", { cta_id: "hdr_bearer+abcdefghijklmnopqrst" });
        h.window.ndTrack("ai_ask", { cta_id: "jwt_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ" });
        h.window.ndTrack("ai_ask", { cta_id: "100% safe_label" });

        const events = h.getEvents("ai_ask");
        assert.equal(events.length, 6);
        for (let i = 0; i < 5; i++) {
          assert.equal(events[i].params.cta_id, undefined, `Expected PII scrubbed for event index ${i}`);
        }
        assert.ok(events[5].params.cta_id, "Non-PII value with stray % should remain intact");
      } finally {
        h.cleanup();
      }
    });

    it("redacts map_filter_change search values when filter_type carries zero-width/bidi chars", () => {
      const h = loadNdAnalyticsHarness();
      try {
        h.window.ndTrack("map_filter_change", {
          filter_type: "search\u200b",
          filter_value: "sensitive query text",
        });
        const ev = h.getEvents("map_filter_change")[0];
        assert.equal(ev.params.filter_type, "search");
        assert.equal(ev.params.filter_value, "active");
      } finally {
        h.cleanup();
      }
    });

    it("suppresses malformed double-dot/invalid-char *.netdev.be hostnames and ignores non-HTTP(S) links", () => {
      const badHost = loadNdAnalyticsHarness({ hostname: "foo..netdev.be" });
      try {
        badHost.window.ndTrack("cta_click", { cta_id: "test" });
        assert.equal(badHost.window.dataLayer.length, 0);
      } finally {
        badHost.cleanup();
      }

      const h = loadNdAnalyticsHarness();
      try {
        const fakeLink = {
          getAttribute: (name: string) => (name === "href" ? "ftp://github.com/jpaquay/repo" : null),
        };
        const fakeTarget = {
          closest: (sel: string) => (sel === "a[href]" ? fakeLink : null),
        };
        h.dispatchDocClick(fakeTarget);
        assert.equal(h.getEvents("contact_intent").length, 0);
      } finally {
        h.cleanup();
      }
    });

    it("removes pending load listener when consent is revoked before window load", () => {
      const h = loadNdAnalyticsHarness({ readyState: "loading" });
      try {
        assert.equal((h.winListeners.get("load") ?? []).length, 1);
        const triggerTarget = {
          closest: (sel: string) => (sel === "[data-nd-consent]" ? {} : null),
        };
        h.dispatchDocClick(triggerTarget);
        assert.ok(
          h.removedWinListeners.some((entry) => entry.event === "load"),
          "Expected cleanupBootTriggers to remove pending load listener",
        );
      } finally {
        h.cleanup();
      }
    });
  });
});
