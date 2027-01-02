import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm, toRadians } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R191] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. Utils Hardening (src/utils/)', () => {
    it('sanitizeNumber handles edge values and fallbacks robustly', () => {
      assert.equal(sanitizeNumber(42, 0), 42);
      assert.equal(sanitizeNumber('1,234.56', 0), 1234.56);
      assert.equal(sanitizeNumber('invalid', 99), 99);
      assert.equal(sanitizeNumber(NaN, 15), 15);
      assert.equal(sanitizeNumber(null, 7), 7);
      assert.equal(sanitizeNumber(undefined, 3), 3);
    });

    it('sanitizeString handles strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  Brussels Vélo  ', 'default'), 'Brussels Vélo');
      assert.equal(sanitizeString(100, 'default'), '100');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
      assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');
    });

    it('sanitizeArray filters with custom validator safely', () => {
      const input = [10, 'abc', 20, null, 30, NaN];
      const result = sanitizeArray(input, (x): x is number => typeof x === 'number' && Number.isFinite(x));
      assert.deepEqual(result, [10, 20, 30]);
      assert.deepEqual(sanitizeArray('not-an-array'), []);
    });

    it('geoUtils handles distance calculations and boundary checks correctly', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const centralCoord = { lat: 50.8503, lng: 4.3517 };
      const nearbyCoord = { lat: 50.8450, lng: 4.3570 };
      const dist = calculateDistanceKm(centralCoord, nearbyCoord);
      assert.ok(dist > 0 && dist < 10);
      assert.equal(calculateDistanceKm(null as any, centralCoord), 0);

      assert.equal(isWithinBrusselsBounds(centralCoord), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      assert.ok(distanceFromBrusselsCenterKm(centralCoord) >= 0);
    });

    it('stringUtils handles truncation, slugification and capitalization edges', () => {
      assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
      assert.equal(truncateString('short', 10), 'short');
      assert.equal(truncateString(12345, 5), '');

      assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
      assert.equal(slugify(null), '');

      assert.equal(capitalizeFirst('velo'), 'Velo');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(123), '');
    });
  });

  describe('2. Hooks & Components Edge Cases (src/hooks/ & src/components/)', () => {
    it('getActiveFocusTrapDepth returns non-negative depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. Service Worker Edge Cases (public/sw.js)', () => {
    it('public/sw.js parses correctly and registers event listeners in VM sandbox', () => {
      assert.ok(fs.existsSync(SW_PATH), 'public/sw.js must exist');
      const swCode = fs.readFileSync(SW_PATH, 'utf8');

      const listeners = new Map<string, Array<(e: any) => void>>();
      const sandbox = {
        self: {
          addEventListener(type: string, fn: any) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type)!.push(fn);
          },
          skipWaiting: () => Promise.resolve(),
        },
        caches: {
          open: async () => ({
            addAll: async () => {},
            keys: async () => [],
            match: async () => undefined,
            put: async () => {},
            delete: async () => true,
          }),
          keys: async () => [],
          delete: async () => true,
        },
        clients: {
          claim: () => Promise.resolve(),
        },
        fetch: async () => new Response('ok'),
        Request,
        Response,
        URL,
      };

      assert.doesNotThrow(() => {
        vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
      }, 'sw.js must parse and run in VM sandbox without error');

      assert.ok(listeners.has('install'), 'sw.js must register install event listener');
      assert.ok(listeners.has('fetch'), 'sw.js must register fetch event listener');
    });
  });
});
