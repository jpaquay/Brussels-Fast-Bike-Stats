import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATIONS, findNearestStations, getStationBounds, CORRIDOR_MAP } from '../src/data/stations';
import { formatAxisTick, formatPercentAxisTick } from '../src/services/chartAxis';
import { isAbortError, isRetryableStatus } from '../src/services/fetchWithRetry';
import { isQuotaError, pruneCacheDirIfNeeded } from '../src/services/historyStorage';
import { ALLOWED_GA4_EVENTS, ALLOWED_GA4_PARAMS } from '../src/services/analytics';
import { HELP_ENDPOINTS } from '../src/components/HelpTab';

process.env.SKIP_STANDALONE_START = '1';

describe('[BFBS-HARDEN-R196] Offline tests: data, pages & services edge cases', () => {
  describe('1. Data Layer Edge Cases (src/data/)', () => {
    it('findNearestStations handles valid origins, zero/negative limits, and malformed inputs safely', () => {
      const origin = { lat: 50.8503, lng: 4.3517 };
      const nearest = findNearestStations(origin, STATIONS, 3);
      assert.ok(Array.isArray(nearest));
      assert.equal(nearest.length, 3);
      assert.ok(nearest[0].distanceKm >= 0);

      // Edge cases
      assert.deepEqual(findNearestStations(null, STATIONS, 3), []);
      assert.deepEqual(findNearestStations(origin, [], 3), []);
      assert.deepEqual(findNearestStations(origin, STATIONS, 0), []);
      assert.deepEqual(findNearestStations(origin, STATIONS, -5), []);
      assert.deepEqual(findNearestStations({ lat: NaN, lng: 4.35 }, STATIONS, 3), []);
    });

    it('getStationBounds computes valid bounding box or returns null on empty/invalid stations', () => {
      const bounds = getStationBounds(STATIONS);
      assert.ok(bounds !== null);
      assert.ok(bounds.minLat < bounds.maxLat);
      assert.ok(bounds.minLng < bounds.maxLng);

      assert.equal(getStationBounds([]), null);
      assert.equal(getStationBounds(null as any), null);
    });

    it('CORRIDOR_MAP contains expected corridors without prototype pollution', () => {
      assert.ok(CORRIDOR_MAP['eu-quarter']);
      assert.ok(CORRIDOR_MAP['canal-axis']);
      assert.equal(CORRIDOR_MAP['__proto__' as any], undefined);
    });
  });

  describe('2. Services Layer Edge Cases (src/services/)', () => {
    it('chartAxis formatters handle zero, negative, NaN, Infinity, and huge values robustly', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(null), '0');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(Infinity), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(-2500000), '-2.5M');

      assert.equal(formatPercentAxisTick(0), '0%');
      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(120, { min: 0, max: 100 }), '100%');
      assert.equal(formatPercentAxisTick(NaN), '0%');
    });

    it('fetchWithRetry helpers identify abort errors and retryable status codes correctly', () => {
      assert.equal(isAbortError({ name: 'AbortError' }), true);
      assert.equal(isAbortError(new Error('Normal')), false);
      assert.equal(isAbortError(null), false);

      assert.equal(isRetryableStatus(429), true);
      assert.equal(isRetryableStatus(503), true);
      assert.equal(isRetryableStatus(200), false);
      assert.equal(isRetryableStatus(404), false);
    });

    it('historyStorage quota error detection and cache pruning handle edge inputs safely', () => {
      const quotaErr = { code: 'ENOSPC' };
      assert.equal(isQuotaError(quotaErr), true);
      assert.equal(isQuotaError(new Error('Generic')), false);

      const prunedCount = pruneCacheDirIfNeeded('/non/existent/path/for/testing');
      assert.equal(prunedCount, 0);
    });

    it('analytics defines required GA4 events and parameters', () => {
      assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
      assert.ok(ALLOWED_GA4_EVENTS.includes('station_open'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('ui_lang'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('station_id'));
    });
  });

  describe('3. Pages & Components Navigation/Help Edge Cases', () => {
    it('HELP_ENDPOINTS array is populated with valid accessible links and actions', () => {
      assert.ok(Array.isArray(HELP_ENDPOINTS));
      assert.ok(HELP_ENDPOINTS.length > 0);
      for (const endpoint of HELP_ENDPOINTS) {
        assert.ok(endpoint.href && typeof endpoint.href === 'string');
        assert.ok(endpoint.labelKey && typeof endpoint.labelKey === 'string');
        assert.ok(endpoint.eventName && typeof endpoint.eventName === 'string');
      }
    });
  });
});
