import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  runLiveSiteAudit,
  parseCliArgs,
  isCacheControlSane,
  formatMarkdownReport,
  formatTextReport,
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  type AuditReport,
} from "../scripts/audit_live_site.ts";

interface MockRoute {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  throwError?: Error;
}

const HEALTHY_HOME_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "strict-transport-security": "max-age=31536000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; object-src 'none'; frame-ancestors 'none'",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), geolocation=(self), microphone=(self), payment=(), usb=()",
};

const HEALTHY_HEALTHZ_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const HEALTHY_HEALTHZ_BODY = JSON.stringify({
  status: "ok",
  service: "brussels-fast-bike-stats",
  uptimeSeconds: 120,
});

function createMockFetch(overrides: Record<string, MockRoute> = {}): typeof fetch {
  const routes: Record<string, MockRoute> = {
    "/": {
      status: 200,
      headers: { ...HEALTHY_HOME_HEADERS },
      body: "<!doctype html><html><body>OK</body></html>",
    },
    "/api/healthz": {
      status: 200,
      headers: { ...HEALTHY_HEALTHZ_HEADERS },
      body: HEALTHY_HEALTHZ_BODY,
    },
    "/nd-analytics.js": {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "public, max-age=300, s-maxage=600, stale-while-revalidate=86400",
      },
      body: "/* analytics */",
    },
    "/sw.js": {
      status: 200,
      headers: {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "no-cache, must-revalidate",
      },
      body: "/* sw */",
    },
    ...overrides,
  };

  return (async (input: string | URL | Request, init?: RequestInit) => {
    // Ensure strictly read-only GET requests with a bounded AbortSignal
    assert.equal(init?.method ?? "GET", "GET", "Audit CLI must only issue GET requests");
    assert.ok(init?.signal, "Audit CLI must pass a bounded timeout AbortSignal");

    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(urlStr).pathname;
    const route = routes[pathname];
    if (!route) {
      return new Response("Not Found", { status: 404 });
    }
    if (route.throwError) {
      throw route.throwError;
    }
    return new Response(route.body ?? "", {
      status: route.status ?? 200,
      headers: route.headers ?? {},
    });
  }) as typeof fetch;
}

function getCheck(report: AuditReport, id: string) {
  const found = report.checks.find((c) => c.id === id);
  assert.ok(found, `Expected check "${id}" to exist in report`);
  return found;
}

describe("scripts/audit_live_site.ts — Offline Live Smoke & Security Audit CLI", () => {
  it("passes all checks when all endpoints and security headers are hardened", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be/",
      timeoutMs: 5000,
      fetchImpl: createMockFetch(),
    });

    assert.equal(report.baseUrl, "https://fb.netdev.be");
    assert.equal(report.passed, true);
    assert.equal(report.summary.failed, 0);
    assert.equal(report.summary.passed, report.summary.total);
    assert.ok(report.summary.total >= 16);
  });

  it("flags SPA HTML fallback on /api/healthz as FAIL (content-type text/html + HTML body)", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch({
        "/api/healthz": {
          status: 200,
          headers: {
            "content-type": "text/html; charset=UTF-8",
            "x-powered-by": "Express",
          },
          body: "<!doctype html><html><head><title>Brussels Fast Bike Stats</title></head><body><div id='root'></div></body></html>",
        },
      }),
    });

    assert.equal(report.passed, false);
    const ctCheck = getCheck(report, "healthz-content-type-json");
    assert.equal(ctCheck.passed, false);
    assert.match(ctCheck.actual, /SPA HTML fallback/i);

    const bodyCheck = getCheck(report, "healthz-json-body");
    assert.equal(bodyCheck.passed, false);
    assert.match(bodyCheck.actual, /HTML document/i);

    const poweredByCheck = getCheck(report, "healthz-no-x-powered-by");
    assert.equal(poweredByCheck.passed, false);
    assert.match(poweredByCheck.actual, /Express/);
  });

  it("detects x-powered-by: Express leak on / and /api/healthz", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch({
        "/": {
          status: 200,
          headers: {
            ...HEALTHY_HOME_HEADERS,
            "x-powered-by": "Express",
          },
          body: "<!doctype html><html></html>",
        },
        "/api/healthz": {
          status: 200,
          headers: {
            ...HEALTHY_HEALTHZ_HEADERS,
            "x-powered-by": "Express",
          },
          body: HEALTHY_HEALTHZ_BODY,
        },
      }),
    });

    assert.equal(report.passed, false);
    assert.equal(getCheck(report, "home-no-x-powered-by").passed, false);
    assert.equal(getCheck(report, "healthz-no-x-powered-by").passed, false);
    assert.equal(report.summary.failed, 2);
  });

  it("flags missing or misconfigured security headers on GET /", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch({
        "/": {
          status: 200,
          headers: {
            "content-type": "text/html",
            "x-content-type-options": "invalid",
            "x-frame-options": "SAMEORIGIN",
          },
          body: "<html></html>",
        },
      }),
    });

    assert.equal(report.passed, false);
    assert.equal(getCheck(report, "home-hsts").passed, false);
    assert.equal(getCheck(report, "home-xcto").passed, false);
    assert.equal(getCheck(report, "home-xfo").passed, false);
    assert.equal(getCheck(report, "home-csp").passed, false);
    assert.equal(getCheck(report, "home-referrer-policy").passed, false);
    assert.equal(getCheck(report, "home-permissions-policy").passed, false);
  });

  it("flags immutable or excessively long Cache-Control on /nd-analytics.js and /sw.js", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch({
        "/nd-analytics.js": {
          status: 200,
          headers: {
            "cache-control": "public, max-age=31536000, immutable",
          },
        },
        "/sw.js": {
          status: 200,
          headers: {
            "cache-control": "public, max-age=86400",
          },
        },
      }),
    });

    assert.equal(report.passed, false);
    const analyticsCheck = getCheck(report, "nd-analytics-cache-control");
    assert.equal(analyticsCheck.passed, false);
    assert.match(analyticsCheck.actual, /immutable/i);

    const swCheck = getCheck(report, "sw-cache-control");
    assert.equal(swCheck.passed, false);
    assert.match(swCheck.actual, /exceeds 3600s/i);
  });

  it("handles non-200 HTTP statuses and network/timeout errors cleanly", async () => {
    const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      timeoutMs: 2000,
      fetchImpl: createMockFetch({
        "/api/healthz": {
          status: 502,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ error: "Bad Gateway" }),
        },
        "/sw.js": {
          throwError: timeoutErr,
        },
      }),
    });

    assert.equal(report.passed, false);
    assert.equal(getCheck(report, "healthz-status").passed, false);
    assert.equal(getCheck(report, "healthz-json-body").passed, false);
    const swFetchCheck = getCheck(report, "sw-fetch");
    assert.equal(swFetchCheck.passed, false);
    assert.match(swFetchCheck.actual, /TimeoutError/i);
  });

  it("validates CLI argument parsing, cache-control helper, and output formatters", async () => {
    const defaults = parseCliArgs([]);
    assert.equal(defaults.baseUrl, DEFAULT_BASE_URL);
    assert.equal(defaults.format, "text");
    assert.equal(defaults.timeoutMs, DEFAULT_TIMEOUT_MS);

    const jsonOpts = parseCliArgs(["--base-url", "https://example.com/", "--json", "--timeout-ms", "4000"]);
    assert.equal(jsonOpts.baseUrl, "https://example.com");
    assert.equal(jsonOpts.format, "json");
    assert.equal(jsonOpts.timeoutMs, 4000);

    const mdOpts = parseCliArgs(["--base-url=https://fb.netdev.be", "--markdown"]);
    assert.equal(mdOpts.format, "markdown");

    assert.throws(() => parseCliArgs(["--base-url", "ftp://fb.netdev.be"]), /Unsupported protocol/);
    assert.throws(() => parseCliArgs(["--unknown-flag"]), /Unknown argument/);

    assert.equal(isCacheControlSane("public, max-age=300, s-maxage=600, stale-while-revalidate=86400", 86400).ok, true);
    assert.equal(isCacheControlSane("no-cache, must-revalidate", 3600).ok, true);
    assert.equal(isCacheControlSane("public, max-age=31536000, immutable", 86400).ok, false);

    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch(),
    });
    const md = formatMarkdownReport(report);
    assert.match(md, /## Live Site Audit — https:\/\/fb\.netdev\.be \(PASS\)/);
    assert.match(md, /\| \*\*PASS\*\* \| `\/api\/healthz` \|/);

    const txt = formatTextReport(report);
    assert.match(txt, /Live Site Audit: https:\/\/fb\.netdev\.be \[PASS\]/);
  });

  it("flags exposed /server.cjs, /server.cjs.map, and unpkg.com in CSP as FAIL", async () => {
    const report = await runLiveSiteAudit({
      baseUrl: "https://fb.netdev.be",
      fetchImpl: createMockFetch({
        "/": {
          status: 200,
          headers: {
            ...HEALTHY_HOME_HEADERS,
            "content-security-policy": "default-src 'self'; script-src 'self' https://unpkg.com",
          },
          body: "<!doctype html><html></html>",
        },
        "/server.cjs": {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
          body: "var __create = Object.create;",
        },
        "/server.cjs.map": {
          status: 200,
          headers: { "content-type": "application/json" },
          body: '{"version":3,"sources":["../server.ts"]}',
        },
      }),
    });

    assert.equal(report.passed, false);
    assert.equal(getCheck(report, "home-csp-no-unpkg").passed, false);
    assert.equal(getCheck(report, "server-cjs-not-exposed").passed, false);
    assert.equal(getCheck(report, "server-cjs-map-not-exposed").passed, false);
  });
});
