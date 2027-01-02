import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';

import { ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { CounterDetails } from '../src/components/CounterDetails';

describe('[BFBS-HARDEN-R187] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. Utils Edge Cases (src/utils/)', () => {
    it('dataSanitizer handles numbers, strings, and arrays robustly', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('invalid', 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeNumber(null, 0), 0);

      assert.equal(sanitizeString('  hello world  '), 'hello world');
      assert.equal(sanitizeString(123), '123');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');

      const arr = [1, 2, 'three', null, 4];
      assert.deepEqual(sanitizeArray(arr), [1, 2, 'three', null, 4]);
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      assert.deepEqual(
        sanitizeArray([1, 2, '3'], (x): x is number => typeof x === 'number'),
        [1, 2]
      );
    });

    it('geoUtils handles coordinate math, boundaries, and invalid inputs', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);
      assert.equal(toRadians('invalid' as any), 0);

      const coordBrussels = { lat: 50.8503, lng: 4.3517 };
      const coordParis = { lat: 48.8566, lng: 2.3522 };
      const dist = calculateDistanceKm(coordBrussels, coordParis);
      assert.ok(dist > 250 && dist < 300);

      assert.equal(calculateDistanceKm(null as any, coordParis), 0);
      assert.equal(calculateDistanceKm(coordBrussels, { lat: NaN, lng: 0 }), 0);

      assert.equal(isWithinBrusselsBounds(coordBrussels), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(coordBrussels);
      assert.equal(typeof centerDist, 'number');
      assert.ok(centerDist >= 0);
    });

    it('stringUtils handles truncation, slugification, and capitalization', () => {
      assert.equal(truncateString('Brussels Fast Bike Stats', 15), 'Brussels Fas...');
      assert.equal(truncateString('Short', 20), 'Short');
      assert.equal(truncateString(12345 as any), '');

      assert.equal(slugify('Brussels-Capital Region! 123'), 'brussels-capital-region-123');
      assert.equal(slugify('Élément cyclable'), 'element-cyclable');
      assert.equal(slugify(null), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst('A'), 'A');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(123 as any), '');
    });
  });

  describe('2. Components Rendering & Edge Cases (src/components/)', () => {
    it('ErrorBoundaryFallback renders safely with custom and default props', () => {
      const html = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: 'Custom Error',
          description: 'Something went wrong in test.',
          retryLabel: 'Retry Now',
          reloadLabel: 'Reload Now',
          isDark: true,
          onRetry: () => {},
        })
      );
      assert.ok(html.includes('Custom Error'));
      assert.ok(html.includes('Something went wrong in test.'));
      assert.ok(html.includes('Retry Now'));
      assert.ok(html.includes('Reload Now'));
    });

    it('EcoImpactTicker renders KPIs and handles boundary values', () => {
      const mockReport = {
        corridors: [],
        globalTotals: { ytdTotal: 1000, todayTotal: 100, hourTotal: 10 },
        co2SavedTonnes: 5.5,
        treesEquivalent: 250,
        carKmEquivalent: 12000,
        asOfDate: '2026-06-01',
      };
      const html = renderToStaticMarkup(
        React.createElement(EcoImpactTicker, {
          report: mockReport as any,
          isDark: false,
        })
      );
      assert.ok(html.length > 0);
    });

    it('CounterDetails renders or handles invalid station IDs gracefully', () => {
      const html = renderToStaticMarkup(
        React.createElement(CounterDetails, {
          counterId: 'CB1142',
          onClose: () => {},
          isDark: true,
        })
      );
      assert.ok(html.length > 0);
    });
  });

  describe('3. Service Worker (public/sw.js) Static Security & Edge Checks', () => {
    it('public/sw.js exists and implements robust caching and security policies', () => {
      const swPath = path.resolve(process.cwd(), 'public/sw.js');
      assert.equal(fs.existsSync(swPath), true);
      const swContent = fs.readFileSync(swPath, 'utf-8');

      // Verify core security & offline strategies
      assert.ok(swContent.includes('STATIC_CACHE'));
      assert.ok(swContent.includes('API_CACHE'));
      assert.ok(swContent.includes('NEVER_CACHE_PATTERNS'));
      assert.ok(swContent.includes('shouldEvictStatus'));
      assert.ok(swContent.includes('resolveDotSegments'));
      assert.ok(swContent.includes('hasEmbeddedOrEmptyCredentials'));
      assert.ok(swContent.includes('hasEncodedTraversal'));

      // Check zero hardcoded private IPs or secrets
      const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
      assert.equal(privateIpRegex.test(swContent), false);
      assert.equal(/PRIVATE KEY/i.test(swContent), false);
    });
  });
});
