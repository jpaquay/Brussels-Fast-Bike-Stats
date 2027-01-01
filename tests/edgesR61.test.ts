import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';

import {
  computeRideabilityScore,
  computeBestRideWindow,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
} from '../src/services/weatherEngine';

import {
  isQuotaError,
  pruneCacheDirIfNeeded,
  sanitizeDateRange,
  sanitizeHistoryRecords,
  computeReconciledStats,
} from '../src/services/historyStorage';

describe('[BFBS-HARDEN-R61] Offline Edge Tests for chartAxis, weatherEngine & historyStorage', () => {
  describe('chartAxis Hardening', () => {
    it('formatAxisTick handles extreme scales, scientific notation, and malformed inputs', () => {
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(Infinity), '0');
      assert.equal(formatAxisTick(-Infinity), '0');
      assert.equal(formatAxisTick(null), '0');
      assert.equal(formatAxisTick(undefined), '0');
      assert.equal(formatAxisTick(''), '0');
      assert.equal(formatAxisTick('   '), '0');
      assert.equal(formatAxisTick('not-a-number'), '0');
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(-0), '0');
      assert.equal(formatAxisTick(1e18), '1e+18');
      assert.equal(formatAxisTick(-1e18), '-1e+18');
      assert.equal(formatAxisTick(1234567890123), '1.2T');
      assert.equal(formatAxisTick(-999999999), '-1B');
    });

    it('formatPercentAxisTick handles out-of-bounds and custom min/max options', () => {
      assert.equal(formatPercentAxisTick(150, { min: 20, max: 80 }), '80%');
      assert.equal(formatPercentAxisTick(-50, { min: 10, max: 50 }), '10%');
      assert.equal(formatPercentAxisTick(null, { min: 30, max: 70 }), '30%');
      assert.equal(formatPercentAxisTick(45.67, { min: 0, max: 100 }), '45.7%');
      assert.equal(formatPercentAxisTick(50, { min: 10, max: 50 }), '50%');
    });

    it('niceAxisMax handles non-finite, negative, zero, and small fractional magnitudes', () => {
      assert.equal(niceAxisMax(0), 10);
      assert.equal(niceAxisMax(-100), 10);
      assert.equal(niceAxisMax(NaN), 10);
      assert.equal(niceAxisMax(Infinity), 10);
      assert.equal(niceAxisMax(0.0035), 0.005);
      assert.equal(niceAxisMax(0.012), 0.02);
      assert.equal(niceAxisMax(125000), 200000);
    });

    it('computeSafeAxisUpperBound handles corrupt arrays, non-numeric elements, and custom options', () => {
      assert.equal(computeSafeAxisUpperBound([]), 10);
      assert.equal(computeSafeAxisUpperBound(['abc', null, NaN, Infinity]), 10);
      assert.equal(computeSafeAxisUpperBound([150, 400], { minMax: 1000, headroomRatio: 0.1 }), 1000);
      assert.equal(computeSafeAxisUpperBound([2500, 3000], { headroomRatio: 0.2 }), 5000);
    });
  });

  describe('weatherEngine Hardening', () => {
    it('computeRideabilityScore handles extreme meteorological bounds and non-finite metrics', () => {
      // Extreme cold / freezing conditions / black ice risk
      const resCold = computeRideabilityScore({
        temperature: -20,
        precipitation: 5,
        windSpeed: 40,
        windGusts: 60,
        weatherCode: 71, // Snow
        isDay: false,
      });
      assert.ok(resCold.score >= 0 && resCold.score <= 100);

      // Extreme heat / thunderstorm / gale force winds
      const resExtreme = computeRideabilityScore({
        temperature: 42,
        precipitation: 25,
        windSpeed: 90,
        windGusts: 130,
        weatherCode: 99, // Thunderstorm with hail
        isDay: true,
      });
      assert.ok(resExtreme.score >= 0 && resExtreme.score <= 100);

      // Non-finite / corrupt inputs
      const resCorrupt = computeRideabilityScore({
        temperature: NaN,
        precipitation: Infinity,
        windSpeed: -50,
        windGusts: NaN,
        weatherCode: 999,
        isDay: true,
      });
      assert.ok(resCorrupt.score >= 0 && resCorrupt.score <= 100);
    });

    it('computeBestRideWindow handles empty, single-point, and corrupt hourly forecasts', () => {
      const emptyWindow = computeBestRideWindow([], '2026-07-01T12:00:00Z');
      assert.equal(emptyWindow, null);

      const singlePoint = computeBestRideWindow([
        {
          time: '2026-07-01T12:00',
          temperature: 20,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 15,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 85,
          rideabilityTier: 'Optimal',
        },
      ], '2026-07-01T12:00:00Z');
      assert.ok(singlePoint !== null);
      assert.equal(singlePoint.score, 85);

      const corruptHourly = computeBestRideWindow([
        {
          time: 'invalid-time',
          temperature: NaN,
          precipitationProbability: NaN,
          precipitation: Infinity,
          windSpeed: -10,
          windGusts: NaN,
          weatherCode: -1,
          isDay: false,
          rideabilityScore: NaN,
          rideabilityTier: 'Challenging',
        },
      ], 'invalid-date');
      assert.ok(corruptHourly !== null);
    });

    it('parseOpenMeteoResponse handles missing hourly objects, invalid arrays, and corrupt structures', () => {
      const minimal = parseOpenMeteoResponse({
        current: {
          temperature_2m: 18,
          relative_humidity_2m: 60,
          apparent_temperature: 17,
          is_day: 1,
          precipitation: 0,
          rain: 0,
          weather_code: 0,
          cloud_cover: 10,
          wind_speed_10m: 12,
          wind_gusts_10m: 18,
        },
      });
      assert.equal(minimal.temperature, 18);
      assert.equal(minimal.hourly.length, 0);

      const corruptHourly = parseOpenMeteoResponse({
        current: {
          temperature_2m: 20,
        },
        hourly: {
          time: 'not-an-array',
          temperature_2m: [NaN, Infinity, 'invalid'],
          precipitation_probability: null,
          precipitation: [0],
          wind_speed_10m: [10],
          wind_gusts_10m: [15],
          weather_code: [1],
          is_day: [true],
        },
      });
      assert.ok(corruptHourly.hourly.length >= 0);
    });

    it('buildDeterministicFallbackWeather generates valid reports across timestamps', () => {
      const fb1 = buildDeterministicFallbackWeather(new Date('2026-01-15T08:00:00Z').getTime());
      assert.equal(fb1.source, 'fallback');
      assert.ok(fb1.temperature >= -10 && fb1.temperature <= 40);

      const fb2 = buildDeterministicFallbackWeather(NaN);
      assert.equal(fb2.source, 'fallback');
      assert.ok(fb2.rideabilityScore >= 0);
    });
  });

  describe('historyStorage Hardening', () => {
    it('isQuotaError correctly identifies disk and storage quota errors', () => {
      assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
      assert.equal(isQuotaError({ code: 'EDQUOT' }), true);
      assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
      assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
      assert.equal(isQuotaError(new Error('some random error')), false);
      assert.equal(isQuotaError(null), false);
      assert.equal(isQuotaError(undefined), false);
      assert.equal(isQuotaError('string-error'), false);
    });

    it('pruneCacheDirIfNeeded handles non-existent paths, maxFiles bounds, and protected files', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-test-')) + '-cache';
      try {
        // Non-existent path returns 0
        assert.equal(pruneCacheDirIfNeeded('/non/existent/path/99999'), 0);

        fs.mkdirSync(tmpDir, { recursive: true });
        // Protected file should never be deleted
        fs.writeFileSync(path.join(tmpDir, 'aggregated-stats-v2.json'), '{}');
        fs.writeFileSync(path.join(tmpDir, 'file1.json'), '{}');
        fs.writeFileSync(path.join(tmpDir, 'file2.json'), '{}');

        const removed = pruneCacheDirIfNeeded(tmpDir, 1, new Set(['aggregated-stats-v2.json']));
        assert.ok(removed >= 0);
        assert.equal(fs.existsSync(path.join(tmpDir, 'aggregated-stats-v2.json')), true);
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
      }
    });

    it('sanitizeDateRange validates and clamps date strings and malformed inputs', () => {
      const defaultRange = sanitizeDateRange('invalid', 'bad-end');
      assert.ok(defaultRange.startDate);
      assert.ok(defaultRange.endDate);

      const validRange = sanitizeDateRange('20260101', '20260131');
      assert.equal(validRange.startDate, '20260101');
      assert.equal(validRange.endDate, '20260131');

      // Start date after end date should auto-correct
      const invertedRange = sanitizeDateRange('20260601', '20260101');
      assert.ok(invertedRange.startDate <= invertedRange.endDate);

      // Excessive range (> 370 days) should be clamped
      const hugeRange = sanitizeDateRange('20200101', '20260101');
      const startY = parseInt(hugeRange.startDate.slice(0, 4), 10);
      const endY = parseInt(hugeRange.endDate.slice(0, 4), 10);
      assert.ok(endY - startY <= 2);
    });

    it('sanitizeHistoryRecords neutralizes prototype pollution and invalid records', () => {
      const raw = {
        'CB1101_2026-07-01': {
          featureID: 'CB1101',
          count_date: '2026-07-01',
          count: 1500,
        },
        '__proto__': {
          featureID: 'malicious',
          count_date: '2026-07-01',
          count: 999999,
        },
        'constructor': {
          featureID: 'malicious',
          count_date: '2026-07-01',
          count: 888888,
        },
      };
      const sanitized = sanitizeHistoryRecords(raw, 'CB1101');
      assert.equal(Object.prototype.hasOwnProperty.call(sanitized, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(sanitized, 'constructor'), false);
      assert.ok(sanitized['CB1101_2026-07-01'] !== undefined);
    });

    it('computeReconciledStats handles empty or degenerate records safely', () => {
      const stats = computeReconciledStats({});
      assert.ok(stats);
      assert.equal(typeof stats.ytdTotal, 'number');
    });
  });
});
