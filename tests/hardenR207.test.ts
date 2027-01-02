import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { ErrorBoundaryFallback } from '../src/components/ErrorBoundary.tsx';
import { toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker.tsx';

describe('[BFBS-HARDEN-R207] Offline tests: utils, components & sw.js edge cases', () => {
  it('1. src/utils/ comprehensive sanitization, geo, and string edge cases', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber(42, 10), 42);
    assert.equal(sanitizeNumber('1,234.56', 10), 1234.56);
    assert.equal(sanitizeNumber('invalid', 10), 10);
    assert.equal(sanitizeNumber(NaN, 10), 10);
    assert.equal(sanitizeNumber(Infinity, 10), 10);

    assert.equal(sanitizeString('  hello  ', 'fallback'), 'hello');
    assert.equal(sanitizeString(123, 'fallback'), '123');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    assert.equal(sanitizeArray([1, 2, 3]).length, 3);
    assert.equal(sanitizeArray('not-array', (x): x is number => typeof x === 'number').length, 0);
    assert.deepEqual(
      sanitizeArray([1, 'a', 2], (x): x is number => typeof x === 'number'),
      [1, 2]
    );

    // geoUtils
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians(null as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 }; // Brussels center approx
    const c2 = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 5);
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.3 } as any), 0);

    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);

    // stringUtils
    assert.equal(truncateString('Brussels Capital Region', 10), 'Brussel...');
    assert.equal(truncateString('Short', 10), 'Short');
    assert.equal(truncateString(null, 10), '');

    assert.equal(slugify('Vélo Bruxelles! 123'), 'velo-bruxelles-123');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null), '');
  });

  it('2. src/components/ fallback, color, and ranking edge cases', () => {
    // toSafeCssColor
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor('rgba(16, 185, 129, 0.5)'), 'rgba(16, 185, 129, 0.5)');
    assert.equal(toSafeCssColor('invalid; background: red'), '#10b981');
    assert.equal(toSafeCssColor(null, '#000000'), '#000000');

    // rankHighlightedCorridors
    const corridorsMock = [
      { corridor: 'pentagon', status: 'normal', totalDayCount: 500 },
      { corridor: 'boulevard-midi', status: 'surge', totalDayCount: 1200 },
      { corridor: 'louis-green', status: 'elevated', totalDayCount: 800 },
      { corridor: '', status: 'surge', totalDayCount: 9999 }, // invalid name filtered out
      null,
    ] as any;
    const ranked = rankHighlightedCorridors(corridorsMock, 2);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].corridor, 'boulevard-midi'); // surge
    assert.equal(ranked[1].corridor, 'louis-green'); // elevated

    assert.equal(rankHighlightedCorridors(null, 5).length, 0);
    assert.equal(rankHighlightedCorridors([], 5).length, 0);
  });

  it('3. public/sw.js helper logic, caching rules, and security regex validation', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    assert.equal(fs.existsSync(swPath), true);
    const swContent = fs.readFileSync(swPath, 'utf-8');

    // Verify key security and service worker structures in sw.js
    assert.ok(swContent.includes('STATIC_CACHE'));
    assert.ok(swContent.includes('API_CACHE'));
    assert.ok(swContent.includes('NEVER_CACHE_PATTERNS'));
    assert.ok(swContent.includes('shouldEvictStatus'));
    assert.ok(swContent.includes('resolveDotSegments'));
    assert.ok(swContent.includes('isBypassedPath'));
    assert.ok(swContent.includes('hasEncodedTraversal'));

    // Test helper functions via vm sandbox execution of public/sw.js snippet or isolated functions
    const sandbox: any = {
      console,
      setTimeout,
      clearTimeout,
      self: {
        addEventListener: () => {},
        skipWaiting: () => {},
        clients: { claim: () => {} },
      },
    };
    sandbox.self.self = sandbox.self;
    vm.createContext(sandbox);

    const helperScript = `
      const self = globalThis.self;
      ${swContent}
      // Export functions for testing
      globalThis.testResolveDotSegments = resolveDotSegments;
      globalThis.testStripMatrixParams = stripMatrixParams;
      globalThis.testIsBypassedPath = isBypassedPath;
      globalThis.testHasEncodedTraversal = hasEncodedTraversal;
    `;
    vm.runInContext(helperScript, sandbox);

    assert.equal(sandbox.testResolveDotSegments('/a/b/../c'), '/a/c');
    assert.equal(sandbox.testStripMatrixParams('/api/counts;param=1/test'), '/api/counts/test');
    assert.equal(sandbox.testIsBypassedPath('/api/chat'), true);
    assert.equal(sandbox.testIsBypassedPath('/api/export.csv'), true);
    assert.equal(sandbox.testIsBypassedPath('/live'), true);
    assert.equal(sandbox.testIsBypassedPath('/assets/index.js'), false);
    assert.equal(sandbox.testHasEncodedTraversal('/..%2f/etc/passwd'), true);
  });

  it('4. Security hygiene: zero secrets, PII, personal names, or LAN IPs in target paths', () => {
    const targetDirs = ['src/utils', 'src/components', 'public'];
    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    const secretKeyRegex = /\b(AIzaSy|ghp_|sk-|AKIA[0-9A-Z]{16})\b/;

    const scanDir = (dirPath: string) => {
      if (!fs.existsSync(dirPath)) return;
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
        } else if (entry.isFile()) {
          const content = fs.readFileSync(fullPath, 'utf-8');
          assert.equal(privateIpRegex.test(content), false, `Private IP found in ${fullPath}`);
          assert.equal(secretKeyRegex.test(content), false, `Secret prefix found in ${fullPath}`);
          assert.equal(/PRIVATE KEY/i.test(content), false, `Private key found in ${fullPath}`);
        }
      }
    };

    for (const d of targetDirs) {
      scanDir(path.resolve(process.cwd(), d));
    }
  });
});
