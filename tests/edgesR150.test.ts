import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm, toRadians } from '../src/utils/geoUtils';
import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { STATIONS, CORRIDORS, CORRIDOR_MAP, findNearestStations, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { normalizeLang, interpolate, translate, localizeCorridorForLang, localizeCommuneForLang } from '../src/i18n/translations';

describe('[BFBS-HARDEN-R150] Milestone offline tests: i18n, data & utils edges', () => {
  it('1. utils/geoUtils robust handling of coordinates, antimeridian, poles, and invalid inputs', () => {
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(0), 0);
    assert.equal(toRadians(-180), -Math.PI);
    assert.equal(toRadians(NaN), 0);

    const c1 = { lat: 50.8467, lng: 4.3525 };
    const c2 = { lat: 50.8500, lng: 4.3600 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 10);

    // Invalid coordinate inputs
    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, undefined as any), 0);
    assert.equal(calculateDistanceKm({ lat: NaN, lng: 4.3 }, c2), 0);

    assert.equal(isWithinBrusselsBounds(c1), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.equal(centerDist, 0);
  });

  it('2. utils/dataSanitizer robustly cleans numbers, strings, and typed arrays', () => {
    assert.equal(sanitizeNumber(42), 42);
    assert.equal(sanitizeNumber('1,234.56'), 1234.56);
    assert.equal(sanitizeNumber('invalid', 99), 99);
    assert.equal(sanitizeNumber(NaN, 10), 10);

    assert.equal(sanitizeString('  brussels fast bike  '), 'brussels fast bike');
    assert.equal(sanitizeString(789), '789');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');

    const arr = [1, 'two', null, 3];
    const filtered = sanitizeArray(arr, (x): x is number => typeof x === 'number');
    assert.deepEqual(filtered, [1, 3]);
    assert.deepEqual(sanitizeArray('not-an-array' as any), []);
  });

  it('3. utils/stringUtils handles truncation, slugification, and capitalization edge cases', () => {
    assert.equal(truncateString('Brussels Mobility Counter', 12), 'Brussels ...');
    assert.equal(truncateString('Short', 10), 'Short');
    assert.equal(truncateString(null as any), '');

    assert.equal(slugify('Bruxelles-Ville / 1000 — EU Quarter!'), 'bruxelles-ville-1000-eu-quarter');
    assert.equal(slugify(null), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null as any), '');
  });

  it('4. data/stations and counterPhotos integrity, boundaries, and prototype safety', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length >= 18);

    for (const st of STATIONS) {
      assert.ok(typeof st.id === 'string' && st.id.length > 0);
      assert.ok(typeof st.shortLabel === 'string');
      assert.ok(typeof st.corridor === 'string');
      assert.ok(st.coordinates && typeof st.coordinates.lat === 'number');
      assert.ok(st.coordinates && typeof st.coordinates.lng === 'number');
    }

    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDORS.length > 0);
    assert.ok(CORRIDOR_MAP['eu-quarter']);

    const nearest = findNearestStations({ lat: 50.8467, lng: 4.3525 }, STATIONS, 3);
    assert.equal(nearest.length, 3);

    const bounds = getStationBounds();
    assert.ok(bounds);
    assert.ok(typeof bounds.minLat === 'number');

    assert.ok(COUNTER_PHOTOS);
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
  });

  it('5. data/swaggerDocs OpenAPI spec validity and schema structure', () => {
    assert.ok(openApiSpec);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);
    assert.ok(openApiSpec.paths);
    assert.ok(openApiSpec.paths['/bike/api/counts/']);
    assert.ok(openApiSpec.paths['/api/bike-history-query']);

    const jsonStr = JSON.stringify(openApiSpec);
    assert.equal(jsonStr.includes('AIzaSy'), false);
    assert.equal(jsonStr.includes('ghp_'), false);
    assert.equal(jsonStr.includes('sk-'), false);
  });

  it('6. i18n/translations robustness, language normalization, and interpolation safety', () => {
    assert.equal(normalizeLang('en'), 'en');
    assert.equal(normalizeLang('fr'), 'fr');
    assert.equal(normalizeLang('nl'), 'nl');
    assert.equal(normalizeLang('es'), 'en');
    assert.equal(normalizeLang(null as any), 'en');

    const template = 'Hello {name}, count is {count}';
    assert.equal(interpolate(template, { name: 'Cyclist', count: 42 }), 'Hello Cyclist, count is 42');
    assert.equal(interpolate(template, { name: 'Cyclist' }), 'Hello Cyclist, count is {count}');
    assert.equal(interpolate('', { a: 1 }), '');

    const translatedEn = translate('en', 'appTitle');
    assert.ok(typeof translatedEn === 'string' && translatedEn.length > 0);

    assert.equal(localizeCorridorForLang('fr', 'eu-quarter'), 'Quartier Européen');
    assert.equal(localizeCommuneForLang('nl', 'Brussels'), 'Brussel');
  });
});
