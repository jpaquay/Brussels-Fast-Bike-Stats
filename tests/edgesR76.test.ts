import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import vm from "node:vm";
import { EventEmitter } from "node:events";

process.env.SKIP_STANDALONE_START = "1";

const serverModule = await import("../server.ts");
const {
  app,
  getClientIp,
  isTrustedFastlyProxyIp,
  resolveLiveWsUrl,
  resetServerStateForTesting,
} = serverModule;

import {
  normalizeBaseUrl,
  runLiveSiteAudit,
} from "../scripts/audit_live_site.ts";
import {
  downloadFile,
  validateDownloadUrl,
} from "../scripts/downloadCounterPics.js";
import { downloadWebp } from "../scripts/downloadJohndoePics.js";

const BASE_SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=()",
};

function makeAuditResponses(overrides: Record<string, Response> = {}): Record<string, Response> {
  return {
    "/": new Response("<html><body>ok</body></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", ...BASE_SECURITY_HEADERS },
    }),
    "/api/healthz": new Response(JSON.stringify({ status: "ok" }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
    "/nd-analytics.js": new Response("/* ok */", {
      status: 200,
      headers: { "content-type": "application/javascript", "cache-control": "public, max-age=300" },
    }),
    "/sw.js": new Response("/* sw */", {
      status: 200,
      headers: { "content-type": "application/javascript", "cache-control": "no-cache" },
    }),
    "/server.cjs": new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain" },
    }),
    "/server.cjs.map": new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain" },
    }),
    ...overrides,
  };
}

class MockHttpResponse extends EventEmitter {
  constructor(
    public statusCode: number,
    public headers: Record<string, string> = {},
    public bodyChunks: string[] = []
  ) {
    super();
  }
  resumed = false;
  resume() {
    this.resumed = true;
  }
  pipe(dest: any) {
    process.nextTick(() => {
      for (const chunk of this.bodyChunks) {
        dest.write(chunk);
      }
      dest.end();
    });
    return dest;
  }
}

class MockHttpRequest extends EventEmitter {
  constructor(private res: MockHttpResponse, private err?: Error) {
    super();
    process.nextTick(() => {
      if (this.err) {
        this.emit("error", this.err);
      } else {
        this.emit("response", this.res);
      }
    });
  }
}

function createMockFs(opts: { failWrite?: Error } = {}) {
  const unlinked: string[] = [];
  let closed = 0;
  const fsImpl = {
    createWriteStream: (_destPath: string) => {
      const emitter = new EventEmitter() as any;
      emitter.write = () => {
        if (opts.failWrite) {
          process.nextTick(() => emitter.emit("error", opts.failWrite));
          return false;
        }
        return true;
      };
      emitter.end = (cb?: () => void) => {
        if (typeof cb === "function") cb();
        if (!opts.failWrite) {
          emitter.emit("finish");
        }
      };
      emitter.close = (cb?: () => void) => {
        closed++;
        if (typeof cb === "function") cb();
      };
      return emitter;
    },
    unlink: (destPath: string, cb?: () => void) => {
      unlinked.push(destPath);
      if (typeof cb === "function") cb();
    },
  };
  return { fsImpl, unlinked, getClosed: () => closed };
}

function createSwHarness() {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const swCode = fs.readFileSync(swPath, "utf8");
  const listeners = new Map<string, Array<(event: any) => void>>();
  let fetchCalls = 0;

  const sandbox: Record<string, any> = {
    URL,
    Headers,
    Response,
    Promise,
    Date,
    Number,
    Set,
    Array,
    JSON,
    String,
    Boolean,
    decodeURIComponent,
    console,
    self: {
      location: { origin: "https://fb.netdev.be" },
      addEventListener: (type: string, handler: (event: any) => void) => {
        const list = listeners.get(type) || [];
        list.push(handler);
        listeners.set(type, list);
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      open: async () => ({
        match: async () => undefined,
        put: async () => {},
        delete: async () => true,
        keys: async () => [],
        addAll: async () => {},
      }),
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => {
      fetchCalls++;
      return new Response("ok", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    },
  };

  vm.runInNewContext(swCode, sandbox, { filename: "public/sw.js" });

  function dispatchFetch(url: string, init: { method?: string; mode?: string; cache?: string; headers?: Record<string, string> } = {}) {
    const fetchHandler = listeners.get("fetch")?.[0];
    assert.ok(fetchHandler, "fetch listener must be registered");
    let intercepted = false;
    let responsePromise: Promise<Response> | null = null;
    const hdrs = new Headers(init.headers || {});
    fetchHandler({
      request: {
        url,
        method: init.method || "GET",
        mode: init.mode || "cors",
        cache: init.cache || "default",
        headers: hdrs,
      },
      respondWith: (p: Promise<Response>) => {
        intercepted = true;
        responsePromise = p;
      },
      waitUntil: () => {},
    });
    return { intercepted, responsePromise };
  }

  return { dispatchFetch, getFetchCalls: () => fetchCalls };
}

describe("[BFBS-HARDEN-R76] Deep Audit: server.ts, public/sw.js & scripts/", () => {
  let server: http.Server | null = null;
  let baseUrl = "";
  const originalFetch = globalThis.fetch;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalLiveWsUrl = process.env.LIVE_WS_URL;

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = originalFetch;
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalLiveWsUrl === undefined) {
      delete process.env.LIVE_WS_URL;
    } else {
      process.env.LIVE_WS_URL = originalLiveWsUrl;
    }
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  async function ensureServer(): Promise<string> {
    if (!server) {
      server = http.createServer(app);
      await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      assert.ok(addr && typeof addr !== "string");
      baseUrl = `http://127.0.0.1:${addr.port}`;
    }
    return baseUrl;
  }

  describe("1. server.ts IP normalization, Fastly CIDR strictness, WS URL & cache headers", () => {
    it("rejects leading-zero IPv4 octets in isTrustedFastlyProxyIp", () => {
      assert.equal(isTrustedFastlyProxyIp("151.101.2.132"), true);
      assert.equal(isTrustedFastlyProxyIp("151.101.002.132"), false);
      assert.equal(isTrustedFastlyProxyIp("151.101.02.132"), false);
      assert.equal(isTrustedFastlyProxyIp("0151.101.2.132"), false);
    });

    it("ignores array X-Forwarded-For headers and normalizes IPv6 case / IPv4-mapped IPv4", () => {
      const fakeReqArray = {
        headers: { "x-forwarded-for": ["203.0.113.42", "151.101.2.132"] },
        socket: { remoteAddress: "::ffff:198.51.100.7" },
      } as any;
      assert.equal(getClientIp(fakeReqArray), "198.51.100.7");

      const fakeReqMapped = {
        headers: { "x-forwarded-for": "::ffff:203.0.113.42, 151.101.2.132" },
        socket: { remoteAddress: "127.0.0.1" },
      } as any;
      assert.equal(getClientIp(fakeReqMapped), "203.0.113.42");

      const fakeReqUpperV6 = {
        headers: { "x-forwarded-for": "2001:DB8::ABCD, 151.101.2.132" },
        socket: { remoteAddress: "127.0.0.1" },
      } as any;
      assert.equal(getClientIp(fakeReqUpperV6), "2001:db8::abcd");
    });

    it("rejects embedded credentials in resolveLiveWsUrl", () => {
      process.env.LIVE_WS_URL = "wss://user:secret@example.com/live";
      assert.equal(resolveLiveWsUrl(), null);

      process.env.LIVE_WS_URL = "wss://example.com/live";
      assert.equal(resolveLiveWsUrl(), "wss://example.com/live");
    });

    it("sets Cache-Control: no-store on GET /api/admin/backfill 405 and bot UA 403", async () => {
      const url = await ensureServer();
      const adminRes = await originalFetch(`${url}/api/admin/backfill`);
      assert.equal(adminRes.status, 405);
      assert.equal(adminRes.headers.get("allow"), "POST");
      assert.equal(adminRes.headers.get("cache-control"), "no-store");

      const botRes = await originalFetch(`${url}/api/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "curl/8.0.1",
        },
        body: JSON.stringify({ messages: [{ role: "user", text: "hello" }] }),
      });
      assert.equal(botRes.status, 403);
      assert.equal(botRes.headers.get("cache-control"), "no-store");
    });

    it("sets Retry-After and Cache-Control: no-store on burst 429 rate-limit responses", async () => {
      const url = await ensureServer();
      let lastRes: Response | null = null;
      for (let i = 0; i < 7; i++) {
        lastRes = await originalFetch(`${url}/api/chat`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "Mozilla/5.0 TestBrowser/1.0",
          },
          body: JSON.stringify({}),
        });
      }
      assert.ok(lastRes);
      assert.equal(lastRes.status, 429);
      assert.equal(lastRes.headers.get("cache-control"), "no-store");
      const retryAfter = Number(lastRes.headers.get("retry-after"));
      assert.ok(Number.isFinite(retryAfter) && retryAfter >= 1);
    });

    it("does not emit CORS allow-origin for credentialed dev Origin headers", async () => {
      delete process.env.NODE_ENV;
      const url = await ensureServer();
      const res = await originalFetch(`${url}/api/healthz`, {
        headers: {
          origin: "http://demo:secret@localhost:3000",
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
    });

    it("rejects upstream HTTP 200 text/html responses on /bike/api/counts?outputFormat=csv with 502 no-store", async () => {
      const url = await ensureServer();
      globalThis.fetch = async (input: any, init?: any) => {
        const target = typeof input === "string" ? input : input?.toString?.() || "";
        if (target.startsWith("https://data.mobility.brussels/")) {
          return new Response("<html><body>upstream error</body></html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return originalFetch(input, init);
      };

      const res = await originalFetch(`${url}/bike/api/counts?request=live&outputFormat=csv`);
      assert.equal(res.status, 502);
      assert.equal(res.headers.get("cache-control"), "no-store");
    });

    it("sets Cache-Control: no-store on /api/bike-data 502 upstream errors", async () => {
      const url = await ensureServer();
      globalThis.fetch = async (input: any, init?: any) => {
        const target = typeof input === "string" ? input : input?.toString?.() || "";
        if (target.startsWith("https://data.mobility.brussels/")) {
          return new Response("bad gateway", { status: 502 });
        }
        return originalFetch(input, init);
      };

      const res = await originalFetch(`${url}/api/bike-data`);
      assert.equal(res.status, 502);
      assert.equal(res.headers.get("cache-control"), "no-store");
    });

    it("hardens unhashed static headers, WS disconnect guard, and maps grounding URL credentials in server.ts", () => {
      const src = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");
      assert.ok(src.includes('base === "pcm-capture-worklet.js"'));
      assert.ok(src.includes('base === "boot.css"'));
      assert.ok(src.includes('base === "robots.txt"'));
      assert.ok(src.includes("if (cleanedUp) return;"));
      assert.ok(src.includes("!parsed.username && !parsed.password"));
    });
  });

  describe("2. public/sw.js trailing-slash bypass, control-char fail-closed & admin-token bypass", () => {
    it("bypasses /nd-analytics.js/, /sw.js/, control-char encoded paths, and X-Admin-Token requests", () => {
      const sw = createSwHarness();
      const bypassCases: Array<{ url: string; headers?: Record<string, string> }> = [
        { url: "https://fb.netdev.be/nd-analytics.js/" },
        { url: "https://fb.netdev.be/sw.js/" },
        { url: "https://fb.netdev.be/assets/app%00.js" },
        { url: "https://fb.netdev.be/api/stats%0a" },
        { url: "https://fb.netdev.be/api/bike-data", headers: { "x-admin-token": "dummy-token" } },
      ];

      for (const tc of bypassCases) {
        const res = sw.dispatchFetch(tc.url, { headers: tc.headers });
        assert.equal(res.intercepted, false, `Expected SW bypass for ${tc.url}`);
      }
      assert.equal(sw.getFetchCalls(), 0);
    });
  });

  describe("3. scripts/downloadCounterPics.js SSRF, redirect depth, relative Location & error hygiene", () => {
    it("validateDownloadUrl accepts public HTTPS URLs and blocks unsafe schemes, credentials, and private/loopback hosts", () => {
      assert.equal(
        validateDownloadUrl("https://images.unsplash.com/photo-1.jpg"),
        "https://images.unsplash.com/photo-1.jpg"
      );
      assert.equal(
        validateDownloadUrl("/photo-2.jpg", "https://images.unsplash.com/dir/photo-1.jpg"),
        "https://images.unsplash.com/photo-2.jpg"
      );

      const rfc1918 = ["192", "168", "1", "10"].join(".");
      const badUrls = [
        "http://images.unsplash.com/photo-1.jpg",
        "file:///etc/passwd",
        "https://user:pass@images.unsplash.com/photo-1.jpg",
        "https://localhost/photo.jpg",
        "https://127.0.0.1/photo.jpg",
        "https://10.0.0.1/photo.jpg",
        "https://169.254.169.254/latest/meta-data/",
        `https://${rfc1918}/photo.jpg`,
        "https://[::1]/photo.jpg",
        "https://[::ffff:127.0.0.1]/photo.jpg",
        "https://images.unsplash.com/photo\n.jpg",
      ];
      for (const bad of badUrls) {
        assert.throws(() => validateDownloadUrl(bad), `Expected rejection for ${bad}`);
      }
    });

    it("follows 307 relative Location redirects and unlinks/resumes previous response", async () => {
      const seenUrls: string[] = [];
      let firstRes: MockHttpResponse | null = null;
      const mockHttps = {
        get: (url: string, cb: any) => {
          seenUrls.push(url);
          if (seenUrls.length === 1) {
            firstRes = new MockHttpResponse(307, { location: "/next/pic.jpg" });
            cb(firstRes);
            return new MockHttpRequest(firstRes);
          }
          const okRes = new MockHttpResponse(200);
          cb(okRes);
          return new MockHttpRequest(okRes);
        },
      };
      const mockFs = createMockFs();
      await downloadFile("https://example.com/start/pic.jpg", "/tmp/r76-rel.jpg", mockHttps as any, mockFs.fsImpl as any);
      assert.deepEqual(seenUrls, [
        "https://example.com/start/pic.jpg",
        "https://example.com/next/pic.jpg",
      ]);
      assert.equal(firstRes?.resumed, true);
      assert.equal(mockFs.unlinked.length, 1);
    });

    it("rejects redirect downgrade to http, missing Location, and redirect loops > 5 hops", async () => {
      const mockFs1 = createMockFs();
      await assert.rejects(
        downloadFile(
          "https://example.com/a.jpg",
          "/tmp/r76-downgrade.jpg",
          {
            get: (_u: string, cb: any) => {
              const res = new MockHttpResponse(302, { location: "http://example.com/a.jpg" });
              cb(res);
              return new MockHttpRequest(res);
            },
          } as any,
          mockFs1.fsImpl as any
        ),
        /non-HTTPS/i
      );

      const mockFs2 = createMockFs();
      await assert.rejects(
        downloadFile(
          "https://example.com/a.jpg",
          "/tmp/r76-missing-loc.jpg",
          {
            get: (_u: string, cb: any) => {
              const res = new MockHttpResponse(302, {});
              cb(res);
              return new MockHttpRequest(res);
            },
          } as any,
          mockFs2.fsImpl as any
        ),
        /missing Location/i
      );

      const mockFs3 = createMockFs();
      let hops = 0;
      await assert.rejects(
        downloadFile(
          "https://example.com/loop-0.jpg",
          "/tmp/r76-loop.jpg",
          {
            get: (_u: string, cb: any) => {
              hops++;
              const res = new MockHttpResponse(302, { location: `https://example.com/loop-${hops}.jpg` });
              cb(res);
              return new MockHttpRequest(res);
            },
          } as any,
          mockFs3.fsImpl as any
        ),
        /maximum redirect depth/i
      );
      assert.ok(hops <= 6);
    });
  });

  describe("4. scripts/downloadJohndoePics.js counterId allowlist & redirect Location fix", () => {
    it("rejects invalid or traversal counterId values", async () => {
      const mockFs = createMockFs();
      const mockHttps = { get: () => assert.fail("network must not be called") };
      await assert.rejects(
        downloadWebp("../evil", mockHttps as any, mockFs.fsImpl as any, "/tmp"),
        /Invalid counterId/i
      );
      await assert.rejects(
        downloadWebp("UNKNOWN99", mockHttps as any, mockFs.fsImpl as any, "/tmp"),
        /Invalid counterId/i
      );
    });

    it("follows Location header on 302 redirect instead of re-fetching original URL", async () => {
      const seenUrls: string[] = [];
      const mockHttps = {
        get: (url: string, _opts: any, cb: any) => {
          seenUrls.push(url);
          if (seenUrls.length === 1) {
            const res = new MockHttpResponse(302, { location: "https://cdn.example.com/assets/CB1101.webp" });
            cb(res);
            return new MockHttpRequest(res);
          }
          const okRes = new MockHttpResponse(200);
          cb(okRes);
          return new MockHttpRequest(okRes);
        },
      };
      const mockFs = createMockFs();
      await downloadWebp("CB1101", mockHttps as any, mockFs.fsImpl as any, "/tmp");
      assert.deepEqual(seenUrls, [
        "https://johndoe.be/lab/bbc/images/CB1101.webp",
        "https://cdn.example.com/assets/CB1101.webp",
      ]);
    });

    it("rejects HTTP redirect downgrade and missing Location header", async () => {
      const mockFs = createMockFs();
      await assert.rejects(
        downloadWebp(
          "CB1101",
          {
            get: (_u: string, _o: any, cb: any) => {
              const res = new MockHttpResponse(301, { location: "http://johndoe.be/lab/bbc/images/CB1101.webp" });
              cb(res);
              return new MockHttpRequest(res);
            },
          } as any,
          mockFs.fsImpl as any,
          "/tmp"
        ),
        /non-HTTPS/i
      );
    });
  });

  describe("5. scripts/audit_live_site.ts control-char URL guard & redirect port check", () => {
    it("normalizeBaseUrl rejects control characters and backslashes", () => {
      assert.throws(() => normalizeBaseUrl("https://fb.netdev.be\n"), /Invalid characters/i);
      assert.throws(() => normalizeBaseUrl("https://fb.netdev.be\\evil"), /Invalid characters/i);
    });

    it("rejects http -> https redirect to non-standard port while allowing default port 443", async () => {
      const badPortReport = await runLiveSiteAudit({
        baseUrl: "http://fb.netdev.be",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          const map = makeAuditResponses();
          const res = map[pathname].clone();
          if (pathname === "/sw.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "https://fb.netdev.be:8443/sw.js" });
          }
          return res;
        },
      });
      const swFail = badPortReport.checks.find((c) => c.endpoint === "/sw.js");
      assert.ok(swFail);
      assert.equal(swFail.passed, false);
      assert.match(swFail.actual, /Cross-origin redirect rejected/i);

      const okPortReport = await runLiveSiteAudit({
        baseUrl: "http://fb.netdev.be",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          const map = makeAuditResponses();
          const res = map[pathname].clone();
          if (pathname === "/sw.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "https://fb.netdev.be:443/sw.js" });
          }
          return res;
        },
      });
      const swOk = okPortReport.checks.find((c) => c.id === "sw-status");
      assert.ok(swOk);
      assert.equal(swOk.passed, true);
    });

    it("fails closed on redirected response with unparseable response URL", async () => {
      const report = await runLiveSiteAudit({
        baseUrl: "https://fb.netdev.be",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          const map = makeAuditResponses();
          const res = map[pathname].clone();
          if (pathname === "/sw.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "not a valid url:::" });
          }
          return res;
        },
      });
      const swFail = report.checks.find((c) => c.endpoint === "/sw.js");
      assert.ok(swFail);
      assert.equal(swFail.passed, false);
      assert.match(swFail.actual, /Unparseable redirect URL/i);
    });
  });

  describe("6. scripts/addMockCounterTotems.py static safety hardening", () => {
    it("validates output name, ensures directory exists, checks commonpath, and enforces ffmpeg exit status", () => {
      const pySrc = fs.readFileSync(path.resolve(process.cwd(), "scripts", "addMockCounterTotems.py"), "utf8");
      assert.ok(pySrc.includes("SAFE_OUTPUT_NAME_RE"));
      assert.ok(pySrc.includes("os.makedirs(DEST_DIR, exist_ok=True)"));
      assert.ok(pySrc.includes("os.path.commonpath"));
      assert.ok(pySrc.includes("check=True"));
    });
  });
});
