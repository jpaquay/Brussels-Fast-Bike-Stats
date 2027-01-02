import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r240';

describe('[BFBS-HARDEN-R240] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. src/utils/ hardening & edge cases', () => {
    it('sanitizeNumber handles valid numbers, formatted strings, and fallbacks', () => {
      assert.equal(sanitizeNumber(42), 42);
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber('invalid', 10), 10);
      assert.equal(sanitizeNumber(NaN, 5), 5);
      assert.equal(sanitizeNumber(null), 0);
    });

    it('sanitizeString handles strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  Brussels Bike  '), 'Brussels Bike');
      assert.equal(sanitizeString(100), '100');
      assert.equal(sanitizeString(null, 'default'), 'default');
      assert.equal(sanitizeString(undefined), '');
    });

    it('sanitizeArray filters non-arrays and validates items', () => {
      assert.deepEqual(sanitizeArray('not-array'), []);
      assert.deepEqual(sanitizeArray([1, 'a', 3], (x): x is number => typeof x === 'number'), [1, 3]);
    });

    it('geoUtils calculates distances, bounds, and radians correctly', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const coord1 = { lat: 50.8467, lng: 4.3517 };
      const coord2 = { lat: 50.8500, lng: 4.3550 };
      const dist = calculateDistanceKm(coord1, coord2);
      assert.ok(dist > 0 && dist < 1);
      assert.equal(calculateDistanceKm(null as any, coord2), 0);

      assert.equal(isWithinBrusselsBounds({ lat: 50.8467, lng: 4.3517 }), true);
      assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 2.0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const distCenter = distanceFromBrusselsCenterKm(coord1);
      assert.equal(typeof distCenter, 'number');
      assert.ok(distCenter >= 0);
    });

    it('stringUtils truncates, slugifies, and capitalizes correctly', () => {
      assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
      assert.equal(truncateString('Short', 20), 'Short');
      assert.equal(truncateString(123 as any), '');

      assert.equal(slugify('Vélo à Bruxelles !'), 'velo-a-bruxelles');
      assert.equal(slugify(null), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null as any), '');
    });
  });

  describe('2. src/components/ & layout metadata edge cases', () => {
    it('verifies component files exist and are non-empty', () => {
      const componentsDir = path.join(process.cwd(), 'src', 'components');
      const files = [
        'AnalyticsTab.tsx',
        'CounterDetails.tsx',
        'DocsTab.tsx',
        'EcoImpactTicker.tsx',
        'ErrorBoundary.tsx',
        'GracqChatDrawer.tsx',
        'HelpTab.tsx',
        'MapTab.tsx',
        'RideabilityCard.tsx',
        'ShareSnapshotModal.tsx',
        'StationDuelModal.tsx'
      ];
      for (const file of files) {
        const filePath = path.join(componentsDir, file);
        assert.ok(fs.existsSync(filePath), `Component ${file} must exist`);
        const stats = fs.statSync(filePath);
        assert.ok(stats.size > 100, `Component ${file} must not be empty`);
      }
    });
  });

  describe('3. public/sw.js service worker edge cases & VM validation', () => {
    it('public/sw.js exists, parses valid JS, and defines cache fallback & bypass rules', () => {
      const swPath = path.join(process.cwd(), 'public', 'sw.js');
      assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
      const swCode = fs.readFileSync(swPath, 'utf8');

      assert.doesNotThrow(() => {
        new vm.Script(swCode, { filename: 'public/sw.js' });
      }, 'public/sw.js must parse as valid JavaScript');

      assert.match(swCode, /STATIC_CACHE/, 'sw.js must define STATIC_CACHE');
      assert.match(swCode, /API_CACHE/, 'sw.js must define API_CACHE');
      assert.match(swCode, /shouldEvictStatus/, 'sw.js must define shouldEvictStatus');
      assert.match(swCode, /resolveDotSegments/, 'sw.js must define resolveDotSegments');

      const listeners = new Map<string, Function>();
      const sandbox: any = {
        console,
        self: {
          addEventListener(type: string, handler: Function) {
            listeners.set(type, handler);
          },
          skipWaiting: () => Promise.resolve(),
          clients: { claim: () => Promise.resolve() }
        },
        caches: {
          open: async () => ({
            match: async () => null,
            put: async () => {},
            delete: async () => {}
          }),
          keys: async () => []
        },
        fetch: async () => new Response('ok'),
        Response,
        Request,
        URL,
      };

      vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
      assert.ok(listeners.has('install'), 'sw.js must register install event listener');
      assert.ok(listeners.has('fetch'), 'sw.js must register fetch event listener');
    });
  });

  describe('4. server.ts dynamic import edge case', () => {
    it('server.ts initializes correctly when SKIP_STANDALONE_START is set', async () => {
      process.env.SKIP_STANDALONE_START = '1';
      const serverModule = await import('../server.ts');
      assert.ok(serverModule.app);
      assert.equal(typeof serverModule.isUpstreamTimeoutError, 'function');
      assert.equal(typeof serverModule.cancelResponseBodySafe, 'function');
    });
  });
});
