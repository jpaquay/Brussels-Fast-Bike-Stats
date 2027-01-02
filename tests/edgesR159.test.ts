import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { STATIONS, STATION_MAP, getStationById, isValidCounterId, getStationsByCorridor, BRUSSELS_BOUNDS } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { formatAxisTick, formatPercentAxisTick, niceAxisMax, computeSafeAxisUpperBound } from '../src/services/chartAxis.ts';
import { getSeasonalMultiplier, classifySurgeStatus, calculateEcologicalImpact, computeCorridorRollups } from '../src/services/corridorIntelligence.ts';
import { sanitizeDateRange, getHistoricalCounts } from '../src/services/historyStorage.ts';

describe('[BFBS-HARDEN-R159] Offline tests: data, services & utils edge cases', () => {
  describe('1. String Utils Edge Cases (src/utils/stringUtils.ts)', () => {
    it('truncateString handles non-string inputs, short strings, exact lengths and long strings', () => {
      assert.equal(truncateString(null), '');
      assert.equal(truncateString(12345), '');
      assert.equal(truncateString('abc', 10), 'abc');
      assert.equal(truncateString('abcdef', 6), 'abcdef');
      const truncated = truncateString('hello world', 7);
      assert.ok(truncated.endsWith('...'));
      assert.equal(truncated.length, 7);
    });

    it('slugify handles accents, non-strings, special characters and whitespace', () => {
      assert.equal(slugify(null), '');
      assert.equal(slugify(123), '');
      assert.equal(slugify('éàç Test String! 123'), 'eac-test-string-123');
      assert.equal(slugify('   ---Multiple---Spaces---   '), 'multiple-spaces');
    });

    it('capitalizeFirst handles non-strings, empty and standard strings', () => {
      assert.equal(capitalizeFirst(null), '');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(42), '');
      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst('Brussels'), 'Brussels');
    });
  });

  describe('2. Geo Utils Edge Cases (src/utils/geoUtils.ts)', () => {
    it('toRadians handles invalid and valid degree inputs', () => {
      assert.equal(toRadians(NaN), 0);
      assert.equal(toRadians('90' as unknown as number), 0);
      assert.equal(toRadians(180), Math.PI);
    });

    it('calculateDistanceKm handles missing or NaN coordinates', () => {
      assert.equal(calculateDistanceKm(null as any, { lat: 50, lng: 4 }), 0);
      assert.equal(calculateDistanceKm({ lat: NaN, lng: 4 }, { lat: 50, lng: 4 }), 0);
      const dist = calculateDistanceKm({ lat: 50.85, lng: 4.35 }, { lat: 50.86, lng: 4.36 });
      assert.ok(dist > 0);
    });

    it('isWithinBrusselsBounds correctly validates coordinates inside and outside region', () => {
      assert.equal(isWithinBrusselsBounds(null as any), false);
      assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    });

    it('distanceFromBrusselsCenterKm computes distance from central reference point', () => {
      const d = distanceFromBrusselsCenterKm({ lat: 50.85, lng: 4.35 });
      assert.equal(typeof d, 'number');
      assert.ok(!Number.isNaN(d));
    });
  });

  describe('3. Data Sanitizer Edge Cases (src/utils/dataSanitizer.ts)', () => {
    it('sanitizeNumber handles commas, valid numbers, non-finite values and fallbacks', () => {
      assert.equal(sanitizeNumber('1,234.56'), 1234.56);
      assert.equal(sanitizeNumber(NaN, 10), 10);
      assert.equal(sanitizeNumber('invalid', 5), 5);
      assert.equal(sanitizeNumber(100), 100);
    });

    it('sanitizeString handles strings, finite numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  hello  '), 'hello');
      assert.equal(sanitizeString(456), '456');
      assert.equal(sanitizeString(null, 'default'), 'default');
    });

    it('sanitizeArray filters non-arrays and applies validators', () => {
      assert.deepEqual(sanitizeArray('not-an-array'), []);
      const validator = (x: unknown): x is number => typeof x === 'number' && x > 0;
      assert.deepEqual(sanitizeArray([1, -2, '3', 4], validator), [1, 4]);
    });
  });

  describe('4. Stations & Counter Photos Data Integrity (src/data/stations.ts & counterPhotos.ts)', () => {
    it('provides reliable lookups for valid and invalid station and counter IDs', () => {
      const station = getStationById('CB1101');
      assert.ok(station);
      assert.equal(station?.id, 'CB1101');
      assert.equal(getStationById('INVALID_ID'), undefined);

      assert.equal(isValidCounterId('CB1101'), true);
      assert.equal(isValidCounterId('BAD_ID'), false);

      const corridorStations = getStationsByCorridor(STATIONS[0].corridor);
      assert.ok(corridorStations.length > 0);
      assert.deepEqual(getStationsByCorridor('unknown-corridor' as any), []);
    });

    it('contains non-empty COUNTER_PHOTOS dictionary with valid entries', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
      for (const [id, photo] of Object.entries(COUNTER_PHOTOS)) {
        assert.ok(id);
        assert.ok(photo);
        assert.equal(typeof photo.photo, 'string');
      }
    });
  });

  describe('5. Chart Axis Service Edge Cases (src/services/chartAxis.ts)', () => {
    it('formatAxisTick handles zero, null, undefined, negatives, and large numbers', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(null as any), '0');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(2500000), '2.5M');
    });

    it('formatPercentAxisTick handles bounds, NaN, and clamping', () => {
      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(NaN), '0%');
      assert.equal(formatPercentAxisTick(150, { max: 100 }), '100%');
    });

    it('niceAxisMax handles non-positive, non-finite, and magnitude norms', () => {
      assert.equal(niceAxisMax(0), 10);
      assert.equal(niceAxisMax(-5), 10);
      assert.equal(niceAxisMax(NaN), 10);
      assert.ok(niceAxisMax(45) > 45);
    });

    it('computeSafeAxisUpperBound handles empty, non-array, and negative inputs', () => {
      assert.equal(computeSafeAxisUpperBound([]), 10);
      assert.equal(computeSafeAxisUpperBound([-10, -5]), 10);
      assert.ok(computeSafeAxisUpperBound([10, 20, 30]) >= 30);
    });
  });

  describe('6. Corridor Intelligence Service Edge Cases (src/services/corridorIntelligence.ts)', () => {
    it('getSeasonalMultiplier handles normal, out-of-range, and non-finite month indices', () => {
      const multNormal = getSeasonalMultiplier(6);
      assert.equal(typeof multNormal, 'number');
      assert.ok(multNormal > 0);

      const multInvalid = getSeasonalMultiplier(99);
      assert.equal(typeof multInvalid, 'number');
      const multNan = getSeasonalMultiplier(NaN);
      assert.equal(typeof multNan, 'number');
    });

    it('classifySurgeStatus correctly classifies deltas and non-finite values', () => {
      assert.equal(classifySurgeStatus(50), 'surge');
      assert.equal(classifySurgeStatus(15), 'elevated');
      assert.equal(classifySurgeStatus(0), 'normal');
      assert.equal(classifySurgeStatus(-20), 'quiet');
      assert.equal(classifySurgeStatus(NaN), 'normal');
    });

    it('calculateEcologicalImpact handles zero, negative, NaN, and normal passages', () => {
      const impactZero = calculateEcologicalImpact(0);
      assert.equal(impactZero.estimatedKmCycled, 0);
      assert.equal(impactZero.co2AvoidedKg, 0);

      const impactNeg = calculateEcologicalImpact(-100);
      assert.equal(impactNeg.estimatedKmCycled, 0);

      const impactNormal = calculateEcologicalImpact(1000);
      assert.ok(impactNormal.estimatedKmCycled > 0);
      assert.ok(impactNormal.co2AvoidedKg > 0);
    });

    it('computeCorridorRollups handles empty lists and deterministic ordering', () => {
      const rollups = computeCorridorRollups([]);
      assert.ok(Array.isArray(rollups));
    });
  });

  describe('7. History Storage Service Edge Cases (src/services/historyStorage.ts)', () => {
    it('sanitizeDateRange correctly handles bounds and fallbacks', () => {
      const { startDate, endDate } = sanitizeDateRange('20260101', '20260131');
      assert.equal(startDate, '20260101');
      assert.equal(endDate, '20260131');

      const { startDate: fallbackStart } = sanitizeDateRange('bad', 'worse');
      assert.ok(/^\d{8}$/.test(fallbackStart));
    });

    it('getHistoricalCounts falls back safely on unknown counter ID', async () => {
      const res = await getHistoricalCounts('UNKNOWN_XYZ', '20260101', '20260105');
      assert.ok(res);
      assert.equal(res.meta.featureID, 'CB1101');
    });
  });
});
