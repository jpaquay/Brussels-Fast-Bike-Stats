import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKIP_STANDALONE_START = '1';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { rankHighlightedCorridors, toSafeCssColor } from '../src/components/EcoImpactTicker.tsx';
import type { CorridorRollup } from '../src/types.ts';

describe('[BFBS-HARDEN-R215] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ dataSanitizer edge cases', () => {
    assert.equal(sanitizeNumber(42, 10), 42);
    assert.equal(sanitizeNumber('1,234.56', 10), 1234.56);
    assert.equal(sanitizeNumber('abc', 10), 10);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(undefined, 10), 10);

    assert.equal(sanitizeString('  Brussels Fast Bike  ', 'fallback'), 'Brussels Fast Bike');
    assert.equal(sanitizeString(100, 'fallback'), '100');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    assert.equal(sanitizeArray([1, 2, 3]).length, 3);
    assert.equal(sanitizeArray('not-an-array').length, 0);
    assert.deepEqual(
      sanitizeArray([1, 'a', 2], (item): item is number => typeof item === 'number'),
      [1, 2]
    );
  });

  it('2. src/utils/ geoUtils edge cases', () => {
    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 5);

    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4 }), 0);

    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/ stringUtils edge cases', () => {
    assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null, 10), '');

    assert.equal(slugify('Brussels Vélo Stats 2025!'), 'brussels-velo-stats-2025');
    assert.equal(slugify(123), '');

    assert.equal(capitalizeFirst('cyclist'), 'Cyclist');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null), '');
  });

  it('4. src/components/ EcoImpactTicker helpers edge cases', () => {
    assert.equal(toSafeCssColor('#10b981', '#000'), '#10b981');
    assert.equal(toSafeCssColor('invalid-color-string', '#000'), '#000');
    assert.equal(toSafeCssColor(null, '#10b981'), '#10b981');

    const mockCorridors: CorridorRollup[] = [
      {
        corridor: 'pentagon',
        name: 'Pentagon',
        description: 'Pentagon',
        color: '#000',
        stationCount: 2,
        activeStationCount: 2,
        totalDayCount: 500,
        totalHourCount: 50,
        baselineDayCount: 400,
        deltaPct: 25,
        status: 'normal',
        avgSpeedKmh: 15,
        ecoImpact: {} as any,
        topStation: null,
        stations: [],
      },
      {
        corridor: 'eu-quarter',
        name: 'EU Quarter',
        description: 'EU',
        color: '#000',
        stationCount: 2,
        activeStationCount: 2,
        totalDayCount: 2000,
        totalHourCount: 200,
        baselineDayCount: 1500,
        deltaPct: 33,
        status: 'surge',
        avgSpeedKmh: 16,
        ecoImpact: {} as any,
        topStation: null,
        stations: [],
      },
    ];

    const ranked = rankHighlightedCorridors(mockCorridors, 2);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].corridor, 'eu-quarter');
    assert.equal(ranked[1].corridor, 'pentagon');
  });

  it('5. public/sw.js exists and adheres to PWA and security hardening requirements', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    assert.equal(fs.existsSync(swPath), true);
    const content = fs.readFileSync(swPath, 'utf-8');

    assert.ok(content.includes('STATIC_CACHE'));
    assert.ok(content.includes('API_CACHE'));
    assert.ok(content.includes('NEVER_CACHE_PATTERNS'));
    assert.ok(content.includes('hasEmbeddedOrEmptyCredentials'));
    assert.ok(content.includes('hasEncodedTraversal'));

    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    assert.equal(privateIpRegex.test(content), false);
    assert.equal(/PRIVATE KEY/i.test(content), false);
  });
});
