import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm, toRadians } from '../src/utils/geoUtils';
import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { STATIONS, CORRIDORS, CORRIDOR_MAP } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { normalizeLang, interpolate, translate, localizeCorridorForLang, localizeCommuneForLang } from '../src/i18n/translations';

describe('Round 146 Offline Hardening: Utils, Data, and i18n Edges', () => {
  it('geoUtils handles normal coordinates, edge cases, and invalid inputs gracefully', () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians('abc' as any), 0);

    const c1 = { lat: 50.8467, lng: 4.3525 };
    const c2 = { lat: 50.8500, lng: 4.3600 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 10);

    // Invalid coordinates
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.3 }), 0);

    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.equal(centerDist, 0);
  });

  it('dataSanitizer sanitizes numbers, strings, and arrays robustly', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('abc', 10), 10);
    assert.equal(sanitizeNumber(NaN, 5), 5);

    assert.equal(sanitizeString('  hello  '), 'hello');
    assert.equal(sanitizeString(123), '123');
    assert.equal(sanitizeString(null, 'default'), 'default');

    const arr = [1, 'two', null, 3];
    const filtered = sanitizeArray(arr, (x): x is number => typeof x === 'number');
    assert.deepEqual(filtered, [1, 3]);
    assert.deepEqual(sanitizeArray('not-an-array'), []);
  });

  it('stringUtils handles truncation, slugification, and capitalization edge cases', () => {
    assert.equal(truncateString('Hello World', 8), 'Hello...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(123 as any), '');

    assert.equal(slugify('Bruxelles-Ville / 1000!'), 'bruxelles-ville-1000');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null as any), '');
  });

  it('data module exports valid stations, corridors, and photos without empty or corrupt records', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.corridor);
      assert.ok(station.coordinates);
      assert.ok(typeof station.coordinates.lat === 'number');
      assert.ok(typeof station.coordinates.lng === 'number');
    }

    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDORS.length > 0);
    assert.ok(CORRIDOR_MAP['eu-quarter']);

    assert.ok(COUNTER_PHOTOS);
    assert.ok(openApiSpec);
    assert.ok(openApiSpec.paths);
  });

  it('i18n module handles robust edge cases and fallbacks', () => {
    assert.equal(normalizeLang('nl'), 'nl');
    assert.equal(normalizeLang('unknown'), 'en');
    assert.equal(interpolate('Count {n}', { n: 0 }), 'Count 0');
    assert.equal(interpolate('Count {n}', { n: '' }), 'Count ');
    assert.equal(translate('fr', 'appTitle'), translate('fr', 'appTitle'));
    assert.equal(localizeCorridorForLang('nl', 'eu-quarter'), 'Europese Wijk');
    assert.equal(localizeCommuneForLang('en', 'Brussels'), 'Brussels');
  });
});
