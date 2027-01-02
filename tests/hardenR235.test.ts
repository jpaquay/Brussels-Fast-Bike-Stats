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

describe('[BFBS-HARDEN-R235] Offline regression & hardening tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/dataSanitizer round-235 edge cases', () => {
    assert.equal(sanitizeNumber(undefined, 100), 100);
    assert.equal(sanitizeNumber('   2,543.789   '), 2543.789);
    assert.equal(sanitizeNumber(null, -15), -15);
    assert.equal(sanitizeNumber('not-a-number', 99), 99);
    
    assert.equal(sanitizeString(null, 'default-fallback'), 'default-fallback');
    assert.equal(sanitizeString(undefined, 'undef-fallback'), 'undef-fallback');
    assert.equal(sanitizeString(98765), '98765');
    assert.equal(sanitizeString('   spaced out string   '), 'spaced out string');

    assert.equal(sanitizeArray(undefined).length, 0);
    assert.deepEqual(sanitizeArray([1, 'two', 3, 4], (x): x is number => typeof x === 'number'), [1, 3, 4]);
  });

  it('2. src/utils/geoUtils boundary & coordinate verification', () => {
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    
    const coordBrussels = { lat: 50.8503, lng: 4.3517 };
    const coordInvalid = { lat: NaN, lng: 4.3517 };
    
    assert.equal(calculateDistanceKm(coordBrussels, coordInvalid), 0);
    assert.equal(calculateDistanceKm(null as any, coordBrussels), 0);
    
    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);
    
    const centerDist = distanceFromBrusselsCenterKm(coordBrussels);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils formatting, slugification & capitalization', () => {
    assert.equal(truncateString('Brussels Capital Mobility', 12), 'Brussels ...');
    assert.equal(truncateString('Short string', 30), 'Short string');
    assert.equal(truncateString(null), '');

    assert.equal(slugify('Brussels Velos & Mobility!'), 'brussels-velos-mobility');
    assert.equal(slugify('Vélo Électrique #42'), 'velo-electrique-42');
    assert.equal(slugify(undefined), '');

    assert.equal(capitalizeFirst('brussels fast bike stats'), 'Brussels fast bike stats');
    assert.equal(capitalizeFirst('B'), 'B');
    assert.equal(capitalizeFirst(''), '');
  });

  it('4. src/components focus trap & error boundary verification', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.deepEqual(getFocusableElements(null as any), []);

    const markup = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        { resetKey: 235, children: React.createElement('div', null, 'R235 ErrorBoundary Healthy') }
      )
    );
    assert.ok(markup.includes('R235 ErrorBoundary Healthy'));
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
      fetch: async () => new Response('network-ok', { status: 200 }),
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
