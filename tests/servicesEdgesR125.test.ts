import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';
import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
} from '../src/services/analytics';
import {
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';
import {
  getRideabilityTier,
  computeRideabilityScore,
  parseOpenMeteoResponse,
} from '../src/services/weatherEngine';
import {
  computeCorridorIntelligence,
} from '../src/services/corridorIntelligence';

describe('[BFBS-HARDEN-R125] Deep audit: services API/cache/retry edges', () => {
  it('chartAxis deep boundary and subnormal numeric edge cases', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(1e-7), '0');
    assert.equal(formatPercentAxisTick(50, { min: 0, max: 100 }), '50%');
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(computeSafeAxisUpperBound([], { minMax: 100 }), 100);
    assert.equal(computeSafeAxisUpperBound([NaN, Infinity, -Infinity], { minMax: 10 }), 10);
  });

  it('analytics deep PII and sanitize value edge cases', () => {
    assert.equal(isLikelyPii('user@sub.domain.org'), true);
    assert.equal(isLikelyPii('127.0.0.1'), true);
    assert.equal(isLikelyPii('normal-corridor-name'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue('  Test_Value-2026!  '), '-test_value-2026-');

    const params = sanitizeAnalyticsParams('station_open', {
      station_id: 'CB1101',
      corridor_id: 'pentagon',
    });
    assert.equal(params.station_id, 'cb1101');
    assert.equal(params.corridor_id, 'pentagon');
  });

  it('fetchWithRetry utility status and abort detection', () => {
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
  });

  it('weatherEngine resilience against malformed Open-Meteo payloads', () => {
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
    assert.equal(parsed.current, undefined);
    assert.deepEqual(parsed.hourly, []);
  });

  it('corridorIntelligence rollup safety with malformed or empty data', () => {
    const result = computeCorridorIntelligence([]);
    assert.ok(result);
    assert.equal(result.corridors.length, 6);
    assert.equal(result.networkTotals.dayCount, 0);
  });
});
