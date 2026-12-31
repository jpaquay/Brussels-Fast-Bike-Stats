import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';

describe('ChartAxis Service Edge Tests', () => {
  it('formatAxisTick handles zero, null, undefined, and non-numeric inputs', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(null), '0');
    assert.equal(formatAxisTick(undefined), '0');
    assert.equal(formatAxisTick(''), '0');
    assert.equal(formatAxisTick('   '), '0');
    assert.equal(formatAxisTick('abc'), '0');
    assert.equal(formatAxisTick(NaN), '0');
    assert.equal(formatAxisTick(Infinity), '0');
  });

  it('formatAxisTick formats small numbers (< 1,000) correctly', () => {
    assert.equal(formatAxisTick(0.4), '0');
    assert.equal(formatAxisTick(1), '1');
    assert.equal(formatAxisTick(42), '42');
    assert.equal(formatAxisTick(-42), '-42');
    assert.equal(formatAxisTick(999), '999');
    assert.equal(formatAxisTick('750.8'), '751');
  });

  it('formatAxisTick formats thousands (k) correctly', () => {
    assert.equal(formatAxisTick(1000), '1k');
    assert.equal(formatAxisTick(1500), '1.5k');
    assert.equal(formatAxisTick(24000), '24k');
    assert.equal(formatAxisTick(-500000), '-500k');
    assert.equal(formatAxisTick('999999'), '1M');
  });

  it('formatAxisTick formats millions (M) correctly', () => {
    assert.equal(formatAxisTick(1000000), '1M');
    assert.equal(formatAxisTick(2500000), '2.5M');
    assert.equal(formatAxisTick(999000000), '999M');
    assert.equal(formatAxisTick(-123456789), '-123M');
  });

  it('formatAxisTick formats billions (B), trillions (T), and exponential scales', () => {
    assert.equal(formatAxisTick(1000000000), '1B');
    assert.equal(formatAxisTick(45000000000), '45B');
    assert.equal(formatAxisTick(1000000000000), '1T');
    assert.equal(formatAxisTick(2500000000000), '2.5T');
    assert.equal(formatAxisTick(1e16), '1e+16');
  });

  it('formatPercentAxisTick formats and clamps percentages within bounds', () => {
    assert.equal(formatPercentAxisTick(50), '50%');
    assert.equal(formatPercentAxisTick(null), '0%');
    assert.equal(formatPercentAxisTick('25.4'), '25.4%');
    assert.equal(formatPercentAxisTick(-10), '0%');
    assert.equal(formatPercentAxisTick(150), '100%');
    assert.equal(formatPercentAxisTick(75, { min: 20, max: 80 }), '75%');
    assert.equal(formatPercentAxisTick(10, { min: 20, max: 80 }), '20%');
    assert.equal(formatPercentAxisTick(90, { min: 20, max: 80 }), '80%');
    assert.equal(formatPercentAxisTick(null, { min: 10, max: 50 }), '10%');
  });

  it('niceAxisMax computes friendly ceilings >= rawMax', () => {
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-5), 10);
    assert.equal(niceAxisMax(NaN), 10);
    assert.equal(niceAxisMax(3), 5);
    assert.equal(niceAxisMax(12), 20);
    assert.equal(niceAxisMax(25), 25);
    assert.equal(niceAxisMax(48), 50);
    assert.equal(niceAxisMax(950), 1000);
  });

  it('computeSafeAxisUpperBound handles empty, negative, single-point, and normal series', () => {
    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound(['not-a-number', -10]), 10);
    assert.equal(computeSafeAxisUpperBound([0, 0, 0]), 10);
    assert.equal(computeSafeAxisUpperBound([8]), 10);
    assert.equal(computeSafeAxisUpperBound([100, 200, 350], { minMax: 500, headroomRatio: 0.1 }), 500);
    assert.equal(computeSafeAxisUpperBound([1000, 2000], { headroomRatio: 0.2 }), 2500);
  });
});
