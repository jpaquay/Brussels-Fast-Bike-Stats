import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import type { AddressInfo } from "node:net";

// Prevent server.ts from binding PORT=3000 or launching Vite middleware during tests
process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "e2e-placeholder-gemini-key-never-called";
process.env.ADMIN_API_TOKEN = "e2e-placeholder-admin-token-never-leaked";

const serverModule = await import("../server.ts");
const { app, resetServerStateForTesting } = serverModule;

const { STATIONS, VALID_COUNTERS, SHORT_STATION_LABELS } = await import("../src/data/stations.ts");
const { TRANSLATIONS, SUPPORTED_LANGS } = await import("../src/i18n/translations.ts");
const { computeCorridorIntelligence } = await import("../src/services/corridorIntelligence.ts");
const { WORKLET_MODULE_URL } = await import("../src/hooks/useLiveVoice.ts");

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

const MOCK_BIKE_LIVE = {
  data: {
    CB1142: { day_cnt: 5210, hour_cnt: 420, year_cnt: 1245000, cnt_time: "2026-09-15T08:45:00+02:00" },
    CB1101: { day_cnt: 4890, hour_cnt: 390, year_cnt: 1180000, cnt_time: "2026-09-15T08:45:00+02:00" },
    CJM90: { day_cnt: 4780, hour_cnt: 375, year_cnt: 1120000, cnt_time: "2026-09-15T08:45:00+02:00" },
    CEK049: { day_cnt: 4620, hour_cnt: 360, year_cnt: 1090000, cnt_time: "2026-09-15T08:45:00+02:00" },
    CB1599: { day_cnt: 3450, hour_cnt: 260, year_cnt: 840000, cnt_time: "2026-09-15T08:45:00+02:00" },
    CAT17: { day_cnt: 3150, hour_cnt: 240, year_cnt: 770000, cnt_time: "2026-09-15T08:45:00+02:00" },
  },
};

const MOCK_DEVICES = {
  type: "FeatureCollection",
  features: [
    { id: "CB1142", type: "Feature", properties: { device_name: "CB1142", road_en: "Rue de la Loi 130" } },
    { id: "CB1101", type: "Feature", properties: { device_name: "CB1101", road_en: "=HYPERLINK(\"http://evil.example\")" } },
    { id: "CJM90", type: "Feature", properties: { device_name: "CJM90", road_en: "+SUM(A1:A9)" } },
    { id: "CEK049", type: "Feature", properties: { device_name: "CEK049", road_en: "-2+3, Bd Général Jacques" } },
    { id: "CB1599", type: "Feature", properties: { device_name: "CB1599", road_en: "@CMD|' /C calc'!A0" } },
  ],
};

const MOCK_OPEN_METEO = {
  current: {
    time: "2026-09-15T09:00",
    temperature_2m: 19.8,
    apparent_temperature: 19.4,
    relative_humidity_2m: 54,
    wind_speed_10m: 10.2,
    wind_gusts_10m: 17.5,
    rain: 0.0,
    precipitation: 0.0,
    cloud_cover: 22,
    weather_code: 1,
    is_day: 1,
  },
  hourly: {
    time: [
      "2026-09-15T09:00",
      "2026-09-15T10:00",
      "2026-09-15T11:00",
      "2026-09-15T12:00",
    ],
    temperature_2m: [19.8, 20.5, 21.4, 22.0],
    precipitation_probability: [5, 5, 10, 15],
    precipitation: [0, 0, 0, 0],
    wind_speed_10m: [10.2, 9.8, 10.5, 11.0],
    wind_gusts_10m: [17.5, 16.0, 17.0, 18.2],
    weather_code: [1, 1, 1, 2],
    is_day: [1, 1, 1, 1],
  },
};

function installOfflineUpstreamMock(
  overrides?: Partial<Record<"live" | "devices" | "weather", () => Response>>
): void {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    if (url.includes("open-meteo.com")) {
      return overrides?.weather
        ? overrides.weather()
        : new Response(JSON.stringify(MOCK_OPEN_METEO), { status: 200 });
    }
    if (url.includes("request=live")) {
      return overrides?.live
        ? overrides.live()
        : new Response(JSON.stringify(MOCK_BIKE_LIVE), { status: 200 });
    }
    if (url.includes("request=devices")) {
      return overrides?.devices
        ? overrides.devices()
        : new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
    }
    return new Response("Mocked upstream not found", { status: 404 });
  }) as typeof fetch;
}

function assertSecurityHeaders(res: Response, endpointLabel: string): void {
  assert.equal(
    res.headers.get("x-content-type-options"),
    "nosniff",
    `${endpointLabel}: expected X-Content-Type-Options: nosniff`
  );
  assert.equal(
    res.headers.get("x-frame-options"),
    "DENY",
    `${endpointLabel}: expected X-Frame-Options: DENY`
  );
  assert.equal(
    res.headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
    `${endpointLabel}: expected Referrer-Policy: strict-origin-when-cross-origin`
  );
  const permissions = res.headers.get("permissions-policy") || "";
  assert.match(permissions, /camera=\(\)/, `${endpointLabel}: expected camera=() in Permissions-Policy`);
  assert.match(permissions, /geolocation=\(self\)/, `${endpointLabel}: expected geolocation=(self)`);
  assert.match(permissions, /microphone=\(self\)/, `${endpointLabel}: expected microphone=(self)`);
  assert.equal(
    res.headers.get("x-powered-by"),
    null,
    `${endpointLabel}: X-Powered-By must be disabled`
  );
}

describe("FB-W3A End-to-End Integration Suite (127.0.0.1:0, $0 Offline)", () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    assert.equal(addr.address, "127.0.0.1");
    assert.ok(addr.port > 0);
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    resetServerStateForTesting();
    installOfflineUpstreamMock();
    delete process.env.DISABLE_HOST_CHECK;
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
  });

  it("GET /api/healthz returns liveness, cache telemetry, FinOps caps, security headers, and zero secrets", async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res, "/api/healthz");
    assert.equal(res.headers.get("cache-control"), "no-store");

    const rawBody = await res.text();
    assert.ok(!rawBody.includes("e2e-placeholder-gemini-key"), "Must not expose GEMINI_API_KEY");
    assert.ok(!rawBody.includes("e2e-placeholder-admin-token"), "Must not expose ADMIN_API_TOKEN");

    const data = JSON.parse(rawBody);
    assert.equal(data.status, "ok");
    assert.equal(data.service, "brussels-fast-bike-stats");
    assert.equal(typeof data.uptimeSeconds, "number");
    assert.equal(typeof data.timestamp, "string");
    assert.equal(data.finops.globalDailyLimit, 350);
    assert.equal(data.finops.perIpDailyLimit, 30);
    assert.equal(data.finops.perIpBurstPerMin, 6);
    assert.equal(typeof data.caches.bikeData.warm, "boolean");
    assert.equal(typeof data.caches.weather.warm, "boolean");
  });

  it("GET /api/weather returns Rideability Score, Best 2-Hour Window, gear tips, hourly forecast & security headers", async () => {
    const res = await originalFetch(`${baseUrl}/api/weather`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res, "/api/weather");
    assert.equal(res.headers.get("x-data-source"), "live");
    assert.match(res.headers.get("cache-control") || "", /max-age=120/);

    const data = await res.json();
    assert.equal(data.city, "Brussels, Belgium");
    assert.equal(data.temperature, 19.8);
    assert.ok(data.rideabilityScore >= 0 && data.rideabilityScore <= 100);
    assert.ok(["Optimal", "Good", "Breezy/Damp", "Challenging"].includes(data.rideabilityTier));
    assert.ok(data.bestRideWindow, "Expected bestRideWindow to be computed");
    assert.ok(Array.isArray(data.gearTips) && data.gearTips.length > 0);
    assert.equal(data.hourly.length, 4);

    // Verify deterministic fallback when Open-Meteo is unreachable on cold cache
    resetServerStateForTesting();
    installOfflineUpstreamMock({
      weather: () => new Response("Service Unavailable", { status: 503 }),
    });
    const fallbackRes = await originalFetch(`${baseUrl}/api/weather`);
    assert.equal(fallbackRes.status, 200);
    assertSecurityHeaders(fallbackRes, "/api/weather (fallback)");
    assert.equal(fallbackRes.headers.get("x-data-source"), "fallback");
    const fallbackData = await fallbackRes.json();
    assert.equal(fallbackData.stale, true);
    assert.ok(fallbackData.rideabilityScore >= 0 && fallbackData.rideabilityScore <= 100);
  });

  it("GET /api/corridors returns sorted 6-corridor rollups, regional totals & security headers", async () => {
    const res = await originalFetch(`${baseUrl}/api/corridors`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res, "/api/corridors");
    assert.equal(res.headers.get("x-data-source"), "live");
    assert.match(res.headers.get("cache-control") || "", /max-age=30/);

    const data = await res.json();
    assert.equal(data.source, "live");
    assert.equal(data.stale, false);
    assert.equal(data.corridors.length, 6);
    assert.equal(
      data.regionalTotals.dayCount,
      5210 + 4890 + 4780 + 4620 + 3450 + 3150
    );
    // Verify descending sort order by totalDayCount
    for (let i = 1; i < data.corridors.length; i++) {
      assert.ok(
        data.corridors[i - 1].totalDayCount >= data.corridors[i].totalDayCount,
        "Corridors should be sorted descending by totalDayCount"
      );
    }
    const shareSum = data.corridors.reduce((s: number, c: any) => s + c.shareOfRegionPct, 0);
    assert.ok(shareSum >= 99.5 && shareSum <= 100.5, `Expected corridor shares ~100%, got ${shareSum}`);
  });

  it("GET /api/aggregated-stats returns reconciled 2019–2026 series, accounting invariant & CDN headers", async () => {
    const res = await originalFetch(`${baseUrl}/api/aggregated-stats`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res, "/api/aggregated-stats");
    assert.match(
      res.headers.get("cache-control") || "",
      /public, max-age=300, s-maxage=3600, stale-while-revalidate=86400/
    );

    const data = await res.json();
    assert.equal(data.schemaVersion, "v2-verified-2026");
    assert.ok(data.freshness && typeof data.freshness.source === "string");
    assert.equal(data.dottedScatterData.length, 12, "Expected 12 monthly rows (Jan..Dec)");
    assert.ok(Array.isArray(data.perYearTotals) && data.perYearTotals.length >= 8);
    assert.ok(data.ytdTotal > 0);
    assert.ok(data.projectedFullYear >= 13_000_000);

    // Accounting invariant for verified full years 2019..2025: SUM(Jan..Dec) === perYearTotals[year]
    for (const year of ["2019", "2020", "2021", "2022", "2023", "2024", "2025"]) {
      const monthlySum = data.dottedScatterData.reduce(
        (sum: number, row: Record<string, any>) => sum + (Number(row[year]) || 0),
        0
      );
      const annualEntry = data.perYearTotals.find((entry: any) => entry.year === year);
      assert.ok(annualEntry, `Missing annual entry for ${year}`);
      assert.equal(
        monthlySum,
        annualEntry.total,
        `Accounting invariant failed for ${year}: monthly sum ${monthlySum} !== annual total ${annualEntry.total}`
      );
    }
  });

  it("GET /api/export.csv returns RFC-4180 formula-safe CSV download with security headers", async () => {
    // Warm devices cache with malicious road_en entries to verify end-to-end sanitization
    const devRes = await originalFetch(`${baseUrl}/api/bike-devices`);
    assert.equal(devRes.status, 200);

    const res = await originalFetch(`${baseUrl}/api/export.csv`);
    assert.equal(res.status, 200);
    assertSecurityHeaders(res, "/api/export.csv");
    assert.match(res.headers.get("content-type") || "", /^text\/csv;\s*charset=utf-8/i);
    assert.equal(
      res.headers.get("content-disposition"),
      'attachment; filename="brussels-bike-counters-live.csv"'
    );

    const csv = await res.text();
    assert.ok(csv.endsWith("\r\n"), "CSV should terminate with RFC-4180 CRLF");
    const lines = csv.trim().split("\r\n");
    assert.equal(lines[0], "feature_id,corridor,road_name,day_cnt,hour_cnt,year_cnt,cnt_time,source");
    assert.equal(lines.length, 1 + Object.keys(MOCK_BIKE_LIVE.data).length);
    assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.example"")"`), "Neutralizes leading '='");
    assert.ok(csv.includes(`"'+SUM(A1:A9)"`), "Neutralizes leading '+'");
    assert.ok(csv.includes(`"'-2+3, Bd Général Jacques"`), "Neutralizes leading '-'");
    assert.ok(csv.includes(`"'@CMD|' /C calc'!A0"`), "Neutralizes leading '@'");
  });

  it("GET /api-docs/openapi.json, /docs & /api-docs/swagger-init.js expose complete OpenAPI 3.0 spec", async () => {
    const specRes = await originalFetch(`${baseUrl}/api-docs/openapi.json`);
    assert.equal(specRes.status, 200);
    assertSecurityHeaders(specRes, "/api-docs/openapi.json");
    assert.match(specRes.headers.get("content-type") || "", /application\/json/i);

    const spec = await specRes.json();
    assert.equal(spec.openapi, "3.0.0");
    for (const requiredPath of [
      "/api/healthz",
      "/api/weather",
      "/api/corridors",
      "/api/aggregated-stats",
      "/api/export.csv",
      "/api/bike-data",
      "/api/bike-devices",
      "/api/bike-history-query",
      "/api/chat",
    ]) {
      assert.ok(spec.paths[requiredPath], `OpenAPI spec missing required path ${requiredPath}`);
    }

    const docsRes = await originalFetch(`${baseUrl}/docs`);
    assert.equal(docsRes.status, 200);
    assertSecurityHeaders(docsRes, "/docs");
    const docsHtml = await docsRes.text();
    assert.match(docsHtml, /src="\/api-docs\/swagger-init\.js"/);
    assert.match(docsHtml, /src="\/vendor\/swagger-ui\/swagger-ui-bundle\.js"/);
    assert.match(docsHtml, /href="\/api-docs\/swagger\.css"/);
    assert.match(docsHtml, /<header class="top-header">/);
    assert.match(docsHtml, /<div id="swagger-ui-wrapper">/);
    assert.equal(/<main\b/i.test(docsHtml), false, "/docs SSR shell must not add duplicate <main>");
    assert.equal(/unpkg\.com/i.test(docsHtml), false, "/docs must not reference unpkg.com");
    assert.match(docsHtml, /alt=""/);

    const initJsRes = await originalFetch(`${baseUrl}/api-docs/swagger-init.js`);
    assert.equal(initJsRes.status, 200);
    assertSecurityHeaders(initJsRes, "/api-docs/swagger-init.js");
    const initJs = await initJsRes.text();
    assert.match(initJs, /\/api-docs\/openapi\.json/);
    assert.match(initJs, /validatorUrl:\s*null/);
  });

  it("enforces HTTP method allow-list, admin auth, and production origin allow-list security guardrails", async () => {
    // Disallowed HTTP method -> 405 Method Not Allowed
    const deleteRes = await originalFetch(`${baseUrl}/api/healthz`, { method: "DELETE" });
    assert.equal(deleteRes.status, 405);
    assertSecurityHeaders(deleteRes, "DELETE /api/healthz");
    assert.equal(deleteRes.headers.get("allow"), "GET, HEAD, POST, OPTIONS");

    // Admin backfill GET -> 405, unauthenticated POST -> 401
    const adminGet = await originalFetch(`${baseUrl}/api/admin/backfill`);
    assert.equal(adminGet.status, 405);
    const adminPostUnauth = await originalFetch(`${baseUrl}/api/admin/backfill`, { method: "POST" });
    assert.equal(adminPostUnauth.status, 401);

    // Production origin/host enforcement
    process.env.NODE_ENV = "production";
    const blocked = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { "X-Forwarded-Host": "rogue-domain.example" },
    });
    assert.equal(blocked.status, 403);
    assertSecurityHeaders(blocked, "403 /api/healthz");

    const allowed = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { "X-Forwarded-Host": "fb.netdev.be" },
    });
    assert.equal(allowed.status, 200);
    assertSecurityHeaders(allowed, "200 fb.netdev.be /api/healthz");
  });

  it("reconciles Wave 1+2 contracts: 18 stations, trilingual i18n parity, corridor intelligence & PWA/Worklet assets", () => {
    // Canonical 18-station registry integrity
    assert.equal(STATIONS.length, 18);
    assert.equal(VALID_COUNTERS.size, 18);
    assert.equal(Object.keys(SHORT_STATION_LABELS).length, 18);

    // Client-side Corridor Intelligence matches live counter inputs
    const report = computeCorridorIntelligence(MOCK_BIKE_LIVE.data, {
      asOfDate: new Date("2026-09-15T09:00:00Z"),
    });
    assert.equal(report.corridors.length, 6);
    assert.equal(report.networkTotals.totalStations, 18);
    assert.equal(report.networkTotals.activeStations, 6);
    assert.ok(report.ecoImpact.co2AvoidedKg > 0);

    // Trilingual EN/FR/NL translation parity
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    assert.ok(enKeys.length >= 100);
    for (const code of SUPPORTED_LANGS) {
      const langKeys = Object.keys(TRANSLATIONS[code]).sort();
      assert.deepEqual(langKeys, enKeys, `Translation keys mismatch for locale '${code}'`);
      for (const k of langKeys) {
        const value = TRANSLATIONS[code][k as keyof typeof TRANSLATIONS.en];
        assert.ok(typeof value === "string" && value.trim().length > 0, `Empty translation ${code}.${k}`);
      }
    }

    // Verify Voice 2.0 AudioWorklet, Swagger vendor, robots.txt & PWA assets exist in public/
    const publicDir = path.join(process.cwd(), "public");
    const workletFile = path.join(publicDir, WORKLET_MODULE_URL.replace(/^\//, ""));
    assert.ok(fs.existsSync(workletFile), `Missing AudioWorklet script at ${workletFile}`);
    assert.ok(fs.existsSync(path.join(publicDir, "manifest.webmanifest")), "Missing PWA manifest");
    assert.ok(fs.existsSync(path.join(publicDir, "sw.js")), "Missing PWA service worker");
    assert.ok(fs.existsSync(path.join(publicDir, "robots.txt")), "Missing robots.txt");
    assert.ok(fs.existsSync(path.join(publicDir, "vendor", "swagger-ui", "swagger-ui-bundle.js")), "Missing vendored Swagger UI bundle");
    assert.ok(fs.existsSync(path.join(publicDir, "vendor", "swagger-ui", "swagger-ui.css")), "Missing vendored Swagger UI CSS");

    // Verify firebase.json hosting ignore & tightened CSP
    const fbJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), "firebase.json"), "utf8"));
    const ignoreList: string[] = fbJson.hosting[0].ignore || [];
    assert.ok(ignoreList.includes("server.cjs") && ignoreList.includes("server.cjs.map"), "firebase.json must ignore server.cjs*");
    const wildcardRule = fbJson.hosting[0].headers.find((h: any) => h.source === "**");
    const cspVal: string = wildcardRule.headers.find((h: any) => h.key === "Content-Security-Policy").value;
    assert.equal(/unpkg\.com/i.test(cspVal), false, "Global CSP must not allow unpkg.com");
    assert.match(cspVal, /worker-src 'self'/);
    assert.match(cspVal, /manifest-src 'self'/);
  });
});
