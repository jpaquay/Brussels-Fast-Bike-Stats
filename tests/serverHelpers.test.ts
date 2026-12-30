import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-never-called";
process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token";

const serverModule = await import("../server.ts");
const {
  app,
  isTrustedFastlyProxyIp,
  getClientIp,
  resolveLiveWsUrl,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  resetServerStateForTesting,
} = serverModule;

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

function installUpstreamFetchMock(
  handler: (url: string) => Response | Promise<Response>,
): void {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    return handler(url);
  }) as typeof fetch;
}

describe("server.ts: Pure helper edge cases (no live port required)", () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedDisableHostCheck = process.env.DISABLE_HOST_CHECK;
  const savedLiveWsUrl = process.env.LIVE_WS_URL;

  beforeEach(() => {
    resetServerStateForTesting();
    process.env.NODE_ENV = "test";
    delete process.env.DISABLE_HOST_CHECK;
    delete process.env.LIVE_WS_URL;
  });

  afterEach(() => {
    process.env.NODE_ENV = savedNodeEnv;
    if (savedDisableHostCheck === undefined) delete process.env.DISABLE_HOST_CHECK;
    else process.env.DISABLE_HOST_CHECK = savedDisableHostCheck;
    if (savedLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
    else process.env.LIVE_WS_URL = savedLiveWsUrl;
  });

  it("isTrustedFastlyProxyIp checks CIDR boundaries, IPv6 prefixes, and rejects invalid inputs", () => {
    // Boundary checks on 23.235.32.0/20
    assert.equal(isTrustedFastlyProxyIp("23.235.32.0"), true);
    assert.equal(isTrustedFastlyProxyIp("23.235.47.255"), true);
    assert.equal(isTrustedFastlyProxyIp("23.235.48.0"), false);
    // Other Fastly IPv4 & IPv4-mapped IPv6
    assert.equal(isTrustedFastlyProxyIp("199.232.255.255"), true);
    assert.equal(isTrustedFastlyProxyIp("  ::FFFF:151.101.2.132  "), true);
    // Fastly IPv6 prefixes
    assert.equal(isTrustedFastlyProxyIp("2a04:4e40::1"), true);
    assert.equal(isTrustedFastlyProxyIp("2A04:4E42:1::10"), true);
    // Non-Fastly / private / malformed inputs
    assert.equal(isTrustedFastlyProxyIp("203.0.113.1"), false);
    assert.equal(isTrustedFastlyProxyIp("10.0.0.1"), false);
    assert.equal(isTrustedFastlyProxyIp("256.0.0.1"), false);
    assert.equal(isTrustedFastlyProxyIp("151.101.2"), false);
    assert.equal(isTrustedFastlyProxyIp("not-an-ip"), false);
    assert.equal(isTrustedFastlyProxyIp(""), false);
  });

  it("getClientIp handles missing, array, whitespace, single-hop, and Fastly multi-hop headers", () => {
    assert.equal(
      getClientIp({ headers: { "x-forwarded-for": "198.51.100.42" }, socket: { remoteAddress: "10.0.0.2" } } as any),
      "198.51.100.42",
    );
    assert.equal(
      getClientIp({ headers: { "x-forwarded-for": " , 198.51.100.7 , 151.101.2.132 , " }, socket: { remoteAddress: "10.0.0.2" } } as any),
      "198.51.100.7",
    );
    // Single Fastly hop has nothing to unwrap
    assert.equal(
      getClientIp({ headers: { "x-forwarded-for": "151.101.2.132" }, socket: { remoteAddress: "10.0.0.2" } } as any),
      "151.101.2.132",
    );
    // Array header ignored safely in favor of socket remoteAddress
    assert.equal(
      getClientIp({ headers: { "x-forwarded-for": ["1.2.3.4", "5.6.7.8"] }, socket: { remoteAddress: "10.0.0.9" } } as any),
      "10.0.0.9",
    );
    // Missing XFF and socket remoteAddress
    assert.equal(getClientIp({ headers: {}, socket: {} } as any), "unknown");
  });

  it("resolveLiveWsUrl accepts only valid ws/wss URLs and rejects invalid or http/https schemes", () => {
    assert.equal(resolveLiveWsUrl(), null);

    process.env.LIVE_WS_URL = "   ";
    assert.equal(resolveLiveWsUrl(), null);

    process.env.LIVE_WS_URL = "  wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live  ";
    assert.equal(resolveLiveWsUrl(), "wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live");

    process.env.LIVE_WS_URL = "ws://example.test:8080/live";
    assert.equal(resolveLiveWsUrl(), "ws://example.test:8080/live");

    for (const bad of ["https://fb.netdev.be/live", "http://fb.netdev.be/live", "javascript:alert(1)", "not-a-url"]) {
      process.env.LIVE_WS_URL = bad;
      assert.equal(resolveLiveWsUrl(), null, `Expected null for invalid LIVE_WS_URL: ${bad}`);
    }
  });

  it("isAuthorizedProxyRequest and isAuthorizedLiveWsRequest enforce production host allow-list and proxy headers", () => {
    // Non-production always permits
    assert.equal(isAuthorizedProxyRequest({ headers: { host: "evil.example" } } as unknown as http.IncomingMessage), true);

    process.env.NODE_ENV = "production";
    assert.equal(isAuthorizedProxyRequest({ headers: { host: "fb.netdev.be:443" } } as unknown as http.IncomingMessage), true);
    assert.equal(
      isAuthorizedProxyRequest({ headers: { "x-fh-requested-host": "bike.netdev.be", host: "bbbc.a.run.app", via: "1.1 Firebase Hosting" } } as unknown as http.IncomingMessage),
      true,
    );
    assert.equal(
      isAuthorizedProxyRequest({ headers: { "x-forwarded-host": "bigbbc.web.app, proxy.internal", host: "bbbc.a.run.app", "x-firebase-hosting-channel": "live" } } as unknown as http.IncomingMessage),
      true,
    );
    // Allowed domain header WITHOUT Firebase Hosting marker on raw run.app host is blocked
    assert.equal(
      isAuthorizedProxyRequest({ headers: { "x-forwarded-host": "fb.netdev.be", host: "bbbc-backend.a.run.app" } } as unknown as http.IncomingMessage),
      false,
    );
    assert.equal(
      isAuthorizedProxyRequest({ headers: { host: "attacker.example" } } as unknown as http.IncomingMessage),
      false,
    );

    // DISABLE_HOST_CHECK overrides in production
    process.env.DISABLE_HOST_CHECK = "1";
    assert.equal(isAuthorizedProxyRequest({ headers: { host: "attacker.example" } } as unknown as http.IncomingMessage), true);
    delete process.env.DISABLE_HOST_CHECK;

    // Live WS falls back to false when LIVE_WS_URL unset or invalid
    assert.equal(
      isAuthorizedLiveWsRequest({ headers: { host: "bbbc-backend.a.run.app" } } as unknown as http.IncomingMessage),
      false,
    );
    process.env.LIVE_WS_URL = "https://bbbc-backend.a.run.app/live";
    assert.equal(
      isAuthorizedLiveWsRequest({ headers: { host: "bbbc-backend.a.run.app" } } as unknown as http.IncomingMessage),
      false,
    );
    process.env.LIVE_WS_URL = "wss://bbbc-backend.a.run.app/live";
    assert.equal(
      isAuthorizedLiveWsRequest({ headers: { host: "BBBC-BACKEND.A.RUN.APP:443" } } as unknown as http.IncomingMessage),
      true,
    );
    assert.equal(
      isAuthorizedLiveWsRequest({ headers: { host: "other-service.a.run.app" } } as unknown as http.IncomingMessage),
      false,
    );
  });

  it("sanitizeCsvCell handles nullish values, CRLF normalization, quoting, and Unicode formula prefixes", () => {
    assert.equal(sanitizeCsvCell(null), "");
    assert.equal(sanitizeCsvCell(undefined), "");
    assert.equal(sanitizeCsvCell(42), "42");
    assert.equal(sanitizeCsvCell("plain"), "plain");
    assert.equal(sanitizeCsvCell("line1\r\nline2\rline3"), `"line1\nline2\nline3"`);
    assert.equal(sanitizeCsvCell(`say "hi"`), `"say ""hi"""`);
    assert.equal(sanitizeCsvCell("\r=1+1"), `"'\n=1+1"`);
    assert.equal(sanitizeCsvCell("\u00a0-5"), `"'\u00a0-5"`);
    assert.equal(sanitizeCsvCell("\ufeff@cmd"), `"'\ufeff@cmd"`);
    assert.equal(sanitizeCsvCell("  +cmd"), `"'  +cmd"`);
    assert.equal(sanitizeCsvCell("\t=SUM(A1)"), `"'\t=SUM(A1)"`);
  });

  it("buildGracqSystemInstruction normalizes language variants and handles cold cache gracefully", async () => {
    installUpstreamFetchMock(() => new Response("Down", { status: 503 }));
    const fr = await buildGracqSystemInstruction("FR-BE");
    assert.match(fr, /Language: Respond in French \(français\)\./);
    assert.match(fr, /cache warming up/);

    const nl = await buildGracqSystemInstruction("  nl  ");
    assert.match(nl, /Language: Respond in Dutch \(Nederlands\)\./);

    for (const fallbackLang of [undefined, null, 123, "de", ""]) {
      const en = await buildGracqSystemInstruction(fallbackLang);
      assert.match(en, /Language: Respond in English\./);
    }
    globalThis.fetch = originalFetch;
  });
});

describe("server.ts: Security headers, validation & error paths (ephemeral 127.0.0.1:0)", () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedAdminToken = process.env.ADMIN_API_TOKEN;
  const savedLiveWsUrl = process.env.LIVE_WS_URL;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
    process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token";
    delete process.env.LIVE_WS_URL;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = savedNodeEnv;
    process.env.ADMIN_API_TOKEN = savedAdminToken;
    if (savedLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
    else process.env.LIVE_WS_URL = savedLiveWsUrl;
  });

  it("enforces HTTP method allow-list (405), Permissions-Policy, CSP directives, and omits HSTS on plain HTTP dev", async () => {
    for (const method of ["PUT", "DELETE", "PATCH"]) {
      const res = await originalFetch(`${baseUrl}/api/healthz`, { method });
      assert.equal(res.status, 405, `Expected 405 for ${method}`);
      assert.equal(res.headers.get("allow"), "GET, HEAD, POST, OPTIONS");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("strict-transport-security"), null);

      const pp = res.headers.get("permissions-policy") || "";
      assert.match(pp, /camera=\(\)/);
      assert.match(pp, /geolocation=\(self\)/);
      assert.match(pp, /microphone=\(self\)/);
      assert.match(pp, /payment=\(\)/);
      assert.match(pp, /usb=\(\)/);
      assert.match(pp, /browsing-topics=\(\)/);

      const csp = res.headers.get("content-security-policy") || "";
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /base-uri 'self'/);
      assert.match(csp, /form-action 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /upgrade-insecure-requests/);
      assert.deepEqual(await res.json(), { error: "Method Not Allowed" });
    }
  });

  it("rejects oversized JSON bodies (>32KB) with safe 413 JSON response", async () => {
    const hugeBody = JSON.stringify({ messages: [{ role: "user", text: "a".repeat(40_000) }] });
    const res = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 TestBrowser",
      },
      body: hugeBody,
    });
    assert.equal(res.status, 413);
    assert.match(res.headers.get("content-type") || "", /application\/json/i);
    const body = await res.json();
    assert.equal(body.error, "Payload Too Large");
    assert.match(body.message, /32KB/);
  });

  it("validates /bike/api/counts enums, serves formula-safe cached CSV, and maps upstream 503 to safe 502", async () => {
    const badReq = await originalFetch(`${baseUrl}/bike/api/counts?request=invalid`);
    assert.equal(badReq.status, 400);

    const badFmt = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=xml`);
    assert.equal(badFmt.status, 400);

    let upstreamCalls = 0;
    installUpstreamFetchMock((url) => {
      upstreamCalls++;
      if (url.includes("outputFormat=csv")) {
        return new Response("id,note\nCB1101,=1+1", { status: 200 });
      }
      return new Response("Upstream error", { status: 503 });
    });

    const csv1 = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
    assert.equal(csv1.status, 200);
    assert.match(csv1.headers.get("content-type") || "", /text\/csv/i);
    assert.equal(csv1.headers.get("content-disposition"), 'attachment; filename="brussels-counts.csv"');
    const text1 = await csv1.text();
    assert.ok(text1.includes(`"'=1+1"`), "CSV proxy must neutralize formula injection");

    // Second request hits mobilityProxyCache
    const csv2 = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
    assert.equal(csv2.status, 200);
    assert.equal(await csv2.text(), text1);
    assert.equal(upstreamCalls, 1);

    // Cold upstream 503 -> safe 502 JSON across proxy endpoints
    for (const endpoint of ["/bike/api/counts?request=live", "/api/bike-devices", "/api/bike-history"]) {
      const res = await originalFetch(`${baseUrl}${endpoint}`);
      assert.equal(res.status, 502, `Expected 502 for upstream 503 on ${endpoint}`);
      assert.match(res.headers.get("content-type") || "", /application\/json/i);
      const body = await res.json();
      assert.equal(typeof body.error, "string");
    }
  });

  it("validates query params and LLM body edge cases with 400/403 responses", async () => {
    const browserHeaders = {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 TestBrowser",
    };

    const badEndDate = await originalFetch(`${baseUrl}/api/bike-history-query?featureID=CB1101&endDate=2026-07-28`);
    assert.equal(badEndDate.status, 400);

    const arrayFid = await originalFetch(`${baseUrl}/api/bike-history-query?featureID=CB1101&featureID=CB1142`);
    assert.equal(arrayFid.status, 400);

    // Missing User-Agent blocked on AI endpoint (use http.request because fetch adds a default User-Agent)
    const noUaStatus = await new Promise<number>((resolve, reject) => {
      const payload = JSON.stringify({ messages: [{ role: "user", text: "hi" }] });
      const req = http.request(
        `${baseUrl}/api/chat`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        },
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });
    assert.equal(noUaStatus, 403);

    // Control-character-only text sanitizes to empty -> 400
    const ctrlChat = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ messages: [{ role: "user", text: "\x00\x07   " }] }),
    });
    assert.equal(ctrlChat.status, 400);

    const nonArrayChat = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ messages: "not-an-array" }),
    });
    assert.equal(nonArrayChat.status, 400);

    const blankMaps = await originalFetch(`${baseUrl}/api/maps-chat`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ prompt: "   \x00  " }),
    });
    assert.equal(blankMaps.status, 400);

    const blankImg = await originalFetch(`${baseUrl}/api/image`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ prompt: "   " }),
    });
    assert.equal(blankImg.status, 400);

    const blankStats = await originalFetch(`${baseUrl}/api/stats-analysis`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ dataContext: "  \x07  " }),
    });
    assert.equal(blankStats.status, 400);
  });

  it("rejects missing/empty/wrong-length ADMIN_API_TOKEN on POST /api/admin/backfill", async () => {
    const missingRes = await originalFetch(`${baseUrl}/api/admin/backfill`, { method: "POST" });
    assert.equal(missingRes.status, 401);

    const shortRes = await originalFetch(`${baseUrl}/api/admin/backfill`, {
      method: "POST",
      headers: { "X-Admin-Token": "x" },
    });
    assert.equal(shortRes.status, 401);

    process.env.ADMIN_API_TOKEN = "";
    const emptyEnvRes = await originalFetch(`${baseUrl}/api/admin/backfill`, {
      method: "POST",
      headers: { "X-Admin-Token": "anything" },
    });
    assert.equal(emptyEnvRes.status, 401);
  });

  it("serves cold fallback /api/export.csv with 18 sorted counters and enforces 20 req/min rate limit", async () => {
    installUpstreamFetchMock(() => new Response("Down", { status: 503 }));

    const first = await originalFetch(`${baseUrl}/api/export.csv`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("x-data-source"), "fallback");
    assert.equal(first.headers.get("content-disposition"), 'attachment; filename="brussels-bike-counters-live.csv"');
    const lines = (await first.text()).trim().split("\r\n");
    assert.equal(lines.length, 19); // header + 18 counters

    // Exhaust remaining 19 allowed calls within window
    for (let i = 1; i < 20; i++) {
      const r = await originalFetch(`${baseUrl}/api/export.csv`);
      assert.equal(r.status, 200, `Expected 200 on export #${i + 1}`);
    }
    const limited = await originalFetch(`${baseUrl}/api/export.csv`);
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error, "Too Many Requests");
  });

  it("serves /docs, /api-docs, dev CORS headers, /api/voice-config invalid URL guard, and SPA tab redirects", async () => {
    for (const docPath of ["/docs", "/api-docs"]) {
      const res = await originalFetch(`${baseUrl}${docPath}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") || "", /text\/html/i);
      const html = await res.text();
      assert.match(html, /id="swagger-ui"/);
    }

    const devCors = await originalFetch(`${baseUrl}/api/healthz`, {
      method: "OPTIONS",
      headers: { Origin: "http://127.0.0.1:5173" },
    });
    assert.equal(devCors.status, 204);
    assert.equal(devCors.headers.get("access-control-allow-origin"), "http://127.0.0.1:5173");
    assert.equal(devCors.headers.get("vary"), "Origin");

    process.env.LIVE_WS_URL = "https://fb.netdev.be/live";
    const badVoiceCfg = await originalFetch(`${baseUrl}/api/voice-config`);
    assert.equal(badVoiceCfg.status, 200);
    assert.deepEqual(await badVoiceCfg.json(), { wsUrl: null });

    for (const spaPath of ["/dashboard", "/map", "/hotspots", "/stats", "/analytics", "/help"]) {
      const res = await originalFetch(`${baseUrl}${spaPath}`, { redirect: "manual" });
      assert.equal(res.status, 302, `Expected 302 dev redirect for ${spaPath}`);
      assert.equal(res.headers.get("location"), "/");
    }
  });
});
