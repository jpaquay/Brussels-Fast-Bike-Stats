import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  isLikelyPii,
  sanitizeAnalyticsParams,
  sanitizeAnalyticsValue,
} from '../src/services/analytics';
import {
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';
import {
  computeCorridorIntelligence,
  computeCorridorRollups,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
  getTopMovers,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getAggregatedStats,
  resetAggregatedStatsCacheForTesting,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';
import {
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

describe('[BFBS-HARDEN-R115] Deep audit: services API/cache/retry edges', () => {
  describe('analytics.ts — nd-analytics parity, invisible-char PII & search-filter redaction', () => {
    it('redacts dynamically built GOCSPX, DigitalOcean, PyPI, SendGrid, Slack xoxf/xoxe & percent-encoded Bearer tokens', () => {
      const goSecret = ['GOC', 'SPX-'].join('') + 'a1b2c3d4e5f6g7h8i9j0k1';
      const doToken = ['dop', 'v1', '0123456789abcdef0123456789abcdef'].join('_');
      const pypiToken = ['pypi', 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6'].join('-');
      const sgKey = ['SG', '0123456789abcdef', 'fedcba9876543210'].join('.');
      const slackF = ['xoxf', '1234567890', 'abcdef'].join('-');
      const slackE = ['xoxe', '1234567890', 'abcdef'].join('-');
      const encodedBearer = ['Bearer', 'tok_example_012345'].join('%20');
      const doubleEncodedBearer = ['Bearer', 'tok_example_012345'].join('%2520');
      const encodedHyphenEmail = 'user01%40sub%2dexample%2eorg';

      for (const sample of [
        goSecret,
        doToken,
        pypiToken,
        sgKey,
        slackF,
        slackE,
        encodedBearer,
        doubleEncodedBearer,
        encodedHyphenEmail,
        encodeNTimes(doToken, 3),
      ]) {
        assert.equal(isLikelyPii(sample), true, `Expected PII match for ${sample}`);
        const cleaned = sanitizeAnalyticsParams('cta_click', {
          cta_id: sample,
          station_id: 'CB1101',
        });
        assert.equal(cleaned.cta_id, undefined);
        assert.equal(cleaned.station_id, 'cb1101');
      }

      // Benign values including timestamps stay unflagged
      for (const benign of ['CB1101', '12:34:56', '12%3A34%3A56', 'corridor-canal', 'sg-route-1']) {
        assert.equal(isLikelyPii(benign), false, `Unexpected PII match for ${benign}`);
      }
    });

    it('detects PII obfuscated with invisible/zero-width chars and strips them cleanly in values and search filters', () => {
      const zwEmail = 'user01\u200b@example\u200b.org';
      const zwIpv4 = '192.168\u200b.1.1';
      const zwPrefix = ['s', 'k', '\u200b-'].join('') + 'proj-0123456789abcdefghij';

      assert.equal(isLikelyPii(zwEmail), true);
      assert.equal(isLikelyPii(zwIpv4), true);
      assert.equal(isLikelyPii(zwPrefix), true);
      assert.equal(isLikelyPii(encodeURIComponent(zwEmail)), true);

      assert.equal(sanitizeAnalyticsValue('stat\u200bion\ufeff_01'), 'station_01');
      assert.equal(sanitizeAnalyticsValue('\u200b\u2060\ufeff'), '');

      const obfuscatedSearch = sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'se\u200barch',
        filter_value: 'private-query-token',
      });
      assert.equal(obfuscatedSearch.filter_type, 'search');
      assert.equal(obfuscatedSearch.filter_value, 'active');

      const invisibleOnlySearch = sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '\u200b   \ufeff',
      });
      assert.equal(invisibleOnlySearch.filter_type, 'search');
      assert.equal(invisibleOnlySearch.filter_value, 'cleared');
    });
  });

  describe('chartAxis.ts — overflow headroom preserves minMax floor', () => {
    it('returns at least minMax when maxVal * (1 + headroomRatio) overflows to Infinity', () => {
      assert.equal(
        computeSafeAxisUpperBound([5], { minMax: 10, headroomRatio: 1e308 }),
        10,
      );
      assert.equal(
        computeSafeAxisUpperBound([5], { minMax: 100, headroomRatio: Number.MAX_VALUE }),
        100,
      );
      assert.equal(
        computeSafeAxisUpperBound([1e308], { minMax: 10, headroomRatio: 1 }),
        1e308,
      );
    });
  });

  describe('fetchWithRetry.ts — non-finite Date.now() guard in Retry-After parsing', () => {
    it('falls back to exponential backoff when Date.now() returns NaN during Retry-After HTTP-date parsing', async () => {
      const origFetch = globalThis.fetch;
      const origDateNow = Date.now;
      let calls = 0;

      try {
        Date.now = () => Number.NaN;
        globalThis.fetch = (async () => {
          calls += 1;
          if (calls === 1) {
            return new Response('busy', {
              status: 429,
              headers: { 'Retry-After': 'Wed, 01 Jan 2099 00:00:00 GMT' },
            });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const start = origDateNow();
        const res = await fetchWithRetry(
          'https://example.invalid/nan-clock',
          {},
          { retries: 1, retryDelayMs: 60, maxDelayMs: 500 },
        );
        const elapsed = origDateNow() - start;

        assert.equal(res.status, 200);
        assert.equal(calls, 2);
        assert.ok(elapsed >= 45, `Expected fallback backoff delay >= 45ms, got ${elapsed}ms`);
      } finally {
        Date.now = origDateNow;
        globalThis.fetch = origFetch;
      }
    });
  });

  describe('corridorIntelligence.ts — extended CSV formula triggers & hostile Proxy arrays', () => {
    it('neutralizes CSV formula payloads preceded by C0 control or invisible Unicode format characters', () => {
      const payloads = [
        '\x00=SUM(A1:A2)',
        '\x01+1+1',
        '\x08-2-3',
        '\x7f@CMD()',
        '\u00ad=1+1',
        '\u034f=2+2',
        '\u061c+3+3',
        '\u180e-4-4',
        '\u00ad\t=CMD()',
      ];

      for (const payload of payloads) {
        assert.equal(
          neutralizeCsvFormula(payload),
          `'${payload}`,
          `Expected formula neutralization for ${JSON.stringify(payload)}`,
        );
        const escaped = escapeCsvField(payload);
        assert.ok(
          escaped.startsWith("'") || escaped.startsWith(`"'`),
          `Expected escaped cell to start with apostrophe guard for ${JSON.stringify(payload)}`,
        );
      }
    });

    it('survives throwing length and slot getters on Proxy arrays across rollups, top movers, and CSV formatters', () => {
      const base = computeCorridorIntelligence(null, {
        asOfDate: new Date('2026-07-01T12:00:00Z'),
      });
      const validStation = base.stations[0];

      const throwingLengthProxy = new Proxy([] as typeof base.stations, {
        get(target, prop, receiver) {
          if (prop === 'length') throw new Error('length boom');
          return Reflect.get(target, prop, receiver);
        },
      });

      assert.ok(computeCorridorRollups(throwingLengthProxy).length > 0);
      assert.deepEqual(getTopMovers(throwingLengthProxy, 3), []);

      const slotThrowingStations = [validStation, validStation];
      const proxiedStations = new Proxy(slotThrowingStations, {
        get(target, prop, receiver) {
          if (prop === '0') throw new Error('slot 0 boom');
          return Reflect.get(target, prop, receiver);
        },
      });

      assert.equal(getTopMovers(proxiedStations, 5).length, 1);
      const rollups = computeCorridorRollups(proxiedStations);
      const totalKept = rollups.reduce((sum, r) => sum + r.stationCount, 0);
      assert.equal(totalKept, 1);

      const reportCsv = formatCorridorReportAsCsv({ ...base, stations: proxiedStations });
      assert.equal(reportCsv.trim().split('\r\n').length, 2);

      const corridorThrowingProxy = new Proxy([] as typeof base.corridors, {
        get(target, prop, receiver) {
          if (prop === 'length') throw new Error('corridor length boom');
          return Reflect.get(target, prop, receiver);
        },
      });
      const summaryCsv = formatCorridorsSummaryAsCsv(corridorThrowingProxy);
      assert.equal(summaryCsv.trim().split('\r\n').length, 1);
    });
  });

  describe('historyStorage.ts — UTC day rollover staleness, fallbackFeatureID validation & live HTML guard', () => {
    it('sanitizes invalid or prototype-polluting fallbackFeatureID values in sanitizeHistoryRecords', () => {
      const raw = {
        rec_1: {
          featureID: 'UNSUPPORTED_ID',
          count_date: '2026-06-15',
          count: 420,
        },
      };

      assert.equal(sanitizeHistoryRecords(raw, '__proto__').rec_1.featureID, 'CB1101');
      assert.equal(sanitizeHistoryRecords(raw, 'INVALID_COUNTER').rec_1.featureID, 'CB1101');
      assert.equal(sanitizeHistoryRecords(raw, 'CB1142').rec_1.featureID, 'CB1142');
    });

    it('marks in-memory aggregated stats stale across UTC midnight rollover and cancels HTML/hostile revalidation responses', async () => {
      const origDateNow = Date.now;
      const origFetch = globalThis.fetch;
      const aggCachePath = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
      const hadAggCache = fs.existsSync(aggCachePath);
      const prevAggCache = hadAggCache ? fs.readFileSync(aggCachePath, 'utf-8') : null;
      let htmlBodyCancelled = false;
      let jsonCalledOnHtml = false;
      let hostileOkCancelled = false;
      let calls = 0;

      try {
        if (hadAggCache) {
          fs.unlinkSync(aggCachePath);
        }
        resetAggregatedStatsCacheForTesting();

        // Anchor to 23:45 UTC on the current UTC date so computeReconciledStats()'s new Date() matches day/month/year
        const realNow = new Date(origDateNow());
        const beforeMidnight = Date.UTC(
          realNow.getUTCFullYear(),
          realNow.getUTCMonth(),
          realNow.getUTCDate(),
          23,
          45,
          0,
        );
        Date.now = () => beforeMidnight;

        globalThis.fetch = (async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: true,
              headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
              body: {
                cancel() {
                  htmlBodyCancelled = true;
                  return Promise.resolve();
                },
              },
              json() {
                jsonCalledOnHtml = true;
                return Promise.resolve({});
              },
            } as unknown as Response;
          }
          return {
            get ok(): boolean {
              throw new Error('hostile ok');
            },
            body: {
              cancel() {
                hostileOkCancelled = true;
                return Promise.resolve();
              },
            },
          } as unknown as Response;
        }) as typeof fetch;

        const initial = await getAggregatedStats();
        assert.equal(initial.freshness.stale, false);

        const sameDayWarm = await getAggregatedStats();
        assert.equal(sameDayWarm.source, 'memory');
        assert.equal(sameDayWarm.freshness.stale, false);

        // Advance only 30 minutes across UTC midnight (well within the 6h TTL)
        Date.now = () => beforeMidnight + 30 * 60_000;
        const afterMidnight = await getAggregatedStats();
        assert.equal(afterMidnight.source, 'memory');
        assert.equal(afterMidnight.freshness.stale, true);

        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(htmlBodyCancelled, true);
        assert.equal(jsonCalledOnHtml, false);

        // Second rollover trigger exercises throwing Response.ok cancellation path
        Date.now = () => beforeMidnight + 2 * 24 * 3_600_000;
        const afterHostile = await getAggregatedStats();
        assert.equal(afterHostile.freshness.stale, true);

        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.equal(hostileOkCancelled, true);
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
  });

  describe('weatherEngine.ts — hostile Proxy arrays, partial hourly time recovery & HTML content-type guard', () => {
    it('survives throwing length and slot getters in computeBestRideWindow', () => {
      const makePoint = (time: string, score: number): HourlyForecastPoint => ({
        time,
        temperature: 18,
        precipitationProbability: 10,
        precipitation: 0,
        windSpeed: 10,
        windGusts: 15,
        weatherCode: 1,
        isDay: true,
        rideabilityScore: score,
        rideabilityTier: score >= 80 ? 'Optimal' : 'Good',
      });

      const throwingLength = new Proxy([] as HourlyForecastPoint[], {
        get(target, prop, receiver) {
          if (prop === 'length') throw new Error('length boom');
          return Reflect.get(target, prop, receiver);
        },
      });
      assert.equal(computeBestRideWindow(throwingLength), null);

      const points = [
        makePoint('2026-09-08T10:00', 80),
        makePoint('2026-09-08T11:00', 86),
        makePoint('2026-09-08T12:00', 90),
      ];
      const slotThrowing = new Proxy(points, {
        get(target, prop, receiver) {
          if (prop === '0') throw new Error('slot 0 boom');
          return Reflect.get(target, prop, receiver);
        },
      });

      const best = computeBestRideWindow(slotThrowing);
      assert.ok(best !== null);
      assert.equal(best.startTime, '2026-09-08T11:00');
      assert.equal(best.score, 88);
    });

    it('preserves valid hourly forecast entries when a single raw.hourly.time slot getter throws', () => {
      const rawTimes = ['2026-09-08T10:00', '2026-09-08T11:00', '2026-09-08T12:00'];
      const proxiedTimes = new Proxy(rawTimes, {
        get(target, prop, receiver) {
          if (prop === '0') throw new Error('slot 0 boom');
          return Reflect.get(target, prop, receiver);
        },
      });

      const report = parseOpenMeteoResponse({
        current: { time: '2026-09-08T10:00', temperature_2m: 19, weather_code: 1, is_day: 1 },
        hourly: {
          time: proxiedTimes,
          temperature_2m: [17, 19, 21],
        },
      });

      assert.equal(report.hourly.length, 2);
      assert.equal(report.hourly[0].time, '2026-09-08T11:00');
      assert.equal(report.hourly[0].temperature, 19);
      assert.equal(report.hourly[1].time, '2026-09-08T12:00');
      assert.equal(report.hourly[1].temperature, 21);
    });

    it('cancels body and falls back without calling json() when Open-Meteo returns text/html', async () => {
      resetWeatherCache();
      let cancelled = false;
      let jsonCalled = false;

      const htmlResponse = {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        body: {
          cancel() {
            cancelled = true;
            return Promise.resolve();
          },
        },
        json() {
          jsonCalled = true;
          return Promise.resolve({});
        },
      } as unknown as Response;

      try {
        const report = await getBrusselsWeather({
          fetchFn: (async () => htmlResponse) as typeof fetch,
          forceRefresh: true,
        });
        assert.equal(cancelled, true);
        assert.equal(jsonCalled, false);
        assert.equal(report.source, 'fallback');
        assert.equal(report.stale, true);
      } finally {
        resetWeatherCache();
      }
    });
  });
});
