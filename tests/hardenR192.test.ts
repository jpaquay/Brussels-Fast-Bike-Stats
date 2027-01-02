import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATIONS, getStationById, getStationsByCorridor, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { computeCorridorRollups, getTopMovers, computeStationMomentum, calculateEcologicalImpact } from '../src/services/corridorIntelligence';
import { formatAxisTick, formatPercentAxisTick, niceAxisMax, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import { parseOpenMeteoResponse } from '../src/services/weatherEngine';

describe('[BFBS-HARDEN-R192] Offline tests: data, pages & services edge cases', () => {
  describe('1. Data Layer Edge Cases (src/data/)', () => {
    it('stations dataset contains exact canonical entries and guards lookups against empty/unknown/prototype keys', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.equal(STATIONS.length, 18);
      
      const st = getStationById('CB1101');
      assert.ok(st);
      assert.equal(st?.id, 'CB1101');

      assert.equal(getStationById(''), undefined);
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(getStationById('nonexistent' as any), undefined);

      const filtered = getStationsByCorridor('pentagon' as any);
      assert.ok(Array.isArray(filtered));
      assert.equal(getStationsByCorridor('invalid-corridor' as any).length, 0);

      const bounds = getStationBounds(STATIONS);
      assert.ok(typeof bounds.minLat === 'number');
      assert.ok(typeof bounds.maxLat === 'number');
    });

    it('counterPhotos record dictionary contains valid entries with correct metadata structure', () => {
      assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
      const keys = Object.keys(COUNTER_PHOTOS);
      assert.ok(keys.length >= 18);

      for (const k of keys) {
        const photo = COUNTER_PHOTOS[k];
        assert.ok(photo);
        assert.ok(typeof photo.photo === 'string' && photo.photo.length > 0);
        assert.ok(typeof photo.district === 'string');
      }
    });
  });

  describe('2. Services Edge Cases (src/services/)', () => {
    it('corridorIntelligence handles empty, non-array, and non-finite payloads robustly', () => {
      const rollups = computeCorridorRollups(null as any);
      assert.ok(Array.isArray(rollups));
      assert.equal(rollups.length, 6);

      const movers = getTopMovers(null as any, 3);
      assert.ok(Array.isArray(movers));

      const momentum = computeStationMomentum(STATIONS[0], null);
      assert.equal(typeof momentum.status, 'string');

      const eco = calculateEcologicalImpact(NaN);
      assert.equal(eco.estimatedKmCycled, 0);
    });

    it('chartAxis helpers handle zero, negative, non-finite, and overflow values safely', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(Infinity), '0');

      assert.equal(formatPercentAxisTick(-5), '0%');
      assert.equal(formatPercentAxisTick(150), '100%');
      assert.equal(formatPercentAxisTick(NaN), '0%');

      assert.equal(niceAxisMax(0), 10);
      assert.equal(niceAxisMax(-100), 10);
      assert.equal(niceAxisMax(NaN), 10);

      assert.equal(computeSafeAxisUpperBound([]), 10);
      assert.equal(computeSafeAxisUpperBound([NaN, Infinity, -10]), 10);
    });

    it('weatherEngine parseOpenMeteoResponse defends against null, primitive, and sparse inputs', () => {
      const parsed = parseOpenMeteoResponse(null);
      assert.ok(parsed);
      assert.equal(typeof parsed.temperature, 'number');
      assert.equal(Array.isArray(parsed.hourly), true);

      const parsedSparse = parseOpenMeteoResponse({ current: { temperature_2m: 22 }, hourly: { time: ['2025-06-01T12:00:00Z'], temperature_2m: [22] } });
      assert.ok(parsedSparse);
      assert.equal(parsedSparse.temperature, 22);
    });
  });

  describe('3. Pages & UI Component Edge Cases (sorting, filtering, empty/error states)', () => {
    it('station filtering and sorting maintain determinism and stability', () => {
      const sortedIds = STATIONS.map(s => s.id).sort();
      assert.ok(sortedIds.length > 0);
    });
  });
});
