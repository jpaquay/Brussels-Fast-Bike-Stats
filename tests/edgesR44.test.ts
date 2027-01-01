import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  computeReconciledStats,
  getAggregatedStats,
  getHistoricalCounts,
  isQuotaError,
  pruneCacheDirIfNeeded,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
  sanitizeHistoryRecords,
} from '../src/services/historyStorage.ts';

import {
  buildDeterministicFallbackWeather,
  computeBestRideWindow,
  computeCyclistGearTips,
  computeRideabilityScore,
  getBrusselsWeather,
  getWeatherCacheStatus,
  parseOpenMeteoResponse,
  resetWeatherCache,
  type HourlyForecastPoint,
} from '../src/services/weatherEngine.ts';

const originalFetch = globalThis.fetch;
const tempFiles: string[] = [];

function trackTempFile(filePath: string): string {
  tempFiles.push(filePath);
  return filePath;
}

describe('[BFBS-HARDEN-R44] Fail-closed edge hardening: historyStorage', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAggregatedStatsCacheForTesting();
    for (const filePath of tempFiles.splice(0)) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup failure
      }
    }
  });

  it('rejects prototype-pollution keys, invalid dates, negative/NaN/Infinity counts, and normalizes -0', () => {
    const raw = JSON.parse(
      '{"__proto__":{"featureID":"CB1101","count_date":"2025-05-01","count":100},"constructor":{"featureID":"CB1101","count_date":"2025-05-01","count":100},"prototype":{"featureID":"CB1101","count_date":"2025-05-01","count":100},"ok":{"featureID":"CB1101","count_date":"2025-05-01","count":250.4},"badDate":{"featureID":"CB1101","count_date":"2025-02-30","count":100},"neg":{"featureID":"CB1101","count_date":"2025-05-02","count":-1},"tooBig":{"featureID":"CB1101","count_date":"2025-05-02","count":999999999},"series":[10,-5,0,100.6,null,"20"]}'
    ) as Record<string, unknown>;
    raw.nanEntry = { featureID: 'CB1101', count_date: '2025-05-03', count: Number.NaN };
    raw.infEntry = { featureID: 'CB1101', count_date: '2025-05-03', count: Number.POSITIVE_INFINITY };
    raw.negZeroEntry = { featureID: 'CB1101', count_date: '2025-05-04', count: -0 };

    const clean = sanitizeHistoryRecords(raw, 'CB1101');
    assert.deepEqual(Object.keys(clean).sort(), ['negZeroEntry', 'ok', 'series']);
    assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(clean, 'prototype'), false);
    assert.equal(clean.ok.count, 250);
    assert.equal(Object.is(clean.negZeroEntry.count, 0), true);
    assert.deepEqual(clean.series as unknown, [10, 0, 101]);

    // Non-object inputs fail closed to empty object
    assert.deepEqual(sanitizeHistoryRecords(null, 'CB1101'), {});
    assert.deepEqual(sanitizeHistoryRecords([], 'CB1101'), {});
    assert.deepEqual(sanitizeHistoryRecords('corrupt', 'CB1101'), {});
  });

  it('replaces blank or unparseable fetchedAt in disk cache while keeping valid records', async () => {
    const startDate = '20210601';
    const endDate = '20210602';
    const cachePath = trackTempFile(
      path.join(process.cwd(), 'data', 'history', `CB1101_${startDate}_${endDate}.json`)
    );
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(
      cachePath,
      JSON.stringify({
        fetchedAt: '   ',
        data: {
          'CB1101_2021-06-01': { featureID: 'CB1101', count_date: '2021-06-01', count: 3120 },
        },
      }),
      'utf-8'
    );

    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;

    const res = await getHistoricalCounts('CB1101', startDate, endDate);
    assert.equal(res.source, 'disk');
    assert.ok(Number.isFinite(Date.parse(res.fetchedAt)));
    assert.equal(res.data['CB1101_2021-06-01'].count, 3120);
  });

  it('evicts corrupted aggregated disk cache with negative totals/averages and recomputes cleanly', async () => {
    const aggPath = trackTempFile(
      path.join(process.cwd(), 'data', 'history', 'aggregated-stats-v2.json')
    );
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentMonthName = months[new Date().getUTCMonth()];
    fs.mkdirSync(path.dirname(aggPath), { recursive: true });
    fs.writeFileSync(
      aggPath,
      JSON.stringify({
        schemaVersion: 'v2-verified-2026',
        currentMonthName,
        fetchedAt: 'not-a-timestamp',
        dottedScatterData: Array.from({ length: 12 }, (_, idx) => ({ month: months[idx], monthIdx: idx + 1 })),
        perYearTotals: [{ year: '2026', total: -50000 }],
        topRecordDays: [],
        dayOfWeekAverage: Array.from({ length: 7 }, (_, i) => ({ day: `D${i}`, count: -10 })),
        ytdTotal: -100,
        projectedFullYear: -200,
        currentMonthMtd: -50,
        completedMonthsSum: -50,
        weekdayAvg: -10,
        weekendAvg: -5,
      }),
      'utf-8'
    );

    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;

    const stats = await getAggregatedStats({ CB1101: { day_cnt: 4000, hour_cnt: 300 } });
    assert.equal(stats.source, 'reconciled');
    assert.ok(stats.ytdTotal > 0);
    assert.ok(stats.projectedFullYear > 0);
    assert.ok(stats.perYearTotals.every((e) => e.total >= 0));
    assert.ok(stats.dayOfWeekAverage.every((e) => e.count >= 0));
    assert.ok(Number.isFinite(Date.parse(stats.fetchedAt)));
  });

  it('ignores sub-0.5 daily snapshot counts that round to 0 and handles quota/prune edge inputs', () => {
    const snapDir = path.join(process.cwd(), 'data', 'snapshots');
    const snapPath = trackTempFile(path.join(snapDir, '2024-01-02.json'));
    fs.mkdirSync(snapDir, { recursive: true });
    fs.writeFileSync(
      snapPath,
      JSON.stringify({ date: '2024-01-02', totalDayCnt: 0.4 }),
      'utf-8'
    );

    const stats = computeReconciledStats({
      CB1101: { day_cnt: Number.NaN, hour_cnt: Number.NEGATIVE_INFINITY },
      __proto__: { day_cnt: 999999 },
    });
    assert.equal(stats.topRecordDays.some((d) => d.date === '2024-01-02'), false);
    assert.ok(Number.isFinite(stats.ytdTotal));

    // Quota detection and pruneCacheDirIfNeeded with non-finite/negative maxFiles
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ code: 'EACCES' }), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-r44-prune-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'a.json'), '{}', 'utf-8');
      fs.writeFileSync(path.join(tmpDir, 'b.json'), '{}', 'utf-8');
      assert.equal(pruneCacheDirIfNeeded(tmpDir, Number.NaN), 0);
      assert.equal(pruneCacheDirIfNeeded(tmpDir, -1), 2);
      assert.equal(fs.readdirSync(tmpDir).length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const range = sanitizeDateRange('20250229', '20250229');
    assert.match(range.startDate, /^\d{8}$/);
    assert.match(range.endDate, /^\d{8}$/);
  });
});

describe('[BFBS-HARDEN-R44] Fail-closed edge hardening: weatherEngine', () => {
  beforeEach(() => {
    resetWeatherCache();
  });

  it('guards out-of-range finite timestamps (> 8.64e15) across fallback, cache status, and ride window', () => {
    const outOfRange = 1e20;
    const fallback = buildDeterministicFallbackWeather(outOfRange);
    assert.equal(fallback.source, 'fallback');
    assert.equal(fallback.hourly.length, 24);
    assert.ok(Number.isFinite(Date.parse(fallback.updatedAt)));

    const invalidHourly: HourlyForecastPoint[] = [
      {
        time: '2026-07-28T10:00Z',
        temperature: Number.NaN,
        precipitationProbability: -25,
        precipitation: Number.POSITIVE_INFINITY,
        windSpeed: -10,
        windGusts: Number.NaN,
        weatherCode: -0.4,
        isDay: true,
        rideabilityScore: 999,
        rideabilityTier: 'Optimal',
      },
      {
        time: '2026-07-28T11:00Z',
        temperature: 22,
        precipitationProbability: 150,
        precipitation: -2,
        windSpeed: 10,
        windGusts: 15,
        weatherCode: 105,
        isDay: true,
        rideabilityScore: -50,
        rideabilityTier: 'Challenging',
      },
    ];
    const window = computeBestRideWindow(invalidHourly, '2026-07-28T10:00Z');
    assert.ok(window);
    assert.ok(window.score >= 0 && window.score <= 100);
    assert.ok(window.maxPrecipitationProbability >= 0 && window.maxPrecipitationProbability <= 100);
    assert.ok(Number.isFinite(window.avgTemperature));
    assert.ok(window.maxWindGusts >= 0);

    const status = getWeatherCacheStatus(outOfRange);
    assert.equal(status.warm, false);
    assert.equal(status.ageSeconds, null);
  });

  it('normalizes negative-zero weather code and rejects invalid current time strings in parseOpenMeteoResponse', () => {
    const report = parseOpenMeteoResponse({
      current: {
        time: 'not-a-valid-timestamp',
        temperature_2m: Number.NaN,
        apparent_temperature: Number.POSITIVE_INFINITY,
        relative_humidity_2m: -50,
        wind_speed_10m: -12,
        wind_gusts_10m: Number.NaN,
        rain: -3,
        precipitation: Number.NEGATIVE_INFINITY,
        cloud_cover: 200,
        weather_code: -0.4,
        is_day: 1,
      },
      hourly: {
        time: ['2026-07-28T12:00', 123, '   '],
        temperature_2m: [Number.POSITIVE_INFINITY],
        precipitation_probability: [-5],
        precipitation: [-1],
        wind_speed_10m: [Number.NaN],
        wind_gusts_10m: [-99],
        weather_code: [-0.2],
        is_day: [null],
      },
    });

    assert.equal(Object.is(report.weatherCode, 0), true);
    assert.equal(Object.is(report.hourly[0].weatherCode, 0), true);
    assert.equal(report.hourly.length, 1);
    assert.ok(Number.isFinite(Date.parse(report.updatedAt)));
    assert.equal(report.humidity, 0);
    assert.equal(report.windSpeed, 0);
    assert.equal(report.rain, 0);
    assert.equal(report.precipitation, 0);
    assert.equal(report.cloudCover, 100);
    assert.ok(report.rideabilityScore >= 0 && report.rideabilityScore <= 100);

    const tips = computeCyclistGearTips(
      {
        temperature: Number.NaN,
        apparentTemperature: Number.POSITIVE_INFINITY,
        rain: -1,
        precipitation: Number.NaN,
        windSpeed: -5,
        windGusts: Number.NaN,
        cloudCover: Number.NaN,
        weatherCode: -0.4,
        isDay: true,
      },
      [null as unknown as HourlyForecastPoint]
    );
    assert.ok(tips.length >= 1);

    const score = computeRideabilityScore({
      temperature: Number.NaN,
      precipitation: -10,
      precipitationProbability: Number.POSITIVE_INFINITY,
      windSpeed: Number.NEGATIVE_INFINITY,
      windGusts: Number.NaN,
      weatherCode: -0.3,
    });
    assert.ok(score.score >= 0 && score.score <= 100);
  });

  it('fails closed to deterministic fallback on Open-Meteo HTTP 200 error payloads and corrupt JSON', async () => {
    const errorPayloadFetch = (async () =>
      new Response(JSON.stringify({ error: true, reason: 'Rate limit exceeded' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const fromErrorPayload = await getBrusselsWeather({
      fetchFn: errorPayloadFetch,
      nowFn: () => 1e20,
    });
    assert.equal(fromErrorPayload.source, 'fallback');
    assert.equal(fromErrorPayload.stale, true);
    assert.ok(Number.isFinite(Date.parse(fromErrorPayload.updatedAt)));

    const corruptJsonFetch = (async () =>
      new Response('{corrupt-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const fromCorruptJson = await getBrusselsWeather({
      fetchFn: corruptJsonFetch,
      nowFn: () => Date.UTC(2026, 6, 28, 12, 0, 0),
    });
    assert.equal(fromCorruptJson.source, 'fallback');
    assert.equal(fromCorruptJson.stale, true);
  });

  it('recovers gracefully when nowFn returns out-of-range finite timestamp on live fetch and cache status', async () => {
    const liveFetch = (async () =>
      new Response(
        JSON.stringify({
          current: {
            time: '2026-07-28T14:00',
            temperature_2m: 20,
            relative_humidity_2m: 50,
            wind_speed_10m: 10,
            wind_gusts_10m: 16,
            rain: 0,
            precipitation: 0,
            cloud_cover: 20,
            weather_code: 1,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const report = await getBrusselsWeather({
      fetchFn: liveFetch,
      nowFn: () => 1e20,
    });
    assert.equal(report.source, 'live');

    const status = getWeatherCacheStatus(1e20);
    assert.equal(status.warm, true);
    assert.ok(status.ageSeconds !== null && Number.isFinite(status.ageSeconds));
  });
});
