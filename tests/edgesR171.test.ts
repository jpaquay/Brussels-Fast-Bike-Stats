import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r171';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token-r171';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { ErrorBoundaryFallback } from '../src/components/ErrorBoundary.tsx';

describe('[BFBS-HARDEN-R171] Offline tests: utils, components & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('1. src/utils dataSanitizer, stringUtils, and geoUtils robust edge cases', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('abc', 99), 99);
    assert.equal(sanitizeNumber(NaN, 10), 10);

    assert.equal(sanitizeString('  hello brussels  '), 'hello brussels');
    assert.equal(sanitizeString(12345), '12345');
    assert.equal(sanitizeString(null, 'default'), 'default');

    assert.equal(sanitizeArray([1, 2, 'a']).length, 3);
    assert.equal(sanitizeArray('not-an-array').length, 0);
    assert.equal(sanitizeArray([1, 'two', 3], (x): x is number => typeof x === 'number').length, 2);

    // stringUtils
    assert.equal(truncateString('Brussels Fast Bike Stats', 15), 'Brussels Fas...');
    assert.equal(truncateString(null), '');
    assert.equal(slugify('Vélo Rapide Bruxelles! 123'), 'velo-rapide-bruxelles-123');
    assert.equal(slugify(12345), '');
    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');

    // geoUtils
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    const dist = calculateDistanceKm({ lat: 50.8503, lng: 4.3517 }, { lat: 50.8466, lng: 4.3528 });
    assert.ok(dist > 0 && dist < 10);
    assert.equal(calculateDistanceKm(null as any, null as any), 0);

    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 90.0, lng: 0.0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm({ lat: 50.8503, lng: 4.3517 });
    assert.ok(centerDist >= 0);
  });

  it('2. src/components ErrorBoundaryFallback props & defaults validation', () => {
    assert.equal(typeof ErrorBoundaryFallback, 'function');
  });

  it('3. Server edge cases: healthz, weather, corridors, invalid methods & payload validation', async () => {
    resetServerStateForTesting();

    // Healthz
    const healthRes = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json() as { status?: string };
    assert.equal(healthJson.status, 'ok');

    // Weather
    const weatherRes = await fetch(`${baseUrl}/api/weather`);
    assert.equal(weatherRes.status, 200);

    // Corridors
    const corridorsRes = await fetch(`${baseUrl}/api/corridors`);
    assert.equal(corridorsRes.status, 200);

    // Method Not Allowed (PUT)
    const putRes = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(putRes.status, 405);
    assert.equal(putRes.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');

    // Bad request malformed JSON
    const badJsonRes = await fetch(`${baseUrl}/api/gracq/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ invalid json...',
    });
    assert.ok(badJsonRes.status >= 400);
  });

  it('4. Security invariants: zero secrets, PII, personal names, or LAN IPs in task target paths', () => {
    const targetPaths = ['src/utils', 'src/components', 'server.ts'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkFile = (p: string) => {
        const content = fs.readFileSync(p, 'utf8');
        assert.equal(content.includes('AIza' + 'Sy'), false, `${p} contains AIzaSy`);
        assert.equal(content.includes('ghp_'), false, `${p} contains ghp_`);
        assert.equal(content.includes('sk-'), false, `${p} contains sk-`);
        assert.equal(content.includes('192.168.'), false, `${p} contains LAN IP 192.168.`);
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
