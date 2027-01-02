import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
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

describe('[BFBS-HARDEN-R228] Offline tests: utils, components & sw.js edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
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

  it('1. src/utils/dataSanitizer.ts edge cases', () => {
    assert.equal(sanitizeNumber(150), 150);
    assert.equal(sanitizeNumber('2,500.75'), 2500.75);
    assert.equal(sanitizeNumber(NaN, 42), 42);
    assert.equal(sanitizeNumber(Infinity, 0), 0);
    assert.equal(sanitizeNumber(null, 10), 10);
    assert.equal(sanitizeString('  Brussels Mobility  '), 'Brussels Mobility');
    assert.equal(sanitizeString(12345), '12345');
    assert.equal(sanitizeString(undefined, 'fallback'), 'fallback');
    assert.deepEqual(sanitizeArray([10, 'bike', null, 20]), [10, 'bike', null, 20]);
    assert.deepEqual(sanitizeArray('invalid-non-array'), []);
  });

  it('2. src/utils/geoUtils.ts coordinate & distance hardening', () => {
    assert.equal(toRadians(90), Math.PI / 2);
    assert.equal(toRadians(NaN), 0);

    const st1 = { lat: 50.8503, lng: 4.3517 };
    const st2 = { lat: 50.8467, lng: 4.3528 };
    const dist = calculateDistanceKm(st1, st2);
    assert.ok(dist > 0 && dist < 10);

    assert.equal(calculateDistanceKm(null as any, st2), 0);
    assert.equal(calculateDistanceKm(st1, { lat: NaN, lng: 4.35 }), 0);

    assert.ok(isWithinBrusselsBounds(st1));
    assert.equal(isWithinBrusselsBounds({ lat: 55.0, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(st1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils.ts formatting & slugification', () => {
    assert.equal(truncateString('Brussels Capital Region Bicycle Counters', 15), 'Brussels Cap...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null as any), '');

    assert.equal(slugify('Grand-Place Brussels Bicycle Flow!'), 'grand-place-brussels-bicycle-flow');
    assert.equal(slugify(undefined as any), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
  });

  it('4. src/hooks/useFocusTrap focusable element traversal', () => {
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

  it('5. public/sw.js service worker edge cases & cache fallback structure', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
    const swContent = fs.readFileSync(swPath, 'utf8');

    assert.ok(swContent.includes('STATIC_CACHE'), 'SW must define static cache name');
    assert.ok(swContent.includes('API_CACHE'), 'SW must define API cache name');
    assert.ok(swContent.includes('NEVER_CACHE_PATTERNS'), 'SW must define bypass/never cache patterns');
    assert.ok(swContent.includes('shouldEvictStatus') || swContent.includes('CACHE_ALLOWLIST'), 'SW must enforce cache validation');
  });

  it('6. Server API health and static endpoints offline verification', async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.status, 'ok');
  });
});
