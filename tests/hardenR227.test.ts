import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  app,
  resetServerStateForTesting,
} = serverModule;

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getFocusableElements } from '../src/hooks/useFocusTrap';

describe('[BFBS-HARDEN-R227] Offline tests: utils, components & sw.js edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/utils/dataSanitizer.ts edge cases and robust sanitization', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('1e3'), 1000);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(Infinity, 0), 0);
    assert.equal(sanitizeNumber(null, 5), 5);
    assert.equal(sanitizeNumber('invalid', 99), 99);

    assert.equal(sanitizeString('  Brussels Cycling  '), 'Brussels Cycling');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'default'), 'default');
    assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');

    const arr = [1, 'test', null, 3];
    assert.deepEqual(sanitizeArray(arr), [1, 'test', null, 3]);
    assert.deepEqual(sanitizeArray('not-an-array'), []);
    assert.deepEqual(sanitizeArray([1, 2, 3], (x): x is number => typeof x === 'number' && x > 1), [2, 3]);
  });

  it('2. src/utils/geoUtils.ts coordinate validation and distance calculations', () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8467, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 5);

    // Invalid coordinates
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.35 }), 0);

    // Brussels bounds
    assert.ok(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }));
    assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils.ts truncation, slugification and capitalization', () => {
    assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(123 as any), '');

    assert.equal(slugify('Vélo Bruxelles — Fast Stats!'), 'velo-bruxelles-fast-stats');
    assert.equal(slugify(null as any), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null as any), '');
  });

  it('4. src/hooks/useFocusTrap & component focus resilience', () => {
    const mockContainer = {
      querySelectorAll: () => [],
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      contains: () => false,
    };
    const focusable = getFocusableElements(mockContainer as any);
    assert.deepEqual(focusable, []);
  });

  it('5. Server API health and static endpoints robustness', async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.ok(json && typeof json === 'object');
  });
});
