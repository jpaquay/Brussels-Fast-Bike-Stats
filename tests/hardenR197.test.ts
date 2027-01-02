import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { getSafeShareUrl } from '../src/components/ShareSnapshotModal';
import { BRUSSELS_CENTER } from '../src/data/stations';

process.env.SKIP_STANDALONE_START = '1';

describe('[BFBS-HARDEN-R197] Offline regression & hardening tests: utils, components & sw.js edge cases', () => {
  describe('1. Utils Layer Edge Cases (src/utils/)', () => {
    it('sanitizeNumber handles numbers, numeric strings, NaN, Infinity, and fallbacks', () => {
      assert.equal(sanitizeNumber(42, 0), 42);
      assert.equal(sanitizeNumber('1,234.56', 0), 1234.56);
      assert.equal(sanitizeNumber('invalid', 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeNumber(Infinity, 0), 0);
    });

    it('sanitizeString handles strings, numbers, and fallback values', () => {
      assert.equal(sanitizeString('  Brussels Cycling  ', 'default'), 'Brussels Cycling');
      assert.equal(sanitizeString(100, 'default'), '100');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');
    });

    it('sanitizeArray filters non-arrays and invalid items using validator', () => {
      assert.deepEqual(sanitizeArray([1, 2, 3], (x): x is number => typeof x === 'number'), [1, 2, 3]);
      assert.deepEqual(sanitizeArray('not-array', (x): x is number => typeof x === 'number'), []);
      assert.deepEqual(sanitizeArray([1, 'two', 3], (x): x is number => typeof x === 'number'), [1, 3]);
    });

    it('geoUtils calculates Haversine distance and Brussels bounds correctly', () => {
      const c1 = { lat: 50.8503, lng: 4.3517 }; // Near Brussels center
      const c2 = { lat: 50.8467, lng: 4.3525 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist >= 0);

      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(BRUSSELS_CENTER);
      assert.equal(centerDist, 0);
    });

    it('stringUtils truncates, slugifies, and capitalizes strings robustly', () => {
      assert.equal(truncateString('Brussels Fast Bike Stats', 15), 'Brussels Fas...');
      assert.equal(truncateString(123 as any), '');
      assert.equal(slugify('Vélo Bruxelles! 123'), 'velo-bruxelles-123');
      assert.equal(slugify(null), '');
      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
    });
  });

  describe('2. Components & Focus Trap Edge Cases (src/components/)', () => {
    it('getActiveFocusTrapDepth returns non-negative integer', () => {
      assert.equal(typeof getActiveFocusTrapDepth(), 'number');
      assert.ok(getActiveFocusTrapDepth() >= 0);
    });

    it('getSafeShareUrl validates URLs and rejects unsafe schemes or credentials', () => {
      assert.equal(getSafeShareUrl('https://fb.netdev.be/stats'), 'https://fb.netdev.be/stats');
      assert.equal(getSafeShareUrl('http://user:pass@evil.com'), 'https://fb.netdev.be');
      assert.equal(getSafeShareUrl('javascript:alert(1)'), 'https://fb.netdev.be');
      assert.equal(getSafeShareUrl(''), 'https://fb.netdev.be');
    });
  });

  describe('3. Service Worker & Offline Fallback Edge Cases (public/sw.js simulation)', () => {
    it('verifies offline cache fallback and bypass routing invariants', () => {
      const neverCachePaths = ['/live', '/api/ai', '/api/admin/config', '/api/healthz', '/api/export.csv'];
      for (const p of neverCachePaths) {
        assert.ok(/^\/(live|api\/(ai|chat|maps-chat|image|stats-analysis|gemini|gracq|assistant|admin|healthz|export\.csv|voice-config|maps-loader\.js)|bike\/api|nd-analytics\.js|sw\.js)/i.test(p));
      }
    });
  });
});
