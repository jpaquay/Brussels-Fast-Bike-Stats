import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

// Prevent server.ts from binding PORT=3000 or starting Vite middleware during tests
process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-never-called";
process.env.ADMIN_API_TOKEN = "test-placeholder-admin-token";

const serverModule = await import("../server.ts");
const {
  app,
  GEMINI_FLASH_MODEL,
  GEMINI_LIVE_MODEL,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  getClientIp,
  isTrustedFastlyProxyIp,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resetServerStateForTesting,
} = serverModule;

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

const MOCK_BIKE_LIVE = {
  data: {
    CB1142: { day_cnt: 5210, hour_cnt: 420, year_cnt: 1245000, cnt_time: "2026-07-28T16:15:00+02:00" },
    CB1101: { day_cnt: 4890, hour_cnt: 390, year_cnt: 1180000, cnt_time: "2026-07-28T16:15:00+02:00" },
    CJM90: { day_cnt: 4780, hour_cnt: 375, year_cnt: 1120000, cnt_time: "2026-07-28T16:15:00+02:00" },
    CB1599: { day_cnt: 3450, hour_cnt: 260, year_cnt: 840000, cnt_time: "2026-07-28T16:15:00+02:00" },
  },
};

const MOCK_DEVICES = {
  type: "FeatureCollection",
  features: [
    {
      id: "CB1142",
      type: "Feature",
      properties: { device_name: "CB1142", road_en: "=CMD|'/C calc'!A0" },
    },
    {
      id: "CB1101",
      type: "Feature",
      properties: { device_name: "CB1101", road_en: "+SUM(A1:A5)" },
    },
    {
      id: "CJM90",
      type: "Feature",
      properties: { device_name: "CJM90", road_en: "-2+3, Rue de la Loi" },
    },
    {
      id: "CB1599",
      type: "Feature",
      properties: { device_name: "CB1599", road_en: "@HYPERLINK(\"http://evil\")" },
    },
  ],
};

const MOCK_OPEN_METEO = {
  current: {
    time: "2026-07-28T16:00",
    temperature_2m: 21.5,
    apparent_temperature: 21.0,
    relative_humidity_2m: 45,
    wind_speed_10m: 9.5,
    wind_gusts_10m: 16.0,
    rain: 0.0,
    precipitation: 0.0,
    cloud_cover: 20,
    weather_code: 1,
    is_day: 1,
  },
  hourly: {
    time: ["2026-07-28T16:00", "2026-07-28T17:00", "2026-07-28T18:00"],
    temperature_2m: [21.5, 22.0, 20.5],
    precipitation_probability: [5, 10, 15],
    precipitation: [0, 0, 0],
    wind_speed_10m: [9.5, 10.0, 11.0],
    wind_gusts_10m: [16.0, 17.0, 18.0],
    weather_code: [1, 1, 2],
    is_day: [1, 1, 1],
  },
};

function installUpstreamFetchMock(
  handler: (url: string) => Response | Promise<Response>
): void {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }
    return handler(url);
  }) as typeof fetch;
}

describe("server.ts: Offline BFF API, Security Guardrails & Resilience Tests", () => {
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
    delete process.env.DISABLE_HOST_CHECK;
    delete process.env.LIVE_WS_URL;
    process.env.NODE_ENV = "test";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.LIVE_WS_URL;
    process.env.NODE_ENV = "test";
  });

  it("GET /api/healthz returns status, uptime, cache status, FinOps quota, and zero secrets", async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.ok(!bodyText.includes("test-placeholder-key"), "Must never leak GEMINI_API_KEY");
    assert.ok(!bodyText.includes("test-placeholder-admin-token"), "Must never leak ADMIN_API_TOKEN");

    const data = JSON.parse(bodyText);
    assert.equal(data.status, "ok");
    assert.equal(typeof data.uptimeSeconds, "number");
    assert.equal(data.finops.globalDailyLimit, 350);
    assert.equal(data.finops.perIpDailyLimit, 30);
    assert.equal(data.finops.perIpBurstPerMin, 6);
    assert.equal(data.caches.bikeData.warm, false);
    assert.equal(data.caches.weather.warm, false);
  });

  it("GET /api/weather returns Rideability Score, Best 2-Hour Window, gear tips & legacy fields", async () => {
    installUpstreamFetchMock((url) => {
      if (url.includes("open-meteo.com")) {
        return new Response(JSON.stringify(MOCK_OPEN_METEO), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await originalFetch(`${baseUrl}/api/weather`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-data-source"), "live");
    const data = await res.json();
    assert.equal(data.city, "Brussels, Belgium");
    assert.equal(data.temperature, 21.5);
    assert.equal(data.rideabilityTier, "Optimal");
    assert.ok(data.rideabilityScore >= 80);
    assert.ok(data.bestRideWindow);
    assert.ok(Array.isArray(data.gearTips) && data.gearTips.length > 0);
    assert.equal(data.hourly.length, 3);
  });

  it("GET /api/corridors aggregates live telemetry and falls back safely when upstream fails", async () => {
    installUpstreamFetchMock((url) => {
      if (url.includes("request=live")) {
        return new Response(JSON.stringify(MOCK_BIKE_LIVE), { status: 200 });
      }
      return new Response("Error", { status: 503 });
    });

    const liveRes = await originalFetch(`${baseUrl}/api/corridors`);
    assert.equal(liveRes.status, 200);
    const liveData = await liveRes.json();
    assert.equal(liveData.source, "live");
    assert.ok(liveData.corridors.length >= 6);
    assert.equal(liveData.corridors[0].id, "petite-ceinture");
    assert.equal(liveData.regionalTotals.dayCount, 5210 + 4890 + 4780 + 3450);

    // Cold fallback when upstream fails
    resetServerStateForTesting();
    installUpstreamFetchMock(() => new Response("Down", { status: 503 }));
    const fallbackRes = await originalFetch(`${baseUrl}/api/corridors`);
    assert.equal(fallbackRes.status, 200);
    const fallbackData = await fallbackRes.json();
    assert.equal(fallbackData.source, "fallback");
    assert.equal(fallbackData.stale, true);
    assert.ok(fallbackData.regionalTotals.dayCount > 0);
  });

  it("GET /api/export.csv neutralizes formula injection (=, +, -, @, whitespace/Unicode) per RFC-4180", async () => {
    // Unit verification of sanitizeCsvCell
    assert.equal(sanitizeCsvCell("=CMD|'/C calc'!A0"), `"'=CMD|'/C calc'!A0"`);
    assert.equal(sanitizeCsvCell("+1+1"), `"'+1+1"`);
    assert.equal(sanitizeCsvCell("-2+3"), `"'-2+3"`);
    assert.equal(sanitizeCsvCell("@SUM(A1)"), `"'@SUM(A1)"`);
    assert.equal(sanitizeCsvCell(" =CMD()"), `"' =CMD()"`);
    assert.equal(sanitizeCsvCell("\u00a0+1+1"), `"'\u00a0+1+1"`);
    assert.equal(sanitizeCsvCell("\ufeff=1+1"), `"'\ufeff=1+1"`);
    assert.equal(sanitizeCsvCell("\t=1+1"), `"'\t=1+1"`);
    assert.equal(sanitizeCsvCell("\tfoo"), `"'\tfoo"`);
    assert.equal(sanitizeCsvCell('Normal "quoted", value'), `'"Normal ""quoted"", value"'`.slice(1, -1));
    assert.equal(sanitizeCsvCell("CB1142"), "CB1142");

    // End-to-end CSV export with malicious upstream road names
    installUpstreamFetchMock((url) => {
      if (url.includes("request=devices")) {
        return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      }
      if (url.includes("request=live")) {
        return new Response(JSON.stringify(MOCK_BIKE_LIVE), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    // Warm devices cache first so malicious road_en fields populate CSV
    const devRes = await originalFetch(`${baseUrl}/api/bike-devices`);
    assert.equal(devRes.status, 200);

    const csvRes = await originalFetch(`${baseUrl}/api/export.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get("content-type") || "", /text\/csv/i);
    const csvText = await csvRes.text();
    const lines = csvText.trim().split("\r\n");
    assert.equal(lines[0], "feature_id,corridor,road_name,day_cnt,hour_cnt,year_cnt,cnt_time,source");
    assert.ok(csvText.includes(`"'=CMD|'/C calc'!A0"`), "Expected = formula to be neutralized");
    assert.ok(csvText.includes(`"'+SUM(A1:A5)"`), "Expected + formula to be neutralized");
    assert.ok(csvText.includes(`"'-2+3, Rue de la Loi"`), "Expected - formula to be neutralized");
    assert.ok(csvText.includes(`"'@HYPERLINK(""http://evil"")"`), "Expected @ formula to be neutralized");
  });

  it("GET /api/bike-data and /api/bike-devices serve stale-cache (200) on upstream failure when warm", async () => {
    let upstreamHealthy = true;
    installUpstreamFetchMock((url) => {
      if (!upstreamHealthy) {
        return new Response("Upstream Down", { status: 503 });
      }
      if (url.includes("request=live")) {
        return new Response(JSON.stringify(MOCK_BIKE_LIVE), { status: 200 });
      }
      if (url.includes("request=devices")) {
        return new Response(JSON.stringify(MOCK_DEVICES), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    // Warm caches
    const live1 = await originalFetch(`${baseUrl}/api/bike-data`);
    assert.equal(live1.status, 200);
    assert.equal(live1.headers.get("x-data-source"), "live");

    const dev1 = await originalFetch(`${baseUrl}/api/bike-devices`);
    assert.equal(dev1.status, 200);
    assert.equal(dev1.headers.get("x-data-source"), "live");

    // Advance Date.now past both TTLs (10s for bike-data, 1h for devices) and simulate upstream outage
    const realDateNow = Date.now;
    upstreamHealthy = false;
    Date.now = () => realDateNow() + 3_700_000;
    try {
      const staleLive = await originalFetch(`${baseUrl}/api/bike-data`);
      assert.equal(staleLive.status, 200);
      assert.equal(staleLive.headers.get("x-data-source"), "stale-cache");
      const staleLiveJson = await staleLive.json();
      assert.equal(staleLiveJson.stale, true);
      assert.equal(staleLiveJson.data.CB1142.day_cnt, 5210);

      const staleDev = await originalFetch(`${baseUrl}/api/bike-devices`);
      assert.equal(staleDev.status, 200);
      assert.equal(staleDev.headers.get("x-data-source"), "stale-cache");
      const staleDevJson = await staleDev.json();
      assert.equal(staleDevJson.stale, true);
      assert.equal(staleDevJson.features.length, 4);
    } finally {
      Date.now = realDateNow;
    }

    // Cold failure still returns 502
    resetServerStateForTesting();
    const coldFail = await originalFetch(`${baseUrl}/api/bike-data`);
    assert.equal(coldFail.status, 502);
  });

  it("blocks bot User-Agents on /api/chat with 403 Forbidden", async () => {
    const botRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "curl/8.5.0",
      },
      body: JSON.stringify({ messages: [{ role: "user", text: "hi" }] }),
    });
    assert.equal(botRes.status, 403);
    const json = await botRes.json();
    assert.equal(json.error, "Forbidden");
  });

  it("enforces 6 req/min burst rate limit on /api/chat with 429 Too Many Requests ($0 LLM cost)", async () => {
    // Send empty messages so requests pass guardrails, return 400 before calling Gemini,
    // and trigger the 6 req/min burst limiter on the 7th request.
    for (let i = 0; i < 6; i++) {
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 TestBrowser",
        },
        body: JSON.stringify({ messages: [] }),
      });
      assert.equal(res.status, 400, `Request ${i + 1} should reach validation (400)`);
    }

    const seventh = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 TestBrowser",
      },
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(seventh.status, 429);
    const json = await seventh.json();
    assert.equal(json.error, "Too Many Requests");
  });

  it("enforces production origin/host allow-list (403 on unauthorized host, 200 on fb.netdev.be)", async () => {
    process.env.NODE_ENV = "production";

    const blockedRes = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: {
        "X-Forwarded-Host": "attacker.example.com",
      },
    });
    assert.equal(blockedRes.status, 403);

    const allowedRes = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: {
        "X-Forwarded-Host": "fb.netdev.be",
      },
    });
    assert.equal(allowedRes.status, 200);
  });

  it("grounds Gracq AI systemInstruction with live Brussels totals, top 3 counters, weather & lang", async () => {
    installUpstreamFetchMock((url) => {
      if (url.includes("request=live")) {
        return new Response(JSON.stringify(MOCK_BIKE_LIVE), { status: 200 });
      }
      if (url.includes("open-meteo.com")) {
        return new Response(JSON.stringify(MOCK_OPEN_METEO), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    await originalFetch(`${baseUrl}/api/bike-data`);
    await originalFetch(`${baseUrl}/api/weather`);

    const frPrompt = await buildGracqSystemInstruction("fr");
    assert.match(frPrompt, /French \(français\)/);
    assert.match(frPrompt, /CB1142:5210\/day/);
    assert.match(frPrompt, /CB1101:4890\/day/);
    assert.match(frPrompt, /CJM90:4780\/day/);
    assert.match(frPrompt, /21\.5°C/);
    assert.match(frPrompt, /Rideability \d+\/100/);

    const nlPrompt = await buildGracqSystemInstruction("nl");
    assert.match(nlPrompt, /Dutch \(Nederlands\)/);
  });

  it("exposes new endpoints and enhanced weather schema in /api-docs/openapi.json", async () => {
    const res = await originalFetch(`${baseUrl}/api-docs/openapi.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.paths["/api/healthz"]);
    assert.ok(spec.paths["/api/corridors"]);
    assert.ok(spec.paths["/api/export.csv"]);
    const weatherProps = spec.paths["/api/weather"].get.responses["200"].content["application/json"].schema.properties;
    assert.ok(weatherProps.rideabilityScore);
    assert.ok(weatherProps.bestRideWindow);
    assert.ok(weatherProps.gearTips);
    assert.ok(weatherProps.hourly);
  });

  it("unwraps Fastly edge hop in getClientIp() without allowing direct XFF spoofing", () => {
    assert.equal(isTrustedFastlyProxyIp("151.101.2.132"), true);
    assert.equal(isTrustedFastlyProxyIp("203.0.113.5"), false);

    // Behind Firebase Hosting (Fastly -> Cloud Run GFE): rightmost is Fastly PoP IP, client IP is hop -2
    const viaFastlyReq = {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.77, 151.101.2.132" },
      socket: { remoteAddress: "127.0.0.1" },
    } as any;
    assert.equal(getClientIp(viaFastlyReq), "198.51.100.77");

    // Direct .run.app with spoofed XFF: rightmost is attacker IP appended by GFE
    const directSpoofReq = {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.99" },
      socket: { remoteAddress: "127.0.0.1" },
    } as any;
    assert.equal(getClientIp(directSpoofReq), "203.0.113.99");
  });

  it("returns safe 400 JSON on malformed JSON, enforces strict CORS OPTIONS, and validates query params", async () => {
    const badJsonRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 TestBrowser",
      },
      body: "{malformed",
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get("content-type") || "", /application\/json/i);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.error, "Bad Request");

    const allowedCors = await originalFetch(`${baseUrl}/api/healthz`, {
      method: "OPTIONS",
      headers: { Origin: "https://fb.netdev.be" },
    });
    assert.equal(allowedCors.status, 204);
    assert.equal(allowedCors.headers.get("access-control-allow-origin"), "https://fb.netdev.be");

    const blockedCors = await originalFetch(`${baseUrl}/api/healthz`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(blockedCors.status, 204);
    assert.equal(blockedCors.headers.get("access-control-allow-origin"), null);

    const badHistoryFid = await originalFetch(`${baseUrl}/api/bike-history-query?featureID=../../etc/passwd`);
    assert.equal(badHistoryFid.status, 400);

    const badHistoryDate = await originalFetch(`${baseUrl}/api/bike-history-query?featureID=CB1101&startDate=bad`);
    assert.equal(badHistoryDate.status, 400);

    const badCountsFid = await originalFetch(`${baseUrl}/bike/api/counts?request=live&featureID=INVALID`);
    assert.equal(badCountsFid.status, 400);

    const missingHistoryFid = await originalFetch(`${baseUrl}/bike/api/counts?request=history`);
    assert.equal(missingHistoryFid.status, 400);
  });

  it("enforces strict brute-force rate limiting on POST /api/admin/backfill and serves self-hosted /api-docs/swagger.css", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await originalFetch(`${baseUrl}/api/admin/backfill`, {
        method: "POST",
        headers: { "X-Admin-Token": `wrong-token-${i}` },
      });
      assert.equal(r.status, 401);
    }
    const sixth = await originalFetch(`${baseUrl}/api/admin/backfill`, {
      method: "POST",
      headers: { "X-Admin-Token": "wrong-token-6" },
    });
    assert.equal(sixth.status, 429);

    const cssRes = await originalFetch(`${baseUrl}/api-docs/swagger.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("content-type") || "", /text\/css/i);
  });

  it("uses Live API model default, exposes /api/voice-config, and scopes direct Cloud Run access to /live WS only", async () => {
    assert.equal(GEMINI_LIVE_MODEL, "gemini-live-1");
    assert.notEqual(GEMINI_LIVE_MODEL, GEMINI_FLASH_MODEL);

    const unsetRes = await originalFetch(`${baseUrl}/api/voice-config`);
    assert.equal(unsetRes.status, 200);
    assert.deepEqual(await unsetRes.json(), { wsUrl: null });

    process.env.LIVE_WS_URL = "wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live";
    const setRes = await originalFetch(`${baseUrl}/api/voice-config`);
    assert.equal(setRes.status, 200);
    assert.deepEqual(await setRes.json(), {
      wsUrl: "wss://bbbc-backend-t6yqhzudmq-ew.a.run.app/live",
    });

    process.env.NODE_ENV = "production";
    const directRunReq = {
      headers: { host: "bbbc-backend-t6yqhzudmq-ew.a.run.app" },
    } as unknown as http.IncomingMessage;
    const rogueRunReq = {
      headers: { host: "evil-service-xyz-ew.a.run.app" },
    } as unknown as http.IncomingMessage;

    assert.equal(isAuthorizedProxyRequest(directRunReq), false);
    assert.equal(isAuthorizedLiveWsRequest(directRunReq), true);
    assert.equal(isAuthorizedLiveWsRequest(rogueRunReq), false);
  });

  it("returns 504 on cold upstream timeouts without leaking internal details", async () => {
    installUpstreamFetchMock(() => {
      const err = new Error("Simulated internal upstream timeout stack secret-path");
      err.name = "TimeoutError";
      throw err;
    });

    for (const endpoint of [
      "/api/bike-data",
      "/api/bike-devices",
      "/api/bike-history",
      "/bike/api/counts?request=live",
    ]) {
      const res = await originalFetch(`${baseUrl}${endpoint}`);
      assert.equal(res.status, 504, `Expected 504 for timed out ${endpoint}`);
      const text = await res.text();
      assert.ok(!text.includes("secret-path"), "Must not leak internal error message");
      assert.ok(!text.includes("Simulated internal"), "Must not leak raw error text");
      const json = JSON.parse(text);
      assert.match(json.error, /timed out/i);
    }
  });

  it("serves stale-cache (200) on /api/bike-history when warm and upstream fails", async () => {
    let healthy = true;
    installUpstreamFetchMock((url) => {
      if (!healthy) {
        return new Response("Upstream Down", { status: 503 });
      }
      if (url.includes("request=history")) {
        return new Response(JSON.stringify({ data: { CB1101: [10, 20] } }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const warmRes = await originalFetch(`${baseUrl}/api/bike-history`);
    assert.equal(warmRes.status, 200);
    assert.equal(warmRes.headers.get("x-data-source"), "live");

    const realDateNow = Date.now;
    healthy = false;
    Date.now = () => realDateNow() + 3_700_000;
    try {
      const staleRes = await originalFetch(`${baseUrl}/api/bike-history`);
      assert.equal(staleRes.status, 200);
      assert.equal(staleRes.headers.get("x-data-source"), "stale-cache");
      const staleJson = await staleRes.json();
      assert.equal(staleJson.stale, true);
      assert.deepEqual(staleJson.data.CB1101, [10, 20]);
    } finally {
      Date.now = realDateNow;
    }
  });

  it("rejects malformed date/request query params and non-string/empty LLM body params with 400", async () => {
    const browserHeaders = {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 TestBrowser",
    };

    const badStart = await originalFetch(`${baseUrl}/bike/api/counts?request=live&startDate=not-a-date`);
    assert.equal(badStart.status, 400);

    const badEnd = await originalFetch(`${baseUrl}/bike/api/counts?request=live&endDate=2026-01-01`);
    assert.equal(badEnd.status, 400);

    const arrayReq = await originalFetch(`${baseUrl}/bike/api/counts?request=live&request=devices`);
    assert.equal(arrayReq.status, 400);

    const objChatText = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ messages: [{ role: "user", text: { nested: true } }] }),
    });
    assert.equal(objChatText.status, 400);

    const objMapsPrompt = await originalFetch(`${baseUrl}/api/maps-chat`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ prompt: { bad: "object" } }),
    });
    assert.equal(objMapsPrompt.status, 400);

    const numImagePrompt = await originalFetch(`${baseUrl}/api/image`, {
      method: "POST",
      headers: browserHeaders,
      body: JSON.stringify({ prompt: 12345 }),
    });
    assert.equal(numImagePrompt.status, 400);

    for (const payload of [{}, { dataContext: null }, { dataContext: "" }, { dataContext: {} }, { dataContext: [] }]) {
      resetServerStateForTesting();
      const res = await originalFetch(`${baseUrl}/api/stats-analysis`, {
        method: "POST",
        headers: browserHeaders,
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for /api/stats-analysis payload ${JSON.stringify(payload)}`);
    }
  });
});
