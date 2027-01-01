import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSeasonalMultiplier,
  classifySurgeStatus,
  SEASONAL_MONTH_MULTIPLIERS,
} from '../src/services/corridorIntelligence';
import {
  niceAxisMax,
} from '../src/services/chartAxis';
import {
  STATIONS,
  calculateDistanceKm,
  isWithinBrusselsBounds,
  isValidCoordinate,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';

describe('[BFBS-EDGES-R40] Offline TS edge tests for uncovered pure helpers', () => {
  it('corridorIntelligence getSeasonalMultiplier and classifySurgeStatus handle boundary and malformed inputs', () => {
    // getSeasonalMultiplier month indexing edge cases
    assert.equal(getSeasonalMultiplier(0), SEASONAL_MONTH_MULTIPLIERS[0]);
    assert.equal(getSeasonalMultiplier(11), SEASONAL_MONTH_MULTIPLIERS[11]);
    assert.equal(getSeasonalMultiplier(12), SEASONAL_MONTH_MULTIPLIERS[0]); // wrap around
    assert.equal(getSeasonalMultiplier(-1), SEASONAL_MONTH_MULTIPLIERS[11]); // negative wrap
    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(getSeasonalMultiplier(Infinity), 1);
    assert.equal(getSeasonalMultiplier(4.7), SEASONAL_MONTH_MULTIPLIERS[4]); // floor truncation

    // classifySurgeStatus edge cases
    assert.equal(classifySurgeStatus(50), 'surge');
    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(15), 'elevated');
    assert.equal(classifySurgeStatus(10), 'elevated');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-10), 'normal');
    assert.equal(classifySurgeStatus(-25), 'quiet');
    assert.equal(classifySurgeStatus(NaN), 'normal');
    assert.equal(classifySurgeStatus(Infinity), 'normal'); // non-finite defaults to normal
  });

  it('chartAxis niceAxisMax handles extreme and zero inputs', () => {
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(-50), 10);
    assert.equal(niceAxisMax(NaN), 10);
    assert.equal(niceAxisMax(Infinity), 10);
    assert.equal(niceAxisMax(15), 20);
    assert.equal(niceAxisMax(120), 200);
    assert.equal(niceAxisMax(2500), 2500);
  });

  it('stations geometry helpers handle exact edge bounds and invalid coords', () => {
    // valid coordinate in Brussels
    const brusselsCenter = { lat: 50.8467, lng: 4.3525 };
    assert.equal(isValidCoordinate(brusselsCenter), true);
    assert.equal(isWithinBrusselsBounds(brusselsCenter), true);

    // out of bounds coordinate
    const paris = { lat: 48.8566, lng: 2.3522 };
    assert.equal(isValidCoordinate(paris), true);
    assert.equal(isWithinBrusselsBounds(paris), false);

    // invalid coordinate
    assert.equal(isValidCoordinate({ lat: NaN, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);

    // distance calculation
    const dist = calculateDistanceKm(brusselsCenter, brusselsCenter);
    assert.equal(dist, 0);

    const invalidDist = calculateDistanceKm(brusselsCenter, { lat: NaN, lng: 4.35 });
    assert.equal(invalidDist, null);
  });

  it('counterPhotos contains robust station metadata mappings', () => {
    assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);
    for (const [id, meta] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(id.length > 0);
      assert.ok(meta);
      assert.ok(typeof meta.lat === 'number');
      assert.ok(typeof meta.lng === 'number');
      assert.ok(typeof meta.district === 'string');
    }
  });
});
