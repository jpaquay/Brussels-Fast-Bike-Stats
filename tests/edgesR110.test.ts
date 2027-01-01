import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  isLikelyPii,
  sanitizeAnalyticsParams,
} from '../src/services/analytics';
import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis';
import {
  computeCorridorIntelligence,
  computeStationMomentum,
  formatCorridorReportAsJson,
  getSeasonalMultiplier,
} from '../src/services/corridorIntelligence';
import { STATIONS } from '../src/data/stations';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getAggregatedStats,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
  runFullBackfill,
} from '../src/services/historyStorage';
import {
  computeBestRideWindow,
  computeCyclistGearTips,
  getBrusselsWeather,
  resetWeatherCache,
} from '../src/services/weatherEngine';
import type { HourlyForecastPoint } from '../src/services/weatherEngine';

function encodeNTimes(value: string, rounds: number): string {
  let out = value;
  for (let i = 0; i < rounds; i++) {
    out = encodeURIComponent(out);
  }
  return out;
}

describe('[BFBS-HARDEN-R110] Deep audit: services API/cache/retry edges', () => {
  describe('analytics.ts colon-prefixed IPv6, Basic auth & underscore secret redaction', () => {
    it('detects colon-prefixed IPv6 labels without flagging benign station/timestamp strings or 9-group hex fragments', () => {
      const colonPrefixed = [
        'ip:2001:db8::1',
        'src:fe80::1',
        'client:::1',
        'user_src:fe80::1',
        'foo:bar:2001:db8::1',
        'host:2001:db8::',
        'addr:fe80::',
        encodeNTimes('src:fe80::1', 3),
      ];
      for (const sample of colonPrefixed) {
        assert.equal(isLikelyPii(sample), true, `Expected IPv6 PII match for ${sample}`);
        const cleaned = sanitizeAnalyticsParams('station_open', {
          station_id: 'CB1101',
          source_surface: sample,
        });
        assert.equal(cleaned.station_id, 'cb1101');
        assert.equal(cleaned.source_surface, undefined);
      }

      const benign = [
        'CB1101',
        '2026-09-08T10:20:30Z',
        '2026-09-08 10:20:30',
        '12:34:56',
        'https://fb.netdev.be',
        'station:CB1101',
        'foo:bar:baz',
        '1:2:3:4:5:6:7:8:9',
      ];
      for (const sample of benign) {
        assert.equal(isLikelyPii(sample), false, `Unexpected IPv6 PII match for ${sample}`);
      }
    });

    it('redacts HTTP Basic credentials and underscore-delimited live/test secret tokens', () => {
      const basicToken = ['Basic', Buffer.from('demo-user:demo-pass-123').toString('base64')].join(' ');
      const basicPlus = basicToken.replace(' ', '+');
      const basicEncoded = encodeNTimes(basicToken, 2);
      const liveSecret = ['sk', 'live', '0123456789abcdef0123'].join('_');
      const testSecret = ['sk', 'test', 'abcdef0123456789abcd'].join('_');
      const restrictedSecret = ['rk', 'live', '9876543210fedcba9876'].join('_');

      for (const sample of [
        basicToken,
        basicPlus,
        basicEncoded,
        liveSecret,
        testSecret,
        restrictedSecret,
        encodeURIComponent(restrictedSecret),
      ]) {
        assert.equal(isLikelyPii(sample), true, `Expected token PII match for ${sample}`);
      }

      const sanitized = sanitizeAnalyticsParams('analytics_interact', {
        action: 'click',
        filter_value: liveSecret,
      });
      assert.equal(sanitized.action, 'click');
      assert.equal(sanitized.filter_value, undefined);
    });
  });

  describe('fetchWithRetry.ts Retry-After calendar rollovers, caller abort precedence & backoff integrity', () => {
    it('rejects impossible calendar dates rolled over by V8 Date.parse in Retry-After headers', async () => {
      const origFetch = globalThis.fetch;
      const rolledOverDates = [
        '2099-02-31T00:00:00Z',
        '2099-02-29T00:00:00Z',
        'Mon, 31 Feb 2099 00:00:00 GMT',
        'Monday, 31-Feb-99 00:00:00 GMT',
        'Mon Feb 31 00:00:00 2099',
        '2099-04-31T12:00:00Z',
        '2099-13-01T00:00:00Z',
        '2099-06-15T25:00:00Z',
      ];

      try {
        for (const headerVal of rolledOverDates) {
          let calls = 0;
          globalThis.fetch = (async () => {
            calls += 1;
            if (calls === 1) {
              return new Response('busy', { status: 429, headers: { 'Retry-After': headerVal } });
            }
            return new Response('ok', { status: 200 });
          }) as typeof fetch;

          const start = Date.now();
          const res = await fetchWithRetry(
            'https://example.invalid/rollover',
            {},
            { retries: 1, retryDelayMs: 5, maxDelayMs: 1500 },
          );
          const elapsed = Date.now() - start;

          assert.equal(res.status, 200);
          assert.equal(calls, 2);
          assert.ok(
            elapsed < 500,
            `Rolled-over Retry-After "${headerVal}" stalled retry for ${elapsed}ms`,
          );
        }
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('preserves explicit caller abort reason when caller cancels concurrently with a per-attempt timeout', async () => {
      const origFetch = globalThis.fetch;
      const callerErr = new Error('CALLER_CANCEL_SENTINEL');
      let callerAborted = false;

      const customSignal = {
        get aborted() {
          return callerAborted;
        },
        get reason() {
          return callerAborted ? callerErr : undefined;
        },
        addEventListener() {},
        removeEventListener() {},
      } as unknown as AbortSignal;

      try {
        globalThis.fetch = (async (_url: string | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => {
                callerAborted = true;
                const timeoutAbortErr = new Error('Timeout aborted');
                timeoutAbortErr.name = 'AbortError';
                reject(timeoutAbortErr);
              },
              { once: true },
            );
          })) as typeof fetch;

        await assert.rejects(
          () =>
            fetchWithRetry(
              'https://example.invalid/concurrent-abort',
              { signal: customSignal },
              { retries: 3, retryDelayMs: 5, timeoutMs: 25 },
            ),
          (err: unknown) => err === callerErr,
        );
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('keeps exponential backoff timer running when non-aborted signal throws in sleepWithAbort addEventListener', async () => {
      const origFetch = globalThis.fetch;
      let calls = 0;

      const flakySignal = {
        aborted: false,
        reason: undefined,
        addEventListener() {
          throw new Error('listener unsupported');
        },
        removeEventListener() {},
      } as unknown as AbortSignal;

      try {
        globalThis.fetch = (async () => {
          calls += 1;
          if (calls === 1) {
            return new Response('busy', { status: 503 });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const start = Date.now();
        const res = await fetchWithRetry(
          'https://example.invalid/backoff-guard',
          { signal: flakySignal },
          { retries: 1, retryDelayMs: 60, maxDelayMs: 500 },
        );
        const elapsed = Date.now() - start;

        assert.equal(res.status, 200);
        assert.equal(calls, 2);
        assert.ok(elapsed >= 45, `Expected backoff delay to be preserved, got ${elapsed}ms`);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe('corridorIntelligence.ts hostile options getters & bounded toJSON recursion', () => {
    it('survives throwing getters on options in computeStationMomentum and computeCorridorIntelligence', () => {
      const hostileOptions = {} as Record<string, unknown>;
      Object.defineProperties(hostileOptions, {
        asOfDate: {
          enumerable: true,
          get() {
            throw new Error('hostile asOfDate');
          },
        },
        seasonalFactor: {
          enumerable: true,
          get() {
            throw new Error('hostile seasonalFactor');
          },
        },
        monthIdx: {
          enumerable: true,
          get() {
            throw new Error('hostile monthIdx');
          },
        },
        topMoversLimit: {
          enumerable: true,
          get() {
            throw new Error('hostile topMoversLimit');
          },
        },
      });

      const momentum = computeStationMomentum(
        STATIONS[0],
        { day_cnt: 1200, hour_cnt: 80, cnt_time: '2026-09-08T10:00:00Z' },
        hostileOptions as any,
      );
      assert.equal(momentum.stationId, STATIONS[0].id);
      assert.equal(momentum.liveDayCount, 1200);

      const report = computeCorridorIntelligence(
        { [STATIONS[0].id]: { day_cnt: 1200, hour_cnt: 80 } },
        hostileOptions as any,
      );
      assert.equal(report.seasonalFactor, getSeasonalMultiplier(new Date().getUTCMonth()));
      assert.equal(report.topMovers.length, 5);
    });

    it('terminates cleanly when formatCorridorReportAsJson encounters freshly allocated recursive toJSON objects', () => {
      const makeRecursive = (depth: number): Record<string, unknown> => ({
        depth,
        toJSON() {
          return makeRecursive(depth + 1);
        },
      });

      const report = computeCorridorIntelligence({});
      (report as any).big = 1n; // force fallback sanitizer path
      (report as any).recursiveNode = makeRecursive(0);

      const json = formatCorridorReportAsJson(report);
      const parsed = JSON.parse(json);
      assert.equal(parsed.schema, 'fb.netdev.be/corridor-intelligence/v1');
      assert.equal(parsed.data.big, '1');
      assert.equal(parsed.data.recursiveNode, '[MaxDepth]');
    });
  });

  describe('historyStorage.ts rollover staleness, hostile protectedFiles & backfill array guards', () => {
    it('continues pruning excess JSON files when a custom protectedFiles Set throws from has()', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r110-prune-'));
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        for (let i = 0; i < 4; i++) {
          const filePath = path.join(tmpDir, `entry-${i}.json`);
          fs.writeFileSync(filePath, '{"ok":true}', 'utf-8');
          fs.utimesSync(filePath, nowSec - (100 - i), nowSec - (100 - i));
        }
        const protectedPath = path.join(tmpDir, 'aggregated-stats-v2.json');
        fs.writeFileSync(protectedPath, '{"ok":true}', 'utf-8');
        fs.utimesSync(protectedPath, nowSec - 200, nowSec - 200);

        const hostileProtected = {
          has() {
            throw new Error('hostile has');
          },
        } as unknown as ReadonlySet<string>;

        const removed = pruneCacheDirIfNeeded(tmpDir, 2, hostileProtected);
        assert.equal(removed, 2);
        const remaining = fs.readdirSync(tmpDir).sort();
        assert.deepEqual(remaining, [
          'aggregated-stats-v2.json',
          'entry-2.json',
          'entry-3.json',
        ]);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('marks in-memory aggregated stats stale when UTC month/year rolls over within the 6-hour TTL', async () => {
      const origDateNow = Date.now;
      const origFetch = globalThis.fetch;
      const aggCachePath = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
      const hadAggCache = fs.existsSync(aggCachePath);
      const prevAggCache = hadAggCache ? fs.readFileSync(aggCachePath, 'utf-8') : null;
      let fetchCalls = 0;

      try {
        if (hadAggCache) {
          fs.unlinkSync(aggCachePath);
        }
        resetAggregatedStatsCacheForTesting();
        const realNow = new Date(origDateNow());
        const daysInMonth = new Date(
          Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth() + 1, 0),
        ).getUTCDate();
        // Set Date.now() to 23:30 UTC on the last day of the current UTC month
        // (same UTC year/month as computeReconciledStats()'s new Date()).
        const beforeRollover = Date.UTC(
          realNow.getUTCFullYear(),
          realNow.getUTCMonth(),
          daysInMonth,
          23,
          30,
          0,
        );
        Date.now = () => beforeRollover;
        globalThis.fetch = (async () => {
          fetchCalls += 1;
          return new Response('unavailable', { status: 503 });
        }) as typeof fetch;

        const first = await getAggregatedStats();
        assert.equal(first.freshness.stale, false);

        const warmSamePeriod = await getAggregatedStats();
        assert.equal(warmSamePeriod.source, 'memory');
        assert.equal(warmSamePeriod.freshness.stale, false);

        // Advance only 45 minutes (well inside the 6h TTL) across the UTC month boundary
        const afterMonthRollover = beforeRollover + 45 * 60_000;
        Date.now = () => afterMonthRollover;

        const afterRollover = await getAggregatedStats();
        assert.equal(afterRollover.source, 'memory');
        assert.equal(afterRollover.freshness.stale, true);

        // Allow microtask/background fetch attempt to settle before restoring globals
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(fetchCalls >= 1, 'Expected SWR revalidation fetch on UTC month rollover');
      } finally {
        Date.now = origDateNow;
        globalThis.fetch = origFetch;
        resetAggregatedStatsCacheForTesting();
        if (hadAggCache && prevAggCache !== null) {
          fs.writeFileSync(aggCachePath, prevAggCache, 'utf-8');
        } else if (fs.existsSync(aggCachePath)) {
          fs.unlinkSync(aggCachePath);
        }
      }
    });

    it('skips hostile throwing array slots safely in runFullBackfill without rejecting', async () => {
      const hostileCounters: unknown[] = [];
      Object.defineProperty(hostileCounters, 0, {
        enumerable: true,
        get() {
          throw new Error('boom slot');
        },
      });
      hostileCounters.push('INVALID_ID');

      await assert.doesNotReject(() => runFullBackfill(hostileCounters as string[]));

      const throwingLength = new Proxy([] as string[], {
        get(target, prop, receiver) {
          if (prop === 'length') {
            throw new Error('boom length');
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      await assert.doesNotReject(() => runFullBackfill(throwingLength));
    });
  });

  describe('weatherEngine.ts space-separated ISO timestamps, hostile hourly slots & Response.ok guard', () => {
    it('normalizes space-separated ISO timestamps in computeBestRideWindow filtering and labels', () => {
      const makePoint = (time: string, score: number): HourlyForecastPoint => ({
        time,
        temperature: 19,
        precipitationProbability: 5,
        precipitation: 0,
        windSpeed: 10,
        windGusts: 15,
        weatherCode: 1,
        isDay: true,
        rideabilityScore: score,
        rideabilityTier: score >= 80 ? 'Optimal' : 'Good',
      });

      const hourly: HourlyForecastPoint[] = [
        makePoint('2026-09-08T11:00', 100), // past relative to space-separated 14:00
        makePoint('2026-09-08T12:00', 99),  // past relative to space-separated 14:00
        makePoint('2026-09-08 14:00', 82),
        makePoint('2026-09-08 15:00', 84),
      ];

      const best = computeBestRideWindow(hourly, '2026-09-08 14:00');
      assert.ok(best !== null);
      assert.equal(best.startTime, '2026-09-08 14:00');
      assert.equal(best.startLabel, '14:00');
      assert.equal(best.endTime, '2026-09-08T16:00');
      assert.equal(best.endLabel, '16:00');
      assert.equal(best.score, 83);
    });

    it('survives throwing array element and length getters inside computeCyclistGearTips', () => {
      const hostileHourly: unknown[] = [
        { precipitationProbability: 90, windGusts: 50 },
      ];
      Object.defineProperty(hostileHourly, 0, {
        enumerable: true,
        get() {
          throw new Error('hostile hourly index 0');
        },
      });

      const tips = computeCyclistGearTips(
        {
          temperature: 18,
          apparentTemperature: 18,
          rain: 0,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 15,
          cloudCover: 20,
          weatherCode: 1,
          isDay: true,
        },
        hostileHourly as HourlyForecastPoint[],
      );
      assert.ok(Array.isArray(tips) && tips.length > 0);
    });

    it('cancels response body and falls back safely when Response.ok or Response.status getters throw', async () => {
      resetWeatherCache();
      let cancelled = false;
      const hostileResponse = {
        get ok(): boolean {
          throw new Error('hostile ok getter');
        },
        get status(): number {
          throw new Error('hostile status getter');
        },
        body: {
          cancel() {
            cancelled = true;
            return Promise.resolve();
          },
        },
      } as unknown as Response;

      const report = await getBrusselsWeather({
        fetchFn: (async () => hostileResponse) as typeof fetch,
        forceRefresh: true,
      });
      assert.equal(cancelled, true);
      assert.equal(report.source, 'fallback');
      assert.equal(report.stale, true);

      let cancelledNonOk = false;
      const hostileStatusResponse = {
        ok: false,
        get status(): number {
          throw new Error('hostile status on non-ok');
        },
        body: {
          cancel() {
            cancelledNonOk = true;
            return Promise.resolve();
          },
        },
      } as unknown as Response;

      const report2 = await getBrusselsWeather({
        fetchFn: (async () => hostileStatusResponse) as typeof fetch,
        forceRefresh: true,
      });
      assert.equal(cancelledNonOk, true);
      assert.equal(report2.source, 'fallback');
      resetWeatherCache();
    });
  });

  describe('chartAxis.ts precision & boundary invariants', () => {
    it('preserves non-negative, finite formatting across extreme thresholds and negative zero', () => {
      assert.equal(formatAxisTick(999_999.9), '1M');
      assert.equal(formatAxisTick(-999_999.9), '-1M');
      assert.equal(formatAxisTick(9.999e14), '1e+15');
      assert.equal(formatPercentAxisTick(-0.04, { min: -50, max: 50 }), '0%');
      assert.equal(formatPercentAxisTick(1e22, { min: 0, max: 1e22 }), '1e+22%');
      assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
      assert.equal(computeSafeAxisUpperBound([100], { minMax: -10, headroomRatio: -0.5 }), 200);
    });
  });
});
