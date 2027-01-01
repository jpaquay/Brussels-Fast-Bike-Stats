import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLang,
  interpolate,
  translate,
  localizeCorridorForLang,
  localizeCommuneForLang,
  localizeDayShortForLang,
  localizeMonthFullForLang,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} from '../src/i18n/translations.ts';
import {
  STATIONS,
  getStationById,
  getStationsByCorridor,
  isValidCounterId,
  isValidCoordinate,
  isWithinBrusselsBounds,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec, renderSwaggerHtml, renderSwaggerCss, renderSwaggerInitJs } from '../src/data/swaggerDocs.ts';

describe('[BFBS-HARDEN-R127] Offline tests: i18n/data/utils edges', () => {
  it('1. src/i18n/translations.ts — helper resilience & language normalization edges', () => {
    assert.equal(normalizeLang('fr'), 'fr');
    assert.equal(normalizeLang('invalid-lang'), DEFAULT_LANG);
    assert.equal(interpolate('Hello {name}', { name: 'R127' }), 'Hello R127');
    assert.equal(typeof translate('en', 'appTitle'), 'string');
    assert.equal(localizeCorridorForLang('en', 'eu-quarter'), 'European Quarter');
    assert.equal(localizeCommuneForLang('nl', 'Brussels'), 'Brussel');
    assert.equal(localizeDayShortForLang('fr', 'Mon'), 'Lun');
    assert.equal(localizeMonthFullForLang('en', 0), 'January');
  });

  it('2. src/data/stations.ts — station records, geo distance & bounds edges', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length >= 18);
    const station = STATIONS[0];
    assert.equal(getStationById(station.id), station);
    assert.equal(getStationById('nonexistent-id-xyz'), undefined);

    const corridorStations = getStationsByCorridor(station.corridor);
    assert.ok(corridorStations.length > 0);

    assert.equal(isValidCounterId(station.id), true);
    assert.equal(isValidCounterId('__proto__'), false);
    assert.equal(isValidCounterId(null as any), false);

    assert.equal(isValidCoordinate(station.coordinates), true);
    assert.equal(isValidCoordinate({ lat: 91, lng: 0 }), false);

    assert.equal(isWithinBrusselsBounds(station.coordinates), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);

    const dist = calculateDistanceKm({ lat: 50.85, lng: 4.35 }, { lat: 50.86, lng: 4.36 });
    assert.ok(dist !== null && dist > 0);

    const nearest = findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, 3);
    assert.ok(nearest.length <= 3);

    const bounds = getStationBounds();
    assert.ok(bounds !== null && bounds.minLat <= bounds.maxLat);
  });

  it('3. src/data/counterPhotos.ts — counter photo dataset integrity', () => {
    assert.ok(COUNTER_PHOTOS);
    for (const s of STATIONS) {
      const photoInfo = COUNTER_PHOTOS[s.id];
      assert.ok(photoInfo);
      assert.ok(typeof photoInfo.photo === 'string');
      assert.ok(photoInfo.photo.startsWith('/'));
    }
  });

  it('4. src/data/swaggerDocs.ts — OpenAPI specification & Swagger UI renderers', () => {
    assert.ok(openApiSpec);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(typeof renderSwaggerHtml() === 'string');
    assert.ok(typeof renderSwaggerCss() === 'string');
    assert.ok(typeof renderSwaggerInitJs() === 'string');
  });
});
