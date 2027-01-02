import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.SKIP_STANDALONE_START = '1';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { EcoImpactTicker, toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import type { CorridorRollup } from '../src/types';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R221] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer robust edge cases', () => {
    assert.equal(sanitizeNumber(123), 123);
    assert.equal(sanitizeNumber('5,678.90'), 5678.90);
    assert.equal(sanitizeNumber('invalid', 55), 55);
    assert.equal(sanitizeNumber(NaN, 12), 12);
    assert.equal(sanitizeNumber(Infinity, 0), 0);

    assert.equal(sanitizeString('   brussels mobility   '), 'brussels mobility');
    assert.equal(sanitizeString(9876), '9876');
    assert.equal(sanitizeString(null, 'default'), 'default');
    assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');

    const validator = (x: unknown): x is number => typeof x === 'number' && x > 5;
    assert.deepEqual(sanitizeArray([3, 10, 20, '15' as any], validator), [10, 20]);
    assert.deepEqual(sanitizeArray(null, validator), []);
  });

  it('2. src/utils/geoUtils robust edge cases', () => {
    assert.equal(toRadians(90), Math.PI / 2);
    assert.equal(toRadians(NaN), 0);

    const p1 = { lat: 50.8503, lng: 4.3517 };
    const p2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(p1, p2);
    assert.ok(dist > 0 && dist < 10);

    assert.equal(calculateDistanceKm(null as any, p2), 0);
    assert.equal(calculateDistanceKm(p1, { lat: NaN, lng: 4.0 }), 0);

    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 48.0, lng: 2.0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(p1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils robust edge cases', () => {
    assert.equal(truncateString('Brussels Capital Region', 12), 'Brussels ...');
    assert.equal(truncateString('Short', 10), 'Short');
    assert.equal(truncateString(null, 5), '');

    assert.equal(slugify('Vélo & Mobilité — Bruxelles!'), 'velo-mobilite-bruxelles');
    assert.equal(slugify(999), '');

    assert.equal(capitalizeFirst('cyclist'), 'Cyclist');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(undefined), '');
  });

  it('4. src/components/ EcoImpactTicker & ErrorBoundary edge cases', () => {
    assert.equal(toSafeCssColor('#3b82f6'), '#3b82f6');
    assert.equal(toSafeCssColor('rgb(59, 130, 246)'), 'rgb(59, 130, 246)');
    assert.equal(toSafeCssColor('javascript:alert(1)', '#000'), '#000');
    assert.equal(toSafeCssColor(null), '#10b981');

    const dummyEco = {
      totalPassages: 2000,
      avgTripKm: 4.0,
      co2GramsPerKm: 140,
      estimatedKmCycled: 8000,
      co2AvoidedKg: 1120,
      co2AvoidedTonnes: 1.12,
      carCommutesAvoided: 250,
    };

    const corridors: CorridorRollup[] = [
      {
        corridor: 'pentagon',
        name: 'Pentagon',
        description: 'Test',
        color: '#000',
        stationCount: 2,
        activeStationCount: 2,
        totalDayCount: 1000,
        totalHourCount: 100,
        baselineDayCount: 900,
        deltaPct: 11,
        status: 'normal',
        avgSpeedKmh: 15,
        ecoImpact: dummyEco,
        topStation: null,
        stations: [],
      },
    ];

    const ranked = rankHighlightedCorridors(corridors, 1);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].corridor, 'pentagon');
    assert.deepEqual(rankHighlightedCorridors(undefined), []);

    // ErrorBoundary static render check
    const html = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('div', null, 'Normal Content'))
    );
    assert.ok(html.includes('Normal Content'));
  });

  it('5. public/sw.js service worker helpers & evaluation via VM', () => {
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
    assert.ok(listeners.has('fetch'), 'Service worker fetch event listener registered');
    assert.ok(listeners.has('install'), 'Service worker install event listener registered');
    assert.ok(listeners.has('activate'), 'Service worker activate event listener registered');
  });
});
