import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLang,
  interpolate,
  translate,
  DEFAULT_LANG,
} from '../src/i18n/translations.ts';
import {
  getStationById,
  isValidCounterId,
  getStationsByCorridor,
} from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';
import {
  sanitizeHistoryRecords,
} from '../src/services/historyStorage.ts';
import {
  computeCorridorIntelligence,
} from '../src/services/corridorIntelligence.ts';
import {
  formatAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis.ts';

describe('[BFBS-HARDEN-R142] Offline tests: i18n, data & utils edges', () => {
  it('i18n normalizeLang robustly handles exotic, malformed, and prototype inputs', () => {
    assert.equal(normalizeLang('fr-BE'), 'fr');
    assert.equal(normalizeLang('NL-NL'), 'nl');
    assert.equal(normalizeLang('en_GB.UTF-8'), 'en');
    assert.equal(normalizeLang('de-DE'), DEFAULT_LANG); // unsupported fallback
    assert.equal(normalizeLang(''), DEFAULT_LANG);
    assert.equal(normalizeLang({ toString: () => 'fr' } as any), DEFAULT_LANG);
    assert.equal(normalizeLang(['nl'] as any), DEFAULT_LANG);
    assert.equal(normalizeLang({ __proto__: null, lang: 'fr' } as any), DEFAULT_LANG);
    assert.equal(normalizeLang(NaN as any), DEFAULT_LANG);
  });

  it('i18n interpolate safely handles malformed placeholders, nested values and prototype keys', () => {
    assert.equal(interpolate('Hello {name}', { name: 'Brussels' }), 'Hello Brussels');
    assert.equal(interpolate('Hello {__proto__}', { __proto__: 'injected' }), 'Hello {__proto__}');
    assert.equal(interpolate('Missing {', { name: 'Brussels' }), 'Missing {');
    assert.equal(interpolate('Missing }', { name: 'Brussels' }), 'Missing }');
    assert.equal(interpolate('Nested {val}', { val: 42 }), 'Nested 42');
    assert.equal(interpolate(null as any, { name: 'Brussels' }), '');
  });

  it('i18n translate handles invalid keys, language fallbacks and malformed inputs', () => {
    const res = translate('fr', 'appTitle');
    assert.equal(typeof res, 'string');
    assert.ok(res.length > 0);

    // Missing key returns key
    assert.equal(translate('en', 'nonExistentKey12345' as any), 'nonExistentKey12345');
    // Invalid lang falls back to default
    assert.equal(translate('xx' as any, 'appTitle'), translate(DEFAULT_LANG, 'appTitle'));
  });

  it('stations registry lookups defend against prototype pollution, nulls and edge values', () => {
    assert.equal(getStationById('__proto__'), undefined);
    assert.equal(getStationById('constructor'), undefined);
    assert.equal(getStationById('prototype'), undefined);
    assert.equal(getStationById(null as any), undefined);
    assert.equal(getStationById(''), undefined);

    assert.equal(isValidCounterId('__proto__'), false);
    assert.equal(isValidCounterId('CB1101'), true);
    assert.equal(isValidCounterId(null as any), false);

    const corridors = getStationsByCorridor('__proto__' as any);
    assert.deepEqual(corridors, []);
  });

  it('counterPhotos registry provides robust lookup and validates zero leaks', () => {
    const photo = COUNTER_PHOTOS['CB1101'];
    assert.ok(photo);
    assert.equal(typeof photo?.photo, 'string');
    assert.equal(COUNTER_PHOTOS['__proto__' as any], undefined);

    // Verify zero hardcoded secrets or credentials in counter photos or stations
    const rawPhotos = JSON.stringify(COUNTER_PHOTOS);
    assert.equal(rawPhotos.includes('AIzaSy'), false);
    assert.equal(rawPhotos.includes('ghp_'), false);
    assert.equal(rawPhotos.includes('sk-'), false);
  });

  it('swaggerDocs openApiSpec is valid JSON and contains zero credentials', () => {
    const specStr = JSON.stringify(openApiSpec);
    assert.ok(specStr.length > 100);
    assert.equal(specStr.includes('AIzaSy'), false);
    assert.equal(specStr.includes('ghp_'), false);
    assert.equal(specStr.includes('sk-'), false);
    assert.equal(specStr.includes('192.168.'), false);
  });

  it('historyStorage and corridorIntelligence handle corrupt and edge records', () => {
    const sanitized = sanitizeHistoryRecords([
      { date: '2026-06-01', count: 1500 },
      { date: 'invalid-date', count: NaN },
      { __proto__: { polluted: true }, date: '2026-06-02', count: -500 },
    ], 'CB1101');
    assert.ok(typeof sanitized === 'object');

    const rollup = computeCorridorIntelligence({});
    assert.ok(rollup);
    assert.equal(rollup.corridors.length, 6);
  });

  it('chartAxis helpers handle extreme scales and zero ranges', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(1500000), '1.5M');
    assert.equal(niceAxisMax(0), 10);
  });
});
