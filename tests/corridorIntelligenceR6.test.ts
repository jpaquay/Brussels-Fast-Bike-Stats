import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSeasonalMultiplier,
  classifySurgeStatus,
  computeStationMomentum,
  calculateEcologicalImpact,
  computeCorridorRollups,
  getTopMovers,
  computeCorridorIntelligence,
  BRUSSELS_AVG_TRIP_KM,
  CAR_CO2_GRAMS_PER_KM,
  COMMUTE_PASSAGES_PER_ROUND_TRIP,
  SURGE_THRESHOLD_PCT,
  ELEVATED_THRESHOLD_PCT,
  QUIET_THRESHOLD_PCT,
  SEASONAL_MONTH_MULTIPLIERS
} from '../src/services/corridorIntelligence';
import { STATIONS } from '../src/data/stations';

describe('[R6] Corridor Intelligence Comprehensive Edge & Invariant Tests', () => {
  it('getSeasonalMultiplier handles normal, out-of-range, and non-finite month indices', () => {
    assert.strictEqual(getSeasonalMultiplier(0), SEASONAL_MONTH_MULTIPLIERS[0]);
    assert.strictEqual(getSeasonalMultiplier(11), SEASONAL_MONTH_MULTIPLIERS[11]);
    // Wraparound
    assert.strictEqual(getSeasonalMultiplier(12), SEASONAL_MONTH_MULTIPLIERS[0]);
    assert.strictEqual(getSeasonalMultiplier(-1), SEASONAL_MONTH_MULTIPLIERS[11]);
    // Non-finite / NaN
    assert.strictEqual(getSeasonalMultiplier(NaN), 1);
    assert.strictEqual(getSeasonalMultiplier(Infinity), 1);
    assert.strictEqual(getSeasonalMultiplier(-Infinity), 1);
  });

  it('classifySurgeStatus correctly maps percentage deltas to surge status', () => {
    assert.strictEqual(classifySurgeStatus(SURGE_THRESHOLD_PCT + 10), 'surge');
    assert.strictEqual(classifySurgeStatus(SURGE_THRESHOLD_PCT), 'surge');
    assert.strictEqual(classifySurgeStatus(SURGE_THRESHOLD_PCT - 1), 'elevated');
    assert.strictEqual(classifySurgeStatus(ELEVATED_THRESHOLD_PCT), 'elevated');
    assert.strictEqual(classifySurgeStatus(ELEVATED_THRESHOLD_PCT - 1), 'normal');
    assert.strictEqual(classifySurgeStatus(0), 'normal');
    assert.strictEqual(classifySurgeStatus(QUIET_THRESHOLD_PCT + 1), 'normal');
    assert.strictEqual(classifySurgeStatus(QUIET_THRESHOLD_PCT), 'quiet');
    assert.strictEqual(classifySurgeStatus(QUIET_THRESHOLD_PCT - 10), 'quiet');
    assert.strictEqual(classifySurgeStatus(NaN), 'normal');
    assert.strictEqual(classifySurgeStatus(Infinity), 'normal'); // non-finite defaults to normal
    assert.strictEqual(classifySurgeStatus(-Infinity), 'normal');
  });

  it('computeStationMomentum handles valid readings, missing readings, and negative values', () => {
    const sampleStation = STATIONS[0];
    assert.ok(sampleStation, 'Sample station must exist');

    // Normal reading
    const momentum = computeStationMomentum(sampleStation, {
      day_cnt: 1000,
      hour_cnt: 150,
      cnt_time: '2025-06-01T12:00:00Z'
    }, { monthIdx: 5 });

    assert.strictEqual(momentum.stationId, sampleStation.id);
    assert.strictEqual(momentum.liveDayCount, 1000);
    assert.strictEqual(momentum.liveHourCount, 150);
    assert.strictEqual(momentum.observedAt, '2025-06-01T12:00:00Z');
    assert.strictEqual(typeof momentum.compositeDeltaPct, 'number');

    // Missing reading
    const emptyMomentum = computeStationMomentum(sampleStation, null, { seasonalFactor: 1.0 });
    assert.strictEqual(emptyMomentum.liveDayCount, 0);
    assert.strictEqual(emptyMomentum.liveHourCount, 0);
    assert.strictEqual(emptyMomentum.observedAt, null);

    // Negative / corrupt reading values
    const corruptMomentum = computeStationMomentum(sampleStation, {
      day_cnt: -50,
      hour_cnt: NaN,
      cnt_time: ''
    }, { asOfDate: new Date('2025-01-15T00:00:00Z') });
    assert.strictEqual(corruptMomentum.liveDayCount, 0);
    assert.strictEqual(corruptMomentum.liveHourCount, 0);
  });

  it('calculateEcologicalImpact handles zero, positive, negative, and non-finite passages', () => {
    const zeroImpact = calculateEcologicalImpact(0);
    assert.strictEqual(zeroImpact.totalPassages, 0);
    assert.strictEqual(zeroImpact.estimatedKmCycled, 0);
    assert.strictEqual(zeroImpact.co2AvoidedKg, 0);
    assert.strictEqual(zeroImpact.co2AvoidedTonnes, 0);
    assert.strictEqual(zeroImpact.carCommutesAvoided, 0);

    const normalImpact = calculateEcologicalImpact(1000);
    assert.strictEqual(normalImpact.totalPassages, 1000);
    assert.strictEqual(normalImpact.estimatedKmCycled, 1000 * BRUSSELS_AVG_TRIP_KM);
    assert.strictEqual(normalImpact.carCommutesAvoided, Math.round(1000 / COMMUTE_PASSAGES_PER_ROUND_TRIP));

    // Negative and non-finite inputs
    const negImpact = calculateEcologicalImpact(-500);
    assert.strictEqual(negImpact.totalPassages, 0);

    const nanImpact = calculateEcologicalImpact(NaN);
    assert.strictEqual(nanImpact.totalPassages, 0);
  });

  it('computeCorridorRollups aggregates safely and respects tie-breaker ordering', () => {
    const sampleMomentums = STATIONS.slice(0, 5).map((s, idx) => ({
      stationId: s.id,
      shortLabel: s.shortLabel,
      corridor: s.corridor,
      district: s.district,
      liveDayCount: (idx + 1) * 100,
      liveHourCount: (idx + 1) * 10,
      baselineDayCount: 50,
      baselineHourCount: 10,
      dayDeltaPct: 100,
      hourDeltaPct: 50,
      compositeDeltaPct: 80,
      status: 'surge' as const,
      observedAt: '2025-06-01T12:00:00Z'
    }));

    const rollups = computeCorridorRollups(sampleMomentums);
    assert.ok(Array.isArray(rollups));
    assert.ok(rollups.length > 0);

    for (const rollup of rollups) {
      assert.ok(typeof rollup.corridor === 'string');
      assert.ok(typeof rollup.totalDayCount === 'number');
      assert.ok(Array.isArray(rollup.stations));
    }

    // Empty array guard
    const emptyRollups = computeCorridorRollups([]);
    assert.ok(Array.isArray(emptyRollups));
    assert.strictEqual(emptyRollups.length, 6); // All 6 corridors present
  });

  it('getTopMovers respects limits and tie-breaker sorting', () => {
    const sampleMomentums = STATIONS.slice(0, 4).map((s, idx) => ({
      stationId: s.id,
      shortLabel: s.shortLabel,
      corridor: s.corridor,
      district: s.district,
      liveDayCount: 100,
      liveHourCount: 10,
      baselineDayCount: 50,
      baselineHourCount: 10,
      dayDeltaPct: 10,
      hourDeltaPct: 10,
      compositeDeltaPct: (idx + 1) * 10, // 10, 20, 30, 40
      status: 'elevated' as const,
      observedAt: null
    }));

    const movers = getTopMovers(sampleMomentums, 2);
    assert.strictEqual(movers.length, 2);
    assert.strictEqual(movers[0].compositeDeltaPct, 40);
    assert.strictEqual(movers[1].compositeDeltaPct, 30);

    // Limits & edge cases
    assert.deepStrictEqual(getTopMovers([], 5), []);
    assert.deepStrictEqual(getTopMovers(sampleMomentums, 0), []);
    assert.deepStrictEqual(getTopMovers(sampleMomentums, -5), []);
  });

  it('computeCorridorIntelligence handles null/malformed liveData and custom options', () => {
    const reportNull = computeCorridorIntelligence(null);
    assert.ok(reportNull);
    assert.ok(Array.isArray(reportNull.corridors));
    assert.ok(reportNull.networkTotals);

    const reportMalformed = computeCorridorIntelligence({
      // @ts-ignore
      invalidStationId: { day_cnt: 'not-a-number' }
    }, {
      asOfDate: new Date('2025-08-15T12:00:00Z'),
      topMoversLimit: 3
    });
    assert.ok(reportMalformed);
    assert.ok(Array.isArray(reportMalformed.topMovers));
    assert.ok(reportMalformed.topMovers.length <= 3);
  });
});
