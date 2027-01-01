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
  localizeWeatherConditionForLang,
  localizeMomentumForLang,
  localizeGearTipForLang,
  DEFAULT_LANG,
  TRANSLATIONS,
} from '../src/i18n/translations';

import {
  STATIONS,
  CORRIDOR_MAP,
  BRUSSELS_CENTER,
  getStationById,
  getStationsByCorridor,
  isValidCounterId,
  isValidCoordinate,
  isWithinBrusselsBounds,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations';

import {
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
  computeSafeAxisUpperBound,
} from '../src/services/chartAxis';

import {
  ALLOWED_GA4_EVENTS,
  ALLOWED_GA4_PARAMS,
  ALLOWED_GA4_EVENT_SET,
  ALLOWED_GA4_PARAM_SET,
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
  trackEvent,
  setAnalyticsContext,
} from '../src/services/analytics';

describe('[BFBS-HARDEN-R69] Offline Invariant Tests for i18n, stations, chartAxis & analytics', () => {
  describe('1. i18n Placeholder, Key Parity & Localization Invariants', () => {
    it('normalizeLang handles valid, uppercase, case-insensitive, and invalid languages', () => {
      assert.equal(normalizeLang('en'), 'en');
      assert.equal(normalizeLang('FR'), 'fr');
      assert.equal(normalizeLang('nl-BE'), 'nl');
      assert.equal(normalizeLang('de'), DEFAULT_LANG);
      assert.equal(normalizeLang(null), DEFAULT_LANG);
      assert.equal(normalizeLang(undefined), DEFAULT_LANG);
      assert.equal(normalizeLang(123 as any), DEFAULT_LANG);
    });

    it('interpolate replaces placeholders correctly and guards edge cases', () => {
      assert.equal(interpolate('Hello {name}!', { name: 'Brussels' }), 'Hello Brussels!');
      assert.equal(interpolate('Count: {count}, Rate: {rate}%', { count: 42, rate: 95.5 }), 'Count: 42, Rate: 95.5%');
      assert.equal(interpolate('Missing {param}', {}), 'Missing {param}');
      assert.equal(interpolate('', { a: 1 }), '');
      assert.equal(interpolate('No placeholders', null), 'No placeholders');
    });

    it('translate retrieves keys across supported languages with fallbacks', () => {
      const enTitle = translate('en', 'dashboardTitle' as any);
      assert.equal(typeof enTitle, 'string');
      assert.ok(enTitle.length > 0);

      const frTitle = translate('fr', 'dashboardTitle' as any);
      assert.equal(typeof frTitle, 'string');
      assert.ok(frTitle.length > 0);

      const nlTitle = translate('nl', 'dashboardTitle' as any);
      assert.equal(typeof nlTitle, 'string');
      assert.ok(nlTitle.length > 0);

      // Unknown key falls back to key itself
      assert.equal(translate('en', 'unknown.key.foo.bar' as any), 'unknown.key.foo.bar');
    });

    it('localization helper functions cover corridors, communes, days, months, weather, momentum, and gear tips', () => {
      assert.equal(localizeCorridorForLang('en', 'eu-quarter'), 'European Quarter');
      assert.equal(localizeCorridorForLang('fr', 'eu-quarter'), 'Quartier Européen');
      assert.equal(localizeCorridorForLang('nl', 'eu-quarter'), 'Europese Wijk');
      assert.equal(localizeCorridorForLang('en', 'unknown'), 'unknown');

      assert.equal(localizeCommuneForLang('en', 'Brussels'), 'Brussels');
      assert.equal(localizeCommuneForLang('fr', 'Brussels'), 'Bruxelles');
      assert.equal(localizeCommuneForLang('nl', 'Brussels'), 'Brussel');

      assert.equal(localizeDayShortForLang('en', 'Mon'), 'Mon');
      assert.equal(localizeDayShortForLang('fr', 'Mon'), 'Lun');
      assert.equal(localizeDayShortForLang('nl', 'Mon'), 'Ma');

      assert.equal(localizeMonthFullForLang('en', 0), 'January');
      assert.equal(localizeMonthFullForLang('fr', 1), 'Février');
      assert.equal(localizeMonthFullForLang('nl', 2), 'Maart');
      assert.equal(localizeMonthFullForLang('en', 99), '');

      assert.equal(localizeWeatherConditionForLang('en', 'Sunny & Clear'), 'Sunny & Clear');
      assert.equal(localizeWeatherConditionForLang('fr', 'Thunderstorm Warning'), 'Alerte orage');

      assert.equal(localizeMomentumForLang('en', 'surge'), 'SURGE');
      assert.equal(localizeMomentumForLang('fr', 'surge'), 'PIC');

      assert.ok(localizeGearTipForLang('fr', 'Pack a waterproof rain shell').includes('veste imperméable'));
      assert.equal(localizeGearTipForLang('en', 'Rain shell recommended'), 'Rain shell recommended');
    });

    it('maintains structural key parity across translation dictionaries', () => {
      const enKeys = Object.keys(TRANSLATIONS.en);
      const frKeys = Object.keys(TRANSLATIONS.fr);
      const nlKeys = Object.keys(TRANSLATIONS.nl);

      assert.deepEqual(enKeys.sort(), frKeys.sort());
      assert.deepEqual(enKeys.sort(), nlKeys.sort());
    });
  });

  describe('2. Station Metadata Integrity & Spatial Helpers', () => {
    it('contains valid stations dataset with unique IDs and coordinates within Brussels bounds', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 10);

      const ids = new Set<string>();
      for (const station of STATIONS) {
        assert.ok(station.id, 'Station must have ID');
        assert.equal(ids.has(station.id), false, `Station ID ${station.id} must be unique`);
        ids.add(station.id);

        assert.ok(station.street, `Station ${station.id} must have street`);
        assert.ok(station.commune, `Station ${station.id} must have commune`);
        assert.ok(station.postalCode, `Station ${station.id} must have postalCode`);
        assert.ok(station.corridor, `Station ${station.id} must have corridor`);
        assert.ok(CORRIDOR_MAP[station.corridor], `Station ${station.id} corridor must be valid`);

        assert.ok(isValidCoordinate(station.coordinates), `Station ${station.id} coordinates must be valid`);
        assert.equal(isWithinBrusselsBounds(station.coordinates), true, `Station ${station.id} must be within Brussels bounds`);
      }
    });

    it('station lookup and spatial utility functions operate correctly', () => {
      const first = STATIONS[0];
      assert.equal(getStationById(first.id), first);
      assert.equal(getStationById('NON_EXISTENT'), undefined);

      const corridorStations = getStationsByCorridor(first.corridor);
      assert.ok(corridorStations.length > 0);
      assert.equal(corridorStations.every(s => s.corridor === first.corridor), true);

      assert.equal(isValidCounterId(first.id), true);
      assert.equal(isValidCounterId('INVALID!'), false);

      assert.equal(isValidCoordinate({ lat: 50.84, lng: 4.35 }), true);
      assert.equal(isValidCoordinate({ lat: 999, lng: 4.35 }), false);

      const dist = calculateDistanceKm(BRUSSELS_CENTER, first.coordinates);
      assert.equal(typeof dist, 'number');
      assert.ok(dist >= 0);

      const nearest = findNearestStations(BRUSSELS_CENTER, STATIONS, 3);
      assert.equal(nearest.length, 3);

      const bounds = getStationBounds(STATIONS);
      assert.ok(bounds !== null);
      assert.ok(typeof bounds.minLat === 'number');
      assert.ok(typeof bounds.maxLng === 'number');
    });
  });

  describe('3. chartAxis Formatting & Domain Bound Invariants', () => {
    it('formatAxisTick handles zero, negative, extreme values, and scale suffixes', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(-0), '0');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(Infinity), '0');
      assert.equal(formatAxisTick(null), '0');
      assert.equal(formatAxisTick(500), '500');
      assert.equal(formatAxisTick(-500), '-500');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(2500000), '2.5M');
      assert.equal(formatAxisTick(3500000000), '3.5B');
      assert.equal(formatAxisTick(4200000000000), '4.2T');
    });

    it('formatPercentAxisTick and niceAxisMax handle clamping and scale ceilings', () => {
      assert.equal(formatPercentAxisTick(45.5, { min: 0, max: 100 }), '45.5%');
      assert.equal(formatPercentAxisTick(120, { min: 0, max: 100 }), '100%');
      assert.equal(formatPercentAxisTick(-20, { min: 0, max: 100 }), '0%');

      assert.equal(niceAxisMax(45), 50);
      assert.equal(niceAxisMax(850), 1000);
      assert.equal(niceAxisMax(0), 10);
      assert.equal(niceAxisMax(-5), 10);
    });

    it('computeSafeAxisUpperBound handles empty arrays, non-finite elements, and headroom', () => {
      assert.equal(computeSafeAxisUpperBound([]), 10);
      assert.equal(computeSafeAxisUpperBound([NaN, Infinity, 'abc']), 10);
      assert.equal(computeSafeAxisUpperBound([100, 400], { headroomRatio: 0.2 }), 500);
    });
  });

  describe('4. Analytics Event Schema Validation & Sanitization Invariants', () => {
    it('defines comprehensive ALLOWED_GA4_EVENTS and ALLOWED_GA4_PARAMS', () => {
      assert.ok(Array.isArray(ALLOWED_GA4_EVENTS));
      assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
      assert.ok(ALLOWED_GA4_EVENTS.includes('station_open'));
      assert.ok(ALLOWED_GA4_EVENTS.includes('language_change'));

      assert.ok(Array.isArray(ALLOWED_GA4_PARAMS));
      assert.ok(ALLOWED_GA4_PARAMS.includes('ui_lang'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('station_id'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('corridor_id'));

      assert.equal(ALLOWED_GA4_EVENT_SET.has('tab_switch'), true);
      assert.equal(ALLOWED_GA4_EVENT_SET.has('unauthorized_event'), false);
      assert.equal(ALLOWED_GA4_PARAM_SET.has('ui_lang'), true);
      assert.equal(ALLOWED_GA4_PARAM_SET.has('secret_token'), false);
    });

    it('isLikelyPii detects emails, IP addresses, and JWT tokens correctly', () => {
      assert.equal(isLikelyPii('user@example.com'), true);
      assert.equal(isLikelyPii('192.168.1.1'), true);
      assert.equal(isLikelyPii('2001:db8::1'), true);
      assert.equal(isLikelyPii('eyJhGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
      assert.equal(isLikelyPii('eu-quarter'), false);
      assert.equal(isLikelyPii('CB1101'), false);
      assert.equal(isLikelyPii(''), false);
    });

    it('sanitizeAnalyticsValue and sanitizeAnalyticsParams scrub and validate parameters', () => {
      assert.equal(sanitizeAnalyticsValue('EU-Quarter Axis!'), 'eu-quarter-axis-');
      assert.equal(sanitizeAnalyticsValue(null), '');
      assert.equal(sanitizeAnalyticsValue(NaN), '');

      const clean = sanitizeAnalyticsParams('station_open', {
        station_id: 'CB1101',
        corridor_id: 'eu-quarter',
        ui_lang: 'en',
        unauthorized_param: 'hack',
        email: 'test@example.com',
      });

      assert.equal(clean.station_id, 'cb1101');
      assert.equal(clean.corridor_id, 'eu-quarter');
      assert.equal(clean.ui_lang, 'en');
      assert.equal(clean.unauthorized_param, undefined);
      assert.equal(clean.email, undefined);
    });

    it('trackEvent and setAnalyticsContext execute safely without throwing', () => {
      assert.doesNotThrow(() => {
        trackEvent('tab_switch', { tab_name: 'dashboard', ui_lang: 'en' });
        trackEvent('station_open', { station_id: 'CB1101' });
        setAnalyticsContext({ ui_lang: 'en', ui_theme: 'dark' });
      });
    });
  });
});
