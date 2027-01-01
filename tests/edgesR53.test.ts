import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  WEATHER_CACHE_TTL_MS,
  getBrusselsWeather,
  getCachedWeatherSnapshot,
  getWeatherCacheStatus,
  resetWeatherCache,
} from '../src/services/weatherEngine';
import {
  calculateEcologicalImpact,
  computeCorridorIntelligence,
  computeCorridorRollups,
  computeStationMomentum,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { STATIONS } from '../src/data/stations';

const ORIGIN = 'https://fb.netdev.be';

function createSwHarness() {
  const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
  const swCode = fs.readFileSync(swPath, 'utf8');

  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  let putAttempts = 0;

  let fetchImpl: (request: Request | string) => Promise<Response> = async () => {
    throw new TypeError('Offline');
  };

  function getOrCreateCache(name: string) {
    let entries = store.get(name);
    if (!entries) {
      entries = new Map<string, Response>();
      store.set(name, entries);
    }
    return {
      async match(req: Request | string) {
        const key = typeof req === 'string' ? new URL(req, ORIGIN).href : req.url;
        return entries!.get(key);
      },
      async put(req: Request | string, res: Response) {
        putAttempts += 1;
        const key = typeof req === 'string' ? new URL(req, ORIGIN).href : req.url;
        entries!.set(key, res);
      },
      async delete(req: Request | string) {
        const key = typeof req === 'string' ? new URL(req, ORIGIN).href : req.url;
        return entries!.delete(key);
      },
      async keys() {
        return Array.from(entries!.keys()).map((url) => new Request(url));
      },
      async addAll() {},
    };
  }

  const sandbox: Record<string, unknown> = {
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
    Set,
    Map,
    Promise,
    JSON,
    console,
    setTimeout,
    clearTimeout,
    fetch: (req: Request | string) => fetchImpl(req),
    caches: {
      open: async (name: string) => getOrCreateCache(name),
      keys: async () => Array.from(store.keys()),
      delete: async (name: string) => store.delete(name),
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(swCode, sandbox);

  function makeBasicResponse(body: BodyInit | null, init: ResponseInit = {}): Response {
    const res = new Response(body, init);
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  }

  async function dispatchFetch(
    urlOrRequest: string | { method: string; url: string; headers?: Headers; mode?: string; cache?: string },
    init: RequestInit = {},
  ): Promise<{ handled: boolean; response: Response | null }> {
    const handler = listeners.get('fetch');
    assert.ok(handler, 'fetch listener must be registered');
    const request =
      typeof urlOrRequest === 'string' ? new Request(urlOrRequest, init) : urlOrRequest;
    let responsePromise: Promise<Response> | null = null;
    const background: Promise<unknown>[] = [];
    handler({
      request,
      respondWith(promise: Promise<Response>) {
        responsePromise = Promise.resolve(promise);
      },
      waitUntil(promise: Promise<unknown>) {
        background.push(Promise.resolve(promise));
      },
    });
    if (!responsePromise) {
      return { handled: false, response: null };
    }
    const response = await responsePromise;
    await Promise.allSettled(background);
    return { handled: true, response };
  }

  return {
    sandbox,
    store,
    makeBasicResponse,
    dispatchFetch,
    get putAttempts() {
      return putAttempts;
    },
    setFetchImpl(fn: (req: Request | string) => Promise<Response>) {
      fetchImpl = fn;
    },
  };
}

function makeOpenMeteoPayload(temp: number, time = '2026-07-28T12:00') {
  return {
    current: {
      time,
      temperature_2m: temp,
      apparent_temperature: temp,
      relative_humidity_2m: 50,
      wind_speed_10m: 10,
      wind_gusts_10m: 15,
      rain: 0,
      precipitation: 0,
      cloud_cover: 20,
      weather_code: 1,
      is_day: 1,
    },
    hourly: {
      time: [time, '2026-07-28T13:00'],
      temperature_2m: [temp, temp + 1],
      precipitation_probability: [10, 15],
      precipitation: [0, 0],
      wind_speed_10m: [10, 12],
      wind_gusts_10m: [15, 18],
      weather_code: [1, 2],
      is_day: [1, 1],
    },
  };
}

describe('[BFBS-HARDEN-R53] public/sw.js traversal, auth/no-store & HTML poisoning hardening', () => {
  it('blocks encoded dot-segments, backslashes, multi-encoded bypasses, and non-string pathnames', () => {
    const sw = createSwHarness();
    const isBypassedPath = sw.sandbox.isBypassedPath as (pathname: unknown) => boolean;
    assert.equal(typeof isBypassedPath, 'function');

    // Non-string inputs fail closed
    assert.equal(isBypassedPath(null), true);
    assert.equal(isBypassedPath(undefined), true);
    assert.equal(isBypassedPath(42), true);

    // Raw & percent-encoded dot-segment traversal into bypassed paths
    assert.equal(isBypassedPath('/api/foo/../admin/backfill'), true);
    assert.equal(isBypassedPath('/api/foo/%2e%2e/admin/backfill'), true);
    assert.equal(isBypassedPath('/api/foo/%252e%252e/healthz'), true);
    assert.equal(isBypassedPath('/api/./export.csv'), true);
    assert.equal(isBypassedPath('/api/corridors/../../live'), true);
    assert.equal(isBypassedPath('/api\\admin\\backfill'), true);

    // Triple-encoded sensitive segment decoded across bounded passes
    assert.equal(isBypassedPath('/api/%252561dmin/backfill'), true);
    // Excessive nested encoding (> 5 layers) fails closed
    assert.equal(isBypassedPath('/api/%25252525252561dmin/backfill'), true);

    // Legitimate public read-only API paths remain cacheable
    assert.equal(isBypassedPath('/api/corridors'), false);
    assert.equal(isBypassedPath('/api/weather'), false);
    assert.equal(isBypassedPath('/api/bike-data'), false);
  });

  it('bypasses SW cache completely for Authorization, request.cache=no-store, and URL credentials', async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ secret: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const withAuth = await sw.dispatchFetch(`${ORIGIN}/api/corridors`, {
      headers: { Authorization: 'Bearer test-token' },
    });
    assert.equal(withAuth.handled, false);

    const withNoStore = await sw.dispatchFetch(`${ORIGIN}/api/corridors`, {
      cache: 'no-store',
    });
    assert.equal(withNoStore.handled, false);

    const withCreds = await sw.dispatchFetch({
      method: 'GET',
      url: 'https://user:pass@fb.netdev.be/api/corridors',
      headers: new Headers(),
      mode: 'cors',
      cache: 'default',
    });
    assert.equal(withCreds.handled, false);

    assert.equal(sw.putAttempts, 0);

    // Ensure a previously cached anonymous response is NOT served to an Authorization request
    const seeded = await sw.dispatchFetch(`${ORIGIN}/api/corridors`);
    assert.equal(seeded.handled, true);
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has(`${ORIGIN}/api/corridors`), true);

    const authAfterSeed = await sw.dispatchFetch(`${ORIGIN}/api/corridors`, {
      headers: { authorization: 'Bearer another-token' },
    });
    assert.equal(authAfterSeed.handled, false);
  });

  it('refuses to cache text/html SPA fallback responses under immutable or static asset keys', async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );

    const immutableRes = await sw.dispatchFetch(`${ORIGIN}/assets/missing-hash.js`);
    assert.equal(immutableRes.handled, true);
    assert.equal(immutableRes.response?.status, 200);

    const staticRes = await sw.dispatchFetch(`${ORIGIN}/images/counters/missing.webp`);
    assert.equal(staticRes.handled, true);
    assert.equal(staticRes.response?.status, 200);

    assert.equal(sw.putAttempts, 0, 'text/html responses must never poison static/immutable asset caches');
    assert.equal(sw.store.get('fb-bxl-static-v4')?.has(`${ORIGIN}/assets/missing-hash.js`), false);
    assert.equal(
      sw.store.get('fb-bxl-static-v4')?.has(`${ORIGIN}/images/counters/missing.webp`),
      false,
    );
  });

  it('blocks percent-encoded dot-segment API traversal at fetch dispatch time', async () => {
    const sw = createSwHarness();
    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await sw.dispatchFetch(`${ORIGIN}/api/corridors/%2e%2e/admin/backfill`);
    assert.equal(res.handled, false);
    assert.equal(sw.putAttempts, 0);
  });
});

describe('[BFBS-HARDEN-R53] weatherEngine cache isolation, clock-skew & generation guards', () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it('defensively clones cached reports across live, cache, stale-cache, and snapshot reads', async () => {
    let clock = 1_750_000_000_000;
    const mockFetch = (async () =>
      new Response(JSON.stringify(makeOpenMeteoPayload(19)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const live = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    live.temperature = -99;
    live.gearTips.push('MUTATED');
    live.hourly[0].temperature = 999;
    if (live.bestRideWindow) {
      live.bestRideWindow.summary = 'MUTATED';
    }

    const hit = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock + 1_000 });
    assert.equal(hit.source, 'cache');
    assert.equal(hit.temperature, 19);
    assert.equal(hit.gearTips.includes('MUTATED'), false);
    assert.equal(hit.hourly[0].temperature, 19);
    assert.notEqual(hit.bestRideWindow?.summary, 'MUTATED');

    hit.gearTips.push('MUTATED_HIT');
    const snap = getCachedWeatherSnapshot();
    assert.ok(snap);
    assert.equal(snap.gearTips.includes('MUTATED_HIT'), false);
    snap.hourly[0].temperature = -50;
    assert.equal(getCachedWeatherSnapshot()?.hourly[0].temperature, 19);
  });

  it('treats large backward clock skew as stale instead of perpetually fresh', async () => {
    let calls = 0;
    let clock = 1_750_000_000_000;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify(makeOpenMeteoPayload(18 + calls)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(calls, 1);

    // Small NTP jitter (-30s) stays fresh
    clock -= 30_000;
    const jitterStatus = getWeatherCacheStatus(clock);
    assert.equal(jitterStatus.stale, false);
    const jitterHit = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(jitterHit.source, 'cache');
    assert.equal(calls, 1);

    // Large backward jump (-2m) marks stale and triggers background revalidation
    clock -= 90_000;
    const skewStatus = getWeatherCacheStatus(clock);
    assert.equal(skewStatus.stale, true);
    const skewHit = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => clock });
    assert.equal(skewHit.source, 'stale-cache');
    assert.equal(skewHit.stale, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls, 2);
  });

  it('prevents an in-flight SWR fetch from resurrecting cache after resetWeatherCache()', async () => {
    let clock = 1_750_000_000_000;
    let resolveDelayed!: (value: Response) => void;

    const initialFetch = (async () =>
      new Response(JSON.stringify(makeOpenMeteoPayload(20)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await getBrusselsWeather({ fetchFn: initialFetch, nowFn: () => clock });

    const delayedFetch = (() =>
      new Promise<Response>((resolve) => {
        resolveDelayed = resolve;
      })) as unknown as typeof fetch;

    clock += WEATHER_CACHE_TTL_MS + 5_000;
    const stale = await getBrusselsWeather({ fetchFn: delayedFetch, nowFn: () => clock });
    assert.equal(stale.source, 'stale-cache');

    resetWeatherCache();
    assert.equal(getCachedWeatherSnapshot(), null);

    resolveDelayed(
      new Response(JSON.stringify(makeOpenMeteoPayload(27)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(
      getCachedWeatherSnapshot(),
      null,
      'stale pre-reset fetch must not repopulate cache after resetWeatherCache()',
    );
  });

  it('prevents an older background SWR fetch from overwriting a newer forceRefresh result', async () => {
    let clock = 1_750_000_000_000;
    let resolveSlow!: (value: Response) => void;

    const seedFetch = (async () =>
      new Response(JSON.stringify(makeOpenMeteoPayload(15)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    await getBrusselsWeather({ fetchFn: seedFetch, nowFn: () => clock });

    const slowSwrFetch = (() =>
      new Promise<Response>((resolve) => {
        resolveSlow = resolve;
      })) as unknown as typeof fetch;

    clock += WEATHER_CACHE_TTL_MS + 1_000;
    await getBrusselsWeather({ fetchFn: slowSwrFetch, nowFn: () => clock });

    const freshForceFetch = (async () =>
      new Response(JSON.stringify(makeOpenMeteoPayload(24)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const forced = await getBrusselsWeather({
      fetchFn: freshForceFetch,
      nowFn: () => clock + 500,
      forceRefresh: true,
    });
    assert.equal(forced.temperature, 24);

    resolveSlow(
      new Response(JSON.stringify(makeOpenMeteoPayload(11)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(
      getCachedWeatherSnapshot()?.temperature,
      24,
      'older background SWR response must not overwrite newer forceRefresh cache entry',
    );
  });
});

describe('[BFBS-HARDEN-R53] corridorIntelligence prototype & CSV formula edge invariants', () => {
  it('ignores prototype keys in liveData and handles Object.create(null) CSV values safely', () => {
    const nullProto = Object.create(null) as Record<string, unknown>;
    assert.equal(escapeCsvField(nullProto), '');
    assert.equal(neutralizeCsvFormula(Symbol('x') as unknown as string), '');
    assert.equal(neutralizeCsvFormula('\u200b\ufeff=1+1'), "'\u200b\ufeff=1+1");
    assert.equal(neutralizeCsvFormula('\u00a0@SUM(A1)'), "'\u00a0@SUM(A1)");
    assert.equal(neutralizeCsvFormula(' \tcmd'), "' \tcmd");

    const report = computeCorridorIntelligence(
      JSON.parse('{"__proto__":{"day_cnt":9999,"hour_cnt":9999}}'),
      { asOfDate: new Date('2026-07-28T10:00:00Z') },
    );
    assert.equal(report.networkTotals.dayCount, 0);
    assert.equal(report.networkTotals.activeStations, 0);
  });

  it('guards non-corridor buckets and preserves CRLF framing in CSV exports', () => {
    const station = STATIONS[0];
    const momentum = computeStationMomentum(station, { day_cnt: -0, hour_cnt: -0 }, { monthIdx: -0 });
    assert.equal(Object.is(momentum.liveDayCount, 0), true);
    assert.equal(Object.is(momentum.liveHourCount, 0), true);

    const rollups = computeCorridorRollups([
      { ...momentum, corridor: '__proto__' as typeof momentum.corridor },
      { ...momentum, corridor: 'constructor' as typeof momentum.corridor },
    ]);
    assert.equal(
      rollups.reduce((sum, r) => sum + r.stationCount, 0),
      0,
    );

    const eco = calculateEcologicalImpact(-0);
    assert.equal(Object.is(eco.totalPassages, 0), true);
    assert.equal(Object.is(eco.estimatedKmCycled, 0), true);

    const report = computeCorridorIntelligence({}, { asOfDate: new Date('2026-07-28T10:00:00Z') });
    const stationsCsv = formatCorridorReportAsCsv(report);
    const corridorsCsv = formatCorridorsSummaryAsCsv(report.corridors);
    assert.equal(stationsCsv.endsWith('\r\n'), true);
    assert.equal(corridorsCsv.endsWith('\r\n'), true);
    assert.equal(/(?<!\r)\n/.test(stationsCsv), false);
    assert.equal(/(?<!\r)\n/.test(corridorsCsv), false);
  });
});
