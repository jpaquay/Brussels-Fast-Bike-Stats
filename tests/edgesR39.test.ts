import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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
  isAbortError,
  isRetryableStatus,
} from '../src/services/fetchWithRetry';

describe('[BFBS-EDGES-R39] Offline TS edge tests for analytics, chart axis, and fetch helpers', () => {
  it('analytics PII detection and sanitization handles edge inputs safely', () => {
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('user%40example.com'), true);
    assert.equal(isLikelyPii('eyjhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
    assert.equal(isLikelyPii('8.8.8.8'), true);
    assert.equal(isLikelyPii('normal-string-123'), false);
    assert.equal(isLikelyPii(''), false);
    assert.equal(isLikelyPii(null as any), false);

    assert.equal(sanitizeAnalyticsValue('Hello World! 123_abc'), 'hello-world-123_abc');
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(12345), '12345');
    assert.equal(sanitizeAnalyticsValue({}), '');

    const cleanParams = sanitizeAnalyticsParams('tab_switch', {
      tab_name: 'dashboard',
      ui_lang: 'en',
      invalid_param: 'should-be-ignored',
    });
    assert.equal(cleanParams.tab_name, 'dashboard');
    assert.equal(cleanParams.ui_lang, 'en');
    assert.equal(cleanParams.invalid_param, undefined);

    const emptyClean = sanitizeAnalyticsParams('invalid_event' as any, { tab_name: 'dashboard' });
    assert.deepEqual(emptyClean, {});
  });

  it('chart axis tick formatting and bounds compute safely across extreme values', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(null), '0');
    assert.equal(formatAxisTick('invalid'), '0');
    assert.equal(formatAxisTick(500), '500');
    assert.equal(formatAxisTick(1500), '1.5k');
    assert.equal(formatAxisTick(2500000), '2.5M');
    assert.equal(formatAxisTick(3500000000), '3.5B');
    assert.equal(formatAxisTick(4500000000000), '4.5T');
    assert.equal(formatAxisTick(-1500), '-1.5k');

    assert.equal(formatPercentAxisTick(55.6), '55.6%');
    assert.equal(formatPercentAxisTick(150, { max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-10, { min: 0 }), '0%');
    assert.equal(formatPercentAxisTick(null), '0%');

    assert.equal(niceAxisMax(42), 50);
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(niceAxisMax(185), 200);

    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound([10, 20, 80]), 100);
    assert.equal(computeSafeAxisUpperBound([-10, -5]), 10);
  });

  it('fetchWithRetry utility helpers identify abort errors and retryable status codes', () => {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    assert.equal(isAbortError(abortErr), true);
    assert.equal(isAbortError(new Error('NetworkError')), false);
    assert.equal(isAbortError(null), false);

    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(200), false);
    assert.equal(isRetryableStatus(404), false);
    assert.equal(isRetryableStatus(NaN), false);
  });
});
