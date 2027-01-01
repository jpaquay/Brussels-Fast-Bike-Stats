import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import type { AddressInfo } from "node:net";

process.env.SKIP_STANDALONE_START = "1";
process.env.GEMINI_API_KEY = "test-placeholder-key-r89";
process.env.ADMIN_API_TOKEN = "test-admin-token-r89";

const {
  app,
  resetServerStateForTesting,
} = await import("../server.ts");

import { fetchWithRetry } from "../src/services/fetchWithRetry.ts";
import { isLikelyPii, sanitizeAnalyticsParams } from "../src/services/analytics.ts";
import {
  escapeCsvField,
  formatCorridorReportAsJson,
  neutralizeCsvFormula,
} from "../src/services/corridorIntelligence.ts";
import {
  getHistoricalCounts,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
  sanitizeHistoryRecords,
} from "../src/services/historyStorage.ts";
import {
  computeBestRideWindow,
  getBrusselsWeather,
  resetWeatherCache,
} from "../src/services/weatherEngine.ts";

function makeBasicResponse(
  body: BodyInit | null,
  init: ResponseInit & { type?: ResponseType } = {},
): Response {
  const res = new Response(body, init);
  Object.defineProperty(res, "type", { value: init.type ?? "basic" });
  return res;
}

function createMockSwHarness(origin = "https://fb.netdev.be") {
  const swPath = path.resolve(process.cwd(), "public", "sw.js");
  const code = fs.readFileSync(swPath, "utf8");
  const listeners = new Map<string, (event: any) => void>();
  const cacheStores = new Map<string, Map<string, Response>>();
  const fetchCalls: string[] = [];

  let mockFetchImpl: (req: any) => Promise<Response> = async () =>
    makeBasicResponse(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  const makeCache = (store: Map<string, Response>) => ({
    async match(req: any) {
      const key = typeof req === "string" ? req : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req: any, res: Response) {
      const key = typeof req === "string" ? req : req.url;
      store.set(key, res.clone());
    },
    async delete(req: any) {
      const key = typeof req === "string" ? req : req.url;
      return store.delete(key);
    },
    async keys() {
      return Array.from(store.keys()).map((url) => ({ url }));
    },
    async addAll() {},
  });

  const cachesMock = {
    async open(name: string) {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      return makeCache(cacheStores.get(name)!);
    },
    async keys() {
      return Array.from(cacheStores.keys());
    },
    async delete(name: string) {
      return cacheStores.delete(name);
    },
  };

  const sandbox: Record<string, any> = {
    URL,
    Headers,
    Response,
    Request,
    Set,
    Map,
    Date,
    Number,
    Array,
    Boolean,
    String,
    RegExp,
    JSON,
    caches: cachesMock,
    fetch: async (req: any) => {
      const url = typeof req === "string" ? req : req.url;
      fetchCalls.push(url);
      return mockFetchImpl(req);
    },
    self: {
      location: { origin },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type: string, fn: (event: any) => void) => {
        listeners.set(type, fn);
      },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "public/sw.js" });

  async function dispatchFetch(
    urlPath: string,
    opts?: { method?: string; mode?: string; cache?: string; headers?: Record<string, string> },
  ) {
    const fetchHandler = listeners.get("fetch");
    assert.ok(fetchHandler, "SW must register fetch listener");
    const url = urlPath.startsWith("http") ? urlPath : `${origin}${urlPath}`;
    const headers = new Headers(opts?.headers || {});
    const req = {
      url,
      method: opts?.method || "GET",
      mode: opts?.mode || "cors",
      cache: opts?.cache || "default",
      headers,
    };
    let responsePromise: Promise<Response> | null = null;
    const waitUntilPromises: Promise<unknown>[] = [];
    fetchHandler({
      request: req,
      respondWith(p: Promise<Response>) {
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(Promise.resolve(p));
      },
    });
    const response = responsePromise ? await responsePromise : null;
    await Promise.allSettled(waitUntilPromises);
    return { handled: responsePromise !== null, response };
  }

  async function dispatchActivate() {
    const activateHandler = listeners.get("activate");
    assert.ok(activateHandler, "SW must register activate listener");
    const waitUntilPromises: Promise<unknown>[] = [];
    activateHandler({
      waitUntil(p: Promise<unknown>) {
        waitUntilPromises.push(Promise.resolve(p));
      },
    });
    await Promise.all(waitUntilPromises);
  }

  return {
    cacheStores,
    fetchCalls,
    setFetch(fn: (req: any) => Promise<Response>) {
      mockFetchImpl = fn;
    },
    dispatchFetch,
    dispatchActivate,
  };
}

describe("[BFBS-HARDEN-R89] Deep audit: services, public/sw.js & server.ts", () => {
  describe("1. src/services/fetchWithRetry.ts — single-read signal & hostile addEventListener", () => {
    const originalFetch = globalThis.fetch;

    after(() => {
      globalThis.fetch = originalFetch;
    });

    it("reads init.signal getter only once across retries", async () => {
      let signalReads = 0;
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) {
          return new Response("err", { status: 503 });
        }
        return new Response("ok", { status: 200 });
      }) as typeof fetch;

      const controller = new AbortController();
      const init: RequestInit = {};
      Object.defineProperty(init, "signal", {
        enumerable: true,
        get() {
          signalReads++;
          if (signalReads > 1) {
            throw new Error("signal getter must not be read twice");
          }
          return controller.signal;
        },
      });

      const res = await fetchWithRetry("https://example.test/api", init, {
        retries: 2,
        retryDelayMs: 0,
        timeoutMs: 500,
      });
      assert.equal(res.status, 200);
      assert.equal(calls, 2);
      assert.equal(signalReads, 1);
    });

    it("propagates a throwing addEventListener on caller signal immediately without retrying", async () => {
      let calls = 0;
      let listenerCalls = 0;
      globalThis.fetch = (async () => {
        calls++;
        return new Response("ok", { status: 200 });
      }) as typeof fetch;

      const hostileSignal = {
        aborted: false,
        reason: undefined,
        addEventListener() {
          listenerCalls++;
          throw new Error("listener exploded");
        },
        removeEventListener() {},
      } as unknown as AbortSignal;

      await assert.rejects(
        () =>
          fetchWithRetry(
            "https://example.test/data",
            { signal: hostileSignal },
            { retries: 3, retryDelayMs: 5000, timeoutMs: 250 },
          ),
        /listener exploded/,
      );
      assert.equal(listenerCalls, 1);
      assert.equal(calls, 0);
    });
  });

  describe("2. src/services/analytics.ts — multi-pass URL-decoded PII & bearer token filtering", () => {
    it("detects single/double URL-encoded IPv4, IPv6, OAuth tokens, and Bearer tokens", () => {
      assert.equal(isLikelyPii("192%2e168%2e1%2e1"), true);
      assert.equal(isLikelyPii("192%252e168%252e1%252e1"), true);
      assert.equal(isLikelyPii("2001%3adb8%3a%3a1"), true);
      assert.equal(isLikelyPii("ya29%2eabcdef123456"), true);
      assert.equal(isLikelyPii("Bearer tok_sample_123456789"), true);
      assert.equal(isLikelyPii("bearer%20tok_sample_123456789"), true);
      assert.equal(isLikelyPii("bearer%2520tok_sample_123456789"), true);

      // Safe values remain accepted
      assert.equal(isLikelyPii("50%"), false);
      assert.equal(isLikelyPii("CB1142"), false);
      assert.equal(isLikelyPii("petite-ceinture"), false);
    });

    it("strips encoded IP/token values from sanitizeAnalyticsParams", () => {
      const clean = sanitizeAnalyticsParams("station_open", {
        station_id: "192%252e168%252e0%252e10",
        corridor_id: "bearer%20sampletoken12345",
        source_surface: "dashboard",
      });
      assert.deepEqual(clean, { source_surface: "dashboard" });
    });
  });

  describe("3. src/services/corridorIntelligence.ts — bidi/VT/FF CSV neutralization & safe generatedAt", () => {
    it("neutralizes Unicode bidi/format marks and standalone VT/FF prefixes", () => {
      assert.equal(neutralizeCsvFormula("\u200e=SUM(A1)"), "'\u200e=SUM(A1)");
      assert.equal(neutralizeCsvFormula("\u200f+1+2"), "'\u200f+1+2");
      assert.equal(neutralizeCsvFormula("\u202e@CMD()"), "'\u202e@CMD()");
      assert.equal(neutralizeCsvFormula("\u2066-5"), "'\u2066-5");
      assert.equal(neutralizeCsvFormula("\x0bvalue"), "'\x0bvalue");
      assert.equal(neutralizeCsvFormula("\x0cvalue"), "'\x0cvalue");
      assert.equal(escapeCsvField("\u202e=1+1"), "'\u202e=1+1");
      assert.equal(neutralizeCsvFormula("CB1142"), "CB1142");
    });

    it("falls back safely when report.generatedAt getter throws in formatCorridorReportAsJson", () => {
      const hostileReport: Record<string, unknown> = {
        get generatedAt() {
          throw new Error("boom");
        },
        stations: [],
      };
      const out = formatCorridorReportAsJson(hostileReport as any);
      const parsed = JSON.parse(out);
      assert.equal(parsed.schema, "fb.netdev.be/corridor-intelligence/v1");
      assert.equal(typeof parsed.generatedAt, "string");
      assert.ok(Number.isFinite(Date.parse(parsed.generatedAt)));
    });
  });

  describe("4. src/services/historyStorage.ts — sparse getter array, zero-day snapshot & HTML live response", () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      resetAggregatedStatsCacheForTesting();
    });

    after(() => {
      globalThis.fetch = originalFetch;
      resetAggregatedStatsCacheForTesting();
    });

    it("survives throwing getters inside series arrays in sanitizeHistoryRecords", () => {
      const hostileArr: unknown[] = [];
      hostileArr.length = 3;
      hostileArr[0] = 120;
      Object.defineProperty(hostileArr, 1, {
        enumerable: true,
        get() {
          throw new Error("element getter threw");
        },
      });
      hostileArr[2] = 240;

      const cleaned = sanitizeHistoryRecords({ CB1101: hostileArr }, "CB1101");
      assert.deepEqual(cleaned, { CB1101: [120, 240] });
    });

    it("does not lock out today's snapshot when year_cnt > 0 but day_cnt === 0", async () => {
      const tmpToday = new Date().toISOString().slice(0, 10);
      const snapPath = path.join(os.tmpdir(), "bbbc-data", "snapshots", `${tmpToday}.json`);
      const localSnapPath = path.join(process.cwd(), "data", "snapshots", `${tmpToday}.json`);
      const existedLocal = fs.existsSync(localSnapPath);
      const existedTmp = fs.existsSync(snapPath);
      const prevLocal = existedLocal ? fs.readFileSync(localSnapPath, "utf8") : null;
      const prevTmp = existedTmp ? fs.readFileSync(snapPath, "utf8") : null;

      try {
        await persistDailySnapshotIfNeeded({
          CB1101: { year_cnt: 500000, day_cnt: 0, hour_cnt: 0 },
        });
        await persistDailySnapshotIfNeeded({
          CB1101: { year_cnt: 500100, day_cnt: 100, hour_cnt: 25 },
        });
        const writtenPath = fs.existsSync(localSnapPath)
          ? localSnapPath
          : fs.existsSync(snapPath)
            ? snapPath
            : null;
        assert.ok(writtenPath, "Expected non-zero snapshot to be persisted after zero-day attempt");
        const parsed = JSON.parse(fs.readFileSync(writtenPath!, "utf8"));
        assert.equal(parsed.totalDayCnt, 100);
      } finally {
        if (prevLocal !== null) fs.writeFileSync(localSnapPath, prevLocal, "utf8");
        else if (!existedLocal && fs.existsSync(localSnapPath)) fs.unlinkSync(localSnapPath);
        if (prevTmp !== null) fs.writeFileSync(snapPath, prevTmp, "utf8");
        else if (!existedTmp && fs.existsSync(snapPath)) fs.unlinkSync(snapPath);
      }
    });

    it("cancels body and ignores HTML 200 responses from live Mobility history API", async () => {
      let cancelled = false;
      globalThis.fetch = (async () => {
        const res = new Response("<html>error</html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
        const origBody = res.body;
        if (origBody) {
          const origCancel = origBody.cancel.bind(origBody);
          origBody.cancel = () => {
            cancelled = true;
            return origCancel();
          };
        }
        return res;
      }) as typeof fetch;

      const result = await getHistoricalCounts("CB1101", "20260101", "20260103");
      assert.equal(result.source, "synthetic");
      assert.equal(cancelled, true);
    });
  });

  describe("5. src/services/weatherEngine.ts — strict boolean isDay & throwing payload getters", () => {
    beforeEach(() => {
      resetWeatherCache();
    });

    it("does not award daylight bonus to truthy non-boolean isDay values in computeBestRideWindow", () => {
      const basePoints = [
        {
          time: "2026-06-15T10:00",
          temperature: 18,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 5,
          windGusts: 8,
          weatherCode: 1,
          isDay: "false" as unknown as boolean,
          rideabilityScore: 80,
          rideabilityTier: "Optimal" as const,
        },
        {
          time: "2026-06-15T11:00",
          temperature: 18,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 5,
          windGusts: 8,
          weatherCode: 1,
          isDay: "false" as unknown as boolean,
          rideabilityScore: 80,
          rideabilityTier: "Optimal" as const,
        },
        {
          time: "2026-06-15T12:00",
          temperature: 18,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 5,
          windGusts: 8,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: "Optimal" as const,
        },
        {
          time: "2026-06-15T13:00",
          temperature: 18,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 5,
          windGusts: 8,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: "Optimal" as const,
        },
      ];
      const window = computeBestRideWindow(basePoints);
      assert.ok(window);
      assert.equal(window!.startTime, "2026-06-15T12:00");
    });

    it("falls back cleanly when Open-Meteo JSON object has throwing getters", async () => {
      const report = await getBrusselsWeather({
        fetchFn: (async () => ({
          ok: true,
          status: 200,
          async json() {
            const obj = {};
            Object.defineProperty(obj, "current", {
              get() {
                throw new Error("hostile getter");
              },
            });
            return obj;
          },
        })) as unknown as typeof fetch,
      });
      assert.equal(report.source, "fallback");
      assert.equal(report.stale, true);
    });
  });

  describe("6. public/sw.js — matrix params, canonical routing, poisoned HTML eviction & header strip", () => {
    it("bypasses matrix-parameterized NEVER_CACHE paths", async () => {
      const sw = createMockSwHarness();
      for (const p of [
        "/api/admin;v=1",
        "/api/admin;v=1/backfill",
        "/api/ai;foo=bar",
        "/api/healthz;x=1",
        "/api/export.csv;dl=1",
        "/sw.js;v=4",
      ]) {
        const res = await sw.dispatchFetch(p);
        assert.equal(res.handled, false, `Expected SW to bypass matrix path ${p}`);
      }
    });

    it("routes //api/* and /%61pi/* to networkFirstApi", async () => {
      const sw = createMockSwHarness();
      sw.setFetch(async () =>
        makeBasicResponse(JSON.stringify({ value: 42 }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Encoding": "gzip",
            "Content-Length": "999",
          },
        }),
      );
      const doubleSlash = await sw.dispatchFetch("//api/bike-data");
      assert.equal(doubleSlash.handled, true);
      assert.equal(doubleSlash.response?.status, 200);

      const encodedApi = await sw.dispatchFetch("/%61pi/bike-data");
      assert.equal(encodedApi.handled, true);
      assert.equal(encodedApi.response?.status, 200);

      const apiCache = sw.cacheStores.get("fb-bxl-api-v4");
      assert.ok(apiCache);
      for (const cached of apiCache!.values()) {
        assert.equal(cached.headers.get("content-encoding"), null);
        assert.equal(cached.headers.get("content-length"), null);
        assert.ok(cached.headers.get("x-sw-cached-at"));
      }
    });

    it("evicts poisoned HTML/XHTML entries from API_CACHE on activate and from STATIC_CACHE on read", async () => {
      const sw = createMockSwHarness();
      const freshStamp = String(Date.now());
      sw.cacheStores.set(
        "fb-bxl-api-v4",
        new Map([
          [
            "https://fb.netdev.be/api/bike-data",
            makeBasicResponse("<html>poisoned</html>", {
              status: 200,
              headers: { "Content-Type": "text/html", "x-sw-cached-at": freshStamp },
            }),
          ],
          [
            "https://fb.netdev.be/api/weather",
            makeBasicResponse(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "Content-Type": "application/json", "x-sw-cached-at": freshStamp },
            }),
          ],
        ]),
      );

      await sw.dispatchActivate();
      const apiCache = sw.cacheStores.get("fb-bxl-api-v4")!;
      assert.equal(apiCache.has("https://fb.netdev.be/api/bike-data"), false);
      assert.equal(apiCache.has("https://fb.netdev.be/api/weather"), true);

      sw.cacheStores.set(
        "fb-bxl-static-v4",
        new Map([
          [
            "https://fb.netdev.be/assets/app.js",
            makeBasicResponse("<!doctype html>", {
              status: 200,
              headers: { "Content-Type": "application/xhtml+xml" },
            }),
          ],
        ]),
      );
      sw.setFetch(async () =>
        makeBasicResponse("console.log('ok');", {
          status: 200,
          headers: { "Content-Type": "application/javascript" },
        }),
      );

      const assetRes = await sw.dispatchFetch("/assets/app.js");
      assert.equal(assetRes.handled, true);
      assert.equal(await assetRes.response?.text(), "console.log('ok');");
    });

    it("fails closed (does not cache) when response headers.get throws", async () => {
      const sw = createMockSwHarness();
      sw.setFetch(async () => {
        const res = makeBasicResponse(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
        Object.defineProperty(res, "headers", {
          value: {
            get() {
              throw new Error("hostile headers");
            },
          },
        });
        return res;
      });
      const out = await sw.dispatchFetch("/api/bike-data");
      assert.equal(out.handled, true);
      assert.equal(out.response?.status, 200);
      assert.equal(sw.cacheStores.get("fb-bxl-api-v4")?.size ?? 0, 0);
    });
  });

  describe("7. server.ts — OPTIONS preflight bypass, upstream body cancel & active CSV content-types", () => {
    let server: http.Server;
    let baseUrl: string;
    const originalFetch = globalThis.fetch;

    before(async () => {
      resetServerStateForTesting();
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
      resetServerStateForTesting();
      globalThis.fetch = originalFetch;
    });

    after(async () => {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("allows CORS OPTIONS preflight on /api/chat without consuming AI burst quota or requiring UA", async () => {
      for (let i = 0; i < 8; i++) {
        const res = await originalFetch(`${baseUrl}/api/chat`, {
          method: "OPTIONS",
          headers: {
            Origin: "https://fb.netdev.be",
            "Access-Control-Request-Method": "POST",
            "User-Agent": "",
          },
        });
        assert.equal(res.status, 204);
        assert.equal(res.headers.get("access-control-allow-origin"), "https://fb.netdev.be");
      }

      // Subsequent POST should still hit validation (400), NOT 429 burst limit
      const postRes = await originalFetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 TestBrowser",
        },
        body: JSON.stringify({ messages: [] }),
      });
      assert.equal(postRes.status, 400);
    });

    it("cancels upstream body and rejects application/xml and javascript CSV proxy responses", async () => {
      for (const ct of ["application/xml", "text/javascript", "application/javascript", "application/ecmascript"]) {
        let cancelled = false;
        globalThis.fetch = (async () => {
          const res = new Response("alert(1)", {
            status: 200,
            headers: { "Content-Type": ct },
          });
          if (res.body) {
            const origCancel = res.body.cancel.bind(res.body);
            res.body.cancel = () => {
              cancelled = true;
              return origCancel();
            };
          }
          return res;
        }) as typeof fetch;

        const res = await originalFetch(`${baseUrl}/bike/api/counts?request=live&outputFormat=csv`);
        assert.equal(res.status, 502, `Expected 502 for upstream Content-Type ${ct}`);
        assert.equal(cancelled, true, `Expected unread body cancel for Content-Type ${ct}`);
      }
    });

    it("cancels upstream error response bodies on /api/bike-data, /api/bike-devices, and /api/bike-history", async () => {
      for (const endpoint of ["/api/bike-data", "/api/bike-devices", "/api/bike-history"]) {
        let cancelled = false;
        globalThis.fetch = (async () => {
          const res = new Response("upstream boom", { status: 503 });
          if (res.body) {
            const origCancel = res.body.cancel.bind(res.body);
            res.body.cancel = () => {
              cancelled = true;
              return origCancel();
            };
          }
          return res;
        }) as typeof fetch;

        const res = await originalFetch(`${baseUrl}${endpoint}`);
        assert.equal(res.status, 502, `Expected 502 for ${endpoint}`);
        assert.equal(cancelled, true, `Expected body cancel for ${endpoint}`);
      }
    });
  });
});
