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
  computeCorridorRollups,
  formatCorridorReportAsJson,
  getTopMovers,
} from '../src/services/corridorIntelligence';
import { fetchWithRetry } from '../src/services/fetchWithRetry';
import {
  getAggregatedStats,
  getHistoricalCounts,
  persistDailySnapshotIfNeeded,
  resetAggregatedStatsCacheForTesting,
} from '../src/services/historyStorage';
import {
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

describe('[BFBS-HARDEN-R105] Deep audit: src/services/* retry/storage/cache/analytics edges', () => {
  describe('analytics.ts token-family parity with nd-analytics.js', () => {
    it('redacts dynamically constructed glpat-, ASIA, xapp-, npm_, and hf_ tokens including percent-encoded forms', () => {
      const glPrefix = 'gl' + 'pat-';
      const awsTempPrefix = 'AS' + 'IA';
      const slackAppPrefix = 'xa' + 'pp-';
      const npmPrefix = 'np' + 'm_';
      const hfPrefix = 'h' + 'f_';

      const glToken = glPrefix + 'a1b2c3d4e5f6g7h8i9j0k1';
      const awsTempToken = awsTempPrefix + 'A1B2C3D4E5F6G7H8';
      const slackAppToken = slackAppPrefix + '1-A0123456789-0123';
      const npmToken = npmPrefix + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
      const hfToken = hfPrefix + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';

      for (const tok of [glToken, awsTempToken, slackAppToken, npmToken, hfToken]) {
        assert.equal(isLikelyPii(tok), true, `Expected raw token to be detected`);
        assert.equal(isLikelyPii(encodeNTimes(tok, 4)), true, `Expected encoded token to be detected`);
      }

      const cleaned = sanitizeAnalyticsParams('cta_click', {
        cta_id: npmToken,
        source_surface: encodeNTimes(glToken, 2),
        station_id: 'CB1101',
        tab_name: 'analytics',
      });
      assert.equal(cleaned.cta_id, undefined);
      assert.equal(cleaned.source_surface, undefined);
      assert.equal(cleaned.station_id, 'cb1101');
      assert.equal(cleaned.tab_name, 'analytics');

      // Benign station / corridor identifiers remain allowed
      assert.equal(isLikelyPii('station-CB1101'), false);
      assert.equal(isLikelyPii('asia-corridor-demo'), false);
      assert.equal(isLikelyPii('npm-package-info'), false);
    });
  });

  describe('fetchWithRetry.ts NaN listener error, __proto__ snapshot safety & strict Retry-After dates', () => {
    it('fails immediately without retrying when callerSignal.addEventListener throws NaN', async () => {
      const originalFetch = globalThis.fetch;
      let calls = 0;
      const hostileSignal = {
        aborted: false,
        reason: undefined,
        addEventListener() {
          throw Number.NaN;
        },
        removeEventListener() {},
      } as unknown as AbortSignal;

      try {
        globalThis.fetch = (async () => {
          calls += 1;
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        await assert.rejects(
          () =>
            fetchWithRetry(
              'https://example.invalid/nan-listener',
              { signal: hostileSignal },
              { retries: 3, retryDelayMs: 5, timeoutMs: 200 },
            ),
          /NaN/,
        );
        assert.equal(calls, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('rejects V8-quirky non-HTTP-date Retry-After strings while accepting valid IMF-fixdate and ISO-8601', async () => {
      const originalFetch = globalThis.fetch;
      const originalDateParse = Date.parse;
      const parsedInputs: string[] = [];
      Date.parse = (value: string) => {
        parsedInputs.push(value);
        return originalDateParse(value);
      };

      try {
        const junkHeaders = ['1/2', '1,2', '1-2', 'foo 2027', '12:00'];
        let attempt = 0;
        globalThis.fetch = (async () => {
          const val = junkHeaders[attempt];
          attempt += 1;
          if (val !== undefined) {
            return new Response('retry', { status: 429, headers: { 'Retry-After': val } });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry(
          'https://example.invalid/junk-retry-after',
          {},
          { retries: 5, retryDelayMs: 0, maxDelayMs: 10_000 },
        );
        assert.equal(res.status, 200);
        assert.equal(attempt, junkHeaders.length + 1);
        assert.deepEqual(parsedInputs, []);

        // Valid HTTP-date & ISO-8601 strings in the past clamp to 0ms delay and DO pass to Date.parse
        const validDates = ['Wed, 01 Jan 2020 00:00:00 GMT', '2020-01-01T00:00:00Z'];
        let validAttempt = 0;
        globalThis.fetch = (async () => {
          const val = validDates[validAttempt];
          validAttempt += 1;
          if (val !== undefined) {
            return new Response('retry', { status: 503, headers: { 'Retry-After': val } });
          }
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const resValid = await fetchWithRetry(
          'https://example.invalid/valid-retry-after',
          {},
          { retries: 2, retryDelayMs: 0, maxDelayMs: 10_000 },
        );
        assert.equal(resValid.status, 200);
        assert.deepEqual(parsedInputs, validDates);
      } finally {
        globalThis.fetch = originalFetch;
        Date.parse = originalDateParse;
      }
    });

    it('preserves Object.prototype isolation when init has an own enumerable __proto__ property', async () => {
      const originalFetch = globalThis.fetch;
      let capturedInit: RequestInit | undefined;
      const customProto = { pollutedMarker: true };
      const init: Record<string, unknown> = { method: 'GET' };
      Object.defineProperty(init, '__proto__', {
        value: customProto,
        enumerable: true,
        configurable: true,
      });

      try {
        globalThis.fetch = (async (_url, reqInit) => {
          capturedInit = reqInit;
          return new Response('ok', { status: 200 });
        }) as typeof fetch;

        const res = await fetchWithRetry('https://example.invalid/proto-init', init as RequestInit, {
          retries: 0,
        });
        assert.equal(res.status, 200);
        assert.ok(capturedInit);
        assert.equal(Object.getPrototypeOf(capturedInit), Object.prototype);
        assert.equal((capturedInit as Record<string, unknown>).pollutedMarker, undefined);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('historyStorage.ts strict ISO timestamp validation & snapshot whitespace trimming', () => {
    it('ignores non-ISO / rolled-over fetchedAt timestamps from disk history cache', async () => {
      const fileName = 'CB1101_20260501_20260502.json';
      const cacheFile = path.join(process.cwd(), 'data', 'history', fileName);
      const hadCache = fs.existsSync(cacheFile);
      const prevCache = hadCache ? fs.readFileSync(cacheFile) : null;

      try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        for (const badTs of ['12.', '2027.', '1/2', 'foo 2027', '2026-02-30T10:00:00Z']) {
          fs.writeFileSync(
            cacheFile,
            JSON.stringify({
              fetchedAt: badTs,
              data: {
                CB1101_2026_05_01: {
                  featureID: 'CB1101',
                  count_date: '2026-05-01',
                  count: 1234,
                },
              },
            }),
          );

          const res = await getHistoricalCounts('CB1101', '20260501', '20260502');
          assert.equal(res.source, 'disk');
          assert.notEqual(res.fetchedAt, badTs, `Expected bad timestamp ${badTs} to be rejected`);
          assert.match(res.fetchedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
        }
      } finally {
        if (hadCache && prevCache !== null) {
          fs.writeFileSync(cacheFile, prevCache);
        } else if (fs.existsSync(cacheFile)) {
          fs.unlinkSync(cacheFile);
        }
      }
    });

    it('rejects non-ISO / rolled-over fetchedAt timestamps from disk aggregated-stats cache', async () => {
      resetAggregatedStatsCacheForTesting();
      const aggPath = path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json');
      const hadAgg = fs.existsSync(aggPath);
      const prevAgg = hadAgg ? fs.readFileSync(aggPath) : null;

      try {
        if (hadAgg) fs.unlinkSync(aggPath);
        const baseline = await getAggregatedStats(null);
        resetAggregatedStatsCacheForTesting();

        fs.mkdirSync(path.dirname(aggPath), { recursive: true });
        fs.writeFileSync(
          aggPath,
          JSON.stringify({
            ...baseline,
            fetchedAt: '2026-04-31T12:00:00Z',
            lastRefreshedAt: 'foo 2027',
          }),
        );

        const loaded = await getAggregatedStats(null);
        assert.equal(loaded.source, 'disk');
        assert.notEqual(loaded.fetchedAt, '2026-04-31T12:00:00Z');
        assert.notEqual(loaded.fetchedAt, 'foo 2027');
        assert.match(loaded.fetchedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (hadAgg && prevAgg !== null) {
          fs.writeFileSync(aggPath, prevAgg);
        } else if (fs.existsSync(aggPath)) {
          fs.unlinkSync(aggPath);
        }
      }
    });

    it('omits whitespace-only cnt_time and trims valid cnt_time in persisted daily snapshots', async () => {
      resetAggregatedStatsCacheForTesting();
      const todayIso = new Date().toISOString().slice(0, 10);
      const snapPath = path.join(process.cwd(), 'data', 'snapshots', `${todayIso}.json`);
      const hadSnap = fs.existsSync(snapPath);
      const prevSnap = hadSnap ? fs.readFileSync(snapPath) : null;

      try {
        if (fs.existsSync(snapPath)) fs.unlinkSync(snapPath);
        await persistDailySnapshotIfNeeded({
          CB1101: { year_cnt: 5000, day_cnt: 300, hour_cnt: 40, cnt_time: '   ' },
          CB1142: { year_cnt: 6000, day_cnt: 400, hour_cnt: 50, cnt_time: ' 2026-07-01T10:00:00Z ' },
        });
        assert.equal(fs.existsSync(snapPath), true);
        const saved = JSON.parse(fs.readFileSync(snapPath, 'utf-8'));
        assert.equal('cnt_time' in saved.counters.CB1101, false);
        assert.equal(saved.counters.CB1142.cnt_time, '2026-07-01T10:00:00Z');
      } finally {
        resetAggregatedStatsCacheForTesting();
        if (hadSnap && prevSnap !== null) {
          fs.writeFileSync(snapPath, prevSnap);
        } else if (fs.existsSync(snapPath)) {
          fs.unlinkSync(snapPath);
        }
      }
    });
  });

  describe('weatherEngine.ts rolled-over ISO dates & hostile hourly getters', () => {
    it('rejects impossible calendar dates rolled over by V8 Date.parse (Feb 30, Apr 31, non-leap Feb 29)', () => {
      for (const badIso of ['2026-02-30T10:00', '2026-04-31T08:00', '2025-02-29T12:00']) {
        const parsed = parseOpenMeteoResponse({
          current: { time: badIso, temperature_2m: 18, weather_code: 1, is_day: 1 },
          hourly: { time: [] },
        });
        assert.notEqual(parsed.updatedAt, badIso);
        assert.match(parsed.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      }

      // Valid leap-day date must still be accepted
      const leap = parseOpenMeteoResponse({
        current: { time: '2024-02-29T12:00', temperature_2m: 10, weather_code: 2, is_day: 1 },
        hourly: { time: [] },
      });
      assert.equal(leap.updatedAt, '2024-02-29T12:00');
    });

    it('survives throwing getters in raw.hourly.time and computeCyclistGearTips hourly entries', () => {
      const hostileTimes = new Proxy(['2026-07-01T10:00'], {
        get(target, prop, receiver) {
          if (prop === '0') {
            throw new Error('time slot getter failed');
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const parsed = parseOpenMeteoResponse({
        current: { time: '2026-07-01T10:00', temperature_2m: 17, weather_code: 1, is_day: 1 },
        hourly: { time: hostileTimes },
      });
      assert.equal(parsed.hourly.length, 0);

      const hostileHour: any = {};
      Object.defineProperty(hostileHour, 'precipitationProbability', {
        enumerable: true,
        get() {
          throw new Error('precipProb getter failed');
        },
      });
      Object.defineProperty(hostileHour, 'windGusts', {
        enumerable: true,
        get() {
          throw new Error('gusts getter failed');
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
        [hostileHour],
      );
      assert.ok(tips.length >= 1);
    });
  });

  describe('corridorIntelligence.ts & chartAxis.ts hostile-getter and null-proto boundaries', () => {
    it('survives throwing getters in computeCorridorRollups, getTopMovers, and formatCorridorReportAsJson', () => {
      const base = computeCorridorIntelligence(null, {
        asOfDate: new Date('2026-07-01T12:00:00Z'),
      });
      const hostileStation: any = {};
      for (const prop of [
        'corridor',
        'liveDayCount',
        'liveHourCount',
        'baselineDayCount',
        'compositeDeltaPct',
        'stationId',
      ]) {
        Object.defineProperty(hostileStation, prop, {
          enumerable: true,
          get() {
            throw new Error(`${prop} getter failed`);
          },
        });
      }

      const rollups = computeCorridorRollups([hostileStation, base.stations[0]]);
      assert.ok(rollups.length > 0);

      const movers = getTopMovers([hostileStation, base.stations[0]], 2);
      assert.equal(movers.length, 2);

      const hostileOptions: any = {};
      Object.defineProperty(hostileOptions, 'pretty', {
        enumerable: true,
        get() {
          throw new Error('pretty getter failed');
        },
      });
      const json = formatCorridorReportAsJson(base, hostileOptions);
      const parsed = JSON.parse(json);
      assert.equal(parsed.schema, 'fb.netdev.be/corridor-intelligence/v1');
    });

    it('handles null-prototype options and extreme numeric ceilings in chartAxis helpers', () => {
      const nullProtoPct = Object.create(null);
      nullProtoPct.min = 120;
      nullProtoPct.max = Number.NaN;
      assert.equal(formatPercentAxisTick(50, nullProtoPct), '120%');

      const nullProtoBound = Object.create(null);
      nullProtoBound.minMax = Number.MIN_VALUE;
      nullProtoBound.headroomRatio = 0;
      assert.equal(computeSafeAxisUpperBound([Number.MIN_VALUE], nullProtoBound), Number.MIN_VALUE);

      assert.equal(formatAxisTick(1e21), '1e+21');
      assert.equal(niceAxisMax(999.9999999999999), 1000);
    });
  });
});
