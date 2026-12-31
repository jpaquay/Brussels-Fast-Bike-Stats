import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATIONS,
  isValidCounterId,
  isValidCoordinate,
  isWithinBrusselsBounds,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations';
import {
  sanitizeDateRange,
  isQuotaError,
} from '../src/services/historyStorage';
import {
  computeCorridorRollups,
  getTopMovers,
} from '../src/services/corridorIntelligence';

describe('[BFBS-EDGES-R37] Additional Offline TS Edge Tests for Pure Helpers', () => {
  it('stations utility helpers handle edge coordinates and bounds', () => {
    assert.equal(isValidCounterId('CB1101'), true);
    assert.equal(isValidCounterId('INVALID'), false);
    assert.equal(isValidCounterId(''), false);
    assert.equal(isValidCounterId(null as any), false);

    assert.equal(isValidCoordinate({ lat: 50.84, lng: 4.35 }), true);
    assert.equal(isValidCoordinate({ lat: 91, lng: 4.35 }), false);
    assert.equal(isValidCoordinate({ lat: 50.84, lng: 181 }), false);
    assert.equal(isValidCoordinate(null as any), false);

    assert.equal(isWithinBrusselsBounds({ lat: 50.84, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 4.35 }), false);

    const dist = calculateDistanceKm({ lat: 50.84, lng: 4.35 }, { lat: 50.85, lng: 4.36 });
    assert.ok(dist > 0 && dist < 10);

    const nearest = findNearestStations({ lat: 50.8467, lng: 4.3525 }, STATIONS, 3);
    assert.equal(nearest.length, 3);

    const bounds = getStationBounds(STATIONS.slice(0, 3));
    assert.ok(bounds !== null && bounds.minLat <= bounds.maxLat);
    assert.ok(bounds !== null && bounds.minLng <= bounds.maxLng);

    const emptyBounds = getStationBounds([]);
    assert.equal(emptyBounds, null);
  });

  it('historyStorage helpers sanitize date ranges and detect quota errors safely', () => {
    const sanitized = sanitizeDateRange('20250101', '20251231');
    assert.equal(sanitized.startDate, '20250101');
    assert.equal(sanitized.endDate, '20251231');

    const invalid = sanitizeDateRange('bad-date', 'another-bad');
    assert.ok(typeof invalid.startDate === 'string');

    assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
    assert.equal(isQuotaError({ code: 'ENOSPC' }), true);
    assert.equal(isQuotaError(new Error('Normal error')), false);
    assert.equal(isQuotaError(null), false);
  });

  it('corridorIntelligence rollups and movers handle empty or sparse data', () => {
    const rollups = computeCorridorRollups([]);
    assert.ok(Array.isArray(rollups));

    const movers = getTopMovers([], 5);
    assert.deepEqual(movers, []);
  });
});
