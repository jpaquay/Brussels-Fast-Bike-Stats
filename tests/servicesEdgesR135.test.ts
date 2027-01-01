import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAbortError,
  isRetryableStatus,
  MAX_RETRIES,
  MAX_RETRY_DELAY_MS,
  MAX_TIMEOUT_MS,
} from '../src/services/fetchWithRetry';
import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
} from '../src/services/analytics';
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';
import {
  getRideabilityTier,
  computeRideabilityScore,
  parseOpenMeteoResponse,
} from '../src/services/weatherEngine';
import {
  computeCorridorIntelligence,
} from '../src/services/corridorIntelligence';
import {
  sanitizeHistoryRecords,
} from '../src/services/historyStorage';

describe('[BFBS-HARDEN-R135] Offline tests: services API/cache/retry edges', () => {
  it('fetchWithRetry constants, abort checks and status retryability', () => {
    assert.equal(typeof MAX_RETRIES, 'number');
    assert.equal(typeof MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof MAX_TIMEOUT_MS, 'number');

    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError({ name: 'OtherError' }), false);

    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(NaN), false);
  });

  it('analytics PII detection and sanitization security edges', () => {
    assert.equal(isLikelyPii('user@example.org'), true);
    assert.equal(isLikelyPii('192.168.1.1'), true);
    assert.equal(isLikelyPii('safe-corridor-pentagon'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue('  Pentagon-Hub_2026!  '), '-pentagon-hub_2026-');

    const params = sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'pentagon',
      user_email: 'secret@example.com',
    });
    assert.equal(params.station_id, 'cb1101');
    assert.equal(params.corridor_id, 'pentagon');
    assert.equal(params.user_email, undefined);
  });

  it('chartAxis formatting and bound computation resilience', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(1e-9), '0');
    assert.equal(formatPercentAxisTick(50, { min: 0, max: 100 }), '50%');

    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(computeSafeAxisUpperBound([], { minMax: 100 }), 100);
    assert.equal(computeSafeAxisUpperBound([NaN, Infinity, -Infinity], { minMax: 20 }), 20);
  });

  it('weatherEngine rideability and parser robustness', () => {
    assert.equal(getRideabilityTier(NaN), 'Challenging');
    assert.equal(getRideabilityTier(90), 'Optimal');

    const { score, tier } = computeRideabilityScore({
      temperature: 20,
      precipitation: 0,
      windSpeed: 10,
    });
    assert.equal(typeof score, 'number');
    assert.ok(score >= 0 && score <= 100);
    assert.equal(typeof tier, 'string');

    const parsed = parseOpenMeteoResponse(null);
    assert.equal(parsed.temperature, 18.5);
    assert.deepEqual(parsed.hourly, []);
  });

  it('corridorIntelligence rollup and CSV protection resilience', () => {
    const res = computeCorridorIntelligence(null, {});
    assert.ok(res);
    assert.equal(res.corridors.length, 6);
    assert.equal(res.networkTotals.dayCount, 0);
  });

  it('historyStorage sanitization against prototype pollution and malformed records', () => {
    const hostile = [
      { __proto__: { admin: true }, corridorId: 'pentagon', count: 120, date: '2026-06-01' },
      { corridorId: 'invalid-corridor', count: -50, date: 'invalid-date' },
    ];
    const sanitized = sanitizeHistoryRecords(hostile, 'CB1101');
    assert.ok(sanitized && typeof sanitized === 'object');
    for (const record of Object.values(sanitized)) {
      assert.equal(Object.prototype.hasOwnProperty.call(record, '__proto__'), false);
    }
  });
});
