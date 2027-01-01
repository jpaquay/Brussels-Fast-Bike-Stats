import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r80";
process.env.ADMIN_API_TOKEN = "test-admin-token-r80";

const {
  app,
  getClientIp,
  isAuthorizedProxyRequest,
  resolveLiveWsUrl,
  resetServerStateForTesting,
} = await import("../server.ts");
import viteConfigFn from "../vite.config";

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
  const writtenCookies: string[] = [];
  const cookieJar = new Map<string, string>();
  for (const part of (opts?.cookie ?? "nd_consent=granted").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq > -1) cookieJar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }
  const initialRawCookie = opts?.cookie ?? "nd_consent=granted";
  let cookieMutated = false;
  const doc = {
    get cookie() {
      if (!cookieMutated) return initialRawCookie;
      return Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    set cookie(val: string) {
      cookieMutated = true;
      writtenCookies.push(val);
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
    documentElement: { lang: "en", appendChild: noop, scrollTop: 0, clientHeight: 800, scrollHeight: 800 },
    head: { appendChild: noop },
    body: null,
    addEventListener: noop,
    createElement: () => ({ setAttribute: noop, appendChild: noop, addEventListener: noop, style: {} }),
  };

  const listeners = new Map<string, Array<() => void>>();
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
    addEventListener: (event: string, fn: () => void) => {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    removeEventListener: noop,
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

  const cleanup = () => {
    for (const id of timerIds) clearTimeout(id);
  };

  return { window: mockWindow, doc, writtenCookies, getEvents, cleanup };
}

describe("[BFBS-HARDEN-R80] Deep Audit: server.ts, vite.config.ts & public/nd-analytics.js", () => {
  describe("1. server.ts security headers, CSP, proxy-trust & rate-limit boundaries", () => {
    let server: http.Server;
    let baseUrl = "";
    const originalFetch = globalThis.fetch;
    const originalNodeEnv = process.env.NODE_ENV;
    const originalDisableHostCheck = process.env.DISABLE_HOST_CHECK;
    const originalLiveWsUrl = process.env.LIVE_WS_URL;

    before(async () => {
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      globalThis.fetch = originalFetch;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalDisableHostCheck === undefined) delete process.env.DISABLE_HOST_CHECK;
      else process.env.DISABLE_HOST_CHECK = originalDisableHostCheck;
      if (originalLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
      else process.env.LIVE_WS_URL = originalLiveWsUrl;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    beforeEach(() => {
      resetServerStateForTesting();
      globalThis.fetch = originalFetch;
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      if (originalDisableHostCheck === undefined) delete process.env.DISABLE_HOST_CHECK;
      else process.env.DISABLE_HOST_CHECK = originalDisableHostCheck;
      if (originalLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
      else process.env.LIVE_WS_URL = originalLiveWsUrl;
    });

    it("does not disable production proxy host check when DISABLE_HOST_CHECK is 'false' or '0'", () => {
      process.env.NODE_ENV = "production";
      const fakeReq = { headers: { host: "untrusted.example" } } as unknown as http.IncomingMessage;

      process.env.DISABLE_HOST_CHECK = "false";
      assert.equal(isAuthorizedProxyRequest(fakeReq), false);

      process.env.DISABLE_HOST_CHECK = "0";
      assert.equal(isAuthorizedProxyRequest(fakeReq), false);

      process.env.DISABLE_HOST_CHECK = "true";
      assert.equal(isAuthorizedProxyRequest(fakeReq), true);

      process.env.DISABLE_HOST_CHECK = "1";
      assert.equal(isAuthorizedProxyRequest(fakeReq), true);
    });

    it("rejects insecure ws:// LIVE_WS_URL in production while permitting wss://", () => {
      process.env.NODE_ENV = "production";
      process.env.LIVE_WS_URL = "ws://example.invalid/live";
      assert.equal(resolveLiveWsUrl(), null);

      process.env.LIVE_WS_URL = "wss://example.invalid/live";
      assert.equal(resolveLiveWsUrl(), "wss://example.invalid/live");

      delete process.env.NODE_ENV;
      process.env.LIVE_WS_URL = "ws://example.invalid/live";
      assert.equal(resolveLiveWsUrl(), "ws://example.invalid/live");
    });

    it("keeps invalid IPv4-mapped IPv6 octets out of normalized IPv4 form in getClientIp", () => {
      const invalidMappedReq = {
        headers: { "x-forwarded-for": "::ffff:999.0.113.10, 151.101.2.132" },
        socket: { remoteAddress: "127.0.0.1" },
      } as any;
      assert.equal(getClientIp(invalidMappedReq), "::ffff:999.0.113.10");

      const validMappedReq = {
        headers: { "x-forwarded-for": "::ffff:203.0.113.10, 151.101.2.132" },
        socket: { remoteAddress: "127.0.0.1" },
      } as any;
      assert.equal(getClientIp(validMappedReq), "203.0.113.10");
    });

    it("emits Vary: Origin unconditionally and Cache-Control: no-store on 405, 400, 401, 403, and 502 error paths", async () => {
      const healthRes = await originalFetch(`${baseUrl}/api/healthz`);
      assert.equal(healthRes.status, 200);
      assert.match(healthRes.headers.get("vary") || "", /\bOrigin\b/i);

      const methodRes = await originalFetch(`${baseUrl}/api/healthz`, { method: "DELETE" });
      assert.equal(methodRes.status, 405);
      assert.equal(methodRes.headers.get("cache-control"), "no-store");
      assert.ok(methodRes.headers.get("content-security-policy"));

      const badJsonRes = await originalFetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Mozilla/5.0 TestBrowser/1.0",
        },
        body: "{bad-json",
      });
      assert.equal(badJsonRes.status, 400);
      assert.equal(badJsonRes.headers.get("cache-control"), "no-store");

      const adminUnauthRes = await originalFetch(`${baseUrl}/api/admin/backfill`, {
        method: "POST",
        headers: { "x-admin-token": "wrong-dummy-token" },
      });
      assert.equal(adminUnauthRes.status, 401);
      assert.equal(adminUnauthRes.headers.get("cache-control"), "no-store");

      process.env.NODE_ENV = "production";
      delete process.env.DISABLE_HOST_CHECK;
      const forbiddenHostRes = await originalFetch(`${baseUrl}/api/healthz`);
      assert.equal(forbiddenHostRes.status, 403);
      assert.equal(forbiddenHostRes.headers.get("cache-control"), "no-store");
    });

    it("rejects application/xhtml+xml, image/svg+xml, and text/xml upstream CSV payloads with 502 no-store", async () => {
      for (const mime of ["application/xhtml+xml", "image/svg+xml", "text/xml; charset=utf-8"]) {
        resetServerStateForTesting();
        globalThis.fetch = async (input: any, init?: any) => {
          const target = typeof input === "string" ? input : input?.toString?.() || "";
          if (target.startsWith("https://data.mobility.brussels/")) {
            return new Response("<svg onload=alert(1)/>", {
              status: 200,
              headers: { "content-type": mime },
            });
          }
          return originalFetch(input, init);
        };

        const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
        assert.equal(res.status, 502, `Expected 502 for upstream content-type ${mime}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
      }
    });

    it("keeps production /.well-known/security.txt route and consistent >= quota reset checks in server.ts", () => {
      const src = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
      assert.ok(src.includes('app.get("/.well-known/security.txt"'));
      assert.equal(src.includes("now > globalDailyResetAt"), false);
      assert.equal(src.includes("now > existing.resetAt"), false);
      assert.ok(src.includes("now >= globalDailyResetAt"));
      assert.ok(src.includes("now >= existing.resetAt"));
    });
  });

  describe("2. vite.config.ts fs.deny & preview header hardening", () => {
    it("denies sensitive project artifacts without blocking src/data and hardens preview headers", () => {
      const config = viteConfigFn({ mode: "production", command: "build" });
      const deny = config.server?.fs?.deny ?? [];
      for (const entry of [
        "*.{p12,pfx,jks,keystore}",
        "server.cjs",
        "server.cjs.map",
        "data/history/**",
        "scripts/**",
        ".firebaserc",
        "firebase.json",
        "deploy.sh",
        "firestore.rules",
      ]) {
        assert.ok(deny.includes(entry), `Expected server.fs.deny to include ${entry}`);
      }
      assert.equal(deny.includes("data/**"), false, "Avoid overly broad data/** pattern that could block src/data");
      assert.equal(config.preview?.cors, false);
      assert.equal(config.preview?.headers?.["X-Content-Type-Options"], "nosniff");
      assert.equal(config.preview?.headers?.["X-Frame-Options"], "DENY");
      assert.equal(config.preview?.headers?.["Referrer-Policy"], "strict-origin-when-cross-origin");
    });
  });

  describe("3. public/nd-analytics.js PII-scrub, cookie parsing & whitespace hardening", () => {
    it("scrubs whitespace-only values, extended token formats, bearer strings, and encoded IPv6 addresses", () => {
      const harness = loadNdAnalyticsHarness({ hostname: "fb.netdev.be" });
      try {
        const samples = [
          "   ",
          `github_pat_${"a".repeat(24)}`,
          `AKIA${"B".repeat(16)}`,
          `xoxb-${"1".repeat(12)}`,
          `sk-proj-${"c".repeat(24)}`,
          `Bearer ${"d".repeat(20)}=`,
          "2001%3adb8%3a%3a1",
          "2001%253adb8%253a%253a1",
          "%3a%3a1",
        ];

        for (const val of samples) {
          harness.window.ndTrack("cta_click", { cta_id: val });
        }
        harness.window.ndTrack("cta_click", { cta_id: "open-map-btn" });
        harness.window.ndTrack("cta_click", { cta_id: "12%3a30" });

        const events = harness.getEvents("cta_click");
        assert.equal(events.length, samples.length + 2);
        for (let i = 0; i < samples.length; i++) {
          assert.equal(events[i].params.cta_id, undefined, `Expected scrub for sample index ${i}`);
        }
        assert.equal(events[samples.length].params.cta_id, "open-map-btn");
        assert.equal(events[samples.length + 1].params.cta_id, "12-3a30");
      } finally {
        harness.cleanup();
      }
    });

    it("redacts PII path segments in initial and SPA page_view events", () => {
      const harness = loadNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "/users/dummy%2540example.invalid/profile",
      });
      try {
        harness.window.ndTrack("cta_click", { cta_id: "boot" });
        harness.window.history.pushState({}, "", `/reset/bearer%20${"z".repeat(20)}`);
        harness.window.history.pushState({}, "", "/map");

        const pvs = harness.getEvents("page_view");
        assert.equal(pvs.length, 3);
        assert.equal(pvs[0].params.page_path, "/users/[redacted]/profile");
        assert.equal(pvs[1].params.page_path, "/reset/[redacted]");
        assert.equal(pvs[2].params.page_path, "/map");
      } finally {
        harness.cleanup();
      }
    });

    it("reads cookies without spaces after semicolons and emits Max-Age=0 when clearing nd_internal", () => {
      const noSpaceHarness = loadNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "/",
        cookie: "other=1;nd_consent=granted",
      });
      try {
        noSpaceHarness.window.ndTrack("cta_click", { cta_id: "cookie-ok" });
        const events = noSpaceHarness.getEvents("cta_click");
        assert.equal(events.length, 1);
        assert.equal(events[0].params.cta_id, "cookie-ok");
      } finally {
        noSpaceHarness.cleanup();
      }

      const clearHarness = loadNdAnalyticsHarness({
        hostname: "fb.netdev.be",
        pathname: "/",
        search: "?nd_internal=0",
        cookie: "other=1;nd_consent=granted;nd_internal=1",
      });
      try {
        clearHarness.window.ndTrack("cta_click", { cta_id: "after-clear" });
        const events = clearHarness.getEvents("cta_click");
        assert.equal(events.length, 1);
        assert.equal(events[0].params.cta_id, "after-clear");
        assert.ok(
          clearHarness.writtenCookies.some((c) => c.includes("nd_internal=;") && c.includes("Max-Age=0")),
          `Expected Max-Age=0 cookie clear, got: ${JSON.stringify(clearHarness.writtenCookies)}`
        );
      } finally {
        clearHarness.cleanup();
      }
    });
  });
});
