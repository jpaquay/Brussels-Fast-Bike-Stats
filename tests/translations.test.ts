import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLang,
  interpolate,
  translate,
  localizeCorridorForLang,
  localizeCommuneForLang,
  localizeDayShortForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  localizeMomentumForLang,
  localizeGearTipForLang,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} from '../src/i18n/translations.ts';

describe('Translations & i18n Helper Module Tests', () => {
  it('normalizeLang handles valid, case-insensitive, and invalid inputs safely', () => {
    assert.equal(normalizeLang('fr'), 'fr');
    assert.equal(normalizeLang('FR-be'), 'fr');
    assert.equal(normalizeLang('nl-NL'), 'nl');
    assert.equal(normalizeLang('EN-gb'), 'en');
    assert.equal(normalizeLang('  NL  '), 'nl');
    assert.equal(normalizeLang(null), DEFAULT_LANG);
    assert.equal(normalizeLang(undefined), DEFAULT_LANG);
    assert.equal(normalizeLang(123), DEFAULT_LANG);
    assert.equal(normalizeLang({}), DEFAULT_LANG);
    assert.equal(normalizeLang('unknown'), DEFAULT_LANG);
  });

  it('interpolate replaces valid placeholders and handles edge cases', () => {
    assert.equal(interpolate('Hello {name}, count {count}', { name: 'Alice', count: 42 }), 'Hello Alice, count 42');
    assert.equal(interpolate('Missing {unknown}', { name: 'Bob' }), 'Missing {unknown}');
    assert.equal(interpolate('Null val {val}', { val: null }), 'Null val {val}');
    assert.equal(interpolate('Undefined val {val}', { val: undefined }), 'Undefined val {val}');
    assert.equal(interpolate('NaN val {val}', { val: NaN }), 'NaN val {val}');
    assert.equal(interpolate('Inf val {val}', { val: Infinity }), 'Inf val {val}');
    assert.equal(interpolate(123 as any, { a: 1 }), '');
    assert.equal(interpolate('Hello {name}', null as any), 'Hello {name}');
  });

  it('translate retrieves and interpolates keys across supported languages with fallbacks', () => {
    const enTitle = translate('en', 'appTitle');
    assert.equal(typeof enTitle, 'string');
    assert.ok(enTitle.length > 0);

    const frTitle = translate('fr', 'appTitle');
    assert.equal(typeof frTitle, 'string');
    assert.ok(frTitle.length > 0);

    const nlTitle = translate('nl', 'appTitle');
    assert.equal(typeof nlTitle, 'string');
    assert.ok(nlTitle.length > 0);

    // Missing key returns key itself
    assert.equal(translate('en', 'nonExistentKeyXYZ' as any), 'nonExistentKeyXYZ');
  });

  it('localizeCorridorForLang localizes valid corridors across en, fr, nl', () => {
    assert.equal(localizeCorridorForLang('en', 'eu-quarter'), 'European Quarter');
    assert.equal(localizeCorridorForLang('fr', 'eu-quarter'), 'Quartier Européen');
    assert.equal(localizeCorridorForLang('nl', 'eu-quarter'), 'Europese Wijk');
    // Unknown corridor falls back to key
    assert.equal(localizeCorridorForLang('en', 'unknown-corridor'), 'unknown-corridor');
  });

  it('localizeCommuneForLang localizes communes correctly', () => {
    assert.equal(localizeCommuneForLang('en', 'Brussels'), 'Brussels');
    assert.equal(localizeCommuneForLang('fr', 'Brussels'), 'Bruxelles');
    assert.equal(localizeCommuneForLang('nl', 'Brussels'), 'Brussel');
  });

  it('localizeDayShortForLang localizes short days correctly', () => {
    assert.equal(localizeDayShortForLang('en', 'Mon'), 'Mon');
    assert.equal(localizeDayShortForLang('fr', 'Mon'), 'Lun');
    assert.equal(localizeDayShortForLang('nl', 'Mon'), 'Ma');
  });

  it('localizeMonthFullForLang returns correct full month labels and guards bounds', () => {
    assert.equal(localizeMonthFullForLang('en', 0), 'January');
    assert.equal(localizeMonthFullForLang('fr', 11), 'Décembre');
    assert.equal(localizeMonthFullForLang('nl', 5), 'Juni');
    assert.equal(localizeMonthFullForLang('en', -1), '');
    assert.equal(localizeMonthFullForLang('en', 12), '');
    assert.equal(localizeMonthFullForLang('en', NaN), '');
  });

  it('localizeWeatherConditionForLang localizes weather conditions', () => {
    assert.equal(localizeWeatherConditionForLang('en', 'Thunderstorm Warning'), 'Thunderstorm Warning');
    assert.equal(localizeWeatherConditionForLang('fr', 'Thunderstorm Warning'), 'Alerte orage');
    assert.equal(localizeWeatherConditionForLang('nl', 'Thunderstorm Warning'), 'Onweerswaarschuwing');
  });

  it('localizeMomentumForLang maps surge statuses correctly', () => {
    assert.equal(localizeMomentumForLang('en', 'surge'), translate('en', 'surgeBadge'));
    assert.equal(localizeMomentumForLang('en', 'elevated'), translate('en', 'elevatedBadge'));
    assert.equal(localizeMomentumForLang('en', 'normal'), translate('en', 'normalBadge'));
    assert.equal(localizeMomentumForLang('en', 'quiet'), translate('en', 'quietBadge'));
    assert.equal(localizeMomentumForLang('en', 'unknown'), translate('en', 'normalBadge'));
  });

  it('localizeGearTipForLang localizes tips in FR and NL, and passes through EN', () => {
    const tip = 'Pack a waterproof rain shell and mudguards.';
    assert.equal(localizeGearTipForLang('en', tip), tip);
    assert.ok(localizeGearTipForLang('fr', tip).includes('imperméable'));
    assert.ok(localizeGearTipForLang('nl', tip).includes('regenjack'));

    const windTip = 'Canal crosswind advisory (gusts up to 45 km/h)';
    assert.ok(localizeGearTipForLang('fr', windTip).includes('45 km/h'));
    assert.ok(localizeGearTipForLang('nl', windTip).includes('45 km/u'));

    assert.equal(localizeGearTipForLang('en', ''), '');
    assert.equal(localizeGearTipForLang('fr', null as any), '');
  });

  it('exports valid SUPPORTED_LANGS and DEFAULT_LANG', () => {
    assert.ok(Array.isArray(SUPPORTED_LANGS));
    assert.ok(SUPPORTED_LANGS.includes('en'));
    assert.ok(SUPPORTED_LANGS.includes('fr'));
    assert.ok(SUPPORTED_LANGS.includes('nl'));
    assert.equal(DEFAULT_LANG, 'en');
  });
});
