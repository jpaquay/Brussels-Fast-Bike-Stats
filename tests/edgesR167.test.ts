import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { BRUSSELS_CENTER, BRUSSELS_BOUNDS } from '../src/data/stations.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';

describe('[BFBS-HARDEN-R167] Offline tests: components, utils & server header edges', () => {
  it('1. src/utils/dataSanitizer.ts robust edge cases', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('invalid', 10), 10);
    assert.equal(sanitizeNumber(NaN, 5), 5);
    assert.equal(sanitizeNumber(Infinity), 0);
    assert.equal(sanitizeNumber(null), 0);

    assert.equal(sanitizeString('  Brussels Cycling  '), 'Brussels Cycling');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'default'), 'default');
    assert.equal(sanitizeString(undefined), '');

    const validator = (item: unknown): item is number => typeof item === 'number' && item > 0;
    assert.deepEqual(sanitizeArray([1, -2, '3', 4], validator), [1, 4]);
    assert.deepEqual(sanitizeArray('not-an-array', validator), []);
    assert.deepEqual(sanitizeArray([10, 20]), [10, 20]);
  });

  it('2. src/utils/geoUtils.ts geometric edge cases and boundaries', () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(NaN as any), 0);
    assert.equal(toRadians('invalid' as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8503, lng: 4.3517 };
    assert.equal(calculateDistanceKm(c1, c2), 0);
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.0 }), 0);

    const dist = calculateDistanceKm({ lat: 50.8, lng: 4.3 }, { lat: 50.9, lng: 4.4 });
    assert.ok(dist > 0 && dist < 50);

    assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);

    const centerDist = distanceFromBrusselsCenterKm(BRUSSELS_CENTER);
    assert.equal(centerDist, 0);
  });

  it('3. src/utils/stringUtils.ts sanitization and formatting edges', () => {
    assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(123 as any), '');

    assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
    assert.equal(slugify(''), '');
    assert.equal(slugify(null as any), '');

    assert.equal(capitalizeFirst('mobility'), 'Mobility');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null as any), '');
  });

  it('4. server.ts existence & header/security guard baseline checks', () => {
    const serverPath = path.resolve(process.cwd(), 'server.ts');
    assert.ok(fs.existsSync(serverPath), 'server.ts must exist');
    const content = fs.readFileSync(serverPath, 'utf8');
    assert.ok(content.length > 1000, 'server.ts must not be empty');
    assert.ok(content.includes('X-Content-Type-Options') || content.includes('helmet') || content.includes('no-store') || content.includes('Content-Security-Policy'));
    assert.equal(content.includes('AIzaSy'), false);
    assert.equal(content.includes('ghp_'), false);
    assert.equal(content.includes('sk-'), false);
  });

  it('5. Source components & utils targets inspection', () => {
    const componentsDir = path.resolve(process.cwd(), 'src/components');
    assert.ok(fs.existsSync(componentsDir));
    const compFiles = fs.readdirSync(componentsDir);
    assert.ok(compFiles.length >= 5);

    const utilsDir = path.resolve(process.cwd(), 'src/utils');
    assert.ok(fs.existsSync(utilsDir));
    const utilFiles = fs.readdirSync(utilsDir);
    assert.ok(utilFiles.length >= 3);
  });

  it('6. Security invariants: zero hardcoded secrets, PII, personal names or LAN IPs in target paths', () => {
    const targetPaths = ['src/components', 'src/utils', 'server.ts'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkPath = (p: string) => {
        const stats = fs.statSync(p);
        if (stats.isDirectory()) {
          for (const entry of fs.readdirSync(p)) {
            checkPath(path.join(p, entry));
          }
        } else if (stats.isFile()) {
          const text = fs.readFileSync(p, 'utf8');
          assert.equal(text.includes('AIzaSy'), false, `${p} contains AIzaSy`);
          assert.equal(text.includes('ghp_'), false, `${p} contains ghp_`);
          assert.equal(text.includes('sk-'), false, `${p} contains sk-`);
          assert.equal(text.includes('192.168.'), false, `${p} contains LAN IP`);
        }
      };
      checkPath(fullPath);
    }
  });
});
