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
import { toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
import { ErrorBoundary } from '../src/components/ErrorBoundary';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R223] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer edge cases', () => {
    assert.equal(sanitizeNumber(undefined, 42), 42);
    assert.equal(sanitizeNumber(null, 10), 10);
    assert.equal(sanitizeNumber('abc', 100), 100);
    assert.equal(sanitizeNumber('1,234,567.89'), 1234567.89);
    assert.equal(sanitizeNumber(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);

    assert.equal(sanitizeString(null, 'fallback'), 'fallback');
    assert.equal(sanitizeString(undefined, 'fallback2'), 'fallback2');
    assert.equal(sanitizeString(12345), '12345');
    assert.equal(sanitizeString({}), '');

    const valFn = (x: unknown): x is string => typeof x === 'string' && x.startsWith('bike_');
    assert.deepEqual(sanitizeArray(['bike_1', 123, 'bike_2', null], valFn), ['bike_1', 'bike_2']);
    assert.deepEqual(sanitizeArray('not-an-array', valFn), []);
  });

  it('2. src/utils/geoUtils edge cases', () => {
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(null as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8503, lng: 4.3517 };
    assert.equal(calculateDistanceKm(c1, c2), 0);
    assert.equal(calculateDistanceKm(c1, null as any), 0);

    assert.equal(isWithinBrusselsBounds({ lat: 50.8466, lng: 4.3528 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);

    const dCenter = distanceFromBrusselsCenterKm(c1);
    assert.ok(dCenter >= 0);
  });

  it('3. src/utils/stringUtils edge cases', () => {
    assert.equal(truncateString('hello world', 5), 'he...');
    assert.equal(truncateString('hi', 10), 'hi');
    assert.equal(truncateString(undefined, 5), '');

    assert.equal(slugify('Café & Vélo! 2025'), 'cafe-velo-2025');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
  });

  it('4. src/components/ EcoImpactTicker & ErrorBoundary a11y & validation', () => {
    assert.equal(toSafeCssColor('red'), 'red');
    assert.equal(toSafeCssColor('url(http://evil.com)'), '#10b981');

    const html = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('div', { role: 'region', 'aria-label': 'Test Region' }, 'Safe Content'))
    );
    assert.ok(html.includes('Safe Content'));
    assert.ok(html.includes('aria-label="Test Region"'));
  });

  it('5. public/sw.js offline fallback & edge cases via VM', () => {
    const swCode = fs.readFileSync(SW_PATH, 'utf8');
    const listeners = new Map<string, (event: unknown) => void>();
    const sandbox = {
      self: {
        location: { origin: 'https://fb.netdev.be' },
        addEventListener(type: string, handler: (event: unknown) => void) {
          listeners.set(type, handler);
        },
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
      },
      caches: {
        open: async () => ({
          match: async (req: any) => {
            if (typeof req === 'string' && req.includes('offline')) return new Response('offline');
            return null;
          },
          put: async () => {},
          delete: async () => true,
          keys: async () => [],
        }),
        keys: async () => ['fb-bxl-static-v4', 'fb-bxl-api-v4'],
        delete: async () => true,
      },
      fetch: async () => { throw new Error('offline network error'); },
      Headers,
      Response,
      URL,
      Date,
      Number,
      console: { log: () => {}, error: () => {}, warn: () => {} },
    };
    vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
    assert.ok(listeners.has('fetch'));
    assert.ok(listeners.has('install'));
    assert.ok(listeners.has('activate'));
  });
});
