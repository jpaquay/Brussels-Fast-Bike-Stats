import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r85";
process.env.ADMIN_API_TOKEN = "test-admin-token-r85";

const {
  app,
  sanitizeCsvCell,
  resetServerStateForTesting,
} = await import("../server.ts");

function createMockSwHarness(origin = "https://fb.netdev.be") {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const code = fs.readFileSync(swPath, "utf8");
  const listeners = new Map<string, (event: any) => void>();
  const cacheStores = new Map<string, Map<string, Response>>();
  const fetchCalls: string[] = [];

  let mockFetchImpl: (req: any) => Promise<Response> = async () =>
    new Response(JSON.stringify({ ok: true }), {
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
    opts?: { method?: string; mode?: string; cache?: string; headers?: Record<string, string> },
  ) {
    const fetchHandler = listeners.get("fetch");
    assert.ok(fetchHandler, "SW must register fetch listener");
    const url = urlPath.startsWith("http") ? urlPath : `${origin}${urlPath}`;
    const hdrs = new Headers(opts?.headers || {});
    const request = {
      url,
      method: opts?.method ?? "GET",
      mode: opts?.mode ?? "cors",
      cache: opts?.cache ?? "default",
      headers: hdrs,
    };
    let responsePromise: Promise<Response> | null = null;
    const waitUntilPromises: Array<Promise<unknown>> = [];
    fetchHandler({
      request,
      respondWith(p: Promise<Response>) {
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(Promise.resolve(p));
      },
    });
    const response = responsePromise ? await responsePromise : null;
    await Promise.all(waitUntilPromises);
    return response;
  }

  return {
    cacheStores,
    fetchCalls,
    setFetch(fn: (req: any) => Promise<Response>) {
      mockFetchImpl = fn;
    },
    dispatchFetch,
  };
}

function makeBasicResponse(body: string, init?: { status?: number; headers?: Record<string, string> }) {
  const res = new Response(body, {
    status: init?.status ?? 200,
    headers: init?.headers,
  });
  Object.defineProperty(res, "type", { value: "basic" });
  return res;
}

function loadNdAnalyticsHarness(opts?: {
  hostname?: string;
  pathname?: string;
  search?: string;
  cookie?: string;
}) {
  const hostname = opts?.hostname ?? "fb.netdev.be";
  const pathname = opts?.pathname ?? "/";
  const search = opts?.search ?? "";
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const noop = () => {};
  const timerIds: Array<ReturnType<typeof setTimeout>> = [];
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
    readyState: "complete",
    body: null,
    head: { appendChild: noop },
    documentElement: { lang: "en", appendChild: noop, scrollTop: 0, clientHeight: 800, scrollHeight: 800 },
    addEventListener: noop,
    removeEventListener: noop,
    createElement: () => ({
      setAttribute: noop,
      addEventListener: noop,
      appendChild: noop,
      style: {},
      type: "",
      async: false,
      src: "",
      textContent: "",
    }),
  };

  const win: Record<string, any> = {
    location: {
      hostname,
      pathname,
      search,
      hash: "",
      get href() {
        return `https://${this.hostname}${this.pathname}${this.search}${this.hash}`;
      },
    },
    history: {
      replaceState: noop,
      pushState(_state: unknown, _title: string, nextUrl: string) {
        const parsed = new URL(nextUrl, `https://${win.location.hostname}`);
        win.location.pathname = parsed.pathname;
        win.location.search = parsed.search;
        win.location.hash = parsed.hash;
      },
    },
    localStorage: { getItem: () => null },
    dataLayer: [] as any[],
    addEventListener: noop,
    removeEventListener: noop,
    pageYOffset: 0,
    innerHeight: 800,
  };

  const sandbox: Record<string, any> = {
    window: win,
    document: doc,
    URL,
    Date,
    RegExp,
    Object,
    Array,
    String,
    Number,
    encodeURIComponent,
    decodeURIComponent,
    isFinite,
    setTimeout: (fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      timerIds.push(id);
      return id;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/nd-analytics.js" });

  return {
    window: win,
    getEvents(name: string) {
      return (win.dataLayer as any[])
        .filter((entry) => entry && entry[0] === "event" && entry[1] === name)
        .map((entry) => ({ name: entry[1], params: entry[2] }));
    },
    cleanup() {
      for (const id of timerIds) clearTimeout(id);
    },
  };
}

describe("[BFBS-HARDEN-R85] Deep audit: server.ts, public/sw.js & public/nd-analytics.js", () => {
  describe("1. server.ts — whitespace UA guard, CSV bidi/control escaping, /docs cache header & WS origin port lock", () => {
    let server: http.Server;
    let baseUrl: string;

    before(async () => {
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}`;
    });

    after(async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    beforeEach(() => {
      resetServerStateForTesting();
    });

    it("rejects whitespace-only User-Agent headers on public AI endpoints with 403 no-store", async () => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "   \t  ",
        },
        body: JSON.stringify({ messages: [{ role: "user", text: "hello" }] }),
      });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("cache-control"), "no-store");
    });

    it("neutralizes Unicode bidi/format marks and standalone vertical-tab/form-feed prefixes in sanitizeCsvCell", () => {
      assert.equal(sanitizeCsvCell("\u200e=SUM(A1)"), `"'\u200e=SUM(A1)"`);
      assert.equal(sanitizeCsvCell("\u200f+cmd|' /C calc'!A0"), `"'\u200f+cmd|' /C calc'!A0"`);
      assert.equal(sanitizeCsvCell("\u202e@IMPORT(1)"), `"'\u202e@IMPORT(1)"`);
      assert.equal(sanitizeCsvCell("\u2066-1+2"), `"'\u2066-1+2"`);
      assert.equal(sanitizeCsvCell("\x0bvalue"), `"'\x0bvalue"`);
      assert.equal(sanitizeCsvCell("\x0cvalue"), `"'\x0cvalue"`);
      assert.equal(sanitizeCsvCell("CB1142"), "CB1142");
    });

    it("sets explicit Cache-Control header alongside security headers on /docs and /api-docs", async () => {
      for (const route of ["/docs", "/api-docs"]) {
        const res = await fetch(`${baseUrl}${route}`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "public, max-age=300");
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
        assert.equal(res.headers.get("x-frame-options"), "DENY");
        assert.ok(res.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
      }
    });

    it("enforces trimmed string User-Agent and exact ALLOWED_CORS_ORIGINS origin match in WS verifyClient", () => {
      const src = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
      assert.ok(
        src.includes('typeof info.req.headers["user-agent"] === "string" ? info.req.headers["user-agent"].trim().toLowerCase() : ""'),
        "verifyClient must trim string User-Agent and reject array coercion",
      );
      assert.ok(
        src.includes("isProd ? !ALLOWED_CORS_ORIGINS.includes(parsedOrigin.origin) : !isAllowedFrontendHost(parsedOrigin.hostname)"),
        "verifyClient must enforce exact ALLOWED_CORS_ORIGINS match in production (blocks non-default ports)",
      );
    });
  });

  describe("2. public/sw.js — XHTML cache guard, whitespace-padded bypass, C1/BOM/bidi traversal & poisoned fallback eviction", () => {
    it("refuses to cache application/xhtml+xml responses in API_CACHE and STATIC_CACHE", async () => {
      const sw = createMockSwHarness();
      sw.setFetch(async () =>
        makeBasicResponse("<html xmlns='http://www.w3.org/1999/xhtml'/>", {
          headers: { "Content-Type": "application/xhtml+xml; charset=utf-8" },
        }),
      );

      await sw.dispatchFetch("/api/bike-data");
      await sw.dispatchFetch("/assets/app-bundle.js");
      await sw.dispatchFetch("/boot.css");

      assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size ?? 0, 0);
      assert.equal(sw.cacheStores.get("fb-bxl-static-v4")?.size ?? 0, 0);
    });

    it("bypasses whitespace-padded bypass paths, encoded C1/BOM/line-separator chars, and whitespace-disguised dot segments", async () => {
      const sw = createMockSwHarness();
      const bypassed = [
        "/api/healthz%20",
        "/api/admin%20/backfill",
        "/sw.js%20",
        "/nd-analytics.js%20",
        "/assets/..%20/api/healthz",
        "/api/bike-data/%c2%85",
        "/assets/%ef%bb%bfbundle.js",
        "/assets/%e2%80%a8bundle.js",
      ];

      for (const p of bypassed) {
        const res = await sw.dispatchFetch(p);
        assert.equal(res, null, `Expected SW to bypass ${p}`);
      }
      assert.equal(sw.fetchCalls.length, 0);
    });

    it("evicts a pre-existing poisoned HTML/XHTML entry from API_CACHE instead of returning it as offline fallback", async () => {
      const sw = createMockSwHarness();
      const apiUrl = "https://fb.netdev.be/api/bike-data";
      const store = new Map<string, Response>();
      store.set(
        apiUrl,
        makeBasicResponse("<html/>", {
          headers: {
            "Content-Type": "application/xhtml+xml",
            "x-sw-cached-at": String(Date.now()),
          },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", store);
      sw.setFetch(async () => {
        throw new TypeError("network down");
      });

      const res = await sw.dispatchFetch("/api/bike-data");
      assert.ok(res);
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(store.size, 0);
    });
  });

  describe("3. public/nd-analytics.js — multi-pass PII decoding, query/hash & protocol-relative path scrub, leading-dot host", () => {
    it("scrubs URL-encoded and double-encoded bearer tokens, IPv4 addresses, and mixed-encoded emails in ndTrack and ndSetContext", () => {
      const harness = loadNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      try {
        const piiSamples = [
          `Bearer%20${"x".repeat(20)}`,
          `Bearer%2520${"y".repeat(20)}`,
          "203%2e0%2e113%2e42",
          "203%252e0%252e113%252e42",
          "user%25%34%30example.invalid",
          "ya29%2e" + "z".repeat(16),
        ];

        for (const val of piiSamples) {
          harness.window.ndTrack("cta_click", { cta_id: val });
        }
        harness.window.ndSetContext({ tab_name: "203%252e0%252e113%252e9" });
        harness.window.ndTrack("cta_click", { cta_id: "safe-btn" });

        const events = harness.getEvents("cta_click");
        assert.equal(events.length, piiSamples.length + 1);
        for (let i = 0; i < piiSamples.length; i++) {
          assert.equal(events[i].params.cta_id, undefined, `Expected scrub for sample index ${i}`);
        }
        const safeEvent = events[events.length - 1];
        assert.equal(safeEvent.params.cta_id, "safe-btn");
        assert.equal(safeEvent.params.tab_name, undefined);
      } finally {
        harness.cleanup();
      }
    });

    it("redacts double-encoded bearer tokens and IPv4 segments, collapses protocol-relative //, and strips ?/# in page_path", () => {
      const harness = loadNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "//users/203%252e0%252e113%252e42/profile",
      });
      try {
        harness.window.ndTrack("cta_click", { cta_id: "boot" });
        harness.window.history.pushState({}, "", `/auth/Bearer%2520${"q".repeat(20)}`);
        harness.window.history.pushState({}, "", "/stations/CB1101");

        const pvs = harness.getEvents("page_view");
        assert.equal(pvs.length, 3);
        assert.equal(pvs[0].params.page_path, "/users/[redacted]/profile");
        assert.equal(pvs[1].params.page_path, "/auth/[redacted]");
        assert.equal(pvs[2].params.page_path, "/stations/CB1101");
      } finally {
        harness.cleanup();
      }

      const queryHarness = loadNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "/search?email=dummy@example.invalid#tok",
      });
      try {
        queryHarness.window.ndTrack("cta_click", { cta_id: "boot" });
        const pvs = queryHarness.getEvents("page_view");
        assert.equal(pvs.length, 1);
        assert.equal(pvs[0].params.page_path, "/search");
      } finally {
        queryHarness.cleanup();
      }
    });

    it("suppresses malformed leading-dot hostname .netdev.be", () => {
      const harness = loadNdAnalyticsHarness({ hostname: ".netdev.be" });
      try {
        harness.window.ndTrack("cta_click", { cta_id: "should-noop" });
        assert.equal(harness.window.dataLayer.length, 0);
      } finally {
        harness.cleanup();
      }
    });
  });
});
