import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r98";
process.env.ADMIN_API_TOKEN = "test-admin-token-r98";

const {
  app,
  getClientIp,
  isTrustedFastlyProxyIp,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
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
}) {
  const hostname = opts?.hostname ?? "fb.netdev.be";
  const pathname = opts?.pathname ?? "/";
  const search = opts?.search ?? "";
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const noop = () => {};
  const timerIds: Array<ReturnType<typeof setTimeout>> = [];
  const docListeners = new Map<string, Array<(e: any) => void>>();
  const cookieJar = new Map<string, string>();
  for (const part of (opts?.cookie ?? "nd_consent=granted").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq > -1) cookieJar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }

  const doc = {
    cookie: "",
    readyState: "complete",
    documentElement: { lang: "en", appendChild: noop, scrollTop: 0, clientHeight: 800, scrollHeight: 1600 },
    head: { appendChild: noop },
    body: { appendChild: noop, removeChild: noop },
    createElement: () => ({
      setAttribute: noop,
      addEventListener: noop,
      appendChild: noop,
      style: {},
      textContent: "",
      src: "",
      async: false,
      type: "",
    }),
    addEventListener: (ev: string, fn: (e: any) => void) => {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev)!.push(fn);
    },
  };

  Object.defineProperty(doc, "cookie", {
    get() {
      return Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    set(val: string) {
      const first = val.split(";")[0];
      const eq = first.indexOf("=");
      if (eq === -1) return;
      const k = first.slice(0, eq).trim();
      const v = first.slice(eq + 1).trim();
      if (/max-age=0/i.test(val) || v === "") cookieJar.delete(k);
      else cookieJar.set(k, v);
    },
  });

  const win: Record<string, any> = {
    location: {
      hostname,
      pathname,
      search,
      href: `https://${hostname}${pathname}${search}`,
    },
    document: doc,
    history: {
      pushState: noop,
      replaceState: noop,
    },
    dataLayer: [],
    addEventListener: noop,
    removeEventListener: noop,
    localStorage: {
      getItem: () => null,
      setItem: noop,
    },
    pageYOffset: 0,
    innerHeight: 800,
    URL,
  };

  const sandbox: Record<string, any> = {
    window: win,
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
    setTimeout: (fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      timerIds.push(id);
      return id;
    },
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/nd-analytics.js" });

  function getEvents(): Array<{ name: string; params: Record<string, any> }> {
    const out: Array<{ name: string; params: Record<string, any> }> = [];
    for (const entry of win.dataLayer) {
      if (entry && entry[0] === "event") {
        out.push({ name: entry[1], params: entry[2] || {} });
      }
    }
    return out;
  }

  function dispatchClick(anchorHref: string) {
    const handlers = docListeners.get("click") || [];
    const anchor = {
      getAttribute: (attr: string) => (attr === "href" ? anchorHref : null),
    };
    const event = {
      preventDefault: noop,
      target: {
        closest: (sel: string) => (sel === "a[href]" ? anchor : null),
      },
    };
    for (const fn of handlers) fn(event);
  }

  function cleanup() {
    for (const id of timerIds) clearTimeout(id);
  }

  return { win, getEvents, dispatchClick, cleanup };
}

function sendHttpRequest(
  baseUrl: string,
  reqPath: string,
  opts?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const base = new URL(baseUrl);
    const req = http.request(
      {
        hostname: base.hostname,
        port: base.port,
        path: reqPath,
        method: opts?.method || "GET",
        headers: opts?.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (opts?.body !== undefined) req.write(opts.body);
    req.end();
  });
}

describe("[BFBS-HARDEN-R98] Deep audit: sw.js, server.ts & nd-analytics.js edge-case hardening", () => {
  describe("1. public/sw.js — matrix-trimmed bypass, Cache-Control directives, Vary, WASM/XSLT, credentials & throwing headers", () => {
    it("bypasses trailing-space matrix paths and traversal hidden behind matrix params or soft-hyphen/ALM/CGJ/MVS", async () => {
      const sw = createMockSwHarness();

      const cases = [
        "/api/admin%20;foo=1",
        "/api/chat%20;bar=2",
        "/api/export.csv%20;x=1",
        "/api/healthz%c2%a0;v=1",
        "/assets/dir;foo=1/%252e%252e/evil.js",
        "/assets/..;foo=1/evil.js",
        "/api/counts/%c2%ad/live",
        "/api/counts/%cd%8f/live",
        "/api/counts/%d8%9c/live",
        "/api/counts/%e1%a0%8e/live",
      ];

      for (const p of cases) {
        const res = await sw.dispatchFetch(p);
        assert.equal(res.handled, false, `Expected SW to bypass ${p}`);
      }
      assert.equal(sw.sandbox.hasEncodedTraversal("/assets/dir;foo=1/../evil.js"), true);
      assert.equal(sw.sandbox.hasEncodedTraversal("/assets/..;foo=1/evil.js"), true);
    });

    it("parses Cache-Control directive tokens accurately without false positives on x-no-store or quoted values", () => {
      const sw = createMockSwHarness();
      const bypass = sw.sandbox.shouldBypassCacheStorage;

      assert.equal(bypass(new Response("ok", { headers: { "Cache-Control": "public, max-age=60, x-no-store, my-private" } })), false);
      assert.equal(bypass(new Response("ok", { headers: { "Cache-Control": 'public, foo="private, no-store"' } })), false);
      assert.equal(bypass(new Response("ok", { headers: { "Cache-Control": 'public, private="Set-Cookie"' } })), true);
      assert.equal(bypass(new Response("ok", { headers: { "Cache-Control": "max-age=0, no-store" } })), true);
      assert.equal(bypass(new Response("ok", { headers: { "Cache-Control": "no-store=1" } })), true);
    });

    it("treats Vary: Proxy-Authorization/X-Admin-Token/Cookie2 as unsafe and bypasses requests with Proxy-Authorization", async () => {
      const sw = createMockSwHarness();

      for (const varyVal of ["Proxy-Authorization", "X-Admin-Token", "Cookie2", "Accept-Encoding, proxy-authorization"]) {
        sw.setFetch(async () =>
          makeBasicResponse(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json", Vary: varyVal },
          }),
        );
        await sw.dispatchFetch("/api/bike-data");
        assert.equal(
          sw.cacheStores.get("fb-bxl-api-v4")?.size || 0,
          0,
          `Must not cache response with Vary: ${varyVal}`,
        );
      }

      const proxyAuthReq = await sw.dispatchFetch("/api/bike-data", {
        headers: { "Proxy-Authorization": "Basic ZHVtbXk6ZHVtbXk=" },
      });
      assert.equal(proxyAuthReq.handled, false);

      const throwingProxyAuthReq = await sw.dispatchFetch("/api/bike-data", {
        headers: {
          get(name: string) {
            if (name.toLowerCase() === "proxy-authorization") throw new Error("boom");
            return null;
          },
        } as unknown as Headers,
      });
      assert.equal(throwingProxyAuthReq.handled, false);
    });

    it("blocks XSLT/mixed-replace/WASM MIME types in API_CACHE and evicts them on activate", async () => {
      const sw = createMockSwHarness();

      for (const ct of ["text/xsl", "application/xslt+xml", "multipart/x-mixed-replace; boundary=x", "application/wasm"]) {
        sw.setFetch(async () =>
          makeBasicResponse("payload", {
            status: 200,
            headers: { "Content-Type": ct },
          }),
        );
        await sw.dispatchFetch("/api/bike-data");
        assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size || 0, 0, `Must not cache ${ct} in API_CACHE`);
      }

      const apiStore = new Map<string, Response>();
      apiStore.set(
        "https://fb.netdev.be/api/bike-data",
        makeBasicResponse("wasm", {
          status: 200,
          headers: { "Content-Type": "application/wasm", "x-sw-cached-at": String(Date.now()) },
        }),
      );
      sw.cacheStores.set("fb-bxl-api-v4", apiStore);
      await sw.dispatchActivate();
      assert.equal(apiStore.size, 0, "activate must prune active WASM entry from API_CACHE");
    });

    it("rejects empty-credential URLs on request and response.url and survives throwing headers in navigate/freshness/html checks", async () => {
      const sw = createMockSwHarness();

      const emptyCredReq1 = await sw.dispatchFetch("https://@fb.netdev.be/api/bike-data");
      const emptyCredReq2 = await sw.dispatchFetch("https://:@fb.netdev.be/api/bike-data");
      assert.equal(emptyCredReq1.handled, false);
      assert.equal(emptyCredReq2.handled, false);

      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          url: "https://@fb.netdev.be/api/bike-data",
          headers: { "Content-Type": "application/json" },
        }),
      );
      await sw.dispatchFetch("/api/bike-data");
      assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size || 0, 0);

      // Throwing headers in isFreshEnough / isHtmlResponse fail closed
      const throwingHeaders = {
        get() {
          throw new Error("header error");
        },
      };
      assert.equal(sw.sandbox.isFreshEnough({ headers: throwingHeaders }), false);
      assert.equal(sw.sandbox.isHtmlResponse({ headers: throwingHeaders }), true);

      // Throwing Content-Type header in networkFirstNavigate still returns the live response
      sw.setFetch(async () => {
        const res = makeBasicResponse("<html>live</html>", { status: 200 });
        Object.defineProperty(res, "headers", { value: throwingHeaders });
        return res;
      });
      const navRes = await sw.dispatchFetch("/map", { mode: "navigate" });
      assert.equal(navRes.handled, true);
      assert.equal(navRes.response?.status, 200);
      assert.equal(await navRes.response?.text(), "<html>live</html>");
    });
  });

  describe("2. server.ts — expanded IPv4-mapped IPv6, empty-credential URLs, streaming CSV cap, C1/bidi guards & image quota normalization", () => {
    let server: http.Server;
    let baseUrl: string;
    const originalFetch = globalThis.fetch;
    const origNodeEnv = process.env.NODE_ENV;
    const origLiveWsUrl = process.env.LIVE_WS_URL;

    before(async () => {
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
      resetServerStateForTesting();
      globalThis.fetch = originalFetch;
      process.env.NODE_ENV = origNodeEnv;
      if (origLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
      else process.env.LIVE_WS_URL = origLiveWsUrl;
    });

    after(async () => {
      globalThis.fetch = originalFetch;
      process.env.NODE_ENV = origNodeEnv;
      if (origLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
      else process.env.LIVE_WS_URL = origLiveWsUrl;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    it("normalizes expanded and zero-padded IPv4-mapped IPv6 addresses in isTrustedFastlyProxyIp and getClientIp", () => {
      assert.equal(isTrustedFastlyProxyIp("0:0:0:0:0:ffff:151.101.1.1"), true);
      assert.equal(isTrustedFastlyProxyIp("0000:0000:0000:0000:0000:ffff:9765:0101"), true);
      assert.equal(isTrustedFastlyProxyIp("::0:ffff:151.101.1.1"), true);
      assert.equal(isTrustedFastlyProxyIp("::0:ffff:9765:0101"), true);
      assert.equal(isTrustedFastlyProxyIp("0:0:0:0:0:ffff:192.0.2.1"), false);
      assert.equal(isTrustedFastlyProxyIp("1:0:0:0:0:ffff:151.101.1.1"), false);

      const req = {
        headers: { "x-forwarded-for": "0:0:0:0:0:ffff:c633:6401, ::0:ffff:151.101.1.1" },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as http.IncomingMessage;
      assert.equal(getClientIp(req), "198.51.100.1");
    });

    it("neutralizes C1 controls (including NEL U+0085) and Arabic Letter Mark U+061C before CSV formula triggers", () => {
      assert.equal(sanitizeCsvCell("\u0085=1+1"), `"\'\u0085=1+1"`);
      assert.equal(sanitizeCsvCell("\u009f+2"), `"\'\u009f+2"`);
      assert.equal(sanitizeCsvCell("\u061c@SUM(1,2)"), `"\'\u061c@SUM(1,2)"`);
      assert.equal(sanitizeCsvCell("\u0085\tcmd"), `"\'\u0085\tcmd"`);
    });

    it("rejects empty-credential LIVE_WS_URL, whitespace x-firebase-hosting-channel, and malformed WS Host headers", () => {
      process.env.NODE_ENV = "production";
      process.env.LIVE_WS_URL = "wss://@example-backend.run.app/live";
      assert.equal(resolveLiveWsUrl(), null);

      process.env.LIVE_WS_URL = "wss://:@example-backend.run.app/live";
      assert.equal(resolveLiveWsUrl(), null);

      process.env.LIVE_WS_URL = "wss://example-backend.run.app/live";
      assert.equal(resolveLiveWsUrl(), "wss://example-backend.run.app/live");

      assert.equal(
        isAuthorizedProxyRequest({
          headers: {
            host: "example-backend.run.app",
            "x-forwarded-host": "fb.netdev.be",
            "x-firebase-hosting-channel": "   ",
          },
        } as unknown as http.IncomingMessage),
        false,
      );

      assert.equal(
        isAuthorizedLiveWsRequest({
          headers: { host: "example-backend.run.app:443:extra" },
        } as unknown as http.IncomingMessage),
        false,
      );
      assert.equal(
        isAuthorizedLiveWsRequest({
          headers: { host: "example-backend.run.app:99999" },
        } as unknown as http.IncomingMessage),
        false,
      );
      assert.equal(
        isAuthorizedLiveWsRequest({
          headers: { host: "example-backend.run.app:443" },
        } as unknown as http.IncomingMessage),
        true,
      );
    });

    it("aborts oversized chunked CSV streams without Content-Length and rejects active WASM/VBScript/exe MIME types on /bike/api/counts", async () => {
      for (const ct of ["text/vbscript", "application/x-sh", "application/x-msdownload", "application/wasm"]) {
        globalThis.fetch = async () =>
          new Response("dummy", { status: 200, headers: { "Content-Type": ct } });
        const res = await sendHttpRequest(baseUrl, "/bike/api/counts?request=live&outputFormat=csv");
        assert.equal(res.status, 502, `Expected 502 for ${ct}`);
      }

      let cancelled = false;
      const chunk = new Uint8Array(600 * 1024).fill(65);
      let emitted = 0;
      const oversizedStream = new ReadableStream<Uint8Array>({
        pull(controller) {
          emitted++;
          if (emitted <= 6) {
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      });
      globalThis.fetch = async () =>
        new Response(oversizedStream, {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      const streamedRes = await sendHttpRequest(baseUrl, "/bike/api/counts?request=live&outputFormat=csv");
      assert.equal(streamedRes.status, 502);
      assert.equal(cancelled, true, "Streaming reader must cancel upstream body once byte cap is exceeded");
    });

    it("enforces publicAgentGuard on encoded/double-slash /api/image paths without leaking HTML or crashing", async () => {
      const noUaRes = await sendHttpRequest(baseUrl, "/api/%69mage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      });
      assert.ok(noUaRes.status === 403 || noUaRes.status === 404, `Unexpected status ${noUaRes.status}`);
      if (noUaRes.status === 403) {
        assert.match(noUaRes.headers["content-type"] || "", /application\/json/i);
      }

      const doubleSlashRes = await sendHttpRequest(baseUrl, "//api/image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0",
        },
        body: JSON.stringify({}),
      });
      assert.ok(doubleSlashRes.status === 400 || doubleSlashRes.status === 404, `Unexpected status ${doubleSlashRes.status}`);
    });
  });

  describe("3. public/nd-analytics.js — invisible-char PII redaction, token families, filter_type controls & empty-credential links", () => {
    it("redacts percent-encoded and raw zero-width/soft-hyphen/ALM obfuscated emails and IPs in paths and event params", () => {
      const h = loadNdAnalyticsHarness({
        pathname: "/users/demo%e2%80%8b%40example.com/192.168%e2%80%8b.1.1",
      });
      try {
        h.win.ndTrack("tab_switch", { tab_name: "overview" });
        const pv = h.getEvents().find((e) => e.name === "page_view");
        assert.ok(pv, "Expected initial page_view");
        assert.equal(pv.params.page_path, "/users/[redacted]/[redacted]");

        h.win.ndTrack("cta_click", { cta_id: "demo\u200b@example.com" });
        h.win.ndTrack("cta_click", { cta_id: "192.168\u00ad.1.1" });
        h.win.ndTrack("cta_click", { cta_id: "demo\u061c@example-site.org" });
        const clicks = h.getEvents().filter((e) => e.name === "cta_click");
        assert.equal(clicks.length, 3);
        for (const ev of clicks) {
          assert.equal(ev.params.cta_id, undefined, `Expected obfuscated PII param to be stripped: ${JSON.stringify(ev)}`);
        }
      } finally {
        h.cleanup();
      }
    });

    it("redacts dynamically constructed AWS STS, GitLab PAT, Slack app tokens, and %2d-encoded hyphenated emails", () => {
      const awsSts = ["AS", "IA", "ABCDEFGH12345678"].join("");
      const gitlabPat = ["gl", "pat-", "a1b2c3d4e5f6g7h8i9j0k1"].join("");
      const slackApp = ["xa", "pp-", "1-A1234567890-xyz"].join("");
      const encodedHyphenEmail = "demo%40my%2ddomain%2eexample%ZZ";

      const h = loadNdAnalyticsHarness({
        pathname: `/t/${awsSts}/${gitlabPat}/${slackApp}/${encodedHyphenEmail}`,
      });
      try {
        h.win.ndTrack("tab_switch", { tab_name: "overview" });
        const pv = h.getEvents().find((e) => e.name === "page_view");
        assert.ok(pv);
        assert.equal(pv.params.page_path, "/t/[redacted]/[redacted]/[redacted]/[redacted]");
      } finally {
        h.cleanup();
      }
    });

    it("redacts map_filter_change search values when filter_type contains soft hyphen, CGJ, ALM, or MVS", () => {
      const h = loadNdAnalyticsHarness();
      try {
        for (const ch of ["\u00ad", "\u034f", "\u061c", "\u180e"]) {
          h.win.ndTrack("map_filter_change", {
            filter_type: `se${ch}arch`,
            filter_value: "private query text",
          });
        }
        const events = h.getEvents().filter((e) => e.name === "map_filter_change");
        assert.equal(events.length, 4);
        for (const ev of events) {
          assert.equal(ev.params.filter_type, "search");
          assert.equal(ev.params.filter_value, "active");
        }
      } finally {
        h.cleanup();
      }
    });

    it("trims whitespace around mailto: links and ignores links with empty or embedded URL credentials", () => {
      const h = loadNdAnalyticsHarness();
      try {
        h.dispatchClick("  mailto:info@example.com  ");
        h.dispatchClick("https://@github.com/jpaquay");
        h.dispatchClick("https://:@blog.netdev.be/post");
        h.dispatchClick("https://user:pass@blog.netdev.be/post");

        const contactEvents = h.getEvents().filter((e) => e.name === "contact_intent");
        const showcaseEvents = h.getEvents().filter((e) => e.name === "showcase_open");
        assert.equal(contactEvents.length, 1);
        assert.equal(contactEvents[0].params.method, "email");
        assert.equal(showcaseEvents.length, 0);
      } finally {
        h.cleanup();
      }
    });
  });
});
