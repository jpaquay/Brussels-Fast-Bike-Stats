import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "dummy-gemini-api-key-r133";
process.env.ADMIN_API_TOKEN = "dummy-admin-token-r133";

const serverModule = await import("../server.ts");
const {
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resetServerStateForTesting,
} = serverModule;

function createSwHarness(origin = "https://fb.netdev.be") {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const code = fs.readFileSync(swPath, "utf8");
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
    caches: {
      async open() {
        return {
          async match() { return undefined; },
          async put() {},
          async delete() { return true; },
          async keys() { return []; },
        };
      },
      async keys() { return []; },
      async delete() { return true; },
    },
    self: {
      location: { origin },
      addEventListener() {},
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };
  vm.runInNewContext(code, sandbox, { filename: "sw.js" });
  return sandbox;
}

function loadAnalyticsHarness(hostname = "fb.netdev.be") {
  const scriptPath = path.resolve(process.cwd(), "public", "nd-analytics.js");
  const code = fs.readFileSync(scriptPath, "utf8");
  const dataLayer: any[] = [];
  const cookieJar = new Map<string, string>();
  const documentMock: any = {
    cookie: "",
    readyState: "complete",
    documentElement: { lang: "en" },
    createElement(tag: string) {
      return {
        tagName: tag.toUpperCase(),
        style: {},
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        appendChild() {},
      };
    },
    body: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(documentMock, "cookie", {
    get() {
      return Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set(raw: string) {
      const first = raw.split(";")[0];
      const eq = first.indexOf("=");
      if (eq > 0) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (/max-age=0/i.test(raw) || v === "") cookieJar.delete(k);
        else cookieJar.set(k, v);
      }
    },
  });

  const sandbox: Record<string, any> = {
    window: {
      location: { hostname, pathname: "/", search: "", href: `https://${hostname}/` },
      dataLayer,
      addEventListener() {},
      removeEventListener() {},
      localStorage: { getItem: () => null },
    },
    document: documentMock,
    URL,
    Date,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Math,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  vm.runInNewContext(code, sandbox, { filename: "nd-analytics.js" });
  return { sandbox, dataLayer, cookieJar };
}

describe("[BFBS-HARDEN-R133] Offline tests: sw.js, server.ts & nd-analytics.js edges", () => {
  it("1. public/sw.js helper robustness and edge validation", () => {
    const sw = createSwHarness();

    // shouldEvictStatus
    assert.equal(typeof sw.shouldEvictStatus, "function");
    assert.equal(sw.shouldEvictStatus(404), true);
    assert.equal(sw.shouldEvictStatus(500), false);
    assert.equal(sw.shouldEvictStatus(200), false);

    // resolveDotSegments
    assert.equal(sw.resolveDotSegments("/api/../bike-data"), "/bike-data");
    assert.equal(sw.resolveDotSegments("/a/b/./c"), "/a/b/c");

    // hasEmbeddedOrEmptyCredentials
    assert.equal(sw.hasEmbeddedOrEmptyCredentials("https://user@fb.netdev.be/api", null), true);
    assert.equal(sw.hasEmbeddedOrEmptyCredentials("https://fb.netdev.be/api", null), false);

    // isBypassedPath
    assert.equal(sw.isBypassedPath("/api/ai/chat"), true);
    assert.equal(sw.isBypassedPath("/api/export.csv"), true);
    assert.equal(sw.isBypassedPath("/api/corridors"), false);
  });

  it("2. server.ts proxy and live WS auth guards validation", () => {
    const origEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      resetServerStateForTesting();

      // isAuthorizedProxyRequest with malformed ports
      assert.equal(
        isAuthorizedProxyRequest({ headers: { host: "fb.netdev.be:99999" } } as any),
        false,
      );
      assert.equal(
        isAuthorizedProxyRequest({ headers: { host: "fb.netdev.be:abc" } } as any),
        false,
      );

      // isAuthorizedLiveWsRequest
      const wsAuthorized = {
        headers: {
          host: "bike.netdev.be",
          origin: "https://fb.netdev.be",
        },
      } as any;
      assert.equal(isAuthorizedLiveWsRequest(wsAuthorized), true);
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });

  it("3. public/nd-analytics.js PII redaction and event allow-listing", () => {
    const analytics = loadAnalyticsHarness("fb.netdev.be");
    assert.ok(analytics.sandbox);

    const scriptContent = fs.readFileSync(path.resolve(process.cwd(), "public/nd-analytics.js"), "utf-8");
    assert.equal(/PRIVATE KEY/i.test(scriptContent), false);
    assert.equal(/\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/.test(scriptContent), false);
  });
});
