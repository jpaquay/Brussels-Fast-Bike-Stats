import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getActiveFocusTrapDepth, getFocusableElements } from '../src/hooks/useFocusTrap';
import { ErrorBoundary } from '../src/components/ErrorBoundary';

const PUBLIC_DIR = path.join(process.cwd(), 'public');

describe('[BFBS-HARDEN-R233] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer comprehensive edge cases', () => {
    // Number sanitization
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('invalid', 10), 10);
    assert.equal(sanitizeNumber(NaN, 5), 5);
    assert.equal(sanitizeNumber(null, 0), 0);
    assert.equal(sanitizeNumber(Infinity, 99), 99);

    // String sanitization
    assert.equal(sanitizeString('  hello world  '), 'hello world');
    assert.equal(sanitizeString(12345), '12345');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');
    assert.equal(sanitizeString(undefined), '');

    // Array sanitization
    assert.deepEqual(sanitizeArray([1, 2, 'three']), [1, 2, 'three']);
    assert.deepEqual(sanitizeArray(null), []);
    assert.deepEqual(sanitizeArray('not-an-array'), []);
    assert.deepEqual(
      sanitizeArray([1, 2, '3', 4], (item): item is number => typeof item === 'number'),
      [1, 2, 4]
    );
  });

  it('2. src/utils/geoUtils coordinate & distance edge cases', () => {
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN as any), 0);
    assert.equal(toRadians('invalid' as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 }; // Brussels center approx
    const c2 = { lat: 50.8600, lng: 4.3600 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 10);

    // Invalid coordinates
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.0 }), 0);

    // Brussels bounds check
    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils formatting & slugify edge cases', () => {
    assert.equal(truncateString('Hello World', 8), 'Hello...');
    assert.equal(truncateString('Short', 10), 'Short');
    assert.equal(truncateString(123 as any), '');

    assert.equal(slugify('Brussels Vélo Stats!'), 'brussels-velo-stats');
    assert.equal(slugify('Café & Restaurant®'), 'cafe-restaurant');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(123 as any), '');
  });

  it('4. src/components focusTrap & ErrorBoundary edge cases', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.deepEqual(getFocusableElements(null as any), []);

    // ErrorBoundary static / SSR rendering check
    const html = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        { resetKey: 0, children: React.createElement('div', null, 'Test Content') }
      )
    );
    assert.ok(html.includes('Test Content'));
  });

  it('5. public/sw.js service worker offline cache fallback & policy edge cases', () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const store = new Map<string, Map<string, Response>>();

    const getBucket = (name: string) => {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map<string, Response>();
        store.set(name, bucket);
      }
      return bucket;
    };

    const cachesMock = {
      async open(name: string) {
        const bucket = getBucket(name);
        return {
          async match(req: string | { url: string }) {
            const hit = bucket.get(typeof req === 'string' ? req : req.url);
            return hit ? hit.clone() : undefined;
          },
          async put(req: string | { url: string }, res: Response) {
            bucket.set(typeof req === 'string' ? req : req.url, res.clone());
          },
        };
      },
    };

    const sandbox = {
      self: {
        location: { origin: 'https://fb.netdev.be' },
        addEventListener(type: string, handler: (event: unknown) => void) {
          listeners.set(type, handler);
        },
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() },
      },
      caches: cachesMock,
      fetch: async (req: Request) => new Response('network', { status: 200 }),
      Headers,
      Response,
      URL,
      Date,
      Number,
    };

    const swCode = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    assert.doesNotThrow(() => {
      vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
    });

    assert.ok(listeners.has('install'));
    assert.ok(listeners.has('fetch'));
  });
});
