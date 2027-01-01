import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  escapeCsvField,
  formatCorridorReportAsJson,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getAggregatedStats,
  getHistoricalCounts,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
} from '../src/services/historyStorage';
import {
  buildDeterministicFallbackWeather,
  computeBestRideWindow,
  getBrusselsWeather,
  parseOpenMeteoResponse,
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

describe('[BFBS-HARDEN-R120] Deep audit: services API/cache/retry edges', () => {
  describe('analytics.ts — whsec_, Shopify, and Resend token-family parity with nd-analytics.js', () => {
    it('redacts dynamically constructed whsec_, shpat_/shpca_/shppa_/shpss_, and re_ tokens including encoded and zero-width forms', () => {
      const whsecToken = ['whsec', '0123456789abcdefghij'].join('_');
      const shopifyAccess = ['shpat', '0123456789abcdef0123456789abcdef'].join('_');
      const shopifyCustom = ['shpca', 'fedcba9876543210fedcba9876543210'].join('_');
      const shopifyPartner = ['shppa', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'].join('_');
      const shopifyStorefront = ['shpss', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'].join('_');
      const resendKey = ['re', '0123456789_abcdefghij'].join('_');
      const zwResend = ['r', 'e', '\u200b_0123456789_abcdefghij'].join('');

      for (const sample of [
        whsecToken,
        shopifyAccess,
        shopifyCustom,
        shopifyPartner,
        shopifyStorefront,
        resendKey,
        zwResend,
        encodeNTimes(whsecToken, 2),
        encodeNTimes(shopifyAccess, 3),
        encodeNTimes(resendKey, 2),
      ]) {
        assert.equal(isLikelyPii(sample), true, `Expected PII match for token sample`);
        const clean = sanitizeAnalyticsParams('cta_click', {
          cta_id: sample,
          station_id: 'CB1101',
        });
        assert.equal(clean.cta_id, undefined);
        assert.equal(clean.station_id, 'cb1101');
      }

      // Benign identifiers remain allowed
      for (const benign of ['re_route_01', 'shop_canal', 'webhook_info', 'CB1101', '12%3A34%3A56']) {
        assert.equal(isLikelyPii(benign), false, `Unexpected PII match for ${benign}`);
      }
    });
  });

  describe('corridorIntelligence.ts — C1 control formula prefixes & throwing Proxy arrays in JSON fallback', () => {
    it('neutralizes formula triggers preceded by C1 control characters (\\x80-\\x9f)', () => {
      const payloads = [
        '\x85=SUM(A1:A2)',
        '\x9b+cmd|calc',
        '\x80-10+20',
        '\x9f@IMPORT("x")',
        '\x85\t=1+1',
        '\x90\r=1+1',
      ];
      for (const payload of payloads) {
        const neutralized = neutralizeCsvFormula(payload);
        assert.ok(
          neutralized.startsWith("'"),
          `Expected C1-prefixed payload to be neutralized`,
        );
        const escaped = escapeCsvField(payload);
        assert.ok(
          escaped.startsWith("'") || escaped.startsWith(`"'`),
          `Expected escaped CSV field to preserve quote neutralization`,
        );
      }

      assert.equal(neutralizeCsvFormula('Canal Nord'), 'Canal Nord');
    });

    it('survives Proxy arrays with throwing length or slot getters inside formatCorridorReportAsJson fallback', () => {
      const throwingLengthArray = new Proxy([] as unknown[], {
        get(target, prop, receiver) {
          if (prop === 'length') throw new Error('hostile length');
          return Reflect.get(target, prop, receiver);
        },
      });
      const throwingSlotArray = new Proxy([1, 2, 3] as unknown[], {
        get(target, prop, receiver) {
          if (prop === '1') throw new Error('hostile slot');
          return Reflect.get(target, prop, receiver);
        },
      });

      const report = computeCorridorIntelligence({}, { asOfDate: new Date('2026-09-08T10:00:00Z') });
      const augmented = {
        ...report,
        bigCount: 42n, // Forces JSON.stringify fast-path into sanitizeForJson fallback
        badLen: throwingLengthArray,
        badSlot: throwingSlotArray,
      } as unknown as typeof report;

      const json = formatCorridorReportAsJson(augmented);
      const parsed = JSON.parse(json) as { data: { bigCount: string; badLen: unknown[]; badSlot: unknown[] } };
      assert.equal(parsed.data.bigCount, '42');
      assert.deepEqual(parsed.data.badLen, []);
      assert.deepEqual(parsed.data.badSlot, [1, null, 3]);
    });
  });

  describe('fetchWithRetry.ts — Retry-After numeric overflow, status read-once, null signal & hostile headers', () => {
    it('falls back to exponential backoff when Retry-After overflows to Infinity or headers getter throws', async () => {
      const origFetch = globalThis.fetch;
      let calls = 0;

      try {
        globalThis.fetch = (async () => {
          calls += 1;
          if (calls === 1) {
            return {
              status: 503,
              headers: new Headers({ 'retry-after': '9'.repeat(310) }),
              body: { cancel: () => Promise.resolve() },
            } as unknown as Response;
          }
          if (calls === 2) {
            return {
              status: 429,
              get headers(): Headers {
                throw new Error('hostile headers');
              },
              body: { cancel: () => Promise.resolve() },
            } as unknown as Response;
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry(
          'https://example.invalid/retry-edge',
          { signal: null },
          { retries: 2, retryDelayMs: 1, maxDelayMs: 10 },
        );
        assert.equal(res.status, 200);
        assert.equal(calls, 3);
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('reads response.status once so a flapping getter cannot bypass retry classification', async () => {
      const origFetch = globalThis.fetch;
      let statusReads = 0;
      let calls = 0;

      try {
        globalThis.fetch = (async () => {
          calls += 1;
          if (calls === 1) {
            return {
              get status(): number {
                statusReads += 1;
                return statusReads === 1 ? 502 : 200;
              },
              headers: new Headers({ 'retry-after': '0' }),
              body: { cancel: () => Promise.resolve() },
            } as unknown as Response;
          }
          return new Response('recovered', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry(
          'https://example.invalid/flapping-status',
          {},
          { retries: 1, retryDelayMs: 1, maxDelayMs: 5 },
        );
        assert.equal(res.status, 200);
        assert.equal(calls, 2);
        assert.equal(statusReads, 1);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe('historyStorage.ts — synthetic disk cache rejection & aggregated envelope normalization', () => {
    it('refuses and removes a disk history cache file stamped with source === "synthetic"', async () => {
      const origFetch = globalThis.fetch;
      const range = sanitizeDateRange('20260801', '20260803');
      const fileName = `CB1101_${range.startDate}_${range.endDate}.json`;
      const cachePath = path.join(process.cwd(), 'data', 'history', fileName);
      const hadExisting = fs.existsSync(cachePath);
      const prevContent = hadExisting ? fs.readFileSync(cachePath, 'utf-8') : null;

      try {
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(
          cachePath,
          JSON.stringify({
            source: 'synthetic',
            fetchedAt: '2026-08-03T12:00:00Z',
            data: {
              CB1101_2026_08_01: {
                featureID: 'CB1101',
                count_date: '2026-08-01',
                count: 999,
              },
            },
          }),
          'utf-8',
        );

        globalThis.fetch = (async () =>
          new Response(
            JSON.stringify({
              data: {
                'CB1101_2026-08-01': {
                  featureID: 'CB1101',
                  count_date: '2026-08-01',
                  count: 4200,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )) as typeof fetch;

        const res = await getHistoricalCounts('CB1101', range.startDate, range.endDate);
        assert.equal(res.source, 'live');
        assert.equal(res.data['CB1101_2026-08-01']?.count, 4200);
        // Allow best-effort async persistCache to settle before cleanup
        await new Promise((resolve) => setTimeout(resolve, 25));
      } finally {
        globalThis.fetch = origFetch;
        if (hadExisting && prevContent !== null) {
          fs.writeFileSync(cachePath, prevContent, 'utf-8');
        } else if (fs.existsSync(cachePath)) {
          fs.unlinkSync(cachePath);
        }
      }
    });

    it('normalizes corrupt asOfDate, lastRefreshedAt, and ttlSeconds when loading aggregated-stats-v2.json from disk', async () => {
      const origFetch = globalThis.fetch;
      const aggCachePath = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
      const hadExisting = fs.existsSync(aggCachePath);
      const prevContent = hadExisting ? fs.readFileSync(aggCachePath, 'utf-8') : null;

      try {
        resetAggregatedStatsCacheForTesting();
        const now = new Date();
        const y = now.getUTCFullYear();
        const mIdx = now.getUTCMonth();
        const d = now.getUTCDate();
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const expectedDate = `${y}-${String(mIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

        fs.mkdirSync(path.dirname(aggCachePath), { recursive: true });
        fs.writeFileSync(
          aggCachePath,
          JSON.stringify({
            schemaVersion: 'v2-verified-2026',
            source: 'memory',
            fetchedAt: 'not-a-valid-iso',
            lastRefreshedAt: 'also-invalid',
            asOfDate: '2026-02-30',
            ttlSeconds: -999,
            currentYear: y,
            currentMonthIdx: mIdx,
            currentMonthName: months[mIdx],
            currentDay: d,
            currentMonthMtd: 1000,
            currentMonthFullPace: 2000,
            completedMonthsSum: 5000,
            ytdTotal: 6000,
            projectedFullYear: 12000,
            weekdayAvg: 40000,
            weekendAvg: 22000,
            dottedScatterData: Array.from({ length: 12 }, (_, i) => ({ monthIdx: i + 1 })),
            perYearTotals: [{ year: '2026', total: 6000, projected: 12000 }],
            topRecordDays: [{ date: '2025-05-20', count: 74520 }],
            dayOfWeekAverage: Array.from({ length: 7 }, (_, i) => ({ day: `D${i}`, count: 10000 })),
          }),
          'utf-8',
        );

        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ data: null }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch;

        const stats = await getAggregatedStats();
        assert.equal(stats.source, 'disk');
        assert.equal(stats.freshness.stale, true);
        assert.equal(stats.asOfDate, expectedDate);
        assert.equal(stats.lastRefreshedAt, stats.fetchedAt);
        assert.equal(stats.ttlSeconds, 21600);
        assert.equal(stats.freshness.ttlSeconds, 21600);

        // Let background SWR revalidation settle cleanly before restoring disk cache
        await new Promise((resolve) => setTimeout(resolve, 40));
      } finally {
        globalThis.fetch = origFetch;
        resetAggregatedStatsCacheForTesting();
        if (hadExisting && prevContent !== null) {
          fs.writeFileSync(aggCachePath, prevContent, 'utf-8');
        } else if (fs.existsSync(aggCachePath)) {
          fs.unlinkSync(aggCachePath);
        }
      }
    });
  });

  describe('weatherEngine.ts — invalid hourly ISO timestamps & MAX_DATE_MS fallback overflow', () => {
    it('drops malformed and rolled-over hourly.time entries in parseOpenMeteoResponse', () => {
      const report = parseOpenMeteoResponse({
        current: {
          time: '2026-09-08T10:00',
          temperature_2m: 19,
          weather_code: 1,
          is_day: 1,
        },
        hourly: {
          time: [
            'not-a-timestamp',
            '2026-02-30T10:00',
            '2026-09-08T11:00',
            '2026-09-08T12:00',
            'zzz-future-spoof',
          ],
          temperature_2m: [10, 11, 20, 21, 25],
          precipitation_probability: [0, 0, 5, 5, 0],
          precipitation: [0, 0, 0, 0, 0],
          wind_speed_10m: [5, 5, 8, 8, 2],
          wind_gusts_10m: [7, 7, 10, 10, 3],
          weather_code: [0, 0, 1, 1, 0],
          is_day: [1, 1, 1, 1, 1],
        },
      });

      assert.deepEqual(
        report.hourly.map((h) => h.time),
        ['2026-09-08T11:00', '2026-09-08T12:00'],
      );
      assert.equal(report.bestRideWindow?.startTime, '2026-09-08T11:00');
      assert.equal(report.bestRideWindow?.endTime, '2026-09-08T13:00');
    });

    it('ignores non-ISO spoof timestamps and invalid currentTimeIso inside computeBestRideWindow', () => {
      const makePoint = (time: string, rideabilityScore: number): HourlyForecastPoint => ({
        time,
        temperature: 19,
        precipitationProbability: 0,
        precipitation: 0,
        windSpeed: 8,
        windGusts: 12,
        weatherCode: 1,
        isDay: true,
        rideabilityScore,
        rideabilityTier: 'Optimal',
      });

      const windowWithSpoof = computeBestRideWindow(
        [
          makePoint('2026-09-08T10:00', 88),
          makePoint('2026-09-08T11:00', 90),
          makePoint('zzz-invalid-ts', 100),
          makePoint('zzz-invalid-ts-2', 100),
        ],
        '2026-09-08T09:00',
      );
      assert.equal(windowWithSpoof?.startTime, '2026-09-08T10:00');
      assert.equal(windowWithSpoof?.endTime, '2026-09-08T12:00');

      const windowWithBadCurrent = computeBestRideWindow(
        [makePoint('2026-09-08T14:00', 85), makePoint('2026-09-08T15:00', 87)],
        'zzz-invalid-current-time',
      );
      assert.equal(windowWithBadCurrent?.startTime, '2026-09-08T14:00');
      assert.equal(windowWithBadCurrent?.endTime, '2026-09-08T16:00');
    });

    it('avoids NaN timestamps in buildDeterministicFallbackWeather near MAX_DATE_MS', async () => {
      const maxDateMs = 8_640_000_000_000_000;
      const report = buildDeterministicFallbackWeather(maxDateMs);
      assert.equal(report.hourly.length, 24);
      for (const point of report.hourly) {
        assert.match(point.time, /^\d{4}-\d{2}-\d{2}T\d{2}:00$/);
        assert.equal(point.time.includes('NaN'), false);
      }

      // Also verify getBrusselsWeather fallback path remains valid when nowFn returns near MAX_DATE_MS
      resetWeatherCache();
      const fallback = await getBrusselsWeather({
        fetchFn: (async () => {
          throw new Error('offline');
        }) as typeof fetch,
        nowFn: () => maxDateMs - 60_000,
      });
      assert.equal(fallback.source, 'fallback');
      assert.equal(fallback.hourly.every((h) => !h.time.includes('NaN')), true);
      resetWeatherCache();
    });
  });

  describe('chartAxis.ts — subnormal, negative-zero & extreme formatting invariants', () => {
    it('formats subnormal, negative-zero, and extreme numeric inputs cleanly without NaN or -0', () => {
      assert.equal(formatAxisTick(-0.4), '0');
      assert.equal(formatAxisTick(999_500), '1M');
      assert.equal(formatAxisTick(999_500_000_000_000), '1e+15');
      assert.equal(formatPercentAxisTick(-0.01, { min: -10, max: 10 }), '0%');
      assert.equal(formatPercentAxisTick(1e308, { min: 0, max: 1e308 }), '1e+308%');
      assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
      assert.equal(computeSafeAxisUpperBound([Number.MIN_VALUE], { minMax: Number.MIN_VALUE }), Number.MIN_VALUE * 1.15);
    });
  });
});
