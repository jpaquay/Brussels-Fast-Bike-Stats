import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";

const REPO_ROOT = process.cwd();
const TEMP_CWD = fs.mkdtempSync(path.join(os.tmpdir(), "bfbs-cache-etag-"));
process.chdir(TEMP_CWD);

// Prevent server.ts from binding PORT=3000 or launching Vite middleware during tests
process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-cache-etag-placeholder-key";
process.env.ADMIN_API_TOKEN = "test-cache-etag-placeholder-admin";

const serverModule = await import("../server.ts");
const { app, resetServerStateForTesting } = serverModule;

const historyStorage = await import("../src/services/historyStorage.ts");
const {
  getAggregatedStats,
  getHistoricalCounts,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
} = historyStorage;

const weatherEngine = await import("../src/services/weatherEngine.ts");
const {
  WEATHER_CACHE_TTL_MS,
  buildDeterministicFallbackWeather,
  getBrusselsWeather,
  getCachedWeatherSnapshot,
  getWeatherCacheStatus,
  parseOpenMeteoResponse,
  resetWeatherCache,
} = weatherEngine;

const {
  CORRIDORS,
  SHORT_STATION_LABELS,
  STATIONS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  VALID_COUNTERS,
} = await import("../src/data/stations.ts");
const { COUNTER_PHOTOS } = await import("../src/data/counterPhotos.ts");

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

const MOCK_LIVE = {
  data: {
    CB1142: { day_cnt: 5210, hour_cnt: 420, year_cnt: 1245000, cnt_time: "2026-09-15T10:00:00+02:00" },
    CB1101: { day_cnt: 4890, hour_cnt: 390, year_cnt: 1180000, cnt_time: "2026-09-15T10:00:00+02:00" },
    CJM90: { day_cnt: 4780, hour_cnt: 375, year_cnt: 1120000, cnt_time: "2026-09-15T10:00:00+02:00" },
  },
};

const MOCK_DEVICES = {
  type: "FeatureCollection",
  features: [
    { id: "CB1142", type: "Feature", properties: { device_name: "CB1142", road_en: "=CMD|'calc'!A0" } },
    { id: "CB1101", type: "Feature", properties: { device_name: "CB1101", road_en: "Avenue des Arts 26" } },
  ],
};

const MOCK_HISTORY = {
  data: {
    CB1101: [120, 145, 160],
    CB1142: [180, 195, 210],
  },
};

const MOCK_WEATHER = {
  current: {
    time: "2026-09-15T10:00",
    temperature_2m: 20.5,
    apparent_temperature: 20.0,
    relative_humidity_2m: 50,
    wind_speed_10m: 10.0,
    wind_gusts_10m: 15.0,
    rain: 0,
    precipitation: 0,
    cloud_cover: 20,
    weather_code: 1,
    is_day: 1,
  },
  hourly: {
    time: ["2026-09-15T10:00", "2026-09-15T11:00", "2026-09-15T12:00"],
    temperature_2m: [20.5, 21.0, 21.8],
    precipitation_probability: [5, 5, 10],
    precipitation: [0, 0, 0],
    wind_speed_10m: [10, 9.5, 10.5],
    wind_gusts_10m: [15, 14, 16],
    weather_code: [1, 1, 1],
    is_day: [1, 1, 1],
  },
};

function installUpstreamMock(handler: (url: string) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    return handler(url);
  }) as typeof fetch;
}

/**
 * Raw HTTP GET helper for ETag conditional-request assertions because Node's
 * fetch/undici injects `Cache-Control: no-cache` + `Pragma: no-cache` whenever
 * `If-None-Match` is set, which causes Express `fresh` to skip 304 responses.
 */
function rawHttpGet(
  endpointPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(`${baseUrl}${endpointPath}`);
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

before(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  process.chdir(REPO_ROOT);
  fs.rmSync(TEMP_CWD, { recursive: true, force: true });
});

describe("Backend caching, headers & single-flight coalescing", () => {
  beforeEach(() => {
    resetServerStateForTesting();
    resetAggregatedStatsCacheForTesting();
    resetWeatherCache();
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("serves warm TTL cache hits (X-Data-Source: cache) with zero extra upstream calls", async () => {
    const counts = { live: 0, devices: 0, history: 0, weather: 0 };
    installUpstreamMock((url) => {
      if (url.includes("open-meteo.com")) {
        counts.weather++;
        return new Response(JSON.stringify(MOCK_WEATHER), { status: 200 });
      }
      if (url.includes("request=live")) {
        counts.live++;
        return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      }
      if (url.includes("request=devices")) {
        counts.devices++;
        return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      }
      if (url.includes("request=history")) {
        counts.history++;
        return new Response(JSON.stringify(MOCK_HISTORY), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const cases = [
      { path: "/api/bike-data", bucket: "live" as const, cacheControl: /max-age=5, s-maxage=10, stale-while-revalidate=30/ },
      { path: "/api/bike-devices", bucket: "devices" as const, cacheControl: /max-age=300, s-maxage=3600, stale-while-revalidate=86400/ },
      { path: "/api/bike-history", bucket: "history" as const, cacheControl: /max-age=300, s-maxage=3600, stale-while-revalidate=86400/ },
      { path: "/api/weather", bucket: "weather" as const, cacheControl: /max-age=120, stale-while-revalidate=600/ },
      { path: "/bike/api/counts?request=live", bucket: "live" as const, cacheControl: /max-age=5, s-maxage=10, stale-while-revalidate=30/ },
      { path: "/bike/api/counts?request=devices", bucket: "devices" as const, cacheControl: /max-age=60, s-maxage=300, stale-while-revalidate=600/ },
    ];

    for (const c of cases) {
      const beforeCalls = counts[c.bucket];
      const first = await originalFetch(`${baseUrl}${c.path}`);
      assert.equal(first.status, 200, `Expected 200 on first ${c.path}`);
      assert.equal(first.headers.get("x-data-source"), "live", `Expected live on first ${c.path}`);
      assert.match(first.headers.get("cache-control") || "", c.cacheControl, `Bad Cache-Control on ${c.path}`);
      assert.equal(counts[c.bucket], beforeCalls + 1);

      const second = await originalFetch(`${baseUrl}${c.path}`);
      assert.equal(second.status, 200, `Expected 200 on cached ${c.path}`);
      assert.equal(second.headers.get("x-data-source"), "cache", `Expected cache on second ${c.path}`);
      assert.match(second.headers.get("cache-control") || "", c.cacheControl);
      assert.equal(counts[c.bucket], beforeCalls + 1, `Expected zero extra upstream calls for ${c.path}`);
    }

    // /api/corridors reuses warm bikeData cache with zero extra live fetch
    const corridorsRes = await originalFetch(`${baseUrl}/api/corridors`);
    assert.equal(corridorsRes.status, 200);
    assert.equal(corridorsRes.headers.get("x-data-source"), "cache");
    assert.equal(counts.live, 2); // 1 for /api/bike-data + 1 for /bike/api/counts?request=live

    // /api/aggregated-stats and /api/bike-history-query expose X-Data-Source headers
    const aggRes = await originalFetch(`${baseUrl}/api/aggregated-stats`);
    assert.equal(aggRes.status, 200);
    assert.equal(aggRes.headers.get("x-data-source"), "reconciled");
    const aggRes2 = await originalFetch(`${baseUrl}/api/aggregated-stats`);
    assert.equal(aggRes2.status, 200);
    assert.equal(aggRes2.headers.get("x-data-source"), "memory");

    const histQueryRes = await originalFetch(`${baseUrl}/api/bike-history-query?featureID=CB1101&startDate=20250101&endDate=20250103`);
    assert.equal(histQueryRes.status, 200);
    assert.equal(histQueryRes.headers.get("x-data-source"), "live");
  });

  it("coalesces concurrent cold requests to /api/bike-data and /api/corridors into one upstream fetch", async () => {
    let liveFetchCount = 0;
    let releaseUpstream!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseUpstream = resolve;
    });

    installUpstreamMock(async (url) => {
      if (url.includes("request=live")) {
        liveFetchCount++;
        await gate;
        return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const p1 = originalFetch(`${baseUrl}/api/bike-data`);
    const p2 = originalFetch(`${baseUrl}/api/bike-data`);
    const p3 = originalFetch(`${baseUrl}/api/corridors`);

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(liveFetchCount, 1, "Concurrent cold requests must coalesce into a single upstream fetch");
    releaseUpstream();

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(liveFetchCount, 1);

    // Subsequent call after completion hits warm cache
    const r4 = await originalFetch(`${baseUrl}/api/bike-data`);
    assert.equal(r4.status, 200);
    assert.equal(r4.headers.get("x-data-source"), "cache");
    assert.equal(liveFetchCount, 1);
  });

  it("enforces separate TTLs in mobilityProxyCache (10s for live vs 300s for devices)", async () => {
    let liveCalls = 0;
    let deviceCalls = 0;
    installUpstreamMock((url) => {
      if (url.includes("request=live")) {
        liveCalls++;
        return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      }
      if (url.includes("request=devices")) {
        deviceCalls++;
        return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
    await originalFetch(`${baseUrl}/bike/api/counts?request=devices`);
    assert.equal(liveCalls, 1);
    assert.equal(deviceCalls, 1);

    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 15_000;
    try {
      const liveAfter15s = await originalFetch(`${baseUrl}/bike/api/counts?request=live`);
      assert.equal(liveAfter15s.status, 200);
      assert.equal(liveAfter15s.headers.get("x-data-source"), "live");
      assert.equal(liveCalls, 2);

      const devicesAfter15s = await originalFetch(`${baseUrl}/bike/api/counts?request=devices`);
      assert.equal(devicesAfter15s.status, 200);
      assert.equal(devicesAfter15s.headers.get("x-data-source"), "cache");
      assert.equal(deviceCalls, 1);
    } finally {
      Date.now = realDateNow;
    }
  });
});

describe("ETag / If-None-Match / 304 Not Modified regression tests", () => {
  beforeEach(() => {
    resetServerStateForTesting();
    resetAggregatedStatsCacheForTesting();
    resetWeatherCache();
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("emits ETag headers and returns 304 Not Modified for matching If-None-Match across cacheable endpoints", async () => {
    installUpstreamMock((url) => {
      if (url.includes("open-meteo.com")) return new Response(JSON.stringify(MOCK_WEATHER), { status: 200 });
      if (url.includes("request=live")) return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      if (url.includes("request=devices")) return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      if (url.includes("request=history")) return new Response(JSON.stringify(MOCK_HISTORY), { status: 200 });
      return new Response("Not Found", { status: 404 });
    });

    const stableAcrossLiveAndCache = [
      "/api/bike-data",
      "/api/bike-devices",
      "/api/bike-history",
      "/bike/api/counts?request=live",
      "/api-docs/openapi.json",
      "/api-docs/swagger.css",
      "/api-docs/swagger-init.js",
    ];

    for (const endpoint of stableAcrossLiveAndCache) {
      const initial = await rawHttpGet(endpoint);
      assert.equal(initial.status, 200, `Expected 200 for ${endpoint}`);
      const etagHeader = initial.headers.etag;
      const etag = typeof etagHeader === "string" ? etagHeader : "";
      assert.ok(etag.length > 0, `Expected ETag header on ${endpoint}`);
      assert.ok(initial.body.length > 0);

      // Matching ETag -> 304 Not Modified with empty body
      const notModified = await rawHttpGet(endpoint, { "If-None-Match": etag });
      assert.equal(notModified.status, 304, `Expected 304 for matching ETag on ${endpoint}`);
      assert.equal(notModified.body, "");
      assert.equal(notModified.headers.etag, etag);

      // Mismatched ETag -> 200 OK with full body
      const mismatch = await rawHttpGet(endpoint, { "If-None-Match": 'W/"definitely-stale-etag"' });
      assert.equal(mismatch.status, 200, `Expected 200 for mismatched ETag on ${endpoint}`);
      assert.equal(mismatch.body.length, initial.body.length);
    }

    // /api/weather and /api/aggregated-stats embed `source` in their JSON payload,
    // so live->cache / reconciled->memory transitions emit a fresh ETag (200),
    // and subsequent warm-cache conditional GETs return 304 Not Modified.
    const aggCacheFile = path.join(TEMP_CWD, "data", "history", "aggregated-stats-v2.json");
    if (fs.existsSync(aggCacheFile)) {
      fs.unlinkSync(aggCacheFile);
    }
    resetAggregatedStatsCacheForTesting();
    for (const spec of [
      { endpoint: "/api/weather", firstSource: "live", warmSource: "cache" },
      { endpoint: "/api/aggregated-stats", firstSource: "reconciled", warmSource: "memory" },
    ]) {
      const coldRes = await rawHttpGet(spec.endpoint);
      assert.equal(coldRes.status, 200);
      assert.equal(coldRes.headers["x-data-source"], spec.firstSource);
      const coldEtag = String(coldRes.headers.etag || "");
      assert.ok(coldEtag.length > 0);

      const warmRes = await rawHttpGet(spec.endpoint, { "If-None-Match": coldEtag });
      assert.equal(warmRes.status, 200, `Expected 200 when source transitions on ${spec.endpoint}`);
      assert.equal(warmRes.headers["x-data-source"], spec.warmSource);
      const warmEtag = String(warmRes.headers.etag || "");
      assert.ok(warmEtag.length > 0 && warmEtag !== coldEtag);

      const notModified = await rawHttpGet(spec.endpoint, { "If-None-Match": warmEtag });
      assert.equal(notModified.status, 304, `Expected 304 for warm ETag on ${spec.endpoint}`);
      assert.equal(notModified.body, "");
      assert.equal(notModified.headers.etag, warmEtag);
    }

    // Matching ETag with explicit Cache-Control: no-cache bypasses 304 and returns 200
    const firstSpec = await rawHttpGet("/api-docs/openapi.json");
    const specEtag = String(firstSpec.headers.etag || "");
    const forcedRevalidate = await rawHttpGet("/api-docs/openapi.json", {
      "If-None-Match": specEtag,
      "Cache-Control": "no-cache",
    });
    assert.equal(forcedRevalidate.status, 200);
    assert.equal(forcedRevalidate.headers["cache-control"], "public, max-age=300");

    // /api/healthz stays strictly no-store
    const healthRes = await rawHttpGet("/api/healthz");
    assert.equal(healthRes.headers["cache-control"], "no-store");
  });

  it("returns 200 (not 304) with a new ETag when warm live cache transitions to stale-cache on upstream outage", async () => {
    let healthy = true;
    installUpstreamMock((url) => {
      if (!healthy) return new Response("Upstream Down", { status: 503 });
      if (url.includes("request=live")) return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      return new Response("Not Found", { status: 404 });
    });

    const liveRes = await rawHttpGet("/api/bike-data");
    assert.equal(liveRes.status, 200);
    assert.equal(liveRes.headers["x-data-source"], "live");
    const liveEtag = String(liveRes.headers.etag || "");
    assert.ok(liveEtag.length > 0);

    const realDateNow = Date.now;
    healthy = false;
    Date.now = () => realDateNow() + 20_000;
    try {
      const staleRes = await rawHttpGet("/api/bike-data", { "If-None-Match": liveEtag });
      assert.equal(staleRes.status, 200, "Must not return 304 when transitioning from live to stale-cache");
      assert.equal(staleRes.headers["x-data-source"], "stale-cache");
      const staleEtag = String(staleRes.headers.etag || "");
      assert.ok(staleEtag.length > 0 && staleEtag !== liveEtag, "stale-cache response must emit a distinct ETag");
      const staleJson = JSON.parse(staleRes.body);
      assert.equal(staleJson.stale, true);
      assert.equal(staleJson.data.CB1142.day_cnt, 5210);
    } finally {
      Date.now = realDateNow;
    }
  });
});

describe("Upstream error-fallback & cache-poisoning regression tests", () => {
  beforeEach(() => {
    resetServerStateForTesting();
    resetAggregatedStatsCacheForTesting();
    resetWeatherCache();
    globalThis.fetch = originalFetch;
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects non-object, array, null, and malformed JSON HTTP 200 payloads without poisoning caches", async () => {
    const badPayloads = ["{broken-json", "null", "[]", '"just-a-string"', "42"];

    for (const raw of badPayloads) {
      resetServerStateForTesting();
      installUpstreamMock(() => new Response(raw, { status: 200, headers: { "Content-Type": "application/json" } }));

      for (const endpoint of [
        "/api/bike-data",
        "/api/bike-devices",
        "/api/bike-history",
        "/bike/api/counts?request=live",
      ]) {
        const res = await originalFetch(`${baseUrl}${endpoint}`);
        assert.equal(res.status, 502, `Expected 502 for bad payload ${raw} on ${endpoint}`);
        const body = await res.json();
        assert.equal(typeof body.error, "string");
      }

      const health = await (await originalFetch(`${baseUrl}/api/healthz`)).json();
      assert.equal(health.caches.bikeData.warm, false);
      assert.equal(health.caches.bikeDevices.warm, false);
      assert.equal(health.caches.bikeHistory.warm, false);
    }
  });

  it("preserves warm caches and serves stale-cache when upstream returns malformed/array HTTP 200 after TTL", async () => {
    let healthy = true;
    installUpstreamMock((url) => {
      if (!healthy) {
        return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("request=live")) return new Response(JSON.stringify(MOCK_LIVE), { status: 200 });
      if (url.includes("request=devices")) return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      if (url.includes("request=history")) return new Response(JSON.stringify(MOCK_HISTORY), { status: 200 });
      return new Response("Not Found", { status: 404 });
    });

    assert.equal((await originalFetch(`${baseUrl}/api/bike-data`)).status, 200);
    assert.equal((await originalFetch(`${baseUrl}/api/bike-devices`)).status, 200);
    assert.equal((await originalFetch(`${baseUrl}/api/bike-history`)).status, 200);

    const realDateNow = Date.now;
    healthy = false;
    Date.now = () => realDateNow() + 3_700_000;
    try {
      const liveStale = await originalFetch(`${baseUrl}/api/bike-data`);
      assert.equal(liveStale.status, 200);
      assert.equal(liveStale.headers.get("x-data-source"), "stale-cache");
      assert.equal((await liveStale.json()).data.CB1142.day_cnt, 5210);

      const devStale = await originalFetch(`${baseUrl}/api/bike-devices`);
      assert.equal(devStale.status, 200);
      assert.equal(devStale.headers.get("x-data-source"), "stale-cache");
      assert.equal((await devStale.json()).features.length, 2);

      const histStale = await originalFetch(`${baseUrl}/api/bike-history`);
      assert.equal(histStale.status, 200);
      assert.equal(histStale.headers.get("x-data-source"), "stale-cache");
      assert.match(histStale.headers.get("cache-control") || "", /max-age=60, stale-while-revalidate=3600/);
      assert.deepEqual((await histStale.json()).data.CB1101, [120, 145, 160]);

      // /api/corridors & /api/export.csv also degrade to stale-cache and preserve formula escaping
      const corridorsStale = await originalFetch(`${baseUrl}/api/corridors`);
      assert.equal(corridorsStale.status, 200);
      assert.equal(corridorsStale.headers.get("x-data-source"), "stale-cache");
      assert.equal((await corridorsStale.json()).stale, true);

      const csvStale = await originalFetch(`${baseUrl}/api/export.csv`);
      assert.equal(csvStale.status, 200);
      assert.equal(csvStale.headers.get("x-data-source"), "stale-cache");
      assert.ok((await csvStale.text()).includes(`"'=CMD|'calc'!A0"`));
    } finally {
      Date.now = realDateNow;
    }
  });

  it("weatherEngine rejects corrupt JSON/null payloads and preserves warm cache on failed SWR refresh", async () => {
    let clock = 1_700_000_000_000;

    for (const badBody of ["{invalid", "null", "[]", "123"]) {
      resetWeatherCache();
      const report = await getBrusselsWeather({
        fetchFn: (async () => new Response(badBody, { status: 200 })) as typeof fetch,
        nowFn: () => clock,
      });
      assert.equal(report.source, "fallback");
      assert.equal(getWeatherCacheStatus(clock).warm, false);
      assert.equal(getCachedWeatherSnapshot(), null);
    }

    // Warm cache, expire TTL, fail background revalidation -> warm cache stays intact
    const okFetch = (async () => new Response(JSON.stringify(MOCK_WEATHER), { status: 200 })) as typeof fetch;
    const warm = await getBrusselsWeather({ fetchFn: okFetch, nowFn: () => clock });
    assert.equal(warm.source, "live");
    assert.equal(warm.temperature, 20.5);

    clock += WEATHER_CACHE_TTL_MS + 1_000;
    const failFetch = (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch;
    const stale = await getBrusselsWeather({ fetchFn: failFetch, nowFn: () => clock });
    assert.equal(stale.source, "stale-cache");
    assert.equal(stale.stale, true);
    assert.equal(stale.temperature, 20.5);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(getCachedWeatherSnapshot()?.temperature, 20.5);
  });
});

describe("Data-layer validation tests (stations, historyStorage & weatherEngine)", () => {
  beforeEach(() => {
    resetAggregatedStatsCacheForTesting();
    resetWeatherCache();
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("rejects truncated/corrupt aggregated-stats-v2.json disk cache even when schemaVersion and month match", async () => {
    const cacheFile = path.join(TEMP_CWD, "data", "history", "aggregated-stats-v2.json");
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const currentMonthName = monthNames[new Date().getUTCMonth()];

    const invalidDiskPayloads = [
      { schemaVersion: "v2-verified-2026", currentMonthName, dottedScatterData: [], perYearTotals: [], ytdTotal: 1, projectedFullYear: 2 },
      { schemaVersion: "v2-verified-2026", currentMonthName, dottedScatterData: new Array(12).fill({}), perYearTotals: [], ytdTotal: 1, projectedFullYear: 2 },
      { schemaVersion: "v2-verified-2026", currentMonthName, dottedScatterData: new Array(12).fill({}), perYearTotals: [{ year: "2026", total: 1 }], ytdTotal: "NaN", projectedFullYear: 2 },
    ];

    for (const payload of invalidDiskPayloads) {
      resetAggregatedStatsCacheForTesting();
      fs.writeFileSync(cacheFile, JSON.stringify(payload), "utf-8");
      const stats = await getAggregatedStats(null);
      assert.equal(stats.source, "reconciled", "Truncated disk cache must be rejected and recomputed");
      assert.equal(stats.dottedScatterData.length, 12);
      assert.ok(stats.perYearTotals.length >= 8);
      assert.equal(Number.isFinite(stats.ytdTotal), true);
    }
  });

  it("validates sanitizeDateRange leap days and getHistoricalCounts prototype/traversal counter IDs", async () => {
    assert.deepEqual(sanitizeDateRange("20240229", "20240229"), {
      startDate: "20240229",
      endDate: "20240229",
    });

    const defaults = sanitizeDateRange(undefined, undefined);
    // 2025 is not a leap year -> Feb 29 falls back safely
    assert.equal(sanitizeDateRange("20250229", "20250229").endDate, defaults.endDate);

    globalThis.fetch = (async () => {
      throw new Error("Offline test");
    }) as typeof fetch;

    for (const unsafeId of ["__proto__", "constructor", "../CB1101", "CB1101 ", ""]) {
      const res = await getHistoricalCounts(unsafeId, "20240229", "20240301");
      assert.equal(res.meta.featureID, "CB1101", `Expected fallback CB1101 for unsafe ID '${unsafeId}'`);
      assert.equal(res.source, "synthetic");
      assert.equal(res.meta.recordCount, 2);
    }
  });

  it("verifies station photo assets exist on disk, unique coordinates/streets, and full registry parity", () => {
    assert.equal(STATIONS.length, 18);
    assert.equal(CORRIDORS.length, 6);
    assert.equal(Object.keys(COUNTER_PHOTOS).length, 18);

    const coordKeys = new Set<string>();
    const streets = new Set<string>();
    for (const station of STATIONS) {
      assert.equal(VALID_COUNTERS.has(station.id), true);
      assert.equal(STATION_MAP[station.id], station);
      assert.equal(SHORT_STATION_LABELS[station.id], station.shortLabel);
      assert.equal(STATION_DAILY_BASELINES[station.id], station.peakDayBikes);
      assert.ok(COUNTER_PHOTOS[station.id]);

      const coordKey = `${station.coordinates.lat.toFixed(4)},${station.coordinates.lng.toFixed(4)}`;
      assert.equal(coordKeys.has(coordKey), false, `Duplicate coordinates for ${station.id}: ${coordKey}`);
      coordKeys.add(coordKey);

      assert.equal(streets.has(station.street), false, `Duplicate street for ${station.id}: ${station.street}`);
      streets.add(station.street);

      const diskPath = path.join(REPO_ROOT, "public", station.photo.replace(/^\//, ""));
      assert.equal(fs.existsSync(diskPath), true, `Missing station asset: ${diskPath}`);
      assert.ok(fs.statSync(diskPath).size > 1024, `Station asset unexpectedly small: ${diskPath}`);
    }
  });

  it("validates server cold-fallback CSV counter IDs belong strictly to canonical VALID_COUNTERS", async () => {
    resetServerStateForTesting();
    installUpstreamMock(() => new Response("Down", { status: 503 }));
    const csvRes = await originalFetch(`${baseUrl}/api/export.csv`);
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get("x-data-source"), "fallback");

    const rows = (await csvRes.text()).trim().split("\r\n").slice(1);
    assert.equal(rows.length, VALID_COUNTERS.size);
    for (const row of rows) {
      const featureId = row.split(",")[0];
      assert.equal(VALID_COUNTERS.has(featureId), true, `Non-canonical counter ID in fallback CSV: ${featureId}`);
    }
  });

  it("clamps malformed nested Open-Meteo arrays and validates deterministic fallback invariants", () => {
    const parsed = parseOpenMeteoResponse({
      current: {
        temperature_2m: 18,
        relative_humidity_2m: 250,
        cloud_cover: -20,
        wind_speed_10m: 25,
        wind_gusts_10m: 10, // lower than sustained wind -> must clamp >= windSpeed
        rain: -3,
        precipitation: -1,
        is_day: false,
      },
      hourly: {
        time: "2026-09-15T10:00", // non-array
        temperature_2m: null,
      },
    });
    assert.equal(parsed.humidity, 100);
    assert.equal(parsed.cloudCover, 0);
    assert.equal(parsed.windGusts, 25);
    assert.equal(parsed.rain, 0);
    assert.equal(parsed.precipitation, 0);
    assert.equal(parsed.isDay, false);
    assert.equal(parsed.hourly.length, 0);

    const fb = buildDeterministicFallbackWeather(Date.UTC(2026, 8, 15, 10, 30, 0));
    assert.equal(fb.source, "fallback");
    assert.equal(fb.stale, true);
    assert.equal(fb.hourly.length, 24);
    assert.ok(fb.bestRideWindow);
    assert.ok(fb.gearTips.length > 0);
    assert.ok(fb.rideabilityScore >= 0 && fb.rideabilityScore <= 100);
    for (const h of fb.hourly) {
      assert.match(h.time, /^\d{4}-\d{2}-\d{2}T\d{2}:00$/);
      assert.ok(h.rideabilityScore >= 0 && h.rideabilityScore <= 100);
      assert.ok(h.windGusts >= h.windSpeed);
    }
  });
});
