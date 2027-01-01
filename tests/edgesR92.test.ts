import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DEFAULT_LANG,
  LANG_LABELS,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  MONTH_FULL_LABELS,
  MONTH_LABELS,
  SUPPORTED_LANGS,
  interpolate,
  localizeGearTipForLang,
  localizeMomentumForLang,
  normalizeLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import {
  BRUSSELS_CENTER,
  CORRIDORS,
  STATION_MAP,
  STATIONS,
  VALID_COUNTERS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  getStationById,
  isValidCounterId,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerCss, renderSwaggerHtml, renderSwaggerInitJs } from '../src/data/swaggerDocs';

function withMockBrowser<T>(
  opts: {
    href?: string;
    search?: string;
    hash?: string;
    storage?: Record<string, string | null>;
    language?: string;
    languages?: string[];
  },
  fn: () => T,
): T {
  const origWindow = (globalThis as any).window;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origNav = (globalThis as any).navigator;
  try {
    (globalThis as any).window = {
      location: {
        href: opts.href ?? `https://example.invalid/${opts.search ?? ''}${opts.hash ?? ''}`,
        search: opts.search ?? '',
        hash: opts.hash ?? '',
      },
      localStorage: {
        getItem: (key: string) =>
          opts.storage && Object.prototype.hasOwnProperty.call(opts.storage, key)
            ? opts.storage[key]
            : null,
        setItem: () => {},
      },
    };
    if (opts.language !== undefined || opts.languages !== undefined) {
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          language: opts.language,
          languages: opts.languages,
        },
        configurable: true,
        writable: true,
      });
    }
    return fn();
  } finally {
    if (origWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = origWindow;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete (globalThis as any).navigator;
    if (!origNavDesc && origNav !== undefined) (globalThis as any).navigator = origNav;
  }
}

function captureI18nContext(lang: SupportedLang): ReturnType<typeof useI18n> {
  let captured: ReturnType<typeof useI18n> | null = null;
  withMockBrowser({ search: `?lang=${lang}` }, () => {
    const Probe = () => {
      captured = useI18n();
      return React.createElement('span', null, captured.lang);
    };
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
  });
  assert.ok(captured, 'Expected I18nContext to be captured');
  return captured!;
}

describe('[BFBS-HARDEN-R92] Deep audit: i18n & data edge-case hardening', () => {
  describe('1. src/i18n/translations.ts — metadata immutability', () => {
    it('deeply freezes exported language metadata and month label tables', () => {
      assert.equal(Object.isFrozen(SUPPORTED_LANGS), true);
      assert.equal(Object.isFrozen(LANG_LOCALES), true);
      assert.equal(Object.isFrozen(LANG_LABELS), true);
      assert.equal(Object.isFrozen(MONTH_LABELS), true);
      assert.equal(Object.isFrozen(MONTH_FULL_LABELS), true);

      for (const lang of SUPPORTED_LANGS) {
        assert.equal(Object.isFrozen(LANG_LABELS[lang]), true);
        assert.equal(Object.isFrozen(MONTH_LABELS[lang]), true);
        assert.equal(Object.isFrozen(MONTH_FULL_LABELS[lang]), true);
      }

      assert.throws(() => {
        (SUPPORTED_LANGS as unknown as string[]).push('de');
      }, TypeError);
      assert.throws(() => {
        (LANG_LOCALES as Record<string, string>).de = 'de-DE';
      }, TypeError);
      assert.throws(() => {
        (MONTH_LABELS.fr as unknown as string[])[0] = 'Mut';
      }, TypeError);
    });
  });

  describe('2. src/i18n/translations.ts — BCP-47 singleton subtags & linear-time safety', () => {
    it('accepts valid RFC 5646 extension and private-use singleton subtags', () => {
      assert.equal(normalizeLang('fr-x-custom'), 'fr');
      assert.equal(normalizeLang('FR-X-A'), 'fr');
      assert.equal(normalizeLang('en-u-ca-gregory'), 'en');
      assert.equal(normalizeLang('nl-t-en'), 'nl');
      assert.equal(normalizeLang('nl-u-co-search-x-local'), 'nl');
      assert.equal(normalizeLang('  fr-Latn-BE  '), 'fr');
      assert.equal(normalizeLang('en-150'), 'en');
    });

    it('rejects bare trailing singletons, adjacent extension singletons, and malformed tags without ReDoS', () => {
      assert.equal(normalizeLang('nl-x'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-u'), DEFAULT_LANG);
      assert.equal(normalizeLang('en-u-t-en'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-x-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr--be'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr_BE'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-x-toolongsubtag'), DEFAULT_LANG);
      assert.equal(normalizeLang(`en-${'ab-'.repeat(40)}!`), DEFAULT_LANG);
      assert.equal(normalizeLang(`fr-${'a-'.repeat(500)}!`), DEFAULT_LANG);
      assert.equal(normalizeLang('__proto__'), DEFAULT_LANG);
      assert.equal(normalizeLang('constructor'), DEFAULT_LANG);
    });
  });

  describe('3. src/i18n/translations.ts — momentum normalization, wind tip contract & interpolate safety', () => {
    it('normalizes casing and surrounding whitespace in localizeMomentumForLang', () => {
      assert.equal(localizeMomentumForLang('en', 'SURGE'), translate('en', 'surgeBadge'));
      assert.equal(localizeMomentumForLang('fr', '  elevated  '), translate('fr', 'elevatedBadge'));
      assert.equal(localizeMomentumForLang('nl', 'QUIET'), translate('nl', 'quietBadge'));
      assert.equal(localizeMomentumForLang('en', ' Normal '), translate('en', 'normalBadge'));
      assert.equal(localizeMomentumForLang('en', null as unknown as string), translate('en', 'normalBadge'));
      assert.equal(localizeMomentumForLang('en', undefined as unknown as string), translate('en', 'normalBadge'));
    });

    it('matches integer wind gusts and leaves decimal wind tips verbatim per contract', () => {
      const intTip = '  Canal crosswind advisory (gusts up to 42 km/h) — keep a firm grip.  ';
      assert.ok(localizeGearTipForLang('fr', intTip).includes('42 km/h'));
      assert.ok(localizeGearTipForLang('nl', intTip).includes('42 km/u'));
      assert.equal(localizeGearTipForLang('en', intTip), intTip);

      const decTip = 'Canal crosswind advisory (gusts up to 42.5 km/h) — keep a firm grip.';
      assert.equal(localizeGearTipForLang('fr', decTip), decTip);
      assert.equal(localizeGearTipForLang('nl', decTip), decTip);
    });

    it('preserves literal String.replace special tokens and guards hostile vars in interpolate', () => {
      const vars = Object.create(null) as Record<string, string | number>;
      vars.token = '$& $$ $1 $`';
      vars.badNum = Number.NaN;
      vars.inf = Number.POSITIVE_INFINITY;
      Object.defineProperty(vars, 'boom', {
        enumerable: true,
        get() {
          throw new Error('hostile getter');
        },
      });
      assert.equal(interpolate('val={token}', vars), 'val=$& $$ $1 $`');
      assert.equal(interpolate('{badNum}|{inf}|{boom}|{missing}', vars), '{badNum}|{inf}|{boom}|{missing}');
      assert.equal(interpolate('keep {x}', ['a'] as unknown as Record<string, string>), 'keep {x}');
    });
  });

  describe('4. src/i18n/useI18n.tsx — BCP-47 fallback & accounting negative zero with external suffix', () => {
    it('resolves valid BCP-47 singleton extension/private-use tags from URL, hash, storage, and navigator', () => {
      assert.equal(withMockBrowser({ search: '?lang=fr-x-custom' }, () => resolveInitialLang()), 'fr');
      assert.equal(withMockBrowser({ search: '', hash: '#/stats?lang=nl-u-ca-gregory' }, () => resolveInitialLang()), 'nl');
      assert.equal(withMockBrowser({ storage: { [LANG_STORAGE_KEY]: 'fr-u-co-search' } }, () => resolveInitialLang()), 'fr');
      assert.equal(
        withMockBrowser({ language: 'de-DE', languages: ['es-ES', 'nl-x-local'] }, () => resolveInitialLang()),
        'nl',
      );
      assert.equal(
        withMockBrowser({ search: '?lang=fr-x', storage: { [LANG_STORAGE_KEY]: 'nl-u' } }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
      assert.equal(
        withMockBrowser({ search: `?lang=fr-${'ab-'.repeat(40)}!` }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
    });

    it('unwraps accounting negative zero cleanly even when currency/symbol sits outside parentheses', () => {
      const origToLocaleString = Number.prototype.toLocaleString;
      const ctx = captureI18nContext('fr');
      try {
        Number.prototype.toLocaleString = function (locales?: any, options?: any) {
          if (options && options.currencySign === 'accounting' && Object.is(this.valueOf(), 0)) {
            return '(0,00) €';
          }
          if (options && options.currencySign === 'accounting' && this.valueOf() === -0.0001) {
            return '(-0,00) €';
          }
          if (options && options.currencySign === 'accounting' && this.valueOf() === -1.25) {
            return '(1,25) €';
          }
          return origToLocaleString.call(this, locales, options);
        };
        assert.equal(
          ctx.formatNumber(-0, { style: 'currency', currency: 'EUR', currencySign: 'accounting' }),
          '0,00 €',
        );
        assert.equal(
          ctx.formatNumber(-0.0001, { style: 'currency', currency: 'EUR', currencySign: 'accounting' }),
          '0,00 €',
        );
        assert.equal(
          ctx.formatNumber(-1.25, { style: 'currency', currency: 'EUR', currencySign: 'accounting' }),
          '(1,25) €',
        );
      } finally {
        Number.prototype.toLocaleString = origToLocaleString;
      }
    });

    it('guards non-finite numbers and hostile formatting options safely', () => {
      const ctx = captureI18nContext('en');
      assert.equal(ctx.formatNumber(Number.NaN), '—');
      assert.equal(ctx.formatNumber(Number.POSITIVE_INFINITY), '—');
      assert.equal(ctx.formatNumber(Number.NEGATIVE_INFINITY), '—');
      assert.equal(ctx.formatNumber(-0), '0');
      const hostileOptions = new Proxy(
        {},
        {
          get() {
            throw new Error('hostile options');
          },
        },
      ) as Intl.NumberFormatOptions;
      assert.equal(ctx.formatNumber(42, hostileOptions), '42');
    });
  });

  describe('5. src/data/stations.ts — mutation-proof validation & polar precision', () => {
    it('keeps isValidCounterId accurate even if external code mutates VALID_COUNTERS', () => {
      const validId = STATIONS[0].id;
      const fakeId = 'DUMMY_COUNTER_999';
      try {
        VALID_COUNTERS.add(fakeId);
        VALID_COUNTERS.delete(validId);

        assert.equal(isValidCounterId(fakeId), false);
        assert.equal(isValidCounterId(validId), true);
        assert.equal(isValidCounterId('__proto__'), false);
        assert.equal(isValidCounterId('constructor'), false);
        assert.equal(isValidCounterId('toString'), false);
        assert.equal(isValidCounterId(null as unknown as string), false);
      } finally {
        VALID_COUNTERS.delete(fakeId);
        VALID_COUNTERS.add(validId);
      }
      assert.equal(getStationById('__proto__'), undefined);
      assert.equal(Object.getPrototypeOf(STATION_MAP), null);
    });

    it('returns exact 0 for distinct longitudes at the North and South Poles', () => {
      assert.equal(calculateDistanceKm({ lat: 90, lng: 0 }, { lat: 90, lng: 180 }), 0);
      assert.equal(calculateDistanceKm({ lat: 90, lng: -45 }, { lat: 90, lng: 120 }), 0);
      assert.equal(calculateDistanceKm({ lat: -90, lng: 0 }, { lat: -90, lng: 180 }), 0);
      assert.equal(calculateDistanceKm({ lat: -0, lng: -0 }, { lat: 0, lng: 0 }), 0);
      const antipodal = calculateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
      assert.ok(antipodal !== null && Math.abs(antipodal - Math.PI * 6371) < 1e-6);
      const antimeridian = calculateDistanceKm({ lat: 0, lng: 179.9 }, { lat: 0, lng: -179.9 });
      assert.ok(antimeridian !== null && antimeridian > 20 && antimeridian < 25);
    });

    it('handles sparse arrays, throwing getters, and deterministic tie-breaking in findNearestStations & getStationBounds', () => {
      const poison = {} as any;
      Object.defineProperty(poison, 'coordinates', {
        enumerable: true,
        get() {
          throw new Error('poison coord getter');
        },
      });
      Object.defineProperty(poison, 'id', { value: 'POISON', enumerable: true });

      const tieA = { ...STATIONS[0], id: 'DUMMY_B', coordinates: { ...BRUSSELS_CENTER } };
      const tieB = { ...STATIONS[0], id: 'DUMMY_A', coordinates: { ...BRUSSELS_CENTER } };
      const sparse: any[] = [poison, undefined, tieA, , tieB];

      const nearest = findNearestStations(BRUSSELS_CENTER, sparse, 5);
      assert.deepEqual(
        nearest.map((r) => r.station.id),
        ['DUMMY_A', 'DUMMY_B'],
      );
      assert.deepEqual(nearest.map((r) => r.distanceKm), [0, 0]);
      assert.deepEqual(findNearestStations(BRUSSELS_CENTER, sparse, Number.NaN), []);
      assert.deepEqual(findNearestStations(BRUSSELS_CENTER, sparse, Number.POSITIVE_INFINITY), []);

      const bounds = getStationBounds(sparse);
      assert.deepEqual(bounds, {
        minLat: BRUSSELS_CENTER.lat,
        maxLat: BRUSSELS_CENTER.lat,
        minLng: BRUSSELS_CENTER.lng,
        maxLng: BRUSSELS_CENTER.lng,
      });
      assert.equal(CORRIDORS.length, 6);
    });
  });

  describe('6. src/data/swaggerDocs.ts & src/data/counterPhotos.ts — immutability & parity', () => {
    it('deeply freezes openApiSpec so callers cannot corrupt the singleton spec', () => {
      assert.equal(Object.isFrozen(openApiSpec), true);
      assert.equal(Object.isFrozen(openApiSpec.info), true);
      assert.equal(Object.isFrozen(openApiSpec.servers), true);
      assert.equal(Object.isFrozen(openApiSpec.servers[0]), true);
      assert.equal(Object.isFrozen(openApiSpec.paths), true);
      assert.equal(Object.isFrozen(openApiSpec.paths['/api/weather'].get), true);
      assert.throws(() => {
        (openApiSpec.servers as unknown as unknown[]).push({ url: 'https://invalid.example' });
      }, TypeError);
      assert.throws(() => {
        (openApiSpec.info as Record<string, string>).title = 'Mutated';
      }, TypeError);
      assert.ok(JSON.parse(JSON.stringify(openApiSpec)).openapi === '3.0.0');
      assert.ok(renderSwaggerHtml().includes('<!DOCTYPE html>'));
      assert.ok(renderSwaggerCss().includes(':focus-visible'));
      assert.ok(renderSwaggerInitJs().includes('SwaggerUIBundle'));
    });

    it('keeps COUNTER_PHOTOS null-prototype, deeply frozen, and in 1:1 parity with STATIONS', () => {
      assert.equal(Object.getPrototypeOf(COUNTER_PHOTOS), null);
      assert.equal(Object.isFrozen(COUNTER_PHOTOS), true);
      assert.equal(COUNTER_PHOTOS['__proto__'], undefined);
      assert.equal(Object.keys(COUNTER_PHOTOS).length, STATIONS.length);
      for (const station of STATIONS) {
        const photo = COUNTER_PHOTOS[station.id];
        assert.ok(photo, `Missing COUNTER_PHOTOS entry for ${station.id}`);
        assert.equal(Object.isFrozen(photo), true);
        assert.equal(photo.photo, station.photo);
        assert.equal(photo.lat, station.coordinates.lat);
        assert.equal(photo.lng, station.coordinates.lng);
      }
    });
  });
});
