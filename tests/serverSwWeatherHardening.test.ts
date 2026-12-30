import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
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
  resetServerStateForTesting,
} = serverModule;

import {
  computeRideabilityScore,
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
  resetWeatherCache,
  type HourlyForecastPoint,
} from "../src/services/weatherEngine.ts";

const originalFetch = globalThis.fetch;
const SW_PATH = path.resolve(process.cwd(), "public", "sw.js");

function makeHourlyPoint(hour: number, overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: `2026-07-28T${String(hour).padStart(2, "0")}:00`,
    temperature: 18,
    precipitationProbability: 10,
    precipitation: 0,
    windSpeed: 10,
    windGusts: 15,
    weatherCode: 1,
    isDay: true,
    rideabilityScore: 88,
    rideabilityTier: "Optimal",
    ...overrides,
  };
}

function createSwHarness(options?: {
  throwOpen?: boolean;
  throwClone?: boolean;
}) {
  const swCode = fs.readFileSync(SW_PATH, "utf8");
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  let skipWaitingCalled = false;
  let fetchCalls: Request[] = [];
  let fetchImpl: (req: Request) => Promise<Response | null> = async () => null;

  const makeBasicResponse = (body: BodyInit | null, init: ResponseInit = {}): Response => {
    const res = new Response(body, init);
    Object.defineProperty(res, "type", { value: "basic", configurable: true });
    if (options?.throwClone) {
      Object.defineProperty(res, "clone", {
        value: () => {
          throw new TypeError("Body already disturbed or locked");
        },
        configurable: true,
      });
    }
    return res;
  };

  const makeCache = (name: string) => ({
    async match(key: Request | string) {
      const k = typeof key === "string" ? key : key.url;
      return store.get(name)?.get(k) ?? undefined;
    },
    async put(key: Request | string, value: Response) {
      const k = typeof key === "string" ? key : key.url;
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map();
        store.set(name, bucket);
      }
      bucket.set(k, value);
    },
    async delete(key: Request | string) {
      const k = typeof key === "string" ? key : key.url;
      return store.get(name)?.delete(k) ?? false;
    },
    async keys() {
      return Array.from(store.get(name)?.keys() ?? []).map((u) => new Request(u));
    },
    async addAll(paths: string[]) {
      for (const p of paths) {
        const absUrl = new URL(p, "https://fb.netdev.be").href;
        let bucket = store.get(name);
        if (!bucket) {
          bucket = new Map();
          store.set(name, bucket);
        }
        bucket.set(absUrl, makeBasicResponse(`body:${absUrl}`, { status: 200 }));
      }
    },
  });

  const sandbox = {
    URL,
    Headers,
    Response,
    Request,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Math,
    Promise,
    JSON,
    caches: {
      async open(name: string) {
        if (options?.throwOpen) throw new Error("CacheStorage unavailable");
        if (!store.has(name)) store.set(name, new Map());
        return makeCache(name);
      },
      async keys() {
        return Array.from(store.keys());
      },
      async delete(name: string) {
        return store.delete(name);
      },
    },
    fetch: (req: Request) => {
      fetchCalls.push(req);
      return fetchImpl(req);
    },
    self: {
      location: { origin: "https://fb.netdev.be" },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      async skipWaiting() {
        skipWaitingCalled = true;
      },
      clients: {
        async claim() {
          // noop
        },
      },
    },
  };

  vm.runInNewContext(swCode, sandbox, { filename: "public/sw.js" });

  return {
    store,
    makeBasicResponse,
    get skipWaitingCalled() {
      return skipWaitingCalled;
    },
    get fetchCalls() {
      return fetchCalls;
    },
    setFetchImpl(fn: (req: Request) => Promise<Response | null>) {
      fetchImpl = fn;
    },
    async dispatchInstall() {
      const pending: Promise<unknown>[] = [];
      const handler = listeners.get("install");
      assert.ok(handler, "install listener must be registered");
      handler({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
      await Promise.all(pending);
    },
    async dispatchFetch(
      url: string,
      opts?: { method?: string; mode?: RequestMode; headers?: Record<string, string> },
    ): Promise<Response | null> {
      const handler = listeners.get("fetch");
      assert.ok(handler, "fetch listener must be registered");
      const req = new Request(url, {
        method: opts?.method ?? "GET",
        headers: opts?.headers,
      });
      if (opts?.mode) {
        Object.defineProperty(req, "mode", { value: opts.mode, configurable: true });
      }
      let responded: Promise<Response> | null = null;
      const background: Promise<unknown>[] = [];
      handler({
        request: req,
        respondWith: (p: Promise<Response>) => {
          responded = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          background.push(p);
        },
      });
      const result = responded ? await responded : null;
      await Promise.all(background);
      return result;
    },
  };
}

describe("server.ts hardening: error headers, method precedence, IP validation, Retry-After & bounds", () => {
  let server: http.Server;
  let baseUrl: string;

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
  });

  it("validates Fastly IPv6 strictly and guards missing req.socket in getClientIp", () => {
    assert.equal(isTrustedFastlyProxyIp("2a04:4e40::1"), true);
    assert.equal(isTrustedFastlyProxyIp("2a04:4e42:10::abcd"), true);
    assert.equal(isTrustedFastlyProxyIp("2a04:4e40:notanip"), false);
    assert.equal(isTrustedFastlyProxyIp("2a04:4e42::xyz"), false);
    assert.equal(getClientIp({ headers: {} } as any), "unknown");
  });

  it("emits security headers on 400/413/415 body errors and returns 405 before parsing disallowed methods", async () => {
    const assertSecurityHeaders = (res: Response) => {
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.ok(res.headers.get("content-security-policy"), "CSP header must be present");
      assert.ok(res.headers.get("permissions-policy"), "Permissions-Policy header must be present");
      assert.equal(res.headers.get("x-powered-by"), null);
    };

    const badJson = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https, http" },
      body: "{bad json",
    });
    assert.equal(badJson.status, 400);
    assertSecurityHeaders(badJson);
    assert.match(badJson.headers.get("strict-transport-security") || "", /max-age=31536000/);

    const tooLarge = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(40_000) }),
    });
    assert.equal(tooLarge.status, 413);
    assertSecurityHeaders(tooLarge);

    const badCharset = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=invalid-charset" },
      body: "{}",
    });
    assert.equal(badCharset.status, 415);
    assertSecurityHeaders(badCharset);
    assert.equal((await badCharset.json()).error, "Unsupported Media Type");

    const disallowedWithBadBody = await originalFetch(`${baseUrl}/api/chat`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    assert.equal(disallowedWithBadBody.status, 405);
    assert.equal(disallowedWithBadBody.headers.get("allow"), "GET, HEAD, POST, OPTIONS");
    assertSecurityHeaders(disallowedWithBadBody);
  });

  it("sets Retry-After header on 429 burst rate-limit responses", async () => {
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 HardeningTest",
      "X-Forwarded-For": "198.51.100.77",
    };

    for (let i = 0; i < 6; i++) {
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({ messages: [] }),
      });
      assert.equal(res.status, 400);
    }

    const limited = await originalFetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(limited.status, 429);
    const retryAfter = Number(limited.headers.get("retry-after"));
    assert.equal(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60, true);
  });

  it("clamps non-finite, negative, and null upstream counts in /api/corridors", async () => {
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) return originalFetch(input, init);
      return new Response(
        JSON.stringify({
          data: {
            CB1142: { day_cnt: -50, hour_cnt: "Infinity", year_cnt: NaN, cnt_time: "2026-07-28T10:00" },
            CB1143: null,
            CB1101: { day_cnt: 100, hour_cnt: 10, year_cnt: 5000 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const res = await originalFetch(`${baseUrl}/api/corridors`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.regionalTotals.dayCount, 100);
    assert.equal(body.regionalTotals.hourCount, 10);
    assert.equal(body.regionalTotals.yearCount, 5000);
    assert.equal(Number.isFinite(body.corridors[0].shareOfRegionPct), true);
  });
});

describe("public/sw.js hardening: bypass encoding, Range, private/Set-Cookie/Vary, shell refresh & clone errors", () => {
  it("bypasses encoded paths, malformed percent-encoding, trailing slashes, and Range requests", async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () => sw.makeBasicResponse("ok", { status: 200 }));

    for (const p of [
      "/api/%61dmin/backfill",
      "/api/%E0%A4%A",
      "/api/healthz/",
      "/api/export.csv/",
      "/api/maps-loader.js/",
    ]) {
      assert.equal(await sw.dispatchFetch(`https://fb.netdev.be${p}`), null, `must bypass ${p}`);
    }

    assert.equal(
      await sw.dispatchFetch("https://fb.netdev.be/images/counters/CB1101.webp", {
        headers: { Range: "bytes=0-99" },
      }),
      null,
    );
    assert.equal(sw.fetchCalls.length, 0);
  });

  it("evicts cached entries on Cache-Control: private or Set-Cookie and skips Vary: *", async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ v: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await sw.dispatchFetch("https://fb.netdev.be/api/private-test");
    await sw.dispatchFetch("https://fb.netdev.be/api/cookie-test");
    assert.equal(sw.store.get("fb-bxl-api-v4")?.has("https://fb.netdev.be/api/private-test"), true);
    assert.equal(sw.store.get("fb-bxl-api-v4")?.has("https://fb.netdev.be/api/cookie-test"), true);

    sw.setFetchImpl(async (req) => {
      if (req.url.includes("private-test")) {
        return sw.makeBasicResponse(JSON.stringify({ v: 2 }), {
          status: 200,
          headers: { "Cache-Control": "private, max-age=60" },
        });
      }
      if (req.url.includes("cookie-test")) {
        return sw.makeBasicResponse(JSON.stringify({ v: 2 }), {
          status: 200,
          headers: { "Set-Cookie": "sid=demo; Path=/; HttpOnly" },
        });
      }
      return sw.makeBasicResponse(JSON.stringify({ v: 2 }), {
        status: 200,
        headers: { Vary: "Accept-Encoding, *" },
      });
    });

    await sw.dispatchFetch("https://fb.netdev.be/api/private-test");
    await sw.dispatchFetch("https://fb.netdev.be/api/cookie-test");
    await sw.dispatchFetch("https://fb.netdev.be/api/vary-star");

    const apiCache = sw.store.get("fb-bxl-api-v4")!;
    assert.equal(apiCache.has("https://fb.netdev.be/api/private-test"), false);
    assert.equal(apiCache.has("https://fb.netdev.be/api/cookie-test"), false);
    assert.equal(apiCache.has("https://fb.netdev.be/api/vary-star"), false);
  });

  it("refreshes cached app shell on HTML navigation and falls back on null/5xx responses", async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse("<html>fresh-shell</html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
    );

    const onlineRes = await sw.dispatchFetch("https://fb.netdev.be/analytics", { mode: "navigate" });
    assert.equal(await onlineRes?.text(), "<html>fresh-shell</html>");
    assert.equal(sw.store.get("fb-bxl-static-v4")?.has("https://fb.netdev.be/"), true);

    // Non-HTML navigation must not overwrite cached HTML shell
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse("not html", {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      }),
    );
    await sw.dispatchFetch("https://fb.netdev.be/raw", { mode: "navigate" });
    assert.equal(
      await sw.store.get("fb-bxl-static-v4")?.get("https://fb.netdev.be/")?.clone().text(),
      "<html>fresh-shell</html>",
    );

    // 503 and null responses fall back to cached shell
    sw.setFetchImpl(async () => sw.makeBasicResponse("down", { status: 503 }));
    const fallback503 = await sw.dispatchFetch("https://fb.netdev.be/map", { mode: "navigate" });
    assert.equal(fallback503?.status, 200);
    assert.equal(await fallback503?.clone().text(), "<html>fresh-shell</html>");

    sw.setFetchImpl(async () => null);
    const fallbackNull = await sw.dispatchFetch("https://fb.netdev.be/map", { mode: "navigate" });
    assert.equal(fallbackNull?.status, 200);
  });

  it("returns live responses when response.clone() throws and completes install if CacheStorage fails", async () => {
    const swClone = createSwHarness({ throwClone: true });
    swClone.setFetchImpl(async () => swClone.makeBasicResponse("live-asset", { status: 200 }));

    const immRes = await swClone.dispatchFetch("https://fb.netdev.be/assets/main-123.js");
    assert.equal(immRes?.status, 200);
    assert.equal(await immRes?.text(), "live-asset");

    const swrRes = await swClone.dispatchFetch("https://fb.netdev.be/images/counters/CB1101.webp");
    assert.equal(swrRes?.status, 200);
    assert.equal(await swrRes?.text(), "live-asset");

    const swNoCache = createSwHarness({ throwOpen: true });
    await swNoCache.dispatchInstall();
    assert.equal(swNoCache.skipWaitingCalled, true);
  });
});

describe("weatherEngine hardening: meteorological clamping, WMO validation & hourly array alignment", () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it("clamps extreme sentinel values across parse, score, best window, and gear tips", () => {
    const report = parseOpenMeteoResponse({
      current: {
        time: "   ",
        temperature_2m: 999,
        apparent_temperature: -999,
        relative_humidity_2m: 150,
        wind_speed_10m: 9999,
        wind_gusts_10m: 50000,
        rain: 9999,
        precipitation: 50000,
        cloud_cover: -20,
        weather_code: 999,
      },
      hourly: {
        time: ["2026-07-28T10:00", null as unknown as string, "2026-07-28T12:00"],
        temperature_2m: [15, -500, 22.4],
        precipitation_probability: [10, 99, 30],
        precipitation: [0, 50, 0.5],
        wind_speed_10m: [8, 999, 12],
        wind_gusts_10m: [12, 9999, 18],
        weather_code: [1, 95, -5],
        is_day: [1, 0, 1],
      },
    });

    assert.equal(report.temperature, 55);
    assert.equal(report.apparentTemperature, -45);
    assert.equal(report.humidity, 100);
    assert.equal(report.windSpeed, 250);
    assert.equal(report.windGusts, 250);
    assert.equal(report.rain, 250);
    assert.equal(report.precipitation, 250);
    assert.equal(report.cloudCover, 0);
    assert.equal(report.weatherCode, 1); // out-of-range 999 falls back instead of clamping to thunderstorm 99
    assert.notEqual(report.updatedAt.trim(), "");
    assert.equal(Number.isFinite(Date.parse(report.updatedAt)), true);

    // Second valid entry at idx=2 must remain aligned to index 2 values (not shifted to index 1)
    assert.equal(report.hourly.length, 2);
    assert.equal(report.hourly[1].time, "2026-07-28T12:00");
    assert.equal(report.hourly[1].temperature, 22.4);
    assert.equal(report.hourly[1].precipitationProbability, 30);
    assert.equal(report.hourly[1].windSpeed, 12);
    assert.equal(report.hourly[1].weatherCode, 1);

    const score = computeRideabilityScore({
      temperature: -999,
      precipitation: 9999,
      windSpeed: 9999,
      windGusts: 9999,
      weatherCode: 999,
    });
    assert.ok(score.score >= 0 && score.score <= 100);

    const singleWindow = computeBestRideWindow([
      makeHourlyPoint(14, { temperature: 999, windGusts: 9999 }),
    ]);
    assert.equal(singleWindow?.avgTemperature, 55);
    assert.equal(singleWindow?.maxWindGusts, 250);

    const tips = computeCyclistGearTips(
      {
        temperature: 999,
        apparentTemperature: 999,
        rain: 0,
        precipitation: 0,
        windSpeed: 9999,
        windGusts: 9999,
        cloudCover: 0,
        weatherCode: 0,
        isDay: true,
      },
      [],
    );
    assert.ok(tips.some((t) => /gusts up to 250 km\/h/.test(t)));
  });

  it("ignores non-array hourly fields instead of indexing strings and trims currentTimeIso", () => {
    const report = parseOpenMeteoResponse({
      current: { temperature_2m: 19, wind_speed_10m: 9, weather_code: 1 },
      hourly: {
        time: ["2026-07-28T10:00"],
        temperature_2m: "12345" as unknown as number[],
        precipitation_probability: "99" as unknown as number[],
        wind_speed_10m: { 0: 77 } as unknown as number[],
      },
    });
    assert.equal(report.hourly.length, 1);
    assert.equal(report.hourly[0].temperature, 19);
    assert.equal(report.hourly[0].precipitationProbability, 10);
    assert.equal(report.hourly[0].windSpeed, 9);

    const best = computeBestRideWindow(
      [
        makeHourlyPoint(8, { rideabilityScore: 99 }),
        makeHourlyPoint(11, { rideabilityScore: 80 }),
        makeHourlyPoint(12, { rideabilityScore: 82 }),
      ],
      "  2026-07-28T11:00  ",
    );
    assert.equal(best?.startLabel, "11:00");
    assert.equal(best?.endLabel, "13:00");
  });
});
