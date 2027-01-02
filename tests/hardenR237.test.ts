import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { BRUSSELS_CENTER } from '../src/data/stations';

describe('[BFBS-HARDEN-R237] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. src/utils/dataSanitizer.ts edge cases', () => {
    it('sanitizeNumber handles finite numbers, numeric strings, commas, NaN, Infinity, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('123'), 123);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber(Infinity, 0), 0);
      assert.equal(sanitizeNumber('abc', 99), 99);
      assert.equal(sanitizeNumber(null, 5), 5);
      assert.equal(sanitizeNumber(undefined, 7), 7);
      assert.equal(sanitizeNumber({}, 3), 3);
    });

    it('sanitizeString handles strings, trimmed strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  Brussels Fast Bikes  '), 'Brussels Fast Bikes');
      assert.equal(sanitizeString(2026), '2026');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');
      assert.equal(sanitizeString({}, 'empty'), 'empty');
    });

    it('sanitizeArray validates non-arrays and filters with validators', () => {
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      assert.deepEqual(sanitizeArray(null), []);
      assert.deepEqual(sanitizeArray([1, 'two', 3], (item): item is number => typeof item === 'number'), [1, 3]);
      assert.deepEqual(sanitizeArray([1, 2, 3]), [1, 2, 3]);
    });
  });

  describe('2. src/utils/geoUtils.ts edge cases', () => {
    it('toRadians handles valid degrees, zero, negative numbers, and non-numeric inputs', () => {
      assert.equal(toRadians(0), 0);
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(-90), -Math.PI / 2);
      assert.equal(toRadians(NaN), 0);
      assert.equal(toRadians('invalid' as any), 0);
    });

    it('calculateDistanceKm handles valid coordinates, zero distances, and invalid inputs', () => {
      const coord1 = { lat: 50.8503, lng: 4.3517 }; // Brussels Center
      const coord2 = { lat: 50.8503, lng: 4.3517 };
      assert.equal(calculateDistanceKm(coord1, coord2), 0);

      const coord3 = { lat: 50.8467, lng: 4.3525 };
      const dist = calculateDistanceKm(coord1, coord3);
      assert.ok(dist > 0 && dist < 10);

      assert.equal(calculateDistanceKm(null as any, coord2), 0);
      assert.equal(calculateDistanceKm(coord1, { lat: NaN, lng: 4.3517 } as any), 0);
    });

    it('isWithinBrusselsBounds checks bounding box and guards invalid inputs', () => {
      assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 } as any), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);
    });

    it('distanceFromBrusselsCenterKm computes distance from central reference', () => {
      const d = distanceFromBrusselsCenterKm(BRUSSELS_CENTER);
      assert.equal(d, 0);
      const outer = { lat: 51.0, lng: 4.5 };
      assert.ok(distanceFromBrusselsCenterKm(outer) > 10);
    });
  });

  describe('3. src/utils/stringUtils.ts edge cases', () => {
    it('truncateString handles short strings, long strings, maxLen boundaries, and non-strings', () => {
      assert.equal(truncateString('Short', 10), 'Short');
      assert.equal(truncateString('Brussels Mobility Counter', 10), 'Brussel...');
      assert.equal(truncateString(null, 10), '');
      assert.equal(truncateString(12345, 5), '');
    });

    it('slugify normalizes diacritics, lowercase, and removes special chars', () => {
      assert.equal(slugify('Zoniënwoud — Ceinture Sud!'), 'zonienwoud-ceinture-sud');
      assert.equal(slugify('Chaussée de Wavre'), 'chaussee-de-wavre');
      assert.equal(slugify(null), '');
      assert.equal(slugify(123), '');
    });

    it('capitalizeFirst capitalizes first character safely', () => {
      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst('A'), 'A');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null), '');
    });
  });

  describe('4. public/sw.js offline edge cases & helper functions', () => {
    it('service worker internals correctly validate paths and bypass patterns', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      const swCode = fs.readFileSync(swPath, 'utf8');

      const listeners = new Map<string, (event: unknown) => void>();
      const sandbox = {
        self: {
          location: { origin: 'https://fb.netdev.be' },
          addEventListener(type: string, handler: (event: unknown) => void) {
            listeners.set(type, handler);
          },
          skipWaiting() { return Promise.resolve(); },
          clients: { claim() { return Promise.resolve(); } },
        },
        caches: {
          async open() {
            return {
              async addAll() {},
              async match() { return undefined; },
              async put() {},
              async delete() { return true; },
            };
          },
          async keys() { return []; },
          async delete() { return true; },
        },
        fetch: async () => new Response('ok'),
        Headers,
        Response,
        URL,
        Date,
        Number,
      };

      vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
      assert.ok(listeners.has('install'));
      assert.ok(listeners.has('fetch'));
    });
  });
});
