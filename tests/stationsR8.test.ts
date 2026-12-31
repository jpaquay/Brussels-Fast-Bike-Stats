import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  CORRIDORS,
  CORRIDOR_MAP,
  STATIONS,
  STATION_MAP,
  VALID_COUNTERS,
  SHORT_STATION_LABELS,
  STATION_DAILY_BASELINES,
  getStationById,
  getStationsByCorridor,
  isValidCounterId,
  isValidCoordinate,
  isWithinBrusselsBounds,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds
} from '../src/data/stations.ts';

test('stations.ts dataset integrity and core constants', () => {
  assert.ok(Array.isArray(CORRIDORS) && CORRIDORS.length > 0);
  assert.ok(Array.isArray(STATIONS) && STATIONS.length > 0);
  assert.ok(typeof BRUSSELS_BOUNDS.minLat === 'number');
  assert.ok(typeof BRUSSELS_CENTER.lat === 'number');
  assert.ok(Object.keys(CORRIDOR_MAP).length === CORRIDORS.length);
  assert.ok(VALID_COUNTERS.size === STATIONS.length);
  assert.ok(Object.keys(STATION_MAP).length === STATIONS.length);
  assert.ok(Object.keys(SHORT_STATION_LABELS).length === STATIONS.length);
  assert.ok(Object.keys(STATION_DAILY_BASELINES).length === STATIONS.length);
});

test('getStationById looks up stations correctly', () => {
  const firstId = STATIONS[0].id;
  const station = getStationById(firstId);
  assert.ok(station !== undefined);
  assert.equal(station.id, firstId);

  assert.equal(getStationById('INVALID_STATION_ID'), undefined);
  assert.equal(getStationById(''), undefined);
});

test('getStationsByCorridor filters stations by corridor', () => {
  const corridorId = CORRIDORS[0].id;
  const filtered = getStationsByCorridor(corridorId);
  assert.ok(Array.isArray(filtered));
  assert.ok(filtered.length > 0);
  for (const s of filtered) {
    assert.equal(s.corridor, corridorId);
  }

  const emptyFiltered = getStationsByCorridor('non-existent-corridor' as any);
  assert.deepEqual(emptyFiltered, []);
});

test('isValidCounterId validates known counter IDs', () => {
  const firstId = STATIONS[0].id;
  assert.equal(isValidCounterId(firstId), true);
  assert.equal(isValidCounterId('NONEXISTENT'), false);
  assert.equal(isValidCounterId(''), false);
});

test('isValidCoordinate validates WGS84 coordinate pairs', () => {
  assert.equal(isValidCoordinate({ lat: 50.85, lng: 4.35 }), true);
  assert.equal(isValidCoordinate({ lat: 0, lng: 0 }), true);
  assert.equal(isValidCoordinate({ lat: -90, lng: -180 }), true);
  assert.equal(isValidCoordinate({ lat: 90, lng: 180 }), true);

  assert.equal(isValidCoordinate(null), false);
  assert.equal(isValidCoordinate(undefined), false);
  assert.equal(isValidCoordinate({}), false);
  assert.equal(isValidCoordinate({ lat: '50', lng: 4.35 }), false);
  assert.equal(isValidCoordinate({ lat: 50.85, lng: NaN }), false);
  assert.equal(isValidCoordinate({ lat: Infinity, lng: 4.35 }), false);
  assert.equal(isValidCoordinate({ lat: 91, lng: 4.35 }), false);
  assert.equal(isValidCoordinate({ lat: 50.85, lng: 181 }), false);
});

test('isWithinBrusselsBounds checks Brussels region bounds', () => {
  assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
  assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);

  // Outside Brussels bounds
  assert.equal(isWithinBrusselsBounds({ lat: 48.85, lng: 2.35 }), false); // Paris
  assert.equal(isWithinBrusselsBounds(null), false);
  assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);
});

test('calculateDistanceKm computes Haversine distance correctly', () => {
  const coordA = { lat: 50.8467, lng: 4.3525 };
  const coordB = { lat: 50.8467, lng: 4.3525 };
  assert.equal(calculateDistanceKm(coordA, coordB), 0);

  const coordC = { lat: 50.8503, lng: 4.3517 };
  const dist = calculateDistanceKm(coordA, coordC);
  assert.ok(dist !== null && dist > 0 && dist < 10);

  assert.equal(calculateDistanceKm(null, coordC), null);
  assert.equal(calculateDistanceKm(coordA, { lat: NaN, lng: 4.35 }), null);
});

test('findNearestStations returns sorted nearest stations within limit', () => {
  const nearest = findNearestStations(BRUSSELS_CENTER, STATIONS, 3);
  assert.ok(Array.isArray(nearest));
  assert.equal(nearest.length, 3);
  assert.ok(nearest[0].distanceKm <= nearest[1].distanceKm);
  assert.ok(nearest[1].distanceKm <= nearest[2].distanceKm);

  assert.deepEqual(findNearestStations(null, STATIONS, 3), []);
  assert.deepEqual(findNearestStations(BRUSSELS_CENTER, [], 3), []);
  assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, 0), []);
  assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, -1), []);
});

test('getStationBounds computes bounding box for stations', () => {
  const bounds = getStationBounds(STATIONS);
  assert.ok(bounds !== null);
  assert.ok(typeof bounds.minLat === 'number');
  assert.ok(typeof bounds.maxLat === 'number');
  assert.ok(typeof bounds.minLng === 'number');
  assert.ok(typeof bounds.maxLng === 'number');
  assert.ok(bounds.minLat <= bounds.maxLat);
  assert.ok(bounds.minLng <= bounds.maxLng);

  assert.equal(getStationBounds([]), null);
  assert.equal(getStationBounds([{ ...STATIONS[0], coordinates: { lat: NaN, lng: NaN } }] as any), null);
});
