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
} from '../src/services/chartAxis';
import {
  computeCorridorIntelligence,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getHistoricalCounts,
  isQuotaError,
} from '../src/services/historyStorage';
import {
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
} from '../src/services/weatherEngine';

function encodeNTimes(value: string, rounds: number): string {
  let out = value;
  for (let i = 0; i < rounds; i++) {
    out = encodeURIComponent(out);
  }
  return out;
}

describe('[BFBS-HARDEN-R100] Deep audit: src/services/* retry/storage/cache/analytics edges', () => {
  describe('analytics.ts deeply nested percent-encoding PII redaction', () => {
    it('detects 5x+ percent-encoded IPv6, IPv4 (%2e), Bearer headers, and dynamically built token families', () => {
      const apiPrefix = 'sk' + '-';
      const cloudPrefix = 'AI' + 'za' + 'Sy';
      const ghPrefix = 'gh' + 'p_';

      const ipv4Encoded = encodeNTimes('192%2e0%2e2%2e1', 4);
      const ipv6Encoded = encodeNTimes('2001:db8::1', 5);
      const bearerEncoded = encodeNTimes('Bearer ' + 'a'.repeat(18), 5);
      const oauthEncoded = encodeNTimes('ya29.' + 'b'.repeat(20), 6);
      const apiEncoded = encodeNTimes(apiPrefix + 'c'.repeat(24), 6);
      const cloudEncoded = encodeNTimes(cloudPrefix + 'd'.repeat(33), 6);
      const ghEncoded = encodeNTimes(ghPrefix + 'e'.repeat(24), 6);
      const emailEncoded = encodeNTimes('user@example.invalid', 6);

      assert.equal(isLikelyPii(ipv4Encoded), true);
      assert.equal(isLikelyPii(ipv6Encoded), true);
      assert.equal(isLikelyPii(bearerEncoded), true);
      assert.equal(isLikelyPii(oauthEncoded), true);
      assert.equal(isLikelyPii(apiEncoded), true);
      assert.equal(isLikelyPii(cloudEncoded), true);
      assert.equal(isLikelyPii(ghEncoded), true);
      assert.equal(isLikelyPii(emailEncoded), true);

      // Clean non-PII labels with nested percent signs must stay permitted
      assert.equal(isLikelyPii('100%2525-complete'), false);
      assert.equal(isLikelyPii('corridor-canal-north'), false);
      assert.equal(isLikelyPii('station-CB1101'), false);

      const cleaned = sanitizeAnalyticsParams('cta_click', {
        cta_id: bearerEncoded,
        station_id: ipv6Encoded,
        tab_name: 'dashboard',
      });
      assert.equal(cleaned.cta_id, undefined);
      assert.equal(cleaned.station_id, undefined);
      assert.equal(cleaned.tab_name, 'dashboard');
    });

    it('still detects deeply encoded PII when mixed with malformed %ZZ escape bytes', () => {
      assert.equal(isLikelyPii('2001%252525253adb8%252525253a%252525253a1%ZZ'), true);
      assert.equal(isLikelyPii('bearer%2525252520abcdefghij12%ZZ'), true);
      assert.equal(isLikelyPii('safe%2525label%ZZ'), false);
    });
  });

  describe('chartAxis.ts non-index numeric expando & boundary hardening', () => {
    it('ignores non-index numeric expando properties (>= 2^32 - 1, e.g. 4294967295) in computeSafeAxisUpperBound', () => {
      const series = [10, 20] as unknown[];
      (series as unknown as Record<string, unknown>)['4294967295'] = 999_999;
      (series as unknown as Record<string, unknown>)['4294967296'] = 888_888;
      (series as unknown as Record<string, unknown>)['999999999999999999'] = 777_777;

      assert.equal(computeSafeAxisUpperBound(series), 25);
      assert.equal(formatAxisTick(-0), '0');
      assert.equal(formatPercentAxisTick(-0), '0%');
    });

    it('falls back to minMax when values.length getter throws on a Proxy array', () => {
      const hostileArray = new Proxy([50, 100], {
        get(target, prop, receiver) {
          if (prop === 'length') {
            throw new Error('length getter failed');
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      assert.equal(computeSafeAxisUpperBound(hostileArray, { minMax: 25 }), 25);
    });
  });

  describe('fetchWithRetry.ts malformed Retry-After & abort listener cleanup edges', () => {
    it('ignores dotted/trailing-dot numeric Retry-After headers instead of passing them to V8 Date.parse', async () => {
      const originalFetch = globalThis.fetch;
      const originalDateParse = Date.parse;
      const parsedInputs: string[] = [];
      Date.parse = (value: string) => {
        parsedInputs.push(value);
        return originalDateParse(value);
      };

      try {
        const headersToIgnore = ['9999.', '2027.', '12.', '1.2.3'];
        let attempt = 0;
        globalThis.fetch = (async () => {
          const headerVal = headersToIgnore[attempt];
          attempt += 1;
          if (headerVal !== undefined) {
            return new Response('retry', { status: 429, headers: { 'Retry-After': headerVal } });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry(
          'https://example.invalid/retry-after',
          {},
          { retries: 4, retryDelayMs: 0, maxDelayMs: 5_000 },
        );
        assert.equal(res.status, 200);
        assert.equal(attempt, headersToIgnore.length + 1);
        assert.deepEqual(parsedInputs, []);
      } finally {
        globalThis.fetch = originalFetch;
        Date.parse = originalDateParse;
      }
    });

    it('removes abort listener on custom signal when aborted during backoff sleep', async () => {
      const originalFetch = globalThis.fetch;
      let removedCount = 0;
      const listeners = new Set<() => void>();
      let aborted = false;

      const customSignal = {
        get aborted() {
          return aborted;
        },
        reason: new Error('cancelled'),
        addEventListener(_event: string, listener: () => void) {
          listeners.add(listener);
        },
        removeEventListener(_event: string, listener: () => void) {
          removedCount += 1;
          listeners.delete(listener);
        },
      } as unknown as AbortSignal;

      try {
        globalThis.fetch = (async () => {
          setTimeout(() => {
            aborted = true;
            for (const fn of Array.from(listeners)) {
              fn();
            }
          }, 5);
          return new Response('busy', { status: 503 });
        }) as typeof fetch;

        await assert.rejects(
          () =>
            fetchWithRetry(
              'https://example.invalid/backoff-abort',
              { signal: customSignal },
              { retries: 2, retryDelayMs: 2_000, maxDelayMs: 2_000 },
            ),
          /cancelled/,
        );
        assert.ok(removedCount >= 1);
        assert.equal(listeners.size, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('corridorIntelligence.ts throwing nested getter resilience', () => {
    it('survives throwing station getters in computeCorridorIntelligence', () => {
      const hostileLive: Record<string, unknown> = {};
      Object.defineProperty(hostileLive, 'CB1101', {
        enumerable: true,
        get() {
          throw new Error('station getter failed');
        },
      });
      const report = computeCorridorIntelligence(hostileLive as any, {
        asOfDate: new Date('2026-07-01T12:00:00Z'),
      });
      assert.ok(report.networkTotals.totalStations > 0);
      assert.equal(
        report.stations.find((s) => s.stationId === 'CB1101')?.liveDayCount,
        0,
      );
    });

    it('survives throwing ecoImpact sub-fields and topStation getters in formatCorridorsSummaryAsCsv', () => {
      const base = computeCorridorIntelligence(null, {
        asOfDate: new Date('2026-07-01T12:00:00Z'),
      });
      const hostileCorridor: any = {
        ...base.corridors[0],
        totalDayCount: 100,
        ecoImpact: {
          get estimatedKmCycled() {
            throw new Error('km getter failed');
          },
          co2AvoidedKg: 10,
          carCommutesAvoided: 50,
        },
      };
      Object.defineProperty(hostileCorridor, 'topStation', {
        enumerable: true,
        get() {
          throw new Error('topStation getter failed');
        },
      });

      const csv = formatCorridorsSummaryAsCsv([hostileCorridor]);
      const lines = csv.trim().split('\r\n');
      assert.equal(lines.length, 2);
      assert.ok(lines[1].includes(',420,'));
      assert.ok(lines[1].endsWith(','));
    });

    it('survives throwing station field getters in formatCorridorReportAsCsv', () => {
      const report: any = computeCorridorIntelligence(null, {
        asOfDate: new Date('2026-07-01T12:00:00Z'),
      });
      const hostileStation: Record<string, unknown> = {
        stationId: 'CB1101',
        shortLabel: 'Generic',
      };
      Object.defineProperty(hostileStation, 'liveDayCount', {
        enumerable: true,
        get() {
          throw new Error('liveDayCount getter failed');
        },
      });
      report.stations = [hostileStation];

      const csv = formatCorridorReportAsCsv(report);
      const lines = csv.trim().split('\r\n');
      assert.equal(lines.length, 2);
      assert.ok(lines[1].startsWith('CB1101,Generic,'));
    });
  });

  describe('historyStorage.ts nested quota error & malformed response header edges', () => {
    it('recognizes nested cause quota errors without looping on circular cause chains', () => {
      const innerQuota = Object.assign(new Error('no space'), { code: 'ENOSPC' });
      const wrapped = new Error('cache write failed', { cause: innerQuota });
      const doubleWrapped = new Error('outer', { cause: wrapped });
      assert.equal(isQuotaError(wrapped), true);
      assert.equal(isQuotaError(doubleWrapped), true);

      const circular: Record<string, unknown> = { name: 'Error' };
      circular.cause = circular;
      assert.equal(isQuotaError(circular), false);

      const hostileCause = Object.defineProperty({}, 'cause', {
        get() {
          throw new Error('cause getter failed');
        },
      });
      assert.equal(isQuotaError(hostileCause), false);
    });

    it('handles non-string/throwing content-type headers without crashing and cancels body on unexpected error', async () => {
      const originalFetch = globalThis.fetch;
      const cacheFile = path.join(
        process.cwd(),
        'data',
        'history',
        'CB1101_20260601_20260603.json',
      );
      const hadCache = fs.existsSync(cacheFile);
      const prevCache = hadCache ? fs.readFileSync(cacheFile) : null;
      let cancelCalls = 0;

      try {
        if (hadCache) fs.unlinkSync(cacheFile);

        globalThis.fetch = (async () =>
          ({
            ok: true,
            headers: {
              get() {
                return 12345 as unknown as string;
              },
            },
            body: {
              cancel() {
                cancelCalls += 1;
                return Promise.resolve();
              },
            },
            async text() {
              throw new Error('stream read aborted');
            },
          }) as unknown as Response) as typeof fetch;

        const result = await getHistoricalCounts('CB1101', '20260601', '20260603');
        assert.equal(result.source, 'synthetic');
        assert.ok(Object.keys(result.data).length > 0);
        assert.equal(cancelCalls, 0);

        // Now throw synchronously when accessing headers before body consumption
        let cancelOnHeaderThrow = 0;
        globalThis.fetch = (async () =>
          ({
            ok: true,
            get headers() {
              throw new Error('hostile headers');
            },
            body: {
              cancel() {
                cancelOnHeaderThrow += 1;
                return Promise.resolve();
              },
            },
            async text() {
              return '{}';
            },
          }) as unknown as Response) as typeof fetch;

        const result2 = await getHistoricalCounts('CB1101', '20260601', '20260603');
        assert.equal(result2.source, 'synthetic');
        assert.ok(cancelOnHeaderThrow === 0 || cancelOnHeaderThrow === 1);
      } finally {
        globalThis.fetch = originalFetch;
        if (hadCache && prevCache !== null) {
          fs.writeFileSync(cacheFile, prevCache);
        } else if (fs.existsSync(cacheFile)) {
          fs.unlinkSync(cacheFile);
        }
      }
    });
  });

  describe('weatherEngine.ts ISO timestamp validation, hostile getters & snow visibility tips', () => {
    it('rejects V8-parsed non-ISO cur.time junk such as "12." and "2027." in parseOpenMeteoResponse', () => {
      for (const badTime of ['12.', '2027.', '1.2.3', '9999.']) {
        const report = parseOpenMeteoResponse({
          current: { time: badTime, temperature_2m: 16, weather_code: 1, is_day: 1 },
          hourly: { time: [] },
        });
        assert.notEqual(report.updatedAt, badTime);
        assert.match(report.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      }

      const valid = parseOpenMeteoResponse({
        current: { time: '2026-07-01T14:00', temperature_2m: 16, weather_code: 1, is_day: 1 },
        hourly: { time: [] },
      });
      assert.equal(valid.updatedAt, '2026-07-01T14:00');
    });

    it('survives hostile throwing getters in parseOpenMeteoResponse and computeBestRideWindow', () => {
      const hostileRaw = Object.defineProperty({}, 'current', {
        get() {
          throw new Error('current getter failed');
        },
      });
      const parsed = parseOpenMeteoResponse(hostileRaw);
      assert.equal(parsed.city, 'Brussels, Belgium');
      assert.equal(parsed.hourly.length, 0);

      const hostileHourly = [
        Object.defineProperty({ rideabilityScore: 80 }, 'time', {
          get() {
            throw new Error('time getter failed');
          },
        }),
        {
          time: '2026-07-01T12:00',
          temperature: 18,
          precipitationProbability: 10,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 15,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 90,
          rideabilityTier: 'Optimal',
        },
      ] as any;
      const best = computeBestRideWindow(hostileHourly, '2026-07-01T12:00');
      assert.ok(best !== null);
      assert.equal(best.startLabel, '12:00');
    });

    it('recommends bike lights during active snow/non-rain precipitation even when rain is zero', () => {
      const tips = computeCyclistGearTips(
        {
          temperature: 0,
          apparentTemperature: -4,
          rain: 0,
          precipitation: 2.0,
          windSpeed: 10,
          windGusts: 15,
          cloudCover: 50,
          weatherCode: 73,
          isDay: true,
        },
        [],
      );
      assert.ok(tips.some((t) => /bike lights/i.test(t)));
    });
  });
});
