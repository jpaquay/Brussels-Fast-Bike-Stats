import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
import type { CorridorRollup } from '../src/types';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R219] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer edge cases', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('not-a-number', 99), 99);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(Infinity, 0), 0);

    assert.equal(sanitizeString('  hello brussels  '), 'hello brussels');
    assert.equal(sanitizeString(12345), '12345');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    const validator = (x: unknown): x is number => typeof x === 'number' && x > 0;
    assert.deepEqual(sanitizeArray([1, -2, 3, '4' as any], validator), [1, 3]);
    assert.deepEqual(sanitizeArray('not-array', validator), []);
  });

  it('2. src/utils/geoUtils edge cases', () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 5);

    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.0 }), 0);

    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 51.5, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils edge cases', () => {
    assert.equal(truncateString('Hello World', 8), 'Hello...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null, 10), '');

    assert.equal(slugify('Éléphant & Co — Brussels!'), 'elephant-co-brussels');
    assert.equal(slugify(12345), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null), '');
  });

  it('4. src/components/ EcoImpactTicker component helpers edge cases', () => {
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor('  rgba(16, 185, 129, 0.5)  '), 'rgba(16, 185, 129, 0.5)');
    assert.equal(toSafeCssColor('malicious; xss', '#000000'), '#000000');
    assert.equal(toSafeCssColor(null), '#10b981');

    const dummyEco = {
      totalPassages: 1000,
      avgTripKm: 3.5,
      co2GramsPerKm: 130,
      estimatedKmCycled: 3500,
      co2AvoidedKg: 455,
      co2AvoidedTonnes: 0.455,
      carCommutesAvoided: 120,
    };

    const mockCorridors: CorridorRollup[] = [
      {
        corridor: 'pentagon',
        name: 'Pentagon',
        description: 'Test',
        color: '#000',
        stationCount: 3,
        activeStationCount: 3,
        totalDayCount: 500,
        totalHourCount: 50,
        baselineDayCount: 450,
        deltaPct: 10,
        status: 'normal',
        avgSpeedKmh: 15,
        ecoImpact: dummyEco,
        topStation: null,
        stations: [],
      },
      {
        corridor: 'eu-quarter',
        name: 'EU Quarter',
        description: 'Test',
        color: '#000',
        stationCount: 3,
        activeStationCount: 3,
        totalDayCount: 1200,
        totalHourCount: 120,
        baselineDayCount: 1000,
        deltaPct: 20,
        status: 'surge',
        avgSpeedKmh: 16,
        ecoImpact: dummyEco,
        topStation: null,
        stations: [],
      },
      {
        corridor: 'canal-axis',
        name: 'Canal Axis',
        description: 'Test',
        color: '#000',
        stationCount: 3,
        activeStationCount: 3,
        totalDayCount: 800,
        totalHourCount: 80,
        baselineDayCount: 750,
        deltaPct: 5,
        status: 'elevated',
        avgSpeedKmh: 14,
        ecoImpact: dummyEco,
        topStation: null,
        stations: [],
      },
    ];

    const ranked = rankHighlightedCorridors(mockCorridors, 2);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].corridor, 'eu-quarter');
    assert.equal(ranked[1].corridor, 'canal-axis');

    assert.deepEqual(rankHighlightedCorridors(null), []);
  });

  it('5. public/sw.js service worker edge cases & helper validation via VM', () => {
    const swCode = fs.readFileSync(SW_PATH, 'utf8');
    const listeners = new Map<string, (event: unknown) => void>();
    const sandbox = {
      self: {
        location: { origin: 'https://fb.netdev.be' },
        addEventListener(type: string, handler: (event: unknown) => void) {
          listeners.set(type, handler);
        },
      },
      caches: {
        open: async () => ({ match: async () => null, put: async () => {}, delete: async () => true, keys: async () => [] }),
        keys: async () => [],
        delete: async () => true,
      },
      fetch: async () => new Response('ok'),
      Headers,
      Response,
      URL,
      Date,
      Number,
    };
    vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
    assert.ok(listeners.has('fetch'), 'Service worker must register fetch listener');
    assert.ok(listeners.has('install'), 'Service worker must register install listener');
    assert.ok(listeners.has('activate'), 'Service worker must register activate listener');
  });
});
