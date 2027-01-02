import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

process.env.SKIP_STANDALONE_START = '1';

const {
  sanitizeNumber,
  sanitizeString,
  sanitizeArray,
} = await import('../src/utils/dataSanitizer.ts');

const {
  toRadians,
  calculateDistanceKm,
  isWithinBrusselsBounds,
  distanceFromBrusselsCenterKm,
} = await import('../src/utils/geoUtils.ts');

const {
  truncateString,
  slugify,
  capitalizeFirst,
} = await import('../src/utils/stringUtils.ts');

const {
  getActiveFocusTrapDepth,
} = await import('../src/hooks/useFocusTrap.ts');

const {
  BRUSSELS_CENTER,
} = await import('../src/data/stations.ts');

describe('[BFBS-HARDEN-R181] Offline regression & hardening tests for utils, components & sw.js edge cases', () => {
  describe('1. src/utils edge cases & validation', () => {
    it('sanitizeNumber handles numbers, numeric strings, commas, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('invalid', 99), 99);
      assert.equal(sanitizeNumber(null, 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
    });

    it('sanitizeString trims strings, converts numbers, and handles invalid inputs', () => {
      assert.equal(sanitizeString('  Brussels Cycling  '), 'Brussels Cycling');
      assert.equal(sanitizeString(100), '100');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
      assert.equal(sanitizeString(undefined), '');
    });

    it('sanitizeArray filters arrays with optional validator', () => {
      assert.equal(sanitizeArray([1, 2, 'three'], (item): item is number => typeof item === 'number').length, 2);
      assert.equal(sanitizeArray('not-an-array').length, 0);
      assert.equal(sanitizeArray([1, 2]).length, 2);
    });

    it('geoUtils calculates radians, distances, and boundary checks', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const c1 = { lat: 50.8503, lng: 4.3517 };
      const c2 = { lat: 50.8600, lng: 4.3600 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist > 0 && dist < 5);
      assert.equal(calculateDistanceKm(null as any, c2), 0);

      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(BRUSSELS_CENTER);
      assert.equal(centerDist, 0);
    });

    it('stringUtils handles truncation, slugification, and capitalization', () => {
      assert.equal(truncateString('Brussels Fast Bike Stats', 15), 'Brussels Fas...');
      assert.equal(truncateString('Short', 10), 'Short');
      assert.equal(truncateString(123 as any), '');

      assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
      assert.equal(slugify(null), '');

      assert.equal(capitalizeFirst('bicycle'), 'Bicycle');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(123 as any), '');
    });
  });

  describe('2. src/components accessibility, focus trap & modal edge cases', () => {
    it('getActiveFocusTrapDepth returns expected integer stack depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('all component tsx files have accessibility attributes (aria-label, role, or aria-modal)', () => {
      const compDir = path.join(process.cwd(), 'src', 'components');
      const files = fs.readdirSync(compDir);
      let checkedCount = 0;

      for (const file of files) {
        if (!file.endsWith('.tsx')) continue;
        checkedCount++;
        const content = fs.readFileSync(path.join(compDir, file), 'utf8');
        const hasAria = content.includes('aria-') || content.includes('role=') || content.includes('tabIndex');
        assert.ok(hasAria, `Component ${file} must include accessibility attributes`);
      }
      assert.ok(checkedCount > 5);
    });
  });

  describe('3. public/sw.js service worker edge case configuration', () => {
    it('service worker file defines correct cache configuration and allowlists', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      assert.ok(fs.existsSync(swPath));
      const content = fs.readFileSync(swPath, 'utf8');
      assert.ok(content.includes('STATIC_CACHE'));
      assert.ok(content.includes('API_CACHE'));
      assert.ok(content.includes('NEVER_CACHE_PATTERNS'));
      assert.ok(content.includes('networkFirstApi'));
      assert.ok(content.includes('offlineResponse'));
    });
  });
});
