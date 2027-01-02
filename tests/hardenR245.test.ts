import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r245';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker';

describe('[BFBS-HARDEN-R245] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. src/utils/ robust data sanitization, geo calculations & string utilities', () => {
    it('sanitizeNumber handles valid numbers, formatted numeric strings, NaNs, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('not-a-number', 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeNumber(null, 0), 0);
    });

    it('sanitizeString handles strings, numeric values, and fallback values', () => {
      assert.equal(sanitizeString('  hello  '), 'hello');
      assert.equal(sanitizeString(123), '123');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(undefined), '');
    });

    it('sanitizeArray filters non-arrays and applies custom validators', () => {
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      const nums = [1, 'two', 3, 4];
      const isNum = (x: unknown): x is number => typeof x === 'number';
      assert.deepEqual(sanitizeArray(nums, isNum), [1, 3, 4]);
    });

    it('geoUtils calculates haversine distance, bounds checks, and radians correctly', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const coord1 = { lat: 50.8467, lng: 4.3525 };
      const coord2 = { lat: 50.8503, lng: 4.3517 };
      const dist = calculateDistanceKm(coord1, coord2);
      assert.ok(dist > 0 && dist < 10);

      assert.equal(calculateDistanceKm(null as any, coord2), 0);

      assert.equal(isWithinBrusselsBounds({ lat: 50.8467, lng: 4.3525 }), true);
      assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 2.0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const distCenter = distanceFromBrusselsCenterKm(coord1);
      assert.equal(typeof distCenter, 'number');
      assert.ok(distCenter >= 0);
    });

    it('stringUtils handles truncation, slugification with diacritics, and capitalization', () => {
      assert.equal(truncateString('Hello World', 8), 'Hello...');
      assert.equal(truncateString(123 as any), '');
      assert.equal(truncateString('short', 10), 'short');

      assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
      assert.equal(slugify(123 as any), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(123 as any), '');
    });
  });

  describe('2. src/components/ helpers robustness (EcoImpactTicker)', () => {
    it('toSafeCssColor validates and sanitizes CSS colors', () => {
      assert.equal(toSafeCssColor('#10b981'), '#10b981');
      assert.equal(toSafeCssColor('rgba(0, 255, 0, 0.5)'), 'rgba(0, 255, 0, 0.5)');
      assert.equal(toSafeCssColor('invalid-color; rm -rf /', '#222'), '#222');
      assert.equal(toSafeCssColor(null), '#10b981');
    });

    it('rankHighlightedCorridors prioritizes surge status and daily volume', () => {
      const corridors = [
        { corridor: 'North', status: 'normal', totalDayCount: 100 },
        { corridor: 'Center', status: 'surge', totalDayCount: 500 },
        { corridor: 'South', status: 'elevated', totalDayCount: 300 },
      ] as any[];
      const ranked = rankHighlightedCorridors(corridors, 2);
      assert.equal(ranked.length, 2);
      assert.equal(ranked[0].corridor, 'Center');
      assert.equal(ranked[1].corridor, 'South');
    });
  });

  describe('3. public/sw.js service worker edge cases & routing rules', () => {
    it('service worker source file exists and contains essential routing patterns', () => {
      const swCode = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');
      assert.ok(swCode.includes('STATIC_CACHE'));
      assert.ok(swCode.includes('API_CACHE'));
      assert.ok(swCode.includes('NEVER_CACHE_PATTERNS'));
      assert.ok(swCode.includes('shouldEvictStatus'));
      assert.ok(swCode.includes('resolveDotSegments'));
    });

    it('evaluates sw.js helper functions inside VM sandbox', () => {
      const swCode = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');
      const sandbox: any = {
        console,
        Response,
        Request,
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
      };
      sandbox.self = {
        addEventListener: () => {},
        skipWaiting: () => {},
        clients: { claim: () => {} },
      };
      vm.createContext(sandbox);
      vm.runInContext(swCode, sandbox);

      assert.equal(typeof sandbox.resolveDotSegments, 'function');
      assert.equal(sandbox.resolveDotSegments('/a/b/../c'), '/a/c');
      assert.equal(typeof sandbox.isBypassedPath, 'function');
      assert.equal(sandbox.isBypassedPath('/api/ai'), true);
      assert.equal(sandbox.isBypassedPath('/api/healthz'), true);
      assert.equal(sandbox.isBypassedPath('/assets/index.js'), false);
    });
  });
});
