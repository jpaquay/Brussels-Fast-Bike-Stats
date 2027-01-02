import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKIP_STANDALONE_START = '1';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { rankHighlightedCorridors, toSafeCssColor } from '../src/components/EcoImpactTicker';
import { BRUSSELS_CENTER } from '../src/data/stations';

describe('[BFBS-HARDEN-R242] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. src/utils/ edge cases & validation', () => {
    it('sanitizeNumber handles numbers, numeric strings, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('invalid', 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeNumber(Infinity), 0);
    });

    it('sanitizeString handles strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  hello  '), 'hello');
      assert.equal(sanitizeString(123), '123');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(NaN), '');
    });

    it('sanitizeArray filters with optional validator', () => {
      assert.deepEqual(sanitizeArray([1, 2, 'three']), [1, 2, 'three']);
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
      assert.deepEqual(sanitizeArray([1, 'a', 3, NaN], isNum), [1, 3]);
    });

    it('geoUtils calculates distance and bounds correctly', () => {
      const c1 = { lat: 50.8467, lng: 4.3517 };
      const c2 = { lat: 50.8500, lng: 4.3600 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist > 0 && dist < 5);
      assert.equal(calculateDistanceKm(null as any, c2), 0);
      assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.36 }), 0);

      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(BRUSSELS_CENTER);
      assert.equal(centerDist, 0);
    });

    it('stringUtils handles truncation, slugify, and capitalization', () => {
      assert.equal(truncateString('Hello World', 8), 'Hello...');
      assert.equal(truncateString('Short', 20), 'Short');
      assert.equal(truncateString(12345, 5), '');

      assert.equal(slugify('Brussels Vélo Stats! @ 2025'), 'brussels-velo-stats-2025');
      assert.equal(slugify(null), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null), '');
    });
  });

  describe('2. src/components/ (EcoImpactTicker & formatting helpers) edge cases', () => {
    it('toSafeCssColor validates and filters color inputs', () => {
      assert.equal(toSafeCssColor('#10b981'), '#10b981');
      assert.equal(toSafeCssColor('rgb(16, 185, 129)'), 'rgb(16, 185, 129)');
      assert.equal(toSafeCssColor('invalid-color; alert(1)', '#000'), '#000');
      assert.equal(toSafeCssColor(null), '#10b981');
    });

    it('rankHighlightedCorridors sorts and limits corridors correctly', () => {
      const corridors = [
        { corridor: 'North', status: 'normal', totalDayCount: 500 },
        { corridor: 'Center', status: 'surge', totalDayCount: 1200 },
        { corridor: 'South', status: 'elevated', totalDayCount: 800 },
        { corridor: 'East', status: 'quiet', totalDayCount: 200 },
      ];
      const ranked = rankHighlightedCorridors(corridors as any, 2);
      assert.equal(ranked.length, 2);
      assert.equal(ranked[0].corridor, 'Center'); // surge
      assert.equal(ranked[1].corridor, 'South'); // elevated

      assert.deepEqual(rankHighlightedCorridors(null), []);
      assert.deepEqual(rankHighlightedCorridors([{ corridor: '  ' } as any]), []);
    });
  });

  describe('3. public/sw.js edge cases & security inspection', () => {
    it('public/sw.js exists and maintains correct PWA offline strategy configs', () => {
      const swPath = path.resolve(process.cwd(), 'public/sw.js');
      assert.equal(fs.existsSync(swPath), true);
      const content = fs.readFileSync(swPath, 'utf-8');

      assert.ok(content.includes('STATIC_CACHE'));
      assert.ok(content.includes('API_CACHE'));
      assert.ok(content.includes('NEVER_CACHE_PATTERNS'));
      assert.ok(content.includes('networkFirstApi'));
      assert.ok(content.includes('networkFirstNavigate'));

      // Security check: zero hardcoded private IPs or secrets
      const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
      assert.equal(privateIpRegex.test(content), false);
      assert.equal(/PRIVATE KEY/i.test(content), false);
    });
  });
});
