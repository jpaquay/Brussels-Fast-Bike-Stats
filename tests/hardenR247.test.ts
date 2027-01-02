import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r247';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { getSafeShareUrl } from '../src/components/ShareSnapshotModal';
import { toSafeCssColor, rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
import { sanitizeNonNegativeCount, isValidIsoCalendarDate } from '../src/components/CounterDetails';
import { toSafeDocsHref } from '../src/components/DocsTab';
import { isSafeMarkdownHref } from '../src/components/GracqChatDrawer';
import { computeSparklineMetrics, sanitizeImpactPct } from '../src/components/RideabilityCard';
import { pickDefaultRivalStation, parseCompareQueryParam, compareValues } from '../src/components/StationDuelModal';

describe('[BFBS-HARDEN-R247] Offline tests: utils, components & sw.js edge cases', () => {
  describe('1. src/utils/ sanitization, geo calculations & string utilities', () => {
    it('sanitizeNumber handles valid numbers, formatted strings, NaN, and fallbacks', () => {
      assert.equal(sanitizeNumber(100), 100);
      assert.equal(sanitizeNumber('2,500.75'), 2500.75);
      assert.equal(sanitizeNumber('invalid', 42), 42);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber(null, 5), 5);
    });

    it('sanitizeString handles strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  brussels  '), 'brussels');
      assert.equal(sanitizeString(456), '456');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
      assert.equal(sanitizeString(undefined), '');
    });

    it('sanitizeArray filters non-arrays and applies validators', () => {
      assert.deepEqual(sanitizeArray('not-array'), []);
      const arr = [1, 'two', 3, null, 5];
      const isNum = (x: unknown): x is number => typeof x === 'number';
      assert.deepEqual(sanitizeArray(arr, isNum), [1, 3, 5]);
    });

    it('geoUtils handles haversine distance, bounds checks, and radians', () => {
      assert.equal(toRadians(90), Math.PI / 2);
      assert.equal(toRadians(NaN), 0);

      const c1 = { lat: 50.8467, lng: 4.3525 };
      const c2 = { lat: 50.8503, lng: 4.3517 };
      const dist = calculateDistanceKm(c1, c2);
      assert.ok(dist > 0 && dist < 5);
      assert.equal(calculateDistanceKm(null as any, c2), 0);

      assert.equal(isWithinBrusselsBounds(c1), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const centerDist = distanceFromBrusselsCenterKm(c1);
      assert.ok(typeof centerDist === 'number' && centerDist >= 0);
    });

    it('stringUtils handles truncation, slugification, and capitalization', () => {
      assert.equal(truncateString('Brussels Mobility Counter', 10), 'Brussel...');
      assert.equal(truncateString(null as any), '');
      assert.equal(slugify('Vélo & Piéton 100%!'), 'velo-pieton-100');
      assert.equal(slugify(null as any), '');
      assert.equal(capitalizeFirst('mobility'), 'Mobility');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null as any), '');
    });
  });

  describe('2. src/components/ helper validation, safety & UI logic', () => {
    it('ShareSnapshotModal getSafeShareUrl validates URLs and drops credentials', () => {
      assert.equal(getSafeShareUrl('https://fb.netdev.be/stats'), 'https://fb.netdev.be/stats');
      assert.equal(getSafeShareUrl('https://user:pass@fb.netdev.be/'), 'https://fb.netdev.be');
      assert.equal(getSafeShareUrl('javascript:alert(1)'), 'https://fb.netdev.be');
    });

    it('EcoImpactTicker color and ranking helpers', () => {
      assert.equal(toSafeCssColor('#3b82f6'), '#3b82f6');
      assert.equal(toSafeCssColor('invalid-color; rm -rf /', '#111'), '#111');
      assert.equal(toSafeCssColor(null), '#10b981');

      const corridors = [
        { corridor: 'North', status: 'normal', totalDayCount: 150 },
        { corridor: 'Center', status: 'surge', totalDayCount: 800 },
      ] as any[];
      const ranked = rankHighlightedCorridors(corridors, 1);
      assert.equal(ranked.length, 1);
      assert.equal(ranked[0].corridor, 'Center');
    });

    it('CounterDetails and DocsTab helpers', () => {
      assert.equal(sanitizeNonNegativeCount(50), 50);
      assert.equal(sanitizeNonNegativeCount(-10, 5), 5);
      assert.equal(sanitizeNonNegativeCount('abc', 12), 12);

      assert.equal(isValidIsoCalendarDate('2025-06-15'), true);
      assert.equal(isValidIsoCalendarDate('2025-13-45'), false);
      assert.equal(isValidIsoCalendarDate(null), false);

      assert.equal(toSafeDocsHref('/api/healthz'), '/api/healthz');
      assert.equal(toSafeDocsHref('javascript:void(0)'), '#');
    });

    it('GracqChatDrawer, RideabilityCard and StationDuelModal helpers', () => {
      assert.equal(isSafeMarkdownHref('https://fb.netdev.be'), true);
      assert.equal(isSafeMarkdownHref('javascript:bad'), false);

      assert.equal(sanitizeImpactPct('+15%'), '+15%');
      assert.equal(sanitizeImpactPct(null), '—');

      const spark = computeSparklineMetrics([
        { time: '12:00', precipitationProbability: 10, windGusts: 15 } as any,
        { time: '13:00', precipitationProbability: 20, windGusts: 25 } as any,
      ]);
      assert.ok(spark.hasLine);
      assert.equal(spark.maxRainPct, 20);

      assert.equal(pickDefaultRivalStation('CB1101'), 'CB1142');
      assert.equal(pickDefaultRivalStation(''), 'CB1101');

      const queryPair = parseCompareQueryParam('?compare=CB02411,CB1101');
      assert.deepEqual(queryPair, ['CB02411', 'CB1101']);
      assert.equal(parseCompareQueryParam('?other=1'), null);

      const comp = compareValues(100, 80);
      assert.equal(comp.delta, 20);
      assert.ok(comp.deltaPct > 0);
      assert.equal(comp.winner, 'A');
    });
  });

  describe('3. public/sw.js service worker offline cache fallback & edge cases', () => {
    it('public/sw.js exists and implements PDU & security caching guarantees', () => {
      const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
      assert.equal(fs.existsSync(swPath), true, 'public/sw.js must exist');

      const swCode = fs.readFileSync(swPath, 'utf8');
      assert.match(swCode, /STATIC_CACHE/);
      assert.match(swCode, /API_CACHE/);
      assert.match(swCode, /NEVER_CACHE_PATTERNS/);
      assert.match(swCode, /shouldEvictStatus/);
      assert.match(swCode, /resolveDotSegments/);
    });

    it('evaluates sw.js helper functions inside VM sandbox successfully', () => {
      const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
      const swCode = fs.readFileSync(swPath, 'utf8');

      const sandbox: any = {
        console,
        Response,
        Request,
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
      };
      sandbox.self = {
        addEventListener: () => {},
        skipWaiting: () => {},
        clients: { claim: () => {} },
      };

      vm.createContext(sandbox);
      vm.runInContext(swCode, sandbox);

      assert.equal(typeof sandbox.resolveDotSegments, 'function');
      assert.equal(sandbox.resolveDotSegments('/api/../healthz'), '/healthz');
      assert.equal(typeof sandbox.isBypassedPath, 'function');
      assert.equal(sandbox.isBypassedPath('/api/ai'), true);
      assert.equal(sandbox.isBypassedPath('/api/healthz'), true);
      assert.equal(sandbox.isBypassedPath('/assets/main.js'), false);
      assert.equal(typeof sandbox.shouldEvictStatus, 'function');
      assert.equal(sandbox.shouldEvictStatus(404), true);
      assert.equal(sandbox.shouldEvictStatus(200), false);
    });
  });
});
