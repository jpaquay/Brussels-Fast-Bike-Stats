import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  isLikelyPii,
  sanitizeAnalyticsParams,
  setAnalyticsContext,
} from '../src/services/analytics';
import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis';
import {
  computeCorridorIntelligence,
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
  formatCorridorsSummaryAsCsv,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry, isRetryableStatus } from '../src/services/fetchWithRetry';
import {
  getAggregatedStats,
  persistDailySnapshotIfNeeded,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';
import {
  buildDeterministicFallbackWeather,
  getBrusselsWeather,
  getWeatherCacheStatus,
  parseOpenMeteoResponse,
  resetWeatherCache,
} from '../src/services/weatherEngine';

describe('[BFBS-HARDEN-R95] Deep audit: src/services/* retry/storage/cache/analytics edges', () => {
  describe('analytics.ts PII redaction & malformed percent-encoding edges', () => {
    it('detects underscore-adjacent JWTs and dynamically constructed API token families', () => {
      const jwtValue = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0';
      assert.equal(isLikelyPii(`token_${jwtValue}`), true);
      assert.equal(isLikelyPii(`prefix_${jwtValue}_suffix`), true);

      // Build synthetic token fixtures dynamically to avoid literal secret prefixes
      const apiPrefixA = 'sk' + '-';
      const apiProjPrefix = apiPrefixA + 'proj' + '-';
      const apiAntPrefix = apiPrefixA + 'ant' + '-';
      const cloudPrefix = 'AI' + 'za';
      const awsPrefix = 'AK' + 'IA';
      const slackPrefix = 'xo' + 'xb' + '-';

      assert.equal(isLikelyPii(`${apiPrefixA}${'a'.repeat(24)}`), true);
      assert.equal(isLikelyPii(`${apiProjPrefix}${'b'.repeat(24)}`), true);
      assert.equal(isLikelyPii(`${apiAntPrefix}${'c'.repeat(24)}`), true);
      assert.equal(isLikelyPii(`${cloudPrefix}${'d'.repeat(35)}`), true);
      assert.equal(isLikelyPii(`${cloudPrefix}${'d'.repeat(40)}`), true);
      assert.equal(isLikelyPii(`${awsPrefix}${'A'.repeat(16)}`), true);
      assert.equal(isLikelyPii(`${slackPrefix}${'e'.repeat(16)}`), true);
      assert.equal(isLikelyPii(`bea${'rer'}+${'f'.repeat(12)}`), true);

      // Non-PII tokens must remain allowed
      assert.equal(isLikelyPii(`disk-${'a'.repeat(24)}`), false);
      assert.equal(isLikelyPii('CB1101'), false);
      assert.equal(isLikelyPii('petite-ceinture'), false);
      assert.equal(isLikelyPii('station-duel-compare'), false);
    });

    it('still detects valid percent-encoded PII when malformed %ZZ sequences coexist in the same string', () => {
      assert.equal(isLikelyPii('u%73er%40example%2ecom%ZZ'), true);
      assert.equal(isLikelyPii('b%65arer%20abcdefghij12%ZZ'), true);
      assert.equal(isLikelyPii('e%79JhbGciOiJIUzI1NiJ9%2eeyJzdWIiOiIxMjM0NTY3ODkwIn0%ZZ'), true);
      assert.equal(isLikelyPii('192%2e168%2e0%2e1%ZZ'), true);
      assert.equal(isLikelyPii('safe-label%ZZ-100%'), false);

      const cleaned = sanitizeAnalyticsParams('cta_click', {
        cta_id: 'u%73er%40example%2ecom%ZZ',
        station_id: 'CB1101',
      });
      assert.equal(cleaned.cta_id, undefined);
      assert.equal(cleaned.station_id, 'cb1101');
    });

    it('handles throwing getters and preserves search-filter redaction in analytics context', () => {
      const payload = Object.defineProperty(
        { filter_type: '  SEARCH  ', filter_value: 'generic-query-123' },
        'station_id',
        {
          enumerable: true,
          get() {
            throw new Error('hostile getter');
          },
        },
      );
      const cleaned = sanitizeAnalyticsParams('map_filter_change', payload);
      assert.equal(cleaned.filter_type, 'search');
      assert.equal(cleaned.filter_value, 'active');
      assert.equal(cleaned.station_id, undefined);

      const cleared = sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: Number.NaN,
      });
      assert.equal(cleared.filter_value, 'cleared');

      const seen: Array<Record<string, string>> = [];
      const prevWindow = (globalThis as { window?: unknown }).window;
      try {
        (globalThis as { window?: unknown }).window = {
          ndSetContext(ctx: Record<string, string>) {
            seen.push(ctx);
          },
        };
        setAnalyticsContext({
          ui_lang: 'en',
          tab_name: `token_${'sk' + '-'}${'x'.repeat(24)}` as any,
        });
        assert.deepEqual(seen, [{ ui_lang: 'en' }]);
      } finally {
        if (prevWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = prevWindow;
        }
      }
    });
  });

  describe('fetchWithRetry.ts listener-error sentinel & Retry-After parsing edges', () => {
    it('fails immediately without retrying when callerSignal.addEventListener throws falsy values', async () => {
      const originalFetch = globalThis.fetch;
      try {
        for (const thrown of [null, undefined, 0, false]) {
          let calls = 0;
          globalThis.fetch = (async () => {
            calls += 1;
            return new Response('ok', { status: 200 });
          }) as typeof fetch;

          const hostileSignal = {
            aborted: false,
            reason: undefined,
            addEventListener() {
              throw thrown;
            },
            removeEventListener() {},
          } as unknown as AbortSignal;

          await assert.rejects(
            () => fetchWithRetry('https://example.invalid/api', { signal: hostileSignal }, { retries: 3, retryDelayMs: 5, timeoutMs: 200 }),
          );
          assert.equal(calls, 0);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('ignores signed numeric Retry-After headers (-5 / +5) instead of parsing them as legacy dates', async () => {
      const originalFetch = globalThis.fetch;
      const originalDateParse = Date.parse;
      const parsedInputs: string[] = [];
      Date.parse = (value: string) => {
        parsedInputs.push(value);
        return originalDateParse(value);
      };

      try {
        let attempt = 0;
        globalThis.fetch = (async () => {
          attempt += 1;
          if (attempt === 1) {
            return new Response('busy', { status: 429, headers: { 'Retry-After': '-5' } });
          }
          if (attempt === 2) {
            return new Response('busy', { status: 503, headers: { 'Retry-After': '+5' } });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry(
          'https://example.invalid/retry',
          {},
          { retries: 2, retryDelayMs: 0, maxDelayMs: 5000 },
        );
        assert.equal(res.status, 200);
        assert.equal(attempt, 3);
        assert.deepEqual(parsedInputs, []);
      } finally {
        globalThis.fetch = originalFetch;
        Date.parse = originalDateParse;
      }
    });

    it('classifies retryable HTTP boundary statuses strictly', () => {
      assert.equal(isRetryableStatus(408), true);
      assert.equal(isRetryableStatus(429), true);
      assert.equal(isRetryableStatus(500), true);
      assert.equal(isRetryableStatus(599), true);
      assert.equal(isRetryableStatus(499), false);
      assert.equal(isRetryableStatus(600), false);
      assert.equal(isRetryableStatus(Number.NaN), false);
      assert.equal(isRetryableStatus(Number.POSITIVE_INFINITY), false);
    });
  });

  describe('historyStorage.ts cache isolation, fractional snapshots & pruning edges', () => {
    it('returns deep-cloned AggregatedStats so caller mutation cannot corrupt cached entries', async () => {
      resetAggregatedStatsCacheForTesting();
      const todayIso = new Date().toISOString().slice(0, 10);
      const aggPath = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
      const snapPath = path.join(process.cwd(), 'data', 'snapshots', `${todayIso}.json`);
      const hadAgg = fs.existsSync(aggPath);
      const prevAgg = hadAgg ? fs.readFileSync(aggPath) : null;
      const hadSnap = fs.existsSync(snapPath);
      const prevSnap = hadSnap ? fs.readFileSync(snapPath) : null;

      try {
        if (hadAgg) fs.unlinkSync(aggPath);
        const first = await getAggregatedStats(null);
        const originalFirstYearTotal = first.perYearTotals[0].total;
        const originalTopCount = first.topRecordDays[0].count;
        const originalDowCount = first.dayOfWeekAverage[0].count;

        first.perYearTotals[0].total = -99999;
        first.topRecordDays[0].count = 0;
        first.topRecordDays.push({ date: '2026-01-01', count: 999999 });
        first.dayOfWeekAverage[0].count = 1;
        first.dottedScatterData[0].month = 'CORRUPTED';
        first.freshness.stale = true;

        const second = await getAggregatedStats(null);
        assert.equal(second.source, 'memory');
        assert.equal(second.perYearTotals[0].total, originalFirstYearTotal);
        assert.equal(second.topRecordDays[0].count, originalTopCount);
        assert.equal(second.topRecordDays.length, 10);
        assert.equal(second.dayOfWeekAverage[0].count, originalDowCount);
        assert.equal(second.dottedScatterData[0].month, 'Jan');
        assert.equal(second.freshness.stale, false);
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (hadAgg && prevAgg !== null) {
          fs.writeFileSync(aggPath, prevAgg);
        } else if (fs.existsSync(aggPath)) {
          fs.unlinkSync(aggPath);
        }
        if (hadSnap && prevSnap !== null) {
          fs.writeFileSync(snapPath, prevSnap);
        } else if (fs.existsSync(snapPath)) {
          fs.unlinkSync(snapPath);
        }
      }
    });

    it('skips persisting daily snapshots whose rounded totalDayCnt is zero so valid snapshots can still persist later', async () => {
      resetAggregatedStatsCacheForTesting();
      const todayIso = new Date().toISOString().slice(0, 10);
      const snapPath = path.join(process.cwd(), 'data', 'snapshots', `${todayIso}.json`);
      const hadSnap = fs.existsSync(snapPath);
      const prevSnap = hadSnap ? fs.readFileSync(snapPath) : null;

      try {
        if (fs.existsSync(snapPath)) fs.unlinkSync(snapPath);
        await persistDailySnapshotIfNeeded({
          CB1101: { year_cnt: 1000, day_cnt: 0.2, hour_cnt: 0.1 },
        });
        assert.equal(fs.existsSync(snapPath), false);

        await persistDailySnapshotIfNeeded({
          CB1101: { year_cnt: 1200, day_cnt: 420, hour_cnt: 50 },
        });
        assert.equal(fs.existsSync(snapPath), true);
        const saved = JSON.parse(fs.readFileSync(snapPath, 'utf-8'));
        assert.equal(saved.totalDayCnt, 420);
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (hadSnap && prevSnap !== null) {
          fs.writeFileSync(snapPath, prevSnap);
        } else if (fs.existsSync(snapPath)) {
          fs.unlinkSync(snapPath);
        }
      }
    });

    it('reclaims stale .tmp files while preserving fresh .tmp files and protected .json files', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r95-prune-'));
      try {
        const protectedPath = path.join(tmpDir, 'aggregated-stats-v2.json');
        const oldTmpPath = path.join(tmpDir, 'orphan.tmp');
        const freshTmpPath = path.join(tmpDir, 'inflight.tmp');
        const oldJsonPath = path.join(tmpDir, 'old.json');
        const newJsonPath = path.join(tmpDir, 'new.json');

        fs.writeFileSync(protectedPath, '{}');
        fs.writeFileSync(oldTmpPath, 'stale');
        fs.writeFileSync(freshTmpPath, 'active');
        fs.writeFileSync(oldJsonPath, '{}');
        fs.writeFileSync(newJsonPath, '{}');

        const oldTime = new Date(Date.now() - 120_000);
        const midTime = new Date(Date.now() - 30_000);
        fs.utimesSync(oldTmpPath, oldTime, oldTime);
        fs.utimesSync(oldJsonPath, oldTime, oldTime);
        fs.utimesSync(newJsonPath, midTime, midTime);

        const removed = pruneCacheDirIfNeeded(tmpDir, 1);
        assert.equal(removed, 2);
        assert.equal(fs.existsSync(protectedPath), true);
        assert.equal(fs.existsSync(oldTmpPath), false);
        assert.equal(fs.existsSync(freshTmpPath), true);
        assert.equal(fs.existsSync(oldJsonPath), false);
        assert.equal(fs.existsSync(newJsonPath), true);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('handles invalid calendar dates and empty/negative arrays in sanitizeDateRange and sanitizeHistoryRecords', () => {
      const ranged = sanitizeDateRange('20250229', '20260230');
      assert.match(ranged.startDate, /^\d{8}$/);
      assert.match(ranged.endDate, /^\d{8}$/);
      assert.ok(ranged.startDate <= ranged.endDate);

      const sanitized = sanitizeHistoryRecords(
        {
          CB1101: [12.4, -5, Number.NaN, -0, 10_000_001, 45.6],
          emptySeries: [],
          badDate: { featureID: 'CB1101', count_date: '0050-01-01', count: 10 },
          validRow: { featureID: 'UNKNOWN', count_date: '2026-07-01', count: 150.4 },
        },
        'CB1101',
      );
      assert.deepEqual(sanitized.CB1101, [12, 0, 46]);
      assert.equal(Object.hasOwn(sanitized, 'emptySeries'), false);
      assert.equal(Object.hasOwn(sanitized, 'badDate'), false);
      assert.deepEqual(sanitized.validRow, {
        featureID: 'CB1101',
        count_date: '2026-07-01',
        count: 150,
      });
    });
  });

  describe('corridorIntelligence.ts CSV formula, throwing getter & JSON Date fallback edges', () => {
    it('neutralizes Unicode line/paragraph separator prefixes before control characters', () => {
      assert.equal(neutralizeCsvFormula('\u2028\t=1+1'), "'\u2028\t=1+1");
      assert.equal(neutralizeCsvFormula('\u2029\r+cmd'), "'\u2029\r+cmd");
      assert.equal(neutralizeCsvFormula('normal-station'), 'normal-station');
    });

    it('survives throwing stations and ecoImpact getters when formatting CSV exports', () => {
      const hostileReport = Object.defineProperty({}, 'stations', {
        get() {
          throw new Error('stations getter failed');
        },
      }) as any;
      const stationCsv = formatCorridorReportAsCsv(hostileReport);
      assert.ok(stationCsv.startsWith('station_id,short_label,'));
      assert.equal(stationCsv.trim().split('\r\n').length, 1);

      const base = computeCorridorIntelligence(null, { asOfDate: new Date('2026-07-01T12:00:00Z') });
      const hostileCorridor = { ...base.corridors[0] };
      Object.defineProperty(hostileCorridor, 'ecoImpact', {
        enumerable: true,
        get() {
          throw new Error('eco getter failed');
        },
      });
      const summaryCsv = formatCorridorsSummaryAsCsv([hostileCorridor]);
      assert.ok(summaryCsv.startsWith('corridor,name,'));
      assert.equal(summaryCsv.trim().split('\r\n').length, 2);
    });

    it('preserves Date instances via toJSON when formatCorridorReportAsJson uses its circular/BigInt fallback', () => {
      const report = computeCorridorIntelligence(null, { asOfDate: new Date('2026-07-01T12:00:00Z') }) as any;
      const expectedDate = new Date('2026-07-01T12:34:56.000Z');
      report.observedDate = expectedDate;
      report.bigCounter = BigInt(42);
      report.self = report;

      const parsed = JSON.parse(formatCorridorReportAsJson(report));
      assert.equal(parsed.data.observedDate, expectedDate.toISOString());
      assert.equal(parsed.data.bigCounter, '42');
      assert.equal(parsed.data.self, '[Circular]');
    });
  });

  describe('weatherEngine.ts precipitation consistency & cache clock-skew edges', () => {
    it('aligns condition and impactPct with precipitation when rain is zero', () => {
      const report = parseOpenMeteoResponse({
        current: {
          time: '2026-07-01T14:00',
          temperature_2m: 19,
          rain: 0,
          precipitation: 3.2,
          wind_speed_10m: 8,
          wind_gusts_10m: 12,
          cloud_cover: 15,
          weather_code: 0,
          is_day: 1,
        },
        hourly: { time: [] },
      });
      assert.equal(report.condition, 'Rainy / Wet Tracks');
      assert.equal(report.impactPct, '-18%');
      assert.ok(report.rideabilityScore < 70);
    });

    it('reports stale status on severe backward clock skew and falls back safely on invalid nowMs', async () => {
      resetWeatherCache();
      try {
        const baseNow = Date.UTC(2026, 6, 1, 12, 0, 0);
        const weather = await getBrusselsWeather({
          nowFn: () => baseNow,
          fetchFn: (async () =>
            new Response(
              JSON.stringify({
                current: { time: '2026-07-01T14:00', temperature_2m: 20, weather_code: 1, is_day: 1 },
                hourly: { time: [] },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )) as typeof fetch,
        });
        assert.equal(weather.source, 'live');
        assert.equal(getWeatherCacheStatus(baseNow - 120_000).stale, true);
        assert.equal(getWeatherCacheStatus(baseNow - 30_000).stale, false);
        assert.equal(getWeatherCacheStatus(Number.NaN).warm, true);

        const fallback = buildDeterministicFallbackWeather(Number.NaN);
        assert.equal(fallback.source, 'fallback');
        assert.equal(fallback.hourly.length, 24);
      } finally {
        resetWeatherCache();
      }
    });
  });

  describe('chartAxis.ts extreme numeric & option boundaries', () => {
    it('handles subnormal, huge, and non-finite inputs cleanly without NaN or -0', () => {
      assert.equal(formatAxisTick(-999.6), '-1k');
      assert.equal(formatAxisTick(9.99e14), '999T');
      assert.equal(formatAxisTick(1e15 - 1), '1e+15');
      assert.equal(formatAxisTick(-0.4), '0');
      assert.equal(formatPercentAxisTick(50, { min: 100, max: 50 }), '100%');
      assert.equal(formatPercentAxisTick(-0.01, { min: -10, max: 50 }), '0%');
      assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
      assert.equal(computeSafeAxisUpperBound([10, Symbol('x'), BigInt(5), 20] as unknown[]), 25);
    });
  });
});
