import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLang,
  interpolate,
  translate,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} from '../src/i18n/translations.ts';
import { STATIONS, BRUSSELS_BOUNDS } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';

describe('[BFBS-HARDEN-R132] Offline tests: i18n, data & utils edges', () => {
  it('1. i18n edge resilience and boundary normalization', () => {
    assert.equal(normalizeLang('nl-NL'), 'nl');
    assert.equal(normalizeLang('fr-BE'), 'fr');
    assert.equal(normalizeLang(null), DEFAULT_LANG);
    assert.equal(normalizeLang(undefined), DEFAULT_LANG);
    assert.equal(normalizeLang({}), DEFAULT_LANG);

    const res = interpolate('Test {val} and {missing}', { val: 123, missing: null });
    assert.equal(typeof res, 'string');
    assert.ok(res.includes('123'));

    for (const lang of SUPPORTED_LANGS) {
      assert.equal(typeof translate(lang, 'appTitle'), 'string');
    }
  });

  it('2. data stations & counter photos structural edges', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length >= 18);
    for (const st of STATIONS) {
      assert.ok(st.id);
      assert.ok(st.coordinates);
      assert.ok(typeof st.coordinates.lat === 'number');
      assert.ok(typeof st.coordinates.lng === 'number');
      assert.ok(st.coordinates.lat >= BRUSSELS_BOUNDS.minLat && st.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(st.coordinates.lng >= BRUSSELS_BOUNDS.minLng && st.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
    }

    assert.ok(COUNTER_PHOTOS);
    assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);
  });

  it('3. OpenAPI spec structural integrity and safety', () => {
    const spec = openApiSpec;
    assert.ok(spec);
    assert.equal(spec.openapi, '3.0.0');
    assert.ok(spec.info);
    assert.ok(spec.paths);
  });
});
