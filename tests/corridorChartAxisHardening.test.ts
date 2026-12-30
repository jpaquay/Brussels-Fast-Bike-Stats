import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATION_MAP, STATIONS } from '../src/data/stations';
import {
  calculateEcologicalImpact,
  computeCorridorIntelligence,
  computeCorridorRollups,
  computeStationMomentum,
  formatCorridorReportAsCsv,
  formatCorridorsSummaryAsCsv,
  getTopMovers,
} from '../src/services/corridorIntelligence';
import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis';
import type { CorridorId, LiveCounterMap, StationMetadata, StationMomentum } from '../src/types';

function makeStationMomentum(overrides: Partial<StationMomentum> & { stationId: string }): StationMomentum {
  return {
    shortLabel: overrides.stationId,
    corridor: 'eu-quarter',
    district: 'Brussels-City',
    liveDayCount: 0,
    liveHourCount: 0,
    baselineDayCount: 1000,
    baselineHourCount: 100,
    dayDeltaPct: -100,
    hourDeltaPct: -100,
    compositeDeltaPct: -100,
    status: 'quiet',
    observedAt: null,
    ...overrides,
  };
}

describe('corridorIntelligence edge-case hardening', () => {
  it('guards computeStationMomentum against zero, negative, NaN, and Infinity baselines and -0 readings', () => {
    const base = STATION_MAP['CB1142'];
    assert.ok(base);

    const badBaselines = [0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const bad of badBaselines) {
      const synthetic: StationMetadata = {
        ...base,
        peakDayBikes: bad,
        peakHourBikes: bad,
      };
      const result = computeStationMomentum(
        synthetic,
        { day_cnt: 5, hour_cnt: 2 },
        { seasonalFactor: 1.0 },
      );
      assert.equal(result.baselineDayCount, 1);
      assert.equal(result.baselineHourCount, 1);
      assert.ok(Number.isFinite(result.dayDeltaPct));
      assert.ok(Number.isFinite(result.hourDeltaPct));
      assert.ok(Number.isFinite(result.compositeDeltaPct));
      assert.equal(result.status, 'surge');
    }

    // -0 counts normalize to +0 (never negative zero)
    const zeroResult = computeStationMomentum(
      base,
      { day_cnt: -0, hour_cnt: -0 },
      { seasonalFactor: 1.0 },
    );
    assert.equal(Object.is(zeroResult.liveDayCount, 0), true);
    assert.equal(Object.is(zeroResult.liveHourCount, 0), true);
    assert.equal(Object.is(zeroResult.dayDeltaPct, -100), true);

    // Extreme finite reading that could overflow round1 scaling stays finite
    const hugeBaseline: StationMetadata = {
      ...base,
      peakDayBikes: 1e308,
      peakHourBikes: 1e308,
    };
    const hugeResult = computeStationMomentum(
      hugeBaseline,
      { day_cnt: 1e308, hour_cnt: 1e308 },
      { seasonalFactor: 2 },
    );
    assert.equal(hugeResult.baselineDayCount, 1);
    assert.ok(Number.isFinite(hugeResult.dayDeltaPct));
  });

  it('guards calculateEcologicalImpact against -0, negative, NaN, Infinity, and overflow values', () => {
    const negZero = calculateEcologicalImpact(-0);
    assert.equal(Object.is(negZero.totalPassages, 0), true);
    assert.equal(Object.is(negZero.estimatedKmCycled, 0), true);
    assert.equal(Object.is(negZero.co2AvoidedKg, 0), true);
    assert.equal(Object.is(negZero.co2AvoidedTonnes, 0), true);
    assert.equal(Object.is(negZero.carCommutesAvoided, 0), true);

    for (const bad of [-1, -1e9, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const impact = calculateEcologicalImpact(bad);
      assert.equal(impact.totalPassages, 0);
      assert.equal(impact.estimatedKmCycled, 0);
      assert.equal(impact.co2AvoidedKg, 0);
      assert.equal(impact.co2AvoidedTonnes, 0);
      assert.equal(impact.carCommutesAvoided, 0);
    }

    const overflow = calculateEcologicalImpact(Number.MAX_VALUE);
    assert.equal(overflow.estimatedKmCycled, 0);
    assert.equal(overflow.co2AvoidedKg, 0);
    assert.equal(overflow.co2AvoidedTonnes, 0);
  });

  it('handles non-array inputs, malformed items, zero-division, and single-point rollups deterministically', () => {
    const nonArrayRollups = computeCorridorRollups(null as unknown as StationMomentum[]);
    assert.equal(nonArrayRollups.length, 6);
    for (const c of nonArrayRollups) {
      assert.equal(c.stationCount, 0);
      assert.equal(c.totalDayCount, 0);
      assert.equal(c.deltaPct, 0);
      assert.equal(c.avgSpeedKmh, 0);
      assert.equal(c.topStation, null);
    }

    // Corrupt entries inside an otherwise valid array do not poison rollup sums or sorting
    const singleValid = makeStationMomentum({
      stationId: 'CB1142',
      corridor: 'eu-quarter',
      liveDayCount: 5210,
      liveHourCount: 610,
      baselineDayCount: 5210,
      compositeDeltaPct: 0,
      status: 'normal',
    });
    const corrupt = makeStationMomentum({
      stationId: 'CB1143',
      corridor: 'eu-quarter',
      liveDayCount: Number.NaN,
      liveHourCount: Number.POSITIVE_INFINITY,
      baselineDayCount: 0,
      compositeDeltaPct: Number.NaN,
      status: 'normal',
    });
    const negative = makeStationMomentum({
      stationId: 'CEK31',
      corridor: 'eu-quarter',
      liveDayCount: -500,
      liveHourCount: -20,
      baselineDayCount: 0,
      compositeDeltaPct: Number.NEGATIVE_INFINITY,
      status: 'quiet',
    });

    const rollups = computeCorridorRollups([
      null as unknown as StationMomentum,
      negative,
      corrupt,
      singleValid,
    ]);
    const eu = rollups.find((c) => c.corridor === 'eu-quarter');
    assert.ok(eu);
    assert.equal(eu.stationCount, 3);
    assert.equal(eu.activeStationCount, 1);
    assert.equal(eu.totalDayCount, 5210);
    assert.equal(eu.totalHourCount, 610);
    assert.equal(eu.baselineDayCount, 5210);
    assert.equal(eu.deltaPct, 0);
    assert.equal(eu.topStation?.stationId, 'CB1142');
    assert.deepEqual(
      eu.stations.map((s) => s.stationId),
      ['CB1142', 'CB1143', 'CEK31'],
    );

    // Tied empty corridors sort deterministically by name then id across reversed inputs
    const emptyOrder = computeCorridorRollups([]).map((c) => c.corridor);
    assert.deepEqual(emptyOrder, computeCorridorRollups([]).map((c) => c.corridor));
    assert.equal(new Set(emptyOrder).size, 6);

    // Zero baseline rollups avoid division-by-zero
    const zeroBaseline = makeStationMomentum({
      stationId: 'CB1101',
      corridor: 'pentagon' as CorridorId,
      liveDayCount: 100,
      baselineDayCount: 0,
    });
    const pentagon = computeCorridorRollups([zeroBaseline]).find((c) => c.corridor === 'pentagon');
    assert.ok(pentagon);
    assert.equal(pentagon.deltaPct, 0);
    assert.equal(pentagon.status, 'normal');
  });

  it('keeps getTopMovers deterministic with ties, NaN/Inf deltas, single-point, empty, and non-array inputs', () => {
    assert.deepEqual(getTopMovers([], 5), []);
    assert.deepEqual(getTopMovers(null as unknown as StationMomentum[], 5), []);

    const solo = makeStationMomentum({ stationId: 'CB1101', liveDayCount: 120, compositeDeltaPct: 5 });
    assert.deepEqual(
      getTopMovers([solo], 5).map((s) => s.stationId),
      ['CB1101'],
    );
    assert.deepEqual(getTopMovers([solo], -0), []);

    // Finite values (including negative) rank above non-finite; Infinity - Infinity never produces NaN
    const items = [
      makeStationMomentum({ stationId: 'NAN_1', compositeDeltaPct: Number.NaN, liveDayCount: 999 }),
      makeStationMomentum({ stationId: 'INF_1', compositeDeltaPct: Number.POSITIVE_INFINITY, liveDayCount: 100 }),
      makeStationMomentum({ stationId: 'NEG_INF', compositeDeltaPct: Number.NEGATIVE_INFINITY, liveDayCount: 500 }),
      makeStationMomentum({ stationId: 'REAL_LOW', compositeDeltaPct: -90, liveDayCount: 10 }),
      makeStationMomentum({ stationId: 'TIE_B', compositeDeltaPct: 20, liveDayCount: 400 }),
      makeStationMomentum({ stationId: 'TIE_A', compositeDeltaPct: 20, liveDayCount: 400 }),
      makeStationMomentum({ stationId: 'TIE_HIGH_VOL', compositeDeltaPct: 20, liveDayCount: 600 }),
      null as unknown as StationMomentum,
    ];

    const forward = getTopMovers(items, 10).map((s) => s.stationId);
    const reversed = getTopMovers(items.slice().reverse(), 10).map((s) => s.stationId);
    assert.deepEqual(forward, reversed);
    assert.deepEqual(forward, [
      'TIE_HIGH_VOL',
      'TIE_A',
      'TIE_B',
      'REAL_LOW',
      'NAN_1',
      'NEG_INF',
      'INF_1',
    ]);
  });

  it('handles single-station and all-negative live maps and malformed CSV inputs cleanly', () => {
    const liveData: LiveCounterMap = {
      CB1142: { day_cnt: 6000, hour_cnt: 700 },
      CB1143: { day_cnt: -50, hour_cnt: Number.NaN },
      CEK31: { day_cnt: Number.POSITIVE_INFINITY, hour_cnt: -1 },
    };
    const report = computeCorridorIntelligence(liveData, {
      asOfDate: new Date('2026-06-15T12:00:00Z'),
      seasonalFactor: 1.0,
    });
    assert.equal(report.networkTotals.activeStations, 1);
    assert.equal(report.networkTotals.dayCount, 6000);
    assert.equal(report.networkTotals.hourCount, 700);
    assert.equal(report.networkTotals.totalStations, STATIONS.length);
    assert.ok(Number.isFinite(report.networkTotals.deltaPct));

    // Malformed CSV inputs do not throw
    const badReportCsv = formatCorridorReportAsCsv(
      { stations: null } as unknown as ReturnType<typeof computeCorridorIntelligence>,
    );
    assert.equal(badReportCsv.trimEnd().split('\r\n').length, 1);

    const badSummaryCsv = formatCorridorsSummaryAsCsv(null as unknown as []);
    assert.equal(badSummaryCsv.trimEnd().split('\r\n').length, 1);
  });
});

describe('chartAxis edge-case hardening', () => {
  it('rolls over trillion ticks at 999.5T instead of emitting 1000T', () => {
    assert.equal(formatAxisTick(999_400_000_000_000), '999T');
    assert.equal(formatAxisTick(999_500_000_000_000), '1e+15');
    assert.equal(formatAxisTick(-999_500_000_000_000), '-1e+15');
    assert.equal(formatAxisTick(Number.MAX_VALUE), '1.8e+308');
    assert.equal(formatAxisTick(-Number.MAX_VALUE), '-1.8e+308');
    assert.equal(formatAxisTick('   '), '0');
    assert.equal(formatAxisTick('Infinity'), '0');
    assert.equal(formatAxisTick('-Infinity'), '0');
    assert.equal(formatAxisTick('NaN'), '0');
    assert.equal(formatAxisTick(Symbol('bad')), '0');
    assert.equal(formatAxisTick({}), '0');
  });

  it('guards formatPercentAxisTick against null options, inverted bounds, and overflow', () => {
    assert.equal(
      formatPercentAxisTick(42.34, null as unknown as Record<string, never>),
      '42.3%',
    );
    assert.equal(formatPercentAxisTick(120, { min: 0, max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-5, { min: -20, max: 20 }), '-5%');
    assert.equal(formatPercentAxisTick(-50, { min: -20, max: 20 }), '-20%');
    assert.equal(formatPercentAxisTick(Number.NaN, { min: -0, max: 100 }), '0%');
    assert.equal(formatPercentAxisTick(50, { min: 50, max: 20 }), '50%');
    assert.equal(formatPercentAxisTick(Number.MAX_VALUE, { min: 0, max: Number.MAX_VALUE }), `${Number.MAX_VALUE}%`);
  });

  it('handles subnormal, extreme, empty, single-point, and null inputs in niceAxisMax and computeSafeAxisUpperBound', () => {
    assert.equal(niceAxisMax(-10), 10);
    assert.equal(niceAxisMax(-0), 10);
    assert.equal(niceAxisMax(Number.POSITIVE_INFINITY), 10);
    assert.equal(niceAxisMax(Number.NEGATIVE_INFINITY), 10);
    assert.equal(niceAxisMax(Number.MIN_VALUE), Number.MIN_VALUE);
    assert.equal(niceAxisMax(1.7e308), 1.7e308);
    assert.equal(niceAxisMax(10), 10);
    assert.equal(niceAxisMax(11), 20);
    assert.equal(niceAxisMax(21), 25);
    assert.equal(niceAxisMax(26), 50);
    assert.equal(niceAxisMax(51), 100);

    // Null/non-array values and null options fall back safely
    assert.equal(computeSafeAxisUpperBound(null as unknown as unknown[]), 10);
    assert.equal(
      computeSafeAxisUpperBound(undefined as unknown as unknown[], null as unknown as Record<string, never>),
      10,
    );
    assert.equal(
      computeSafeAxisUpperBound([100], null as unknown as Record<string, never>),
      200,
    );

    // Single-point, negative, non-finite, zero-headroom, and overflow series
    assert.equal(computeSafeAxisUpperBound([-100, -1, -0, Number.NaN, 'bad', null]), 10);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: 10, headroomRatio: 0 }), 100);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: 10, headroomRatio: -0.5 }), 200);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: -5 }), 200);
    assert.equal(computeSafeAxisUpperBound([1e308], { minMax: 10, headroomRatio: 1 }), 1e308);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: 10, headroomRatio: Number.MAX_VALUE }), 100);
    assert.equal(computeSafeAxisUpperBound(['250']), 500);
  });
});
