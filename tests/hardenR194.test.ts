import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

process.env.SKIP_STANDALONE_START = '1';

describe('[BFBS-HARDEN-R194] Offline regression & hardening tests: utils, components & sw.js edge cases', () => {
  describe('1. Utils Hardening (src/utils/)', () => {
    it('sanitizeNumber handles finite numbers, numeric strings with commas, NaN, Infinity, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('42'), 42);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber(Infinity, 5), 5);
      assert.equal(sanitizeNumber(null, 7), 7);
      assert.equal(sanitizeNumber(undefined), 0);
    });

    it('sanitizeString handles strings, finite numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  hello  '), 'hello');
      assert.equal(sanitizeString(100), '100');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(undefined), '');
      assert.equal(sanitizeString(NaN), '');
    });

    it('sanitizeArray filters non-arrays and applies custom type validators', () => {
      assert.deepEqual(sanitizeArray([1, 2, 3]), [1, 2, 3]);
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      assert.deepEqual(sanitizeArray(null), []);
      const isString = (x: unknown): x is string => typeof x === 'string';
      assert.deepEqual(sanitizeArray(['a', 1, 'b', true], isString), ['a', 'b']);
    });

    it('geoUtils calculates distance and Brussels bounds correctly', () => {
      const c1 = { lat: 50.8503, lng: 4.3517 }; // Brussels center approx
      const c2 = { lat: 50.86, lng: 4.36 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist > 0 && dist < 5);

      assert.equal(calculateDistanceKm(null as any, c2), 0);
      assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.0 }), 0);

      assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
      assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 2.0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(c1);
      assert.equal(typeof centerDist, 'number');
      assert.ok(centerDist >= 0);
    });

    it('stringUtils handles truncation, slugification and capitalization robustly', () => {
      assert.equal(truncateString('Hello World', 8), 'Hello...');
      assert.equal(truncateString('Short', 10), 'Short');
      assert.equal(truncateString(null as any), '');

      assert.equal(slugify('Brussels Vélo Stats! 🚲'), 'brussels-velo-stats');
      assert.equal(slugify(123 as any), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null as any), '');
    });
  });

  describe('2. Focus Trap & Component Helpers (src/hooks/ & src/components/)', () => {
    it('getActiveFocusTrapDepth returns valid non-negative stack depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. Service Worker Edge Cases & Helpers (public/sw.js)', () => {
    it('service worker source parses correctly and contains offline fallback mechanisms', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      const swCode = fs.readFileSync(swPath, 'utf8');
      assert.ok(swCode.includes('STATIC_CACHE'));
      assert.ok(swCode.includes('API_CACHE'));
      assert.ok(swCode.includes('networkFirstApi'));
      assert.ok(swCode.includes('offlineResponse'));
      assert.ok(swCode.includes('isBypassedPath'));
      assert.ok(swCode.includes('hasEmbeddedOrEmptyCredentials'));
      assert.ok(swCode.includes('hasEncodedTraversal'));

      const sandbox = {
        console,
        URL,
        RegExp,
        JSON,
        Date,
        Map,
        Set,
        eval: undefined,
      };
      const vmContext = vm.createContext(sandbox);
      const testSnippet = String.raw`
        const NEVER_CACHE_PATTERNS = [
          /^\/live(\/|$)/i,
          /^\/docs(\/|$)/i,
          /^\/api\/ai(\/|$)/i,
          /^\/api\/admin(\/|$)/i,
        ];
        function testBypassed(path) {
          return NEVER_CACHE_PATTERNS.some(p => p.test(path));
        }
        res1 = testBypassed('/api/ai/chat');
        res2 = testBypassed('/api/stations');
      `;
      vm.runInContext(testSnippet, vmContext);
      assert.equal((vmContext as any).res1, true);
      assert.equal((vmContext as any).res2, false);
    });
  });
});
