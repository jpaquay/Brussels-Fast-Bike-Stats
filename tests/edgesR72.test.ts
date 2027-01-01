import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  getBrusselsWeather,
  getCachedWeatherSnapshot,
  resetWeatherCache,
} from '../src/services/weatherEngine';
import {
  fetchWithRetry,
  isAbortError,
} from '../src/services/fetchWithRetry';
import {
  isLikelyPii,
  sanitizeAnalyticsParams,
} from '../src/services/analytics';
import {
  calculateEcologicalImpact,
  computeCorridorIntelligence,
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
} from '../src/services/corridorIntelligence';
import {
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
} from '../src/services/historyStorage';

const originalFetch = globalThis.fetch;
const originalDateNow = Date.now;
const tempDirs: string[] = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalDateNow;
  resetWeatherCache();
  resetAggregatedStatsCacheForTesting();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('[BFBS-HARDEN-R72] weatherEngine cache poisoning & redirect SSRF hardening', () => {
  it('passes redirect: "error" to Open-Meteo fetch', async () => {
    let seenRedirect: RequestRedirect | undefined;
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response(
        JSON.stringify({
          current: {
            time: '2026-06-15T12:00',
            temperature_2m: 20.5,
            weather_code: 1,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const report = await getBrusselsWeather({ fetchFn: mockFetch, nowFn: () => 1_750_000_000_000 });
    assert.equal(seenRedirect, 'error');
    assert.equal(report.source, 'live');
    assert.equal(report.temperature, 20.5);
  });

  it('rejects truthy non-boolean error payloads and missing/non-finite current.temperature_2m without poisoning cache', async () => {
    const poisonedPayloads = [
      { error: 'rate limit exceeded' },
      { error: 1 },
      {},
      { current: null },
      { current: [] },
      { current: {} },
      { current: { temperature_2m: 'NaN' } },
      { current: { temperature_2m: null } },
      { current: { temperature_2m: true } },
    ];

    for (const payload of poisonedPayloads) {
      resetWeatherCache();
      const poisonedFetch = (async () =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const report = await getBrusselsWeather({
        fetchFn: poisonedFetch,
        nowFn: () => 1_750_000_000_000,
      });
      assert.equal(report.source, 'fallback', `Expected fallback for ${JSON.stringify(payload)}`);
      assert.equal(getCachedWeatherSnapshot(), null, `Cache must remain cold for ${JSON.stringify(payload)}`);
    }
  });

  it('preserves warm cache as stale-cache when forceRefresh receives poisoned 200 OK JSON', async () => {
    const clock = 1_750_000_000_000;
    const goodFetch = (async () =>
      new Response(
        JSON.stringify({ current: { temperature_2m: 17.5, weather_code: 2, is_day: 1 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const initial = await getBrusselsWeather({ fetchFn: goodFetch, nowFn: () => clock });
    assert.equal(initial.source, 'live');
    assert.equal(initial.temperature, 17.5);

    const poisonedFetch = (async () =>
      new Response(JSON.stringify({ error: 'upstream degraded' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const refreshed = await getBrusselsWeather({
      fetchFn: poisonedFetch,
      nowFn: () => clock,
      forceRefresh: true,
    });
    assert.equal(refreshed.source, 'stale-cache');
    assert.equal(refreshed.stale, true);
    assert.equal(refreshed.temperature, 17.5);
    assert.equal(getCachedWeatherSnapshot()?.temperature, 17.5);
  });
});

describe('[BFBS-HARDEN-R72] fetchWithRetry abort-listener race & double-sleep prevention', () => {
  it('propagates addEventListener errors when non-aborted and aborts immediately when signal flips aborted before fetch', async () => {
    let fetchCalls = 0;
    let aborted = false;
    const flippedSignal = {
      get aborted() {
        return aborted;
      },
      reason: 'cancelled-mid-register',
      addEventListener() {
        aborted = true;
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    await assert.rejects(
      () => fetchWithRetry('/api/example', { signal: flippedSignal }, { retries: 2, retryDelayMs: 0, timeoutMs: 250 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(fetchCalls, 0);

    const throwingSignal = {
      aborted: false,
      reason: undefined,
      addEventListener() {
        throw new Error('listener unsupported');
      },
      removeEventListener() {},
    } as unknown as AbortSignal;

    await assert.rejects(
      () => fetchWithRetry('/api/example', { signal: throwingSignal }, { retries: 0, retryDelayMs: 0, timeoutMs: 250 }),
      /listener unsupported/,
    );
    assert.equal(fetchCalls, 0);
  });

  it('cancels retryable response body and retries cleanly outside fetch try/catch', async () => {
    let calls = 0;
    let bodyCancelled = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 503,
          body: {
            cancel: async () => {
              bodyCancelled += 1;
            },
          },
        } as unknown as Response;
      }
      return { ok: true, status: 200 } as unknown as Response;
    }) as typeof fetch;

    const res = await fetchWithRetry('/api/example', {}, { retries: 2, retryDelayMs: 1, maxDelayMs: 5 });
    assert.equal(res.status, 200);
    assert.equal(calls, 2);
    assert.equal(bodyCancelled, 1);
  });
});

describe('[BFBS-HARDEN-R72] analytics encoded JWT, encoded email & token leakage guards', () => {
  it('blocks URL-encoded and double-encoded JWTs', () => {
    const header = 'eyJhbGciOiJIUzI1NiJ9';
    const payload = 'eyJzdWIiOiIxMjM0NTY3ODkwIn0';
    assert.equal(isLikelyPii(`${header}%2E${payload}`), true);
    assert.equal(isLikelyPii(`${header}%252e${payload}`), true);

    const clean = sanitizeAnalyticsParams('station_open', {
      station_id: `${header}%2E${payload}`,
      corridor_id: 'eu-quarter',
    });
    assert.equal(clean.station_id, undefined);
    assert.equal(clean.corridor_id, 'eu-quarter');
  });

  it('blocks emails with encoded separator characters in the local part', () => {
    assert.equal(isLikelyPii('first%2Elast%40example.com'), true);
    assert.equal(isLikelyPii('first%2Dlast%40example%2Ecom'), true);
    assert.equal(isLikelyPii('first%5Flast%2540example%252ecom'), true);
    assert.equal(isLikelyPii('user@example.com_suffix'), true);
  });

  it('blocks accidental API key / OAuth / PAT token shapes without false-positiving station params', () => {
    const fakeGoogleKey = ['AIza', '0'.repeat(35)].join('');
    const fakeOauth = ['ya29.', 'AbCdEfGhIj123456'].join('');
    const fakePat = ['ghp_', 'a'.repeat(24)].join('');

    assert.equal(isLikelyPii(fakeGoogleKey), true);
    assert.equal(isLikelyPii(fakeOauth), true);
    assert.equal(isLikelyPii(fakePat), true);

    assert.equal(isLikelyPii('CB1101'), false);
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('dashboard'), false);
    assert.equal(isLikelyPii('2026-06-15'), false);

    const clean = sanitizeAnalyticsParams('cta_click', {
      cta_id: fakeGoogleKey,
      station_id: 'CB1101',
    });
    assert.equal(clean.cta_id, undefined);
    assert.equal(clean.station_id, 'cb1101');
  });
});

describe('[BFBS-HARDEN-R72] corridorIntelligence overflow & export consistency', () => {
  it('avoids intermediate overflow in calculateEcologicalImpact for huge finite counts', () => {
    const impact = calculateEcologicalImpact(1e307);
    assert.equal(Number.isFinite(impact.estimatedKmCycled), true);
    assert.ok(impact.estimatedKmCycled > 0);
    assert.equal(Number.isFinite(impact.co2AvoidedKg), true);
    assert.ok(impact.co2AvoidedKg > 0, 'co2AvoidedKg must not collapse to 0 on intermediate overflow');
    assert.equal(Number.isFinite(impact.co2AvoidedTonnes), true);
    assert.ok(impact.co2AvoidedTonnes > 0);

    // Preserves MAX_VALUE overflow guard (existing contract)
    const maxImpact = calculateEcologicalImpact(Number.MAX_VALUE);
    assert.equal(maxImpact.estimatedKmCycled, 0);
    assert.equal(maxImpact.co2AvoidedKg, 0);
    assert.equal(maxImpact.co2AvoidedTonnes, 0);

    // Bit-for-bit identical for normal values
    const normal = calculateEcologicalImpact(1000);
    assert.equal(normal.estimatedKmCycled, 4200);
    assert.equal(normal.co2AvoidedKg, 718.2);
    assert.equal(normal.co2AvoidedTonnes, 0.718);
  });

  it('sanitizes negative/non-finite counts in formatCorridorReportAsCsv and blank generatedAt in JSON', () => {
    const base = computeCorridorIntelligence(null, { asOfDate: new Date('2026-06-15T10:00:00Z') });
    const poisoned = {
      ...base,
      generatedAt: '   ',
      stations: [
        {
          ...base.stations[0],
          shortLabel: 'Station Alpha',
          district: 'District One',
          liveDayCount: -42,
          liveHourCount: Number.NaN,
        },
      ],
    };

    const csv = formatCorridorReportAsCsv(poisoned);
    const cols = csv.trimEnd().split('\r\n')[1].split(',');
    assert.equal(cols[4], '0'); // live_day_count sanitized to match eco columns
    assert.equal(cols[5], '0'); // live_hour_count sanitized
    assert.equal(cols[12], '0'); // estimated_km_cycled
    assert.equal(cols[13], '0'); // co2_avoided_kg

    const json = JSON.parse(formatCorridorReportAsJson(poisoned));
    assert.ok(Number.isFinite(Date.parse(json.generatedAt)));
    assert.notEqual(json.generatedAt.trim(), '');
  });
});

describe('[BFBS-HARDEN-R72] historyStorage redirect, pruning, generation race, clock skew & disk poisoning', () => {
  it('passes redirect: "error" and cancels non-OK response body in getHistoricalCounts', async () => {
    let seenRedirect: RequestRedirect | undefined;
    let bodyCancelled = 0;

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return {
        ok: false,
        status: 502,
        body: {
          cancel: async () => {
            bodyCancelled += 1;
          },
        },
      } as unknown as Response;
    }) as typeof fetch;

    const result = await getHistoricalCounts('CB1101', '20260101', '20260103');
    assert.equal(seenRedirect, 'error');
    assert.equal(bodyCancelled, 1);
    assert.equal(result.source, 'synthetic');
  });

  it('ignores directories ending in .json during pruneCacheDirIfNeeded', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r72-prune-'));
    tempDirs.push(dir);

    const subDir = path.join(dir, 'decoy.json');
    fs.mkdirSync(subDir);

    const f1 = path.join(dir, 'a.json');
    const f2 = path.join(dir, 'b.json');
    const f3 = path.join(dir, 'c.json');
    fs.writeFileSync(f1, '{}');
    fs.writeFileSync(f2, '{}');
    fs.writeFileSync(f3, '{}');

    const nowSec = Math.floor(originalDateNow() / 1000);
    fs.utimesSync(subDir, nowSec - 300, nowSec - 300);
    fs.utimesSync(f1, nowSec - 200, nowSec - 200);
    fs.utimesSync(f2, nowSec - 100, nowSec - 100);
    fs.utimesSync(f3, nowSec - 10, nowSec - 10);

    const removed = pruneCacheDirIfNeeded(dir, 2);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(subDir), true);
    assert.equal(fs.existsSync(f1), false);
    assert.equal(fs.existsSync(f2), true);
    assert.equal(fs.existsSync(f3), true);
  });

  it('rejects poisoned disk cache with invalid currentMonthIdx, currentDay, or currentMonthFullPace', async () => {
    const aggCacheFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    const hadPrev = fs.existsSync(aggCacheFile);
    const prev = hadPrev ? fs.readFileSync(aggCacheFile, 'utf-8') : null;
    fs.mkdirSync(path.dirname(aggCacheFile), { recursive: true });

    try {
      const baseline = computeReconciledStats(null);
      const invalidVariants = [
        { ...baseline, currentMonthIdx: 99 },
        { ...baseline, currentDay: 0 },
        { ...baseline, currentDay: 32 },
        { ...baseline, currentMonthFullPace: -1 },
      ];

      for (const variant of invalidVariants) {
        resetAggregatedStatsCacheForTesting();
        fs.writeFileSync(aggCacheFile, JSON.stringify(variant), 'utf-8');
        const loaded = await getAggregatedStats(null);
        assert.equal(loaded.source, 'reconciled');
      }
    } finally {
      resetAggregatedStatsCacheForTesting();
      if (hadPrev && prev !== null) {
        fs.writeFileSync(aggCacheFile, prev, 'utf-8');
      } else if (fs.existsSync(aggCacheFile)) {
        fs.unlinkSync(aggCacheFile);
      }
    }
  });

  it('prevents stale background revalidation from overwriting cache after reset and treats backward clock skew as stale', async () => {
    const aggCacheFile = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
    const hadPrev = fs.existsSync(aggCacheFile);
    const prev = hadPrev ? fs.readFileSync(aggCacheFile, 'utf-8') : null;
    let resolveDelayedFetch!: (value: Response) => void;
    let revalFetchCalled = false;
    let seenRedirect: RequestRedirect | undefined;

    try {
      // Seed warm cache at t0
      const t0 = originalDateNow();
      Date.now = () => t0;
      await getAggregatedStats(null);

      // Jump clock backwards beyond tolerance -> treated as stale, kicks off background revalidation
      Date.now = () => t0 - 120_000;
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        revalFetchCalled = true;
        seenRedirect = init?.redirect;
        return await new Promise<Response>((resolve) => {
          resolveDelayedFetch = resolve;
        });
      }) as typeof fetch;

      const skewed = await getAggregatedStats(null);
      assert.equal(skewed.source, 'memory');
      assert.equal(skewed.freshness.stale, true);
      assert.equal(revalFetchCalled, true);
      assert.equal(seenRedirect, 'error');

      // Reset cache while background revalidation is in flight
      resetAggregatedStatsCacheForTesting();

      // Resolve delayed fetch -> must NOT repopulate cache across generation reset
      resolveDelayedFetch(new Response(JSON.stringify({ data: {} }), { status: 200 }));
      await new Promise((r) => setTimeout(r, 25));

      // Calling getAggregatedStats now should miss memory cache (recomputed cleanly)
      Date.now = originalDateNow;
      if (fs.existsSync(aggCacheFile)) fs.unlinkSync(aggCacheFile);
      const fresh = await getAggregatedStats(null);
      assert.equal(fresh.source, 'reconciled');
    } finally {
      if (resolveDelayedFetch) {
        try {
          resolveDelayedFetch(new Response('{}', { status: 500 }));
        } catch {
          // Already settled
        }
      }
      Date.now = originalDateNow;
      resetAggregatedStatsCacheForTesting();
      if (hadPrev && prev !== null) {
        fs.writeFileSync(aggCacheFile, prev, 'utf-8');
      } else if (fs.existsSync(aggCacheFile)) {
        fs.unlinkSync(aggCacheFile);
      }
    }
  });
});

describe('[BFBS-HARDEN-R72] static security & architecture boundaries for src/services', () => {
  it('contains zero server.ts imports, zero LAN IPs, and zero hardcoded secrets in src/services', () => {
    const dir = path.join(process.cwd(), 'src', 'services');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 6);

    for (const file of files) {
      const content = fs.readFileSync(path.join(dir, file), 'utf-8');
      assert.ok(
        !/from\s+['"][^'"]*server(\.ts|\.js)?['"]/.test(content),
        `src/services/${file} must not import server.ts`,
      );
      assert.ok(
        !/\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/.test(content),
        `src/services/${file} must not contain LAN IP addresses`,
      );
      assert.ok(
        !/AIza[0-9A-Za-z_-]{35}|PRIVATE KEY/.test(content),
        `src/services/${file} must not contain secrets`,
      );
    }
  });
});
