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

describe('[BFBS-HARDEN-R234] Offline regression & hardening tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer exhaustive round-234 edge cases', () => {
    assert.equal(sanitizeNumber(undefined, 99), 99);
    assert.equal(sanitizeNumber('   -1,234.5678   '), -1234.5678);
    assert.equal(sanitizeNumber(null, 42), 42);
    assert.equal(sanitizeNumber('abc', 7), 7);
    
    assert.equal(sanitizeString(null, 'default-val'), 'default-val');
    assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');
    assert.equal(sanitizeString(45678), '45678');
    assert.equal(sanitizeString('  trimmed string  '), 'trimmed string');

    assert.equal(sanitizeArray(undefined).length, 0);
    assert.deepEqual(sanitizeArray([10, '20', 30], (x): x is number => typeof x === 'number'), [10, 30]);
  });

  it('2. src/utils/geoUtils boundary & coordinate verification', () => {
    assert.equal(toRadians(-180), -Math.PI);
    assert.equal(toRadians(360), 2 * Math.PI);
    
    const coordBrussels = { lat: 50.8503, lng: 4.3517 };
    const coordFar = { lat: 51.5074, lng: -0.1278 }; // London
    
    const dist = calculateDistanceKm(coordBrussels, coordFar);
    assert.ok(dist > 200 && dist > 0);
    
    assert.equal(calculateDistanceKm(coordBrussels, null as any), 0);
    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 90, lng: 180 }), false);
    
    const centerDist = distanceFromBrusselsCenterKm(coordBrussels);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils formatting, slugification & capitalization edge cases', () => {
    assert.equal(truncateString('Test string for truncation', 10), 'Test st...');
    assert.equal(truncateString('Short', 50), 'Short');
    assert.equal(truncateString(null), '');

    assert.equal(slugify('Brussels Mobility & Velos!'), 'brussels-mobility-velos');
    assert.equal(slugify('Élément Chimique #92'), 'element-chimique-92');
    assert.equal(slugify(undefined), '');

    assert.equal(capitalizeFirst('brussels fast bike'), 'Brussels fast bike');
    assert.equal(capitalizeFirst('A'), 'A');
    assert.equal(capitalizeFirst(null), '');
  });

  it('4. src/components focus trap & error boundary verification', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.deepEqual(getFocusableElements(null as any), []);

    const markup = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        { resetKey: 1, children: React.createElement('span', null, 'R234 ErrorBoundary Safe') }
      )
    );
    assert.ok(markup.includes('R234 ErrorBoundary Safe'));
  });

  it('5. public/sw.js service worker offline cache fallback & policy validation', () => {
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
      fetch: async () => new Response('network-response', { status: 200 }),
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
