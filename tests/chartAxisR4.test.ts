import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';

describe('ChartAxis R4 Comprehensive Edge Tests', () => {
  describe('formatAxisTick', () => {
    it('formats zero, null, undefined, and non-finite values safely', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(-0), '0');
      assert.equal(formatAxisTick(null), '0');
      assert.equal(formatAxisTick(undefined), '0');
      assert.equal(formatAxisTick(Number.NaN), '0');
      assert.equal(formatAxisTick(Number.POSITIVE_INFINITY), '0');
      assert.equal(formatAxisTick(Number.NEGATIVE_INFINITY), '0');
      assert.equal(formatAxisTick('invalid'), '0');
      assert.equal(formatAxisTick(''), '0');
      assert.equal(formatAxisTick({}), '0');
    });

    it('formats numbers under 1,000 correctly', () => {
      assert.equal(formatAxisTick(1), '1');
      assert.equal(formatAxisTick(42), '42');
      assert.equal(formatAxisTick(999), '999');
      assert.equal(formatAxisTick(-42), '-42');
      assert.equal(formatAxisTick(42.6), '43');
      assert.equal(formatAxisTick(0.4), '0');
    });

    it('formats numbers in thousands (k) correctly', () => {
      assert.equal(formatAxisTick(1000), '1k');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(9999), '10k');
      assert.equal(formatAxisTick(999999), '1M');
      assert.equal(formatAxisTick(-54000), '-54k');
    });

    it('formats numbers in millions (M), billions (B), trillions (T) and beyond', () => {
      assert.equal(formatAxisTick(1_000_000), '1M');
      assert.equal(formatAxisTick(2_500_000), '2.5M');
      assert.equal(formatAxisTick(1_000_000_000), '1B');
      assert.equal(formatAxisTick(4_200_000_000), '4.2B');
      assert.equal(formatAxisTick(1_000_000_000_000), '1T');
      assert.equal(formatAxisTick(1e15), '1e+15');
      assert.equal(formatAxisTick(1e308), '1e+308');
    });

    it('parses numeric string inputs correctly', () => {
      assert.equal(formatAxisTick('2500'), '2.5k');
      assert.equal(formatAxisTick('  500000  '), '500k');
    });
  });

  describe('formatPercentAxisTick', () => {
    it('formats percentages with default bounds (0-100)', () => {
      assert.equal(formatPercentAxisTick(0), '0%');
      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(100), '100%');
      assert.equal(formatPercentAxisTick(-15), '0%'); // clamped to min 0
      assert.equal(formatPercentAxisTick(150), '100%'); // clamped to max 100
      assert.equal(formatPercentAxisTick(null), '0%');
    });

    it('supports custom min and max options', () => {
      assert.equal(formatPercentAxisTick(50, { min: 20, max: 80 }), '50%');
      assert.equal(formatPercentAxisTick(10, { min: 20, max: 80 }), '20%'); // clamped to min 20
      assert.equal(formatPercentAxisTick(90, { min: 20, max: 80 }), '80%'); // clamped to max 80
    });

    it('handles invalid or reversed options safely', () => {
      assert.equal(formatPercentAxisTick(45, { min: Number.NaN, max: Number.NaN }), '45%');
      assert.equal(formatPercentAxisTick(90, { min: 80, max: 20 }), '90%');
    });
  });

  describe('niceAxisMax', () => {
    it('returns default ceiling for non-positive or non-finite inputs', () => {
      assert.equal(niceAxisMax(0), 10);
      assert.equal(niceAxisMax(-50), 10);
      assert.equal(niceAxisMax(Number.NaN), 10);
      assert.equal(niceAxisMax(Number.POSITIVE_INFINITY), 10);
    });

    it('computes nice human-friendly axis ceilings', () => {
      assert.equal(niceAxisMax(3), 5);
      assert.equal(niceAxisMax(14), 20);
      assert.equal(niceAxisMax(22), 25);
      assert.equal(niceAxisMax(45), 50);
      assert.equal(niceAxisMax(85), 100);
      assert.equal(niceAxisMax(1500), 2000);
    });
  });

  describe('computeSafeAxisUpperBound', () => {
    it('handles empty, non-array, and invalid series inputs', () => {
      assert.equal(computeSafeAxisUpperBound([]), 10);
      assert.equal(computeSafeAxisUpperBound(null as any), 10);
      assert.equal(computeSafeAxisUpperBound(['abc', Number.NaN, null]), 10);
    });

    it('computes safe upper bound with headroom and custom options', () => {
      const bound = computeSafeAxisUpperBound([10, 20, 80], { minMax: 10, headroomRatio: 0.1 });
      assert.ok(bound >= 88);
      assert.ok(Number.isFinite(bound));
    });

    it('handles all-zero or all-negative arrays gracefully', () => {
      assert.equal(computeSafeAxisUpperBound([0, 0, -5], { minMax: 15 }), 15);
    });
  });
});
