import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
  type GA4EventName,
} from '../src/services/analytics';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';

import {
  getSeasonalMultiplier,
  classifySurgeStatus,
  computeStationMomentum,
  calculateEcologicalImpact,
  computeCorridorRollups,
} from '../src/services/corridorIntelligence';
import { STATIONS } from '../src/data/stations';
import type { StationMomentum } from '../src/types';

describe('[R2] Analytics Service Edge Cases (src/services/analytics.ts)', () => {
  it('isLikelyPii correctly identifies PII and safe strings across types', () => {
    assert.equal(isLikelyPii(null as unknown as string), false);
    assert.equal(isLikelyPii(undefined as unknown as string), false);
    assert.equal(isLikelyPii(123 as unknown as string), false);
    assert.equal(isLikelyPii(Symbol('test') as unknown as string), false);
    assert.equal(isLikelyPii({} as unknown as string), false);

    assert.equal(isLikelyPii('user@example.com'), true);
    assert.equal(isLikelyPii('user%40example.com'), true);
    assert.equal(isLikelyPii('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
    assert.equal(isLikelyPii('192.168.1.1'), true);

    assert.equal(isLikelyPii('CB1142'), false);
    assert.equal(isLikelyPii('eu-quarter'), false);
    assert.equal(isLikelyPii('2026-06-15'), false);
    assert.equal(isLikelyPii('dashboard'), false);
  });

  it('sanitizeAnalyticsValue sanitizes scalars, objects, functions, and symbols', () => {
    assert.equal(sanitizeAnalyticsValue(null), '');
    assert.equal(sanitizeAnalyticsValue(undefined), '');
    assert.equal(sanitizeAnalyticsValue(Number.NaN), '');
    assert.equal(sanitizeAnalyticsValue(Number.POSITIVE_INFINITY), '');
    assert.equal(sanitizeAnalyticsValue({}), '');
    assert.equal(sanitizeAnalyticsValue(() => {}), '');
    assert.equal(sanitizeAnalyticsValue(Symbol('sym')), '');

    assert.equal(sanitizeAnalyticsValue('  EU-Quarter / Map View!  '), '-eu-quarter-/-map-view-');
    assert.equal(sanitizeAnalyticsValue('a'.repeat(100)).length, 64);
  });

  it('sanitizeAnalyticsParams handles event whitelists, search filters, and prototype guards', () => {
    assert.deepEqual(sanitizeAnalyticsParams('__proto__' as GA4EventName, { tab_name: 'dashboard' }), {});
    assert.deepEqual(sanitizeAnalyticsParams('tab_switch', null as unknown as Record<string, unknown>), {});
    assert.deepEqual(sanitizeAnalyticsParams('tab_switch', [] as unknown as Record<string, unknown>), {});

    const clean = sanitizeAnalyticsParams('tab_switch', {
      tab_name: 'dashboard',
      ui_lang: 'fr',
      unknown_param: 'hack',
      constructor: 'evil',
      prototype: 'evil',
    });
    assert.deepEqual(clean, { tab_name: 'dashboard', ui_lang: 'fr' });

    // Search filter edge cases
    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '  Brussels Cycling  ',
      }),
      { filter_type: 'search', filter_value: 'active' },
    );

    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: '   ',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );

    assert.deepEqual(
      sanitizeAnalyticsParams('map_filter_change', {
        filter_type: 'search',
        filter_value: 'cleared',
      }),
      { filter_type: 'search', filter_value: 'cleared' },
    );
  });

  it('trackEvent and setAnalyticsContext handle window stubs and throwing functions safely', () => {
    const prevWin = (globalThis as Record<string, unknown>).window;

    try {
      // Window undefined
      delete (globalThis as Record<string, unknown>).window;
      assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'dashboard' }));
      assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en' }));

      // Window functions throwing
      (globalThis as Record<string, unknown>).window = {
        ndTrack: () => {
          throw new Error('track failed');
        },
        ndSetContext: () => {
          throw new Error('setContext failed');
        },
      };

      assert.doesNotThrow(() => trackEvent('tab_switch', { tab_name: 'dashboard' }));
      assert.doesNotThrow(() => setAnalyticsContext({ ui_lang: 'en' }));
    } finally {
      if (prevWin === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWin;
      }
    }
  });
});

describe('[R2] Chart Axis Service Edge Cases (src/services/chartAxis.ts)', () => {
  it('formatAxisTick covers NaN, Inf, zero, negative, and large scales', () => {
    assert.equal(formatAxisTick(Number.NaN), '0');
    assert.equal(formatAxisTick(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatAxisTick(Number.NEGATIVE_INFINITY), '0');
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(500), '500');
    assert.equal(formatAxisTick(-500), '-500');
    assert.equal(formatAxisTick(2500), '2.5k');
    assert.equal(formatAxisTick(-2500), '-2.5k');
    assert.equal(formatAxisTick(1500000), '1.5M');
    assert.equal(formatAxisTick(2500000000), '2.5B');
    assert.equal(formatAxisTick(3500000000000), '3.5T');
    assert.equal(formatAxisTick(1e16), '1e+16');
    assert.equal(formatAxisTick('  4500  '), '4.5k');
    assert.equal(formatAxisTick('invalid'), '0');
  });

  it('formatPercentAxisTick respects custom bounds, NaN, and clamping', () => {
    assert.equal(formatPercentAxisTick(Number.NaN), '0%');
    assert.equal(formatPercentAxisTick(50), '50%');
    assert.equal(formatPercentAxisTick(150, { min: 0, max: 100 }), '100%');
    assert.equal(formatPercentAxisTick(-10, { min: 0, max: 100 }), '0%');
    assert.equal(formatPercentAxisTick(45, { min: 20, max: 80 }), '45%');
  });

  it('niceAxisMax handles non-positive, non-finite, and magnitude normalization', () => {
    assert.equal(niceAxisMax(Number.NaN), 10);
    assert.equal(niceAxisMax(Number.POSITIVE_INFINITY), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(12), 20);
    assert.equal(niceAxisMax(7), 10);
    assert.equal(niceAxisMax(2.3), 2.5);
  });

  it('computeSafeAxisUpperBound handles empty, non-array, zero, negative, and extreme inputs', () => {
    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound('not-an-array' as unknown as readonly unknown[]), 10);
    assert.equal(computeSafeAxisUpperBound([0, -10, Number.NaN]), 10);
    assert.equal(computeSafeAxisUpperBound([50], { minMax: 100, headroomRatio: 0.1 }), 100);
    assert.equal(computeSafeAxisUpperBound([100], { minMax: 10, headroomRatio: 0.2 }), 200);
  });
});

describe('[R2] Corridor Intelligence Edge Cases (src/services/corridorIntelligence.ts)', () => {
  it('getSeasonalMultiplier handles NaN, Infinity, negative indices, and wrapping', () => {
    assert.equal(getSeasonalMultiplier(Number.NaN), 1);
    assert.equal(getSeasonalMultiplier(Number.POSITIVE_INFINITY), 1);
    assert.equal(getSeasonalMultiplier(-1), 0.76); // Dec
    assert.equal(getSeasonalMultiplier(12), 0.72); // Jan
    assert.equal(getSeasonalMultiplier(13), 0.80); // Feb
    assert.equal(getSeasonalMultiplier(5.9), 1.18); // Jun (floored)
  });

  it('classifySurgeStatus correctly classifies deltas and non-finite values', () => {
    assert.equal(classifySurgeStatus(30), 'surge');
    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(15), 'elevated');
    assert.equal(classifySurgeStatus(5), 'normal');
    assert.equal(classifySurgeStatus(-25), 'quiet');
    assert.equal(classifySurgeStatus(Number.NaN), 'normal');
    assert.equal(classifySurgeStatus(Number.POSITIVE_INFINITY), 'normal');
  });

  it('computeStationMomentum handles missing readings, partial metrics, and date options', () => {
    const station = STATIONS[0];
    assert.ok(station);

    // Missing reading
    const m1 = computeStationMomentum(station, null);
    assert.equal(m1.status, 'quiet');
    assert.equal(m1.compositeDeltaPct, -100);
    assert.equal(m1.observedAt, null);

    // Partial day_cnt reading
    const m2 = computeStationMomentum(station, { day_cnt: 1000, hour_cnt: -5, cnt_time: '2026-06-01T12:00:00Z' });
    assert.equal(m2.liveDayCount, 1000);
    assert.equal(m2.liveHourCount, 0);
    assert.equal(m2.observedAt, '2026-06-01T12:00:00Z');

    // asOfDate option fallback
    const m3 = computeStationMomentum(station, { day_cnt: 1000, hour_cnt: 100 }, { asOfDate: new Date('2026-00-15T00:00:00Z') });
    assert.ok(m3.baselineDayCount > 0);
  });

  it('calculateEcologicalImpact handles zero, negative, NaN, and fractional passages', () => {
    const impactZero = calculateEcologicalImpact(0);
    assert.equal(impactZero.totalPassages, 0);
    assert.equal(impactZero.estimatedKmCycled, 0);
    assert.equal(impactZero.co2AvoidedKg, 0);
    assert.equal(impactZero.carCommutesAvoided, 0);

    const impactBad = calculateEcologicalImpact(Number.NaN);
    assert.equal(impactBad.totalPassages, 0);

    const impactFrac = calculateEcologicalImpact(15.7);
    assert.equal(impactFrac.totalPassages, 16);
  });

  it('computeCorridorRollups handles empty lists, corrupt entries, and deterministic sorting', () => {
    const rollups = computeCorridorRollups([] as unknown as StationMomentum[]);
    assert.ok(Array.isArray(rollups));
    assert.equal(rollups.length, 6);

    const corruptRollups = computeCorridorRollups([null, undefined, { corridor: 'eu-quarter', liveDayCount: 500 }] as unknown as StationMomentum[]);
    assert.ok(Array.isArray(corruptRollups));
    const euRollup = corruptRollups.find((r) => r.corridor === 'eu-quarter');
    assert.ok(euRollup);
    assert.equal(euRollup.stationCount, 1);
  });
});
