import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

process.env.SKIP_STANDALONE_START = "1";

import {
  parseCliArgs,
  runLiveSiteAudit,
  DEFAULT_TIMEOUT_MS,
} from "../scripts/audit_live_site.ts";
import {
  validateDownloadUrl as validateCounterUrl,
  downloadFile,
} from "../scripts/downloadCounterPics.js";
import {
  validateDownloadUrl as validateJohndoeUrl,
  downloadWebp,
} from "../scripts/downloadJohndoePics.js";

class MockHttpResponse extends EventEmitter {
  resumed = false;
  statusCode: number;
  headers: Record<string, string>;
  constructor(statusCode: number, headers: Record<string, string> = {}) {
    super();
    this.statusCode = statusCode;
    this.headers = headers;
  }
  resume() {
    this.resumed = true;
  }
  pipe(dest: any) {
    process.nextTick(() => dest.end());
    return dest;
  }
}

class MockHttpRequest extends EventEmitter {
  destroyed = false;
  destroy() {
    this.destroyed = true;
  }
}

function createMockFs() {
  const unlinked: string[] = [];
  const fsImpl = {
    createWriteStream: () => {
      const stream = new EventEmitter() as any;
      stream.write = () => true;
      stream.end = (cb?: () => void) => {
        if (typeof cb === "function") cb();
        stream.emit("finish");
      };
      stream.close = (cb?: () => void) => {
        if (typeof cb === "function") cb();
      };
      return stream;
    },
    unlink: (target: string, cb: () => void) => {
      unlinked.push(target);
      cb();
    },
  };
  return { fsImpl, unlinked };
}

function createSwHarness(options?: {
  origin?: string;
  fetchImpl?: (req: any) => Promise<Response>;
  initialCaches?: Record<string, Record<string, Response>>;
}) {
  const origin = options?.origin ?? "https://example.invalid";
  const listeners = new Map<string, (event: any) => void>();
  const stores = new Map<string, Map<string, Response>>();
  let fetchCalls = 0;

  if (options?.initialCaches) {
    for (const [cacheName, entries] of Object.entries(options.initialCaches)) {
      const map = new Map<string, Response>();
      for (const [k, v] of Object.entries(entries)) {
        map.set(k, v);
      }
      stores.set(cacheName, map);
    }
  }

  const getCacheStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map<string, Response>();
      stores.set(name, map);
    }
    return map;
  };

  const makeCache = (name: string) => {
    const map = getCacheStore(name);
    const keyOf = (req: any) => (typeof req === "string" ? req : req.url);
    return {
      match: async (req: any) => {
        const hit = map.get(keyOf(req));
        return hit ? hit.clone() : undefined;
      },
      put: async (req: any, res: Response) => {
        map.set(keyOf(req), res);
      },
      delete: async (req: any) => map.delete(keyOf(req)),
      keys: async () => Array.from(map.keys()).map((u) => ({ url: u })),
      addAll: async () => {},
    };
  };

  const sandbox: any = {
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
    Math,
    Promise,
    JSON,
    console,
    setTimeout,
    clearTimeout,
    caches: {
      open: async (name: string) => makeCache(name),
      keys: async () => Array.from(stores.keys()),
      delete: async (name: string) => stores.delete(name),
    },
    fetch: async (req: any) => {
      fetchCalls++;
      if (options?.fetchImpl) {
        return options.fetchImpl(req);
      }
      const res = new Response("ok", { status: 200 });
      Object.defineProperty(res, "type", { value: "basic" });
      return res;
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

  const swCode = fs.readFileSync(path.resolve(process.cwd(), "public", "sw.js"), "utf8");
  vm.createContext(sandbox);
  vm.runInContext(swCode, sandbox);

  const dispatchFetch = async (
    url: string,
    init?: { mode?: string; cache?: string; headers?: Record<string, string> }
  ) => {
    const handler = listeners.get("fetch");
    assert.ok(handler, "fetch listener must be registered");
    let responded: Promise<Response> | null = null;
    const waitUntilPromises: Promise<unknown>[] = [];
    const req = {
      method: "GET",
      url,
      mode: init?.mode ?? "cors",
      cache: init?.cache ?? "default",
      headers: new Headers(init?.headers),
    };
    const event = {
      request: req,
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => {
        waitUntilPromises.push(p);
      },
    };
    handler(event);
    const response = responded ? await responded : null;
    if (waitUntilPromises.length > 0) {
      await Promise.all(waitUntilPromises);
    }
    return { intercepted: responded !== null, response };
  };

  return {
    stores,
    dispatchFetch,
    getFetchCalls: () => fetchCalls,
  };
}

function makeHealthyAuditResponses(): Record<string, Response> {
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
    "/nd-analytics.js": new Response("/* ok */", {
      status: 200,
      headers: { "cache-control": "public, max-age=300" },
    }),
    "/sw.js": new Response("/* ok */", {
      status: 200,
      headers: { "cache-control": "no-cache" },
    }),
    "/server.cjs": new Response("Not Found", { status: 404 }),
    "/server.cjs.map": new Response("Not Found", { status: 404 }),
  };
}

describe("[BFBS-HARDEN-R81] Offline audit edges: public/sw.js & scripts/*", () => {
  describe("1. public/sw.js — eviction on 401/403/404/410, root shell invalidation, /API/ case & cache modes", () => {
    it("evicts stale cached API entries when network returns 401, 403, 404, or 410", async () => {
      for (const status of [401, 403, 404, 410]) {
        const url = `https://example.invalid/api/item-${status}`;
        const stale = new Response(JSON.stringify({ stale: true }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "x-sw-cached-at": String(Date.now()),
          },
        });
        const sw = createSwHarness({
          initialCaches: { "fb-bxl-api-v4": { [url]: stale } },
          fetchImpl: async () => new Response("nope", { status }),
        });

        const { intercepted, response } = await sw.dispatchFetch(url);
        assert.equal(intercepted, true);
        assert.equal(response?.status, status);
        assert.equal(sw.stores.get("fb-bxl-api-v4")?.has(url), false, `expected eviction for HTTP ${status}`);
      }
    });

    it("evicts stale cached static asset when SWR background revalidation returns 404", async () => {
      const url = "https://example.invalid/images/old.webp";
      const stale = new Response("old-bytes", {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      });
      const sw = createSwHarness({
        initialCaches: { "fb-bxl-static-v4": { [url]: stale } },
        fetchImpl: async () => new Response("missing", { status: 404 }),
      });

      const { intercepted, response } = await sw.dispatchFetch(url);
      assert.equal(intercepted, true);
      assert.equal(response?.status, 200);
      assert.equal(sw.stores.get("fb-bxl-static-v4")?.has(url), false);
    });

    it("evicts cached root shell when GET / navigate returns no-store or 404, without wiping on non-root /map", async () => {
      const rootUrl = "https://example.invalid/";
      const shell = new Response("<!doctype html><html>old</html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });

      const swRoot = createSwHarness({
        initialCaches: { "fb-bxl-static-v4": { [rootUrl]: shell.clone(), "/": shell.clone() } },
        fetchImpl: async () =>
          new Response("<!doctype html><html>private</html>", {
            status: 200,
            headers: {
              "Content-Type": "text/html",
              "Cache-Control": "no-store",
            },
          }),
      });
      const rootRes = await swRoot.dispatchFetch(rootUrl, { mode: "navigate" });
      assert.equal(rootRes.response?.status, 200);
      assert.equal(swRoot.stores.get("fb-bxl-static-v4")?.has(rootUrl), false);
      assert.equal(swRoot.stores.get("fb-bxl-static-v4")?.has("/"), false);

      const swSub = createSwHarness({
        initialCaches: { "fb-bxl-static-v4": { [rootUrl]: shell.clone() } },
        fetchImpl: async () => new Response("not found", { status: 404 }),
      });
      const subRes = await swSub.dispatchFetch("https://example.invalid/map", { mode: "navigate" });
      assert.equal(subRes.response?.status, 404);
      assert.equal(swSub.stores.get("fb-bxl-static-v4")?.has(rootUrl), true);
    });

    it("routes uppercase /API/* paths to networkFirstApi instead of caching them as SPA shell", async () => {
      const sw = createSwHarness({
        fetchImpl: async () => {
          const res = new Response("<!doctype html><html>x</html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
          Object.defineProperty(res, "type", { value: "basic" });
          return res;
        },
      });
      const res = await sw.dispatchFetch("https://example.invalid/API/sample", { mode: "navigate" });
      assert.equal(res.intercepted, true);
      assert.equal(sw.stores.get("fb-bxl-static-v4")?.size ?? 0, 0);
      assert.equal(sw.stores.get("fb-bxl-api-v4")?.size ?? 0, 0);
    });

    it("bypasses cache on reload and cross-origin only-if-cached requests", async () => {
      const sw = createSwHarness();
      const reloadRes = await sw.dispatchFetch("https://example.invalid/assets/bundle.js", { cache: "reload" });
      assert.equal(reloadRes.intercepted, false);

      const onlyIfCached = await sw.dispatchFetch("https://example.invalid/assets/bundle.js", {
        cache: "only-if-cached",
        mode: "cors",
      });
      assert.equal(onlyIfCached.intercepted, false);
      assert.equal(sw.getFetchCalls(), 0);
    });
  });

  describe("2. scripts/audit_live_site.ts — strict CLI args, missing redirect URL, protocol & HSTS edges", () => {
    it("rejects non-decimal --timeout-ms formats and flag-like/blank --base-url or --timeout-ms values", () => {
      assert.throws(() => parseCliArgs(["--timeout-ms", "0x1000"]), /Invalid --timeout-ms/);
      assert.throws(() => parseCliArgs(["--timeout-ms=0o1000"]), /Invalid --timeout-ms/);
      assert.throws(() => parseCliArgs(["--timeout-ms=1e4"]), /Invalid --timeout-ms/);
      assert.throws(() => parseCliArgs(["--timeout-ms", "-h"]), /Missing value for --timeout-ms/);
      assert.throws(() => parseCliArgs(["--base-url", "   "]), /Missing value for --base-url/);
      assert.throws(() => parseCliArgs(["--base-url", "--json"]), /Missing value for --base-url/);

      const ok = parseCliArgs(["--timeout-ms=2500"]);
      assert.equal(ok.timeoutMs, 2500);
      assert.equal(parseCliArgs([]).timeoutMs, DEFAULT_TIMEOUT_MS);
    });

    it("fails closed when redirected response has empty final URL or non-HTTP(S) protocol", async () => {
      const emptyUrlReport = await runLiveSiteAudit({
        baseUrl: "https://example.com",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          const res = makeHealthyAuditResponses()[pathname].clone();
          if (pathname === "/sw.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "" });
          }
          return res;
        },
      });
      const swEmpty = emptyUrlReport.checks.find((c) => c.id === "sw-fetch");
      assert.ok(swEmpty);
      assert.equal(swEmpty.passed, false);
      assert.match(swEmpty.actual, /missing final URL/i);

      const fileProtoReport = await runLiveSiteAudit({
        baseUrl: "http://example.com",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          const res = makeHealthyAuditResponses()[pathname].clone();
          if (pathname === "/nd-analytics.js") {
            Object.defineProperty(res, "redirected", { value: true });
            Object.defineProperty(res, "url", { value: "file:///etc/hosts" });
          }
          return res;
        },
      });
      const ndFail = fileProtoReport.checks.find((c) => c.id === "nd-analytics-fetch");
      assert.ok(ndFail);
      assert.equal(ndFail.passed, false);
      assert.match(ndFail.actual, /Unsupported redirect protocol/i);
    });

    it("rejects HSTS headers with an extra malformed max-age directive", async () => {
      const report = await runLiveSiteAudit({
        baseUrl: "https://example.com",
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          if (pathname === "/") {
            return new Response("<!doctype html><html></html>", {
              status: 200,
              headers: {
                "content-type": "text/html",
                "strict-transport-security": "max-age=31536000; max-age=invalid",
                "x-content-type-options": "nosniff",
                "x-frame-options": "DENY",
                "content-security-policy": "default-src 'self'",
                "referrer-policy": "strict-origin-when-cross-origin",
                "permissions-policy": "camera=()",
              },
            });
          }
          return makeHealthyAuditResponses()[pathname].clone();
        },
      });
      const hsts = report.checks.find((c) => c.id === "home-hsts");
      assert.ok(hsts);
      assert.equal(hsts.passed, false);
    });
  });

  describe("3. scripts/downloadCounterPics.js & downloadJohndoePics.js — SSRF bypasses, IPv6 & aborted streams", () => {
    it("blocks trailing-dot localhost, metadata hosts, NAT64/link-local/multicast/discard/IPv4-compat IPv6, and allows fc*/fd* domains", () => {
      const blocked = [
        "https://localhost./img.jpg",
        "https://sub.localhost./img.jpg",
        "https://box.local./img.jpg",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://metadata.google.internal./x",
        "https://metadata.goog/x",
        "https://svc.cluster.internal/img.jpg",
        "https://[64:ff9b::127.0.0.1]/img.jpg",
        "https://[::127.0.0.1]/img.jpg",
        "https://[febf::1]/img.jpg",
        "https://[ff02::1]/img.jpg",
        "https://[100::1]/img.jpg",
        "https://[fd00::1]/img.jpg",
        `https://${["198", "18", "0", "1"].join(".")}/img.jpg`,
        `https://${["224", "0", "0", "1"].join(".")}/img.jpg`,
      ];

      for (const bad of blocked) {
        assert.throws(() => validateCounterUrl(bad), `downloadCounterPics must block ${bad}`);
        assert.throws(() => validateJohndoeUrl(bad), `downloadJohndoePics must block ${bad}`);
      }

      const allowed = [
        "https://fcdn.example.com/photo.jpg",
        "https://fd-assets.example.org/photo.webp",
      ];
      for (const ok of allowed) {
        assert.equal(validateCounterUrl(ok), ok);
        assert.equal(validateJohndoeUrl(ok), ok);
      }
    });

    it("destroys request on redirect/error and rejects+unlinks on aborted response stream", async () => {
      const reqs: MockHttpRequest[] = [];
      const mockFs1 = createMockFs();
      await downloadFile(
        "https://example.com/a.jpg",
        "/tmp/r81-redirect.jpg",
        {
          get: (_url: string, cb: any) => {
            const req = new MockHttpRequest();
            reqs.push(req);
            const res =
              reqs.length === 1
                ? new MockHttpResponse(302, { location: "https://example.com/b.jpg" })
                : new MockHttpResponse(200);
            cb(res);
            return req;
          },
        } as any,
        mockFs1.fsImpl as any
      );
      assert.equal(reqs.length, 2);
      assert.equal(reqs[0].destroyed, true);

      const mockFs2 = createMockFs();
      let abortedReq: MockHttpRequest | null = null;
      await assert.rejects(
        downloadWebp(
          "CB1101",
          {
            get: (_url: string, _opts: any, cb: any) => {
              abortedReq = new MockHttpRequest();
              const res = new MockHttpResponse(200);
              res.pipe = () => {
                process.nextTick(() => res.emit("aborted"));
                return null as any;
              };
              cb(res);
              return abortedReq;
            },
          } as any,
          mockFs2.fsImpl as any,
          "/tmp"
        ),
        /aborted before completion/i
      );
      assert.equal(abortedReq?.destroyed, true);
      assert.equal(mockFs2.unlinked.length, 1);
    });

    it("guards direct-execution check against undefined process.argv[1]", () => {
      for (const rel of ["scripts/downloadCounterPics.js", "scripts/downloadJohndoePics.js"]) {
        const src = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
        assert.ok(
          src.includes("typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href"),
          `Expected safe direct-execution guard in ${rel}`
        );
      }
    });
  });

  describe("4. scripts/addMockCounterTotems.py — strict regex anchor & realpath traversal guard", () => {
    it("uses \\A...\\Z regex anchor (rejects trailing newline) and os.path.realpath before commonpath", () => {
      const pySrc = fs.readFileSync(
        path.resolve(process.cwd(), "scripts", "addMockCounterTotems.py"),
        "utf8"
      );
      assert.ok(pySrc.includes('r"\\A[A-Za-z0-9_-]+\\Z"'));
      assert.ok(pySrc.includes("os.path.realpath(DEST_DIR)"));
      assert.ok(pySrc.includes("os.path.commonpath"));
    });
  });
});
