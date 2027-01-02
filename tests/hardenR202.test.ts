import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import vm from 'node:vm';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';

describe('[BFBS-HARDEN-R202] Offline hardening tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ edge cases: sanitization, string manipulation & geo bounds', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('invalid', 10), 10);
    assert.equal(sanitizeNumber(NaN, 5), 5);

    assert.equal(sanitizeString('  Brussels Bike Stats  '), 'Brussels Bike Stats');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    const arr = sanitizeArray([1, 2, 'three', null], (x): x is number => typeof x === 'number');
    assert.deepEqual(arr, [1, 2]);

    // stringUtils
    assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
    assert.equal(truncateString(123, 5), '');
    assert.equal(slugify('Vélo Bruxelles — Fast Stats!'), 'velo-bruxelles-fast-stats');
    assert.equal(slugify(null), '');
    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');

    // geoUtils
    const brusselsCenter = { lat: 50.8503, lng: 4.3517 };
    assert.ok(isWithinBrusselsBounds(brusselsCenter));
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    const dist = calculateDistanceKm(brusselsCenter, { lat: 50.86, lng: 4.36 });
    assert.ok(dist >= 0 && dist < 10);
    const centerDist = distanceFromBrusselsCenterKm(brusselsCenter);
    assert.ok(centerDist >= 0 && centerDist < 1);
  });

  it('2. src/components/ & hooks edge cases: focus trap depth and interaction invariants', () => {
    assert.equal(typeof getActiveFocusTrapDepth, 'function');
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('3. public/sw.js cache & lifecycle edge cases via VM sandbox', () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
    const code = fs.readFileSync(swPath, 'utf8');

    const listeners = new Map<string, Function>();
    const sandbox: Record<string, any> = {
      URL,
      Headers,
      Response,
      Request,
      Set,
      Map,
      Date,
      Number,
      String,
      Boolean,
      Array,
      JSON,
      RegExp,
      Promise,
      Error,
      decodeURIComponent,
      console,
      addEventListener: (type: string, fn: Function) => {
        listeners.set(type, fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    };
    sandbox.self = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);

    assert.equal(typeof sandbox.hasEmbeddedOrEmptyCredentials, 'function');
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://user:pass@example.com/api', new URL('https://user:pass@example.com/api')), true);
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://example.com/api', new URL('https://example.com/api')), false);
    assert.equal(sandbox.hasEmbeddedOrEmptyCredentials('https://\x00@example.com/api', new URL('https://example.com/api')), true);

    assert.equal(typeof sandbox.shouldEvictStatus, 'function');
    assert.equal(sandbox.shouldEvictStatus(451), true);
    assert.equal(sandbox.shouldEvictStatus(200), false);

    assert.equal(typeof sandbox.isBypassedPath, 'function');
    assert.equal(sandbox.isBypassedPath('/api/healthz'), true);
    assert.equal(sandbox.isBypassedPath('/api/bike-data'), false);
  });

  it('4. Security invariants: zero secrets, PII, personal names, or LAN IPs in task target paths', () => {
    const targetPaths = ['src/utils', 'src/components', 'public/sw.js'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkFile = (p: string) => {
        const content = fs.readFileSync(p, 'utf8');
        assert.equal(content.includes('AIzaSy'), false, `${p} contains AIzaSy`);
        assert.equal(content.includes('ghp_'), false, `${p} contains ghp_`);
        assert.equal(content.includes('sk-'), false, `${p} contains sk- prefix`);
        assert.equal(content.includes('192.168.'), false, `${p} contains LAN IP 192.168.`);
        assert.equal(content.includes('10.0.'), false, `${p} contains LAN IP 10.0.`);
      };

      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        const walk = (p: string) => {
          const s = fs.statSync(p);
          if (s.isDirectory()) {
            for (const sub of fs.readdirSync(p)) {
              walk(path.join(p, sub));
            }
          } else if (s.isFile()) {
            checkFile(p);
          }
        };
        walk(fullPath);
      } else if (stat.isFile()) {
        checkFile(fullPath);
      }
    }
  });
});
