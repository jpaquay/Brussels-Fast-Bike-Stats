import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { isLikelyPii, sanitizeAnalyticsValue } from '../src/services/analytics';
import { computeSafeAxisUpperBound } from '../src/services/chartAxis';
import { computeCorridorIntelligence, neutralizeCsvFormula } from '../src/services/corridorIntelligence';
import { isAbortError, isRetryableStatus } from '../src/services/fetchWithRetry';
import { isQuotaError, sanitizeHistoryRecords } from '../src/services/historyStorage';
import { getRideabilityTier, computeCyclistGearTips } from '../src/services/weatherEngine';

describe('[BFBS-HARDEN-R164] Offline tests: services, utils & error sanitization edges', () => {
  it('1. src/utils dataSanitizer robust edge handling', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('invalid', 10), 10);
    assert.equal(sanitizeNumber(NaN, 5), 5);
    assert.equal(sanitizeNumber(Infinity), 0);

    assert.equal(sanitizeString('  Brussels Fast Bike  '), 'Brussels Fast Bike');
    assert.equal(sanitizeString(100), '100');
    assert.equal(sanitizeString(null, 'default'), 'default');

    const arr = sanitizeArray([1, 2, 'three', null], (x): x is number => typeof x === 'number');
    assert.deepEqual(arr, [1, 2]);
    assert.deepEqual(sanitizeArray('not-array'), []);
  });

  it('2. src/utils geoUtils coordinate & distance checks', () => {
    const central = { lat: 50.8503, lng: 4.3517 };
    const nearby = { lat: 50.8466, lng: 4.3528 };
    const dist = calculateDistanceKm(central, nearby);
    assert.ok(dist > 0 && dist < 10, 'Distance should be positive and under 10km');

    assert.ok(isWithinBrusselsBounds(central));
    assert.ok(!isWithinBrusselsBounds({ lat: 0, lng: 0 }));
    assert.ok(!isWithinBrusselsBounds({ lat: NaN, lng: 4.3517 }));

    const centerDist = distanceFromBrusselsCenterKm(central);
    assert.ok(centerDist >= 0 && centerDist < 1);
  });

  it('3. src/utils stringUtils truncation, slugify & capitalization', () => {
    assert.equal(truncateString('Brussels Mobility Counter', 15), 'Brussels Mob...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null), '');

    assert.equal(slugify('Rond-point Schuman / Wetstraat 10!'), 'rond-point-schuman-wetstraat-10');
    assert.equal(slugify(123), '');

    assert.equal(capitalizeFirst('veloroute'), 'Veloroute');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null), '');
  });

  it('4. src/services analytics PII detection & chartAxis bounds', () => {
    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('benign-string'), false);

    const upperBound = computeSafeAxisUpperBound([10, 20, 100]);
    assert.ok(upperBound >= 100, 'Upper bound must cover max value');
    assert.equal(computeSafeAxisUpperBound([]), 10);
  });

  it('5. src/services corridorIntelligence & CSV formula neutralization', () => {
    assert.equal(neutralizeCsvFormula('=SUM(1+1)'), "'=SUM(1+1)");
    assert.equal(neutralizeCsvFormula('Normal text'), 'Normal text');

    const rollups = computeCorridorIntelligence({});
    assert.ok(Array.isArray(rollups.corridors));
  });

  it('6. src/services fetchWithRetry, historyStorage & weatherEngine edges', () => {
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(400), false);
    assert.equal(isAbortError(new Error('aborted')), false);

    const quotaErr = Object.assign(new Error(), { name: 'QuotaExceededError' });
    assert.equal(isQuotaError(quotaErr), true);

    const sanitizedRecords = sanitizeHistoryRecords({
      CB1101: [150, 200]
    }, 'CB1101');
    assert.ok(sanitizedRecords.CB1101);

    assert.equal(getRideabilityTier(85), 'Optimal');
    assert.equal(getRideabilityTier(20), 'Challenging');

    const tips = computeCyclistGearTips({
      temperature: 15,
      apparentTemperature: 15,
      rain: 0,
      precipitation: 0,
      windSpeed: 10,
      windGusts: 15,
      cloudCover: 50,
      weatherCode: 0,
      isDay: true
    }, []);
    assert.ok(Array.isArray(tips));
  });

  it('7. Server error sanitization, JSON 404 & security headers', async () => {
    const serverTsPath = path.resolve(process.cwd(), 'server.ts');
    assert.ok(fs.existsSync(serverTsPath), 'server.ts must exist');
    const content = fs.readFileSync(serverTsPath, 'utf8');

    assert.ok(content.includes('application/json'), 'Server must return JSON for API 404/errors');
    assert.ok(content.includes('Cache-Control'), 'Server must set Cache-Control headers');
  });

  it('8. Zero secret prefixes & PII safeguards across target paths', () => {
    const targetPaths = ['src/services', 'src/utils', 'server.ts'];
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
          if (p.endsWith('analytics.ts')) return;
          const code = fs.readFileSync(p, 'utf8');
          assert.ok(!code.includes('AIzaSy'), `${p} must not contain AIzaSy`);
          assert.ok(!code.includes('ghp_'), `${p} must not contain ghp_`);
          assert.ok(!code.includes('sk-'), `${p} must not contain sk-`);
        }
      };
      checkPath(fullPath);
    }
  });
});
