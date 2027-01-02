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
import { toSafeCssColor } from '../src/components/EcoImpactTicker';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { getFocusableElements } from '../src/hooks/useFocusTrap';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

describe('[BFBS-HARDEN-R225] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ dataSanitizer, geoUtils & stringUtils edge cases (Round 225)', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber('12,345.67'), 12345.67);
    assert.equal(sanitizeNumber(undefined, 99), 99);
    assert.equal(sanitizeNumber(NaN, 50), 50);
    assert.equal(sanitizeString(undefined, 'default-str'), 'default-str');
    assert.equal(sanitizeString(null, 'default-str'), 'default-str');
    assert.equal(sanitizeString(9876), '9876');

    const validator = (item: unknown): item is string => typeof item === 'string' && item.includes('bxl');
    assert.deepEqual(sanitizeArray(['bxl_1', 456, 'antwerp_2', 'bxl_2'], validator), ['bxl_1', 'bxl_2']);
    assert.deepEqual(sanitizeArray(null, validator), []);

    // geoUtils
    assert.equal(toRadians(90), Math.PI / 2);
    assert.equal(toRadians(NaN), 0);
    const coordBrussels = { lat: 50.8503, lng: 4.3517 };
    const coordFar = { lat: 51.2194, lng: 4.4025 }; // Antwerp
    assert.ok(calculateDistanceKm(coordBrussels, coordFar) > 30);
    assert.equal(calculateDistanceKm(null as any, coordBrussels), 0);
    assert.equal(isWithinBrusselsBounds({ lat: 50.845, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 90, lng: 180 }), false);
    assert.ok(distanceFromBrusselsCenterKm(coordBrussels) >= 0);

    // stringUtils
    assert.equal(truncateString('Brussels Mobility Counter System', 10), 'Brussel...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null, 10), '');
    assert.equal(slugify('Vélo Station #109 (Bruxelles-Capitale)'), 'velo-station-109-bruxelles-capitale');
    assert.equal(slugify(undefined), '');
    assert.equal(capitalizeFirst('mobility'), 'Mobility');
    assert.equal(capitalizeFirst(''), '');
  });

  it('2. src/components/ & src/hooks/ focus trap, EcoImpactTicker & ErrorBoundary a11y & validation', () => {
    // Focus trap helper getFocusableElements robustness
    const throwingElement = {
      querySelectorAll: () => {
        throw new Error('DOM querySelectorAll failure');
      },
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      contains: () => false,
    };
    assert.deepEqual(getFocusableElements(throwingElement as any), []);

    // EcoImpactTicker color safety
    assert.equal(toSafeCssColor('#3b82f6'), '#3b82f6');
    assert.equal(toSafeCssColor('javascript:alert(1)'), '#10b981');

    // ErrorBoundary rendering with a11y landmark and aria-label
    const markup = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement('section', { role: 'region', 'aria-label': 'Analytics Live Section' }, 'Active Analytics View')
      )
    );
    assert.ok(markup.includes('Active Analytics View'));
    assert.ok(markup.includes('aria-label="Analytics Live Section"'));
  });

  it('3. public/sw.js offline fallback routing and security bypass inspection', () => {
    assert.equal(fs.existsSync(SW_PATH), true, 'public/sw.js must exist');
    const swCode = fs.readFileSync(SW_PATH, 'utf-8');

    assert.ok(swCode.includes('STATIC_CACHE'));
    assert.ok(swCode.includes('API_CACHE'));
    assert.ok(swCode.includes('NEVER_CACHE_PATTERNS'));
    assert.ok(swCode.includes('shouldEvictStatus'));
    assert.ok(swCode.includes('isBypassedPath'));
    assert.ok(swCode.includes('hasEncodedTraversal'));
    assert.ok(swCode.includes('networkFirstApi'));
    assert.ok(swCode.includes('networkFirstNavigate'));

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
            if (typeof req === 'string' && req.includes('offline-shell')) {
              return new Response('<html>offline shell</html>', { headers: { 'Content-Type': 'text/html' } });
            }
            return null;
          },
          put: async () => {},
          delete: async () => true,
          keys: async () => [],
        }),
        keys: async () => ['fb-bxl-static-v4', 'fb-bxl-api-v4'],
        delete: async () => true,
      },
      fetch: async () => { throw new Error('network offline'); },
      Headers,
      Response,
      URL,
      Date,
      Number,
      console: { log: () => {}, error: () => {}, warn: () => {} },
    };

    vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
    assert.equal(listeners.has('fetch'), true);
    assert.equal(listeners.has('install'), true);
    assert.equal(listeners.has('activate'), true);
  });
});
