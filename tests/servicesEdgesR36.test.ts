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
  setAnalyticsContext,
} from '../src/services/analytics';
import {
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';
import {
  getRideabilityTier,
  computeRideabilityScore,
} from '../src/services/weatherEngine';

describe('BFBS-EDGES-R36: Additional Offline Edge Tests for Pure Helpers', () => {
  it('chartAxis edge cases for ultra-large numbers and edge options', () => {
    assert.equal(formatAxisTick(1e18), '1e+18');
    assert.equal(formatAxisTick(-1e18), '-1e+18');
    assert.equal(formatPercentAxisTick(120, { min: -10, max: 200 }), '120%');
    assert.equal(formatPercentAxisTick(-20, { min: -10, max: 200 }), '-10%');
    assert.equal(niceAxisMax(0.001), 0.001);
    assert.equal(computeSafeAxisUpperBound([null, undefined, NaN, Infinity], { minMax: 42 }), 42);
  });

  it('analytics sanitization and PII detection edge cases', () => {
    assert.equal(isLikelyPii(''), false);
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('user%40example.com'), true);
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ'), true);
    assert.equal(isLikelyPii('192.168.1.1'), true);
    assert.equal(isLikelyPii('safe-string-123'), false);

    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(NaN), '');
    assert.equal(sanitizeAnalyticsValue({}), '');
    assert.equal(sanitizeAnalyticsValue(() => {}), '');
    assert.equal(sanitizeAnalyticsValue('Hello World! 2026'), 'hello-world-2026');

    // test map_filter_change search filtering
    const cleanParams = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'Brussels Cycleway 42',
      ui_lang: 'nl',
    });
    assert.equal(cleanParams.filter_type, 'search');
    assert.equal(cleanParams.filter_value, 'active');
    assert.equal(cleanParams.ui_lang, 'nl');

    const clearedParams = sanitizeAnalyticsParams('map_filter_change', {
      filter_type: 'search',
      filter_value: 'cleared',
    });
    assert.equal(clearedParams.filter_value, 'cleared');

    // invalid event / non-object params
    assert.deepEqual(sanitizeAnalyticsParams('tab_switch' as any, null as any), {});
    assert.deepEqual(sanitizeAnalyticsParams('invalid_event' as any, { tab_name: 'dashboard' }), {});

    // setAnalyticsContext should not throw on invalid context
    assert.doesNotThrow(() => setAnalyticsContext(null as any));
    assert.doesNotThrow(() => setAnalyticsContext([] as any));
    assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en' }));
  });

  it('fetchWithRetry utility helpers and abort semantics', () => {
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError({ name: 'Error' }), false);
    assert.equal(isAbortError({ name: 'AbortError' }), true);

    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(NaN), false);
  });

  it('weatherEngine rideability scoring edge cases', () => {
    assert.equal(getRideabilityTier(NaN), 'Challenging');
    assert.equal(getRideabilityTier(85), 'Optimal');
    assert.equal(getRideabilityTier(65), 'Good');
    assert.equal(getRideabilityTier(45), 'Breezy/Damp');
    assert.equal(getRideabilityTier(20), 'Challenging');

    const extremeCold = computeRideabilityScore({
      temperature: -10,
      precipitation: 2.0,
      windSpeed: 40,
    });
    assert.equal(extremeCold.tier, 'Challenging');
    assert.ok(extremeCold.score >= 0);

    const extremeHeat = computeRideabilityScore({
      temperature: 38,
      precipitation: 0,
      windSpeed: 5,
    });
    assert.ok(extremeHeat.score < 80);
  });
});
