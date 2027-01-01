import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeLang,
  interpolate,
  translate,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} from '../src/i18n/translations.ts';

import {
  STATIONS,
  BRUSSELS_BOUNDS,
  CORRIDORS,
  CORRIDOR_MAP,
} from '../src/data/stations.ts';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec, renderSwaggerInitJs } from '../src/data/swaggerDocs.ts';

describe('[BFBS-HARDEN-R137] Offline tests: i18n, data & utils edges', () => {
  it('1. src/i18n/translations.ts edge resilience and normalization', () => {
    assert.equal(normalizeLang('nl-NL'), 'nl');
    assert.equal(normalizeLang('fr-BE'), 'fr');
    assert.equal(normalizeLang('EN-GB'), 'en');
    assert.equal(normalizeLang('de-DE'), DEFAULT_LANG);
    assert.equal(normalizeLang(null), DEFAULT_LANG);
    assert.equal(normalizeLang(undefined), DEFAULT_LANG);
    assert.equal(normalizeLang({}), DEFAULT_LANG);
    assert.equal(normalizeLang(123), DEFAULT_LANG);

    const interpolated = interpolate('Hello {name}, count is {count}', {
      name: 'Cyclist',
      count: 42,
    });
    assert.ok(interpolated.includes('Cyclist'));
    assert.ok(interpolated.includes('42'));

    const missingVar = interpolate('Value: {missing}', {});
    assert.equal(typeof missingVar, 'string');

    const throwingGetter = interpolate('Test {prop}', {
      get prop(): string {
        throw new Error('hostile');
      },
    });
    assert.equal(typeof throwingGetter, 'string');

    const protoPollution = interpolate('Test {__proto__}', {
      __proto__: 'polluted',
    });
    assert.equal(typeof protoPollution, 'string');

    for (const lang of SUPPORTED_LANGS) {
      assert.equal(typeof translate(lang, 'appTitle'), 'string');
    }
    assert.equal(translate('en' as any, 'nonExistentKey12345' as any), 'nonExistentKey12345');
  });

  it('2. src/data/stations.ts structural integrity and geo boundaries', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length >= 18);

    const seenIds = new Set<string>();
    for (const st of STATIONS) {
      assert.ok(st.id);
      assert.equal(seenIds.has(st.id), false);
      seenIds.add(st.id);

      assert.ok(st.coordinates);
      assert.equal(typeof st.coordinates.lat, 'number');
      assert.equal(typeof st.coordinates.lng, 'number');
      assert.ok(st.coordinates.lat >= BRUSSELS_BOUNDS.minLat && st.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(st.coordinates.lng >= BRUSSELS_BOUNDS.minLng && st.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
      assert.ok(st.corridor);
      assert.ok(CORRIDOR_MAP[st.corridor]);
    }

    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDORS.length >= 6);
  });

  it('3. src/data/counterPhotos.ts dataset parity', () => {
    assert.ok(COUNTER_PHOTOS);
    const photoKeys = Object.keys(COUNTER_PHOTOS);
    assert.ok(photoKeys.length >= 18);
    for (const id of photoKeys) {
      const entry = COUNTER_PHOTOS[id];
      assert.ok(entry);
      assert.equal(typeof entry.photo, 'string');
      assert.ok(entry.photo.endsWith('.webp'));
    }
  });

  it('4. src/data/swaggerDocs.ts OpenAPI specification and DOM isolation', () => {
    const spec = openApiSpec;
    assert.ok(spec);
    assert.equal(spec.openapi, '3.0.0');
    assert.ok(spec.info);
    assert.equal(typeof spec.info.title, 'string');
    assert.ok(spec.paths);

    const initJs = renderSwaggerInitJs();
    assert.equal(typeof initJs, 'string');
    assert.ok(initJs.includes('SwaggerUIBundle'));
  });
});
