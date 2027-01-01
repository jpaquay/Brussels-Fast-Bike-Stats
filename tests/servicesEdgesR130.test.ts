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

describe('[BFBS-HARDEN-R130] Offline tests: services API/cache/retry edges', () => {
  it('fetchWithRetry constants and classification edges', () => {
    assert.equal(typeof MAX_RETRIES, 'number');
    assert.equal(typeof MAX_RETRY_DELAY_MS, 'number');
    assert.equal(typeof MAX_TIMEOUT_MS, 'number');

    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isAbortError({ name: 'NotAbort' }), false);

    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(NaN), false);
  });

  it('analytics PII detection and sanitization edges', () => {
    assert.equal(isLikelyPii('user@example.org'), true);
    assert.equal(isLikelyPii('10.0.0.1'), true);
    assert.equal(isLikelyPii('safe-corridor-name'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue('  Test-Dataset_2026!  '), '-test-dataset_2026-');

    const params = sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'pentagon',
    });
    assert.equal(params.station_id, 'cb1101');
    assert.equal(params.corridor_id, 'pentagon');
  });

  it('chartAxis formatting and bound computation edge cases', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(1e-8), '0');
    assert.equal(formatPercentAxisTick(25, { min: 0, max: 100 }), '25%');

    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-10), 10);
    assert.equal(computeSafeAxisUpperBound([], { minMax: 50 }), 50);
    assert.equal(computeSafeAxisUpperBound([NaN, Infinity, -Infinity], { minMax: 15 }), 15);
  });

  it('weatherEngine rideability and parser edge cases', () => {
    assert.equal(getRideabilityTier(NaN), 'Challenging');
    assert.equal(getRideabilityTier(85), 'Optimal');

    const { score, tier } = computeRideabilityScore({
      temperature: 21,
      precipitation: 0,
      windSpeed: 12,
    });
    assert.equal(typeof score, 'number');
    assert.ok(score >= 0 && score <= 100);
    assert.equal(typeof tier, 'string');

    const parsed = parseOpenMeteoResponse(null);
    assert.equal(parsed.temperature, 18.5);
    assert.deepEqual(parsed.hourly, []);
  });

  it('corridorIntelligence rollup resilience with sparse or malformed input', () => {
    const res = computeCorridorIntelligence({});
    assert.ok(res);
    assert.equal(res.corridors.length, 6);
    assert.equal(res.networkTotals.dayCount, 0);
  });
});
