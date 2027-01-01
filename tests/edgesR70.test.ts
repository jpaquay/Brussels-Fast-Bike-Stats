import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r70";
process.env.ADMIN_API_TOKEN = "test-admin-token-r70";

const {
  app,
  isTrustedFastlyProxyIp,
  isAuthorizedProxyRequest,
  parseCsvRows,
  sanitizeCsvCell,
  resetServerStateForTesting,
} = await import("../server.ts");
import viteConfigFn from "../vite.config";
import {
  isCacheControlSane,
  runLiveSiteAudit,
  formatMarkdownReport,
} from "../scripts/audit_live_site.ts";

describe("[BFBS-HARDEN-R70] Deep Audit Regression Tests (server.ts, sw.js, vite.config.ts, audit_live_site.ts)", () => {
  describe("1. server.ts SSRF redirect=error, IPv4-mapped IPv6, CSV RFC-4180, Vary: Origin & host trimming", () => {
    let server: http.Server;
    let baseUrl: string;
    let originalFetch: typeof globalThis.fetch;

    before(async () => {
      originalFetch = globalThis.fetch;
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    beforeEach(() => {
      resetServerStateForTesting();
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it("rejects hybrid invalid ::ffff:<ipv6> values in isTrustedFastlyProxyIp while keeping valid IPv4-mapped IPv4", () => {
      assert.equal(isTrustedFastlyProxyIp("::ffff:151.101.2.132"), true);
      assert.equal(isTrustedFastlyProxyIp("2a04:4e40::1"), true);
      assert.equal(isTrustedFastlyProxyIp("::ffff:2a04:4e40::1"), false);
      assert.equal(isTrustedFastlyProxyIp("::ffff:2a04:4e42:100::abcd"), false);
      assert.equal(isTrustedFastlyProxyIp("::ffff:203.0.113.10"), false);
    });

    it("trims comma-separated Host header entries in isAuthorizedProxyRequest", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevDisable = process.env.DISABLE_HOST_CHECK;
      try {
        process.env.NODE_ENV = "production";
        delete process.env.DISABLE_HOST_CHECK;
        assert.equal(
          isAuthorizedProxyRequest({ headers: { host: " fb.netdev.be , proxy.example " } } as unknown as http.IncomingMessage),
          true,
        );
        assert.equal(
          isAuthorizedProxyRequest({ headers: { host: " evil.example , fb.netdev.be " } } as unknown as http.IncomingMessage),
          false,
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevDisable !== undefined) {
          process.env.DISABLE_HOST_CHECK = prevDisable;
        }
      }
    });

    it("emits Vary: Origin on OPTIONS/GET requests even when Origin is disallowed (prevents CDN CORS cache poisoning)", async () => {
      const blockedOptions = await originalFetch(`${baseUrl}/api/healthz`, {
        method: "OPTIONS",
        headers: { Origin: "https://untrusted.example" },
      });
      assert.equal(blockedOptions.status, 204);
      assert.equal(blockedOptions.headers.get("access-control-allow-origin"), null);
      assert.match(blockedOptions.headers.get("vary") || "", /\bOrigin\b/i);

      const allowedOptions = await originalFetch(`${baseUrl}/api/healthz`, {
        method: "OPTIONS",
        headers: { Origin: "https://fb.netdev.be" },
      });
      assert.equal(allowedOptions.status, 204);
      assert.equal(allowedOptions.headers.get("access-control-allow-origin"), "https://fb.netdev.be");
      assert.match(allowedOptions.headers.get("vary") || "", /\bOrigin\b/i);
    });

    it("passes redirect: 'error' on all upstream Brussels Mobility fetch calls", async () => {
      const observedRedirects: Array<{ url: string; redirect: unknown }> = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith(baseUrl)) {
          return originalFetch(input, init);
        }
        observedRedirects.push({ url: urlStr, redirect: init?.redirect });
        return new Response(JSON.stringify({ data: { CB1101: { day_cnt: 10, hour_cnt: 2, year_cnt: 100 } } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      for (const ep of [
        "/bike/api/counts?request=live",
        "/api/bike-data",
        "/api/bike-devices",
        "/api/bike-history",
      ]) {
        const res = await originalFetch(`${baseUrl}${ep}`);
        assert.equal(res.status, 200, `Expected 200 for ${ep}`);
      }

      assert.equal(observedRedirects.length, 4);
      for (const entry of observedRedirects) {
        assert.equal(entry.redirect, "error", `Expected redirect='error' for ${entry.url}`);
      }
    });

    it("returns 502 instead of following upstream redirects on /bike/api/counts", async () => {
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith(baseUrl)) {
          return originalFetch(input, init);
        }
        assert.equal(init?.redirect, "error");
        throw new TypeError("fetch failed: unexpected redirect");
      }) as typeof fetch;

      const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(res.status, 502);
      const body = await res.json();
      assert.match(String(body.error), /unavailable/i);
    });

    it("parses RFC-4180 quoted CSV fields and neutralizes quoted formula injection in /bike/api/counts", async () => {
      const parsed = parseCsvRows('id,label,formula\r\n"CB1101","North, South","=1+1"\r\n"CB1102","say ""hi""","line1\n=2+2"');
      assert.deepEqual(parsed, [
        ["id", "label", "formula"],
        ["CB1101", "North, South", "=1+1"],
        ["CB1102", 'say "hi"', "line1\n=2+2"],
      ]);

      const upstreamCsv = [
        "feature_id,note,calc",
        '"CB1101","North, South","=CMD()"\r',
        '"CB1102","ok ""val""","+2+3"',
      ].join("\n");

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith(baseUrl)) {
          return originalFetch(input, init);
        }
        return new Response(upstreamCsv, {
          status: 200,
          headers: { "Content-Type": "text/csv" },
        });
      }) as typeof fetch;

      const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.equal(
        body,
        [
          "feature_id,note,calc",
          'CB1101,"North, South","\'=CMD()"',
          'CB1102,"ok ""val""","\'+2+3"',
        ].join("\r\n"),
      );
      assert.equal(sanitizeCsvCell("=1+1"), '"\'=1+1"');
    });
  });

  describe("2. public/sw.js encoded traversal, /api/voice-config bypass & attachment skip", () => {
    function loadSwHarness() {
      const swPath = path.resolve(process.cwd(), "public/sw.js");
      const swCode = fs.readFileSync(swPath, "utf-8");
      const listeners = new Map<string, (event: any) => any>();
      const store = new Map<string, Map<string, Response>>();
      let fetchCalls = 0;

      const getBucket = (name: string) => {
        if (!store.has(name)) store.set(name, new Map());
        return store.get(name)!;
      };

      const sandbox: Record<string, unknown> = {
        self: {
          location: { origin: "https://fb.netdev.be" },
          addEventListener: (name: string, fn: (event: any) => any) => listeners.set(name, fn),
          skipWaiting: () => {},
          clients: { claim: async () => {} },
        },
        caches: {
          open: async (name: string) => {
            const bucket = getBucket(name);
            return {
              match: async (req: Request | string) => bucket.get(typeof req === "string" ? req : req.url),
              put: async (req: Request | string, res: Response) => {
                bucket.set(typeof req === "string" ? req : req.url, res);
              },
              delete: async (req: Request | string) => bucket.delete(typeof req === "string" ? req : req.url),
              keys: async () => Array.from(bucket.keys()).map((u) => new Request(u)),
            };
          },
          keys: async () => Array.from(store.keys()),
          delete: async (name: string) => store.delete(name),
        },
        fetch: async (req: Request) => {
          fetchCalls++;
          const url = new URL(req.url);
          if (url.pathname === "/api/download") {
            return new Response("col1,col2\n1,2", {
              status: 200,
              headers: {
                "Content-Type": "text/csv",
                "Content-Disposition": 'attachment; filename="data.csv"',
              },
            });
          }
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
        Response,
        Headers,
        Request,
        URL,
        URLSearchParams,
        Date,
        Promise,
        Set,
        Map,
        Array,
        Number,
        String,
        Boolean,
        Object,
        RegExp,
        console: { log: () => {}, warn: () => {}, error: () => {} },
      };

      vm.runInNewContext(swCode, sandbox, { filename: "public/sw.js" });

      const dispatchFetch = async (url: string) => {
        const handler = listeners.get("fetch");
        assert.ok(handler, "Expected fetch listener");
        let responded: Promise<Response> | null = null;
        const event = {
          request: {
            url,
            method: "GET",
            mode: "cors",
            cache: "default",
            headers: new Headers(),
          },
          respondWith: (p: Promise<Response>) => {
            responded = p;
          },
          waitUntil: () => {},
        };
        handler(event);
        return responded ? await responded : null;
      };

      return { sandbox, store, dispatchFetch, getFetchCalls: () => fetchCalls };
    }

    it("bypasses /api/voice-config and encoded traversal paths targeting cache-first buckets", async () => {
      const sw = loadSwHarness();
      const hasEncodedTraversal = sw.sandbox.hasEncodedTraversal as (p: string) => boolean;
      assert.equal(hasEncodedTraversal("/assets/%2e%2e/api/bike-data"), true);
      assert.equal(hasEncodedTraversal("/assets/%252e%252e/api/bike-data"), true);
      assert.equal(hasEncodedTraversal("/images/%5c..%5capi/bike-data"), true);
      assert.equal(hasEncodedTraversal("/assets/%E0%A4%A"), true);
      assert.equal(hasEncodedTraversal("/assets/app-bundle.js"), false);
      assert.equal(hasEncodedTraversal("/images/my%20photo.png"), false);
      assert.equal(hasEncodedTraversal("/api/bike-data"), false);

      assert.equal(await sw.dispatchFetch("https://fb.netdev.be/api/voice-config"), null);
      assert.equal(await sw.dispatchFetch("https://fb.netdev.be/api/voice-config/"), null);
      assert.equal(await sw.dispatchFetch("https://fb.netdev.be/assets/%252e%252e/api/bike-data"), null);
      assert.equal(await sw.dispatchFetch("https://fb.netdev.be/vendor/%252e%252e/api/corridors"), null);
      assert.equal(await sw.dispatchFetch("https://fb.netdev.be/assets/%5c..%5capi/bike-data"), null);
      assert.equal(sw.getFetchCalls(), 0);

      // Single-encoded %2e%2e is normalized by WHATWG URL to /api/bike-data and must never enter STATIC_CACHE
      const resSingle = await sw.dispatchFetch("https://fb.netdev.be/assets/%2e%2e/api/bike-data");
      assert.ok(resSingle);
      assert.equal(sw.store.get("fb-bxl-static-v4")?.size ?? 0, 0);
    });

    it("does not store Content-Disposition: attachment responses in API_CACHE", async () => {
      const sw = loadSwHarness();
      const res = await sw.dispatchFetch("https://fb.netdev.be/api/download");
      assert.ok(res);
      assert.equal(res.status, 200);
      assert.equal(sw.store.get("fb-bxl-api-v4")?.has("https://fb.netdev.be/api/download") ?? false, false);
    });
  });

  describe("3. vite.config.ts dev fs.deny & build.sourcemap hardening", () => {
    it("enforces build.sourcemap === false and server.fs.strict + deny rules for sensitive files", () => {
      const config = viteConfigFn({ mode: "production", command: "build" });
      assert.equal(config.build?.sourcemap, false);
      assert.equal(config.server?.fs?.strict, true);
      const deny = config.server?.fs?.deny ?? [];
      assert.ok(deny.includes(".env"));
      assert.ok(deny.includes(".env.*"));
      assert.ok(deny.includes("server.ts"));
      assert.ok(deny.includes("dist-server/**"));
      assert.ok(deny.includes("firestore.rules"));
      assert.ok(deny.includes("**/.git/**"));
    });
  });

  describe("4. scripts/audit_live_site.ts redirect origin/credential checks, cache threshold & markdown escaping", () => {
    function createBaseRoutes(): Record<string, Response> {
      return {
        "/": new Response("<!doctype html><html></html>", {
          status: 200,
          headers: {
            "content-type": "text/html",
            "strict-transport-security": "max-age=31536000",
            "x-content-type-options": "nosniff",
            "x-frame-options": "DENY",
            "content-security-policy": "default-src 'self'",
            "referrer-policy": "strict-origin-when-cross-origin",
            "permissions-policy": "camera=()",
          },
        }),
        "/api/healthz": new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
        "/nd-analytics.js": new Response("/* js */", {
          status: 200,
          headers: { "cache-control": "public, max-age=300" },
        }),
        "/sw.js": new Response("/* sw */", {
          status: 200,
          headers: { "cache-control": "no-cache" },
        }),
      };
    }

    it("rejects cross-origin redirects and redirects with embedded credentials", async () => {
      const report = await runLiveSiteAudit({
        baseUrl: "https://fb.netdev.be",
        fetchImpl: (async (input: string | URL | Request) => {
          const pathname = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url).pathname;
          if (pathname === "/api/healthz") {
            const res = new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "https://other.example/api/healthz" });
            return res;
          }
          if (pathname === "/sw.js") {
            const res = new Response("/* sw */", { status: 200 });
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "https://user:pass@fb.netdev.be/sw.js" });
            return res;
          }
          return createBaseRoutes()[pathname] ?? new Response("Not Found", { status: 404 });
        }) as typeof fetch,
      });

      assert.equal(report.passed, false);
      const healthzFetch = report.checks.find((c) => c.id === "healthz-fetch");
      assert.ok(healthzFetch);
      assert.equal(healthzFetch.passed, false);
      assert.match(healthzFetch.actual, /Cross-origin redirect rejected/i);

      const swFetch = report.checks.find((c) => c.id === "sw-fetch");
      assert.ok(swFetch);
      assert.equal(swFetch.passed, false);
      assert.match(swFetch.actual, /embedded credentials/i);
    });

    it("allows same-host http -> https upgrade redirect", async () => {
      const report = await runLiveSiteAudit({
        baseUrl: "http://fb.netdev.be",
        fetchImpl: (async (input: string | URL | Request) => {
          const pathname = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url).pathname;
          const res = createBaseRoutes()[pathname] ?? new Response("Not Found", { status: 404 });
          if (pathname === "/sw.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "https://fb.netdev.be/sw.js" });
          }
          return res;
        }) as typeof fetch,
      });

      assert.equal(report.passed, true);
    });

    it("rejects invalid maxAllowedMaxAgeSeconds thresholds in isCacheControlSane", () => {
      assert.equal(isCacheControlSane("public, max-age=60", NaN).ok, false);
      assert.equal(isCacheControlSane("public, max-age=60", -1).ok, false);
      assert.equal(isCacheControlSane("public, max-age=60", Infinity).ok, false);
      assert.equal(isCacheControlSane("public, max-age=60", 60).ok, true);
    });

    it("escapes backticks and control characters in Markdown report table cells", () => {
      const md = formatMarkdownReport({
        baseUrl: "https://fb.netdev.be",
        auditedAt: "2027-01-01T00:00:00.000Z",
        timeoutMs: 5000,
        passed: false,
        summary: { total: 1, passed: 0, failed: 1 },
        checks: [
          {
            id: "home-no-x-powered-by",
            endpoint: "/",
            description: "Header check",
            passed: false,
            expected: "header absent",
            actual: "leaked: `bad\u0000|value`",
          },
        ],
      });
      assert.ok(md.includes("leaked: \\`bad \\|value\\`"));
      assert.equal(md.includes("\u0000"), false);
    });
  });
});
