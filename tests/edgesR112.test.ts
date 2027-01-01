import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
  type I18nContextValue,
} from '../src/i18n/useI18n.tsx';
import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  interpolate,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  normalizeLang,
  SUPPORTED_LANGS,
  translate,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  type SupportedLang,
} from '../src/i18n/translations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  calculateDistanceKm,
  CORRIDOR_MAP,
  CORRIDORS,
  findNearestStations,
  getStationBounds,
  getStationById,
  getStationsByCorridor,
  isValidCoordinate,
  isValidCounterId,
  isWithinBrusselsBounds,
  SHORT_STATION_LABELS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  STATIONS,
} from '../src/data/stations.ts';
import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from '../src/data/swaggerDocs.ts';

interface MockBrowserOptions {
  search?: string;
  hash?: string;
  pathname?: string;
  href?: string;
  storedLang?: string | null;
  navigatorLanguage?: string;
  navigatorLanguages?: string[];
}

function withMockBrowser<T>(opts: MockBrowserOptions, fn: () => T): T {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const hadNavigator = Object.prototype.hasOwnProperty.call(globalThis, 'navigator');
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const search = opts.search ?? '';
  const hash = opts.hash ?? '';
  const pathname = opts.pathname ?? '/';
  const href = opts.href ?? `https://fb.netdev.be${pathname}${search}${hash}`;

  const mockWindow = {
    location: { href, search, hash, pathname },
    localStorage: {
      getItem: (key: string) => (key === LANG_STORAGE_KEY ? (opts.storedLang ?? null) : null),
      setItem: () => {},
    },
    history: {
      replaceState: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mockNavigator = {
    language: opts.navigatorLanguage ?? 'en-GB',
    languages: opts.navigatorLanguages ?? ['en-GB'],
  };

  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: mockNavigator,
    configurable: true,
    writable: true,
  });

  try {
    return fn();
  } finally {
    if (hadWindow && prevWindowDesc) {
      Object.defineProperty(globalThis, 'window', prevWindowDesc);
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
    if (hadNavigator && prevNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  }
}

function captureI18nContext(lang: SupportedLang): I18nContextValue {
  let captured: I18nContextValue | undefined;
  withMockBrowser({ search: `?lang=${lang}` }, () => {
    const Probe: React.FC = () => {
      captured = useI18n();
      return React.createElement('span', null, captured.lang);
    };
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
  });
  assert.ok(captured, 'Expected I18nContext to be captured');
  return captured!;
}

describe('[BFBS-HARDEN-R112] Deep audit: i18n/data locale & prototype-safety edges', () => {
  describe('1. src/i18n/useI18n.tsx — bidi negative-zero hygiene, signDisplay & inline search fragments', () => {
    it('strips orphaned bidi marks on negative zero across arab, arabext, and all CLDR numbering systems', () => {
      const intlWithSupported = Intl as typeof Intl & {
        supportedValuesOf?: (key: string) => string[];
      };
      const systems =
        typeof intlWithSupported.supportedValuesOf === 'function'
          ? intlWithSupported.supportedValuesOf('numberingSystem')
          : ['latn', 'arab', 'arabext', 'fullwide', 'hanidec'];

      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        for (const numberingSystem of systems) {
          const modes: Array<{ value: number; opts: Intl.NumberFormatOptions }> = [
            {
              value: -0.0001,
              opts: { numberingSystem, maximumFractionDigits: 2 } as Intl.NumberFormatOptions,
            },
            {
              value: -0.0001,
              opts: {
                numberingSystem,
                style: 'percent',
                maximumFractionDigits: 0,
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.0001,
              opts: {
                numberingSystem,
                style: 'currency',
                currency: 'SLL',
                currencyDisplay: 'name',
                currencySign: 'accounting',
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.0001,
              opts: {
                numberingSystem,
                style: 'currency',
                currency: 'EUR',
                currencySign: 'accounting',
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.0001,
              opts: {
                numberingSystem,
                notation: 'compact',
                maximumFractionDigits: 0,
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.0001,
              opts: {
                numberingSystem,
                style: 'unit',
                unit: 'celsius',
                maximumFractionDigits: 0,
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.4,
              opts: {
                numberingSystem,
                maximumFractionDigits: 0,
                roundingMode: 'trunc',
              } as Intl.NumberFormatOptions,
            },
            {
              value: -0.4,
              opts: {
                numberingSystem,
                maximumFractionDigits: 0,
                roundingMode: 'ceil',
              } as Intl.NumberFormatOptions,
            },
          ];

          for (const { value, opts } of modes) {
            assert.equal(
              ctx.formatNumber(value, opts),
              ctx.formatNumber(0, opts),
              `Expected exact parity with +0 for ${lang}/${numberingSystem} ${JSON.stringify(opts)}`,
            );
          }
        }

        // Preserve meaningful trailing ALM on arab percent while removing leading minus ALM
        const arabPctNegZero = ctx.formatNumber(-0.0001, {
          numberingSystem: 'arab',
          style: 'percent',
          maximumFractionDigits: 0,
        } as Intl.NumberFormatOptions);
        const arabPctZero = ctx.formatNumber(0, {
          numberingSystem: 'arab',
          style: 'percent',
          maximumFractionDigits: 0,
        } as Intl.NumberFormatOptions);
        assert.equal(arabPctNegZero, arabPctZero);
        assert.equal(arabPctNegZero.startsWith('\u061c'), false);

        // Preserve real negative sign on non-zero arab/arabext values
        assert.match(
          ctx.formatNumber(-1.5, { numberingSystem: 'arab', maximumFractionDigits: 1 } as Intl.NumberFormatOptions),
          /[-\u2212]/,
        );
        assert.match(
          ctx.formatNumber(-1.5, { numberingSystem: 'arabext', maximumFractionDigits: 1 } as Intl.NumberFormatOptions),
          /[-\u2212]/,
        );
      }
    });

    it('keeps signDisplay: "always" consistent between -0.0001, -0, and 0 while preserving real negatives', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        for (const ns of ['latn', 'arab', 'arabext']) {
          const opts = {
            numberingSystem: ns,
            maximumFractionDigits: 2,
            signDisplay: 'always',
          } as Intl.NumberFormatOptions;
          const negRoundedZero = ctx.formatNumber(-0.0001, opts);
          const negZero = ctx.formatNumber(-0, opts);
          const posZero = ctx.formatNumber(0, opts);
          assert.equal(negRoundedZero, posZero, `Expected +0 parity for ${lang}/${ns}`);
          assert.equal(negZero, posZero, `Expected -0/+0 parity for ${lang}/${ns}`);
          assert.match(ctx.formatNumber(-1.25, opts), /[-\u2212]/, `Expected minus preserved for ${lang}/${ns}`);
        }
        const curOpts: Intl.NumberFormatOptions = {
          style: 'currency',
          currency: 'EUR',
          signDisplay: 'always',
        };
        assert.equal(ctx.formatNumber(-0.0001, curOpts), ctx.formatNumber(0, curOpts));
      }
    });

    it('does not corrupt literal parentheses in currency names when a minus sign is present', () => {
      const origFormatToParts = Intl.NumberFormat.prototype.formatToParts;
      const ctx = captureI18nContext('en');
      try {
        Intl.NumberFormat.prototype.formatToParts = function () {
          return [
            { type: 'minusSign', value: '-' },
            { type: 'integer', value: '0' },
            { type: 'literal', value: ' units (1999)' },
          ] as Intl.NumberFormatPart[];
        };
        const formatted = ctx.formatNumber(-0.0001, {
          style: 'currency',
          currency: 'SLL',
          currencyDisplay: 'name',
        });
        assert.equal(formatted, '0 units (1999)');
      } finally {
        Intl.NumberFormat.prototype.formatToParts = origFormatToParts;
      }
    });

    it('strips inline #fragment suffixes from window.location.search when resolving URL language', () => {
      assert.equal(withMockBrowser({ search: '?lang=nl#section' }, () => resolveInitialLang()), 'nl');
      assert.equal(withMockBrowser({ search: '?lang=fr-BE#top' }, () => resolveInitialLang()), 'fr');
      assert.equal(withMockBrowser({ search: '?lang=de#top&lang=nl' }, () => resolveInitialLang()), DEFAULT_LANG);
      assert.equal(
        withMockBrowser({ search: '?lang=  #anchor', hash: '#/map?lang=fr' }, () => resolveInitialLang()),
        'fr',
      );
    });

    it('handles trailing-minus bidi cleanup and non-string toLocaleString output cleanly', () => {
      const origToLocaleString = Number.prototype.toLocaleString;
      const ctx = captureI18nContext('en');
      try {
        Number.prototype.toLocaleString = function () {
          return '0-\u200f';
        };
        assert.equal(ctx.formatNumber(-0), '0\u200f');

        Number.prototype.toLocaleString = function () {
          return '0-\u200f   ';
        };
        assert.equal(ctx.formatNumber(-0), '0\u200f   ');

        Number.prototype.toLocaleString = function () {
          return 0 as unknown as string;
        };
        assert.equal(ctx.formatNumber(0), '0');
      } finally {
        Number.prototype.toLocaleString = origToLocaleString;
      }
    });
  });

  describe('2. src/i18n/translations.ts — dictionary hygiene, BCP-47 tails & interpolation isolation', () => {
    it('covers every station commune and corridor across EN/FR/NL with clean, balanced templates', () => {
      for (const station of STATIONS) {
        for (const lang of SUPPORTED_LANGS) {
          assert.equal(
            Object.prototype.hasOwnProperty.call(COMMUNE_NAMES[lang], station.commune),
            true,
            `Missing commune ${station.commune} in COMMUNE_NAMES.${lang}`,
          );
          assert.ok(localizeCommuneForLang(lang, station.commune).trim().length > 0);
        }
      }

      for (const corridor of CORRIDORS) {
        for (const lang of SUPPORTED_LANGS) {
          assert.equal(
            Object.prototype.hasOwnProperty.call(CORRIDOR_NAMES[lang], corridor.id),
            true,
            `Missing corridor ${corridor.id} in CORRIDOR_NAMES.${lang}`,
          );
          assert.ok(localizeCorridorForLang(lang, corridor.id).trim().length > 0);
        }
      }

      for (const lang of SUPPORTED_LANGS) {
        for (const [key, value] of Object.entries(TRANSLATIONS[lang])) {
          assert.equal(
            /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
            false,
            `Unexpected control char in TRANSLATIONS.${lang}.${key}`,
          );
          const openCount = (value.match(/\{/g) ?? []).length;
          const closeCount = (value.match(/\}/g) ?? []).length;
          assert.equal(openCount, closeCount, `Unbalanced braces in TRANSLATIONS.${lang}.${key}`);
          assert.equal(value, value.trim(), `Leading/trailing whitespace in TRANSLATIONS.${lang}.${key}`);
        }
      }
    });

    it('guards BCP-47 edge tags, single-pass interpolation, $ tokens, and prototype keys', () => {
      assert.equal(normalizeLang('fr-u-12-x-u-34'), 'fr');
      assert.equal(normalizeLang('fr-u-12-U-34'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-1-12-1-34'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-123456789'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr--BE'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-BE-'), DEFAULT_LANG);
      assert.equal(normalizeLang('\uFEFFfr-BE\t\r\n'), 'fr');
      assert.equal(normalizeLang('fr\u0000'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-a-12-b-34'), 'fr');
      assert.equal(normalizeLang('fr-x-12-a-34'), 'fr');

      assert.equal(interpolate('val={v}', { v: "$& $$ $1 $` $'" }), "val=$& $$ $1 $` $'");
      assert.equal(interpolate('val={v}', { v: -0 }), 'val=0');
      assert.equal(interpolate('{a}', { a: '{b}', b: 'SECOND_PASS' }), '{b}');
      assert.equal(interpolate('{v}', { v: Symbol('x') as unknown as string }), '{v}');
      assert.equal(interpolate('{v}', { v: Number.NaN }), '{v}');
      assert.equal(interpolate('{v}', { v: Infinity }), '{v}');
      assert.equal(interpolate('{constructor}|{__proto__}|{toString}', {}), '{constructor}|{__proto__}|{toString}');

      assert.equal(localizeMonthFullForLang('en', -0), 'January');
      assert.equal(localizeMonthFullForLang('fr', 12), '');
      assert.equal(localizeMonthFullForLang('nl', 1.5), '');
      assert.equal(localizeMonthFullForLang('en', Number.NaN), '');
      assert.equal(localizeMomentumForLang('fr', '  SURGE  '), translate('fr', 'surgeBadge'));
      assert.equal(localizeMomentumForLang('nl', '__proto__'), translate('nl', 'normalBadge'));
      assert.equal(localizeWeatherConditionForLang('nl', 'constructor'), 'constructor');
      assert.equal(localizeDayShortForLang('en', 'prototype'), 'prototype');
      assert.equal(localizeGearTipForLang('en', 'Generic advisory tip'), 'Generic advisory tip');

      for (const lang of SUPPORTED_LANGS) {
        assert.equal(Object.prototype.hasOwnProperty.call(LANG_LOCALES, lang), true);
        assert.equal(Object.isFrozen(DAY_SHORT_LABELS), false);
        assert.equal(Object.isFrozen(WEATHER_CONDITION_LABELS), false);
      }
    });
  });

  describe('3. src/data/stations.ts — sparse non-enumerable index parity & geo precision edges', () => {
    it('finds non-enumerable own array entries consistently above length 1024', () => {
      const sparse: any[] = [];
      sparse.length = 1025;
      Object.defineProperty(sparse, 1024, {
        value: STATIONS[2],
        enumerable: false,
        configurable: true,
      });

      const nearest = findNearestStations(BRUSSELS_CENTER, sparse, 5);
      assert.equal(nearest.length, 1);
      assert.equal(nearest[0].station.id, STATIONS[2].id);

      assert.deepEqual(getStationBounds(sparse), {
        minLat: STATIONS[2].coordinates.lat,
        maxLat: STATIONS[2].coordinates.lat,
        minLng: STATIONS[2].coordinates.lng,
        maxLng: STATIONS[2].coordinates.lng,
      });
    });

    it('maintains null-prototype maps, shadowed hasOwnProperty safety, and WGS84 boundary precision', () => {
      assert.equal(Object.getPrototypeOf(STATION_MAP), null);
      assert.equal(Object.getPrototypeOf(CORRIDOR_MAP), null);
      assert.equal(Object.getPrototypeOf(SHORT_STATION_LABELS), null);
      assert.equal(Object.getPrototypeOf(STATION_DAILY_BASELINES), null);
      assert.equal(Object.getPrototypeOf(COUNTER_PHOTOS), null);

      assert.equal(getStationById('__proto__'), undefined);
      assert.equal(isValidCounterId('constructor'), false);
      assert.equal(getStationsByCorridor('__proto__' as any).length, 0);

      const shadowedCoord = {
        lat: 50.85,
        lng: 4.35,
        hasOwnProperty: () => {
          throw new Error('shadowed hasOwnProperty');
        },
      };
      assert.equal(isValidCoordinate(shadowedCoord), true);

      const shadowedArr: any[] = [STATIONS[0]];
      (shadowedArr as any).hasOwnProperty = () => {
        throw new Error('shadowed array hasOwnProperty');
      };
      assert.equal(findNearestStations(BRUSSELS_CENTER, shadowedArr, 3).length, 1);

      const arrayLike = { 0: STATIONS[0], length: 1 } as unknown as typeof STATIONS;
      assert.deepEqual(findNearestStations(BRUSSELS_CENTER, arrayLike, 5), []);

      assert.equal(isValidCoordinate({ lat: 90.0001, lng: 0 }), false);
      assert.equal(isValidCoordinate({ lat: -90.0001, lng: 0 }), false);
      assert.equal(isValidCoordinate({ lat: 0, lng: 180.0001 }), false);
      assert.equal(isValidCoordinate({ lat: 0, lng: -180.0001 }), false);
      assert.equal(isValidCoordinate(Object.assign(Object.create(null), { lat: 50.85, lng: 4.35 })), true);
      assert.equal(isValidCoordinate(Object.create({ lat: 50.85, lng: 4.35 })), false);

      assert.equal(
        isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat, lng: BRUSSELS_BOUNDS.minLng }),
        true,
      );
      assert.equal(
        isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng }),
        true,
      );
      assert.equal(calculateDistanceKm({ lat: 50, lng: -180 }, { lat: 50, lng: 180 }), 0);
      assert.equal(calculateDistanceKm({ lat: 90, lng: 12 }, { lat: 90, lng: -143 }), 0);
      assert.equal(calculateDistanceKm({ lat: -90, lng: 12 }, { lat: -90, lng: -143 }), 0);

      const tiny = calculateDistanceKm(
        { lat: 50.8467, lng: 4.3525 },
        { lat: 50.8467, lng: 4.3525 + 1e-12 },
      );
      assert.ok(tiny !== null && tiny > 0 && tiny < 1e-9);

      const zeroStation = [{ ...STATIONS[0], id: 'NEG_ZERO_REF', coordinates: { lat: -0, lng: -0 } }];
      const nearestZero = findNearestStations({ lat: 0, lng: 0 }, zeroStation, 1);
      assert.equal(nearestZero.length, 1);
      assert.equal(Object.is(nearestZero[0].distanceKm, 0), true);
    });
  });

  describe('4. src/data/counterPhotos.ts & src/data/swaggerDocs.ts — full metadata parity & throwing DOM isolation', () => {
    it('matches all 8 counter photo fields against STATIONS and verifies WebP files exist', () => {
      assert.equal(Object.keys(COUNTER_PHOTOS).length, STATIONS.length);
      for (const station of STATIONS) {
        const photo = COUNTER_PHOTOS[station.id];
        assert.ok(photo, `Missing COUNTER_PHOTOS entry for ${station.id}`);
        assert.equal(photo.photo, station.photo);
        assert.equal(photo.caption, station.caption);
        assert.equal(photo.speedAvg, station.speedAvgLabel);
        assert.equal(photo.peakHour, station.peakHourLabel);
        assert.equal(photo.peakDay, station.peakDayLabel);
        assert.equal(photo.district, station.district);
        assert.equal(photo.lat, station.coordinates.lat);
        assert.equal(photo.lng, station.coordinates.lng);
        const diskPath = path.join(process.cwd(), 'public', photo.photo.replace(/^\/+/, ''));
        assert.equal(fs.existsSync(diskPath), true, `Missing asset: ${diskPath}`);
      }
    });

    it('isolates throwing select and nested anchor DOM nodes inside renderSwaggerInitJs onComplete', () => {
      const attrs1 = new Map<string, string>();
      const attrs2 = new Map<string, string>([
        ['href', '#section'],
        ['tabindex', '0'],
      ]);

      const throwingSelect = {
        getAttribute: () => {
          throw new Error('select getAttribute boom');
        },
        setAttribute: () => {
          throw new Error('select setAttribute boom');
        },
      };
      const healthySelect = {
        getAttribute: () => '   ',
        setAttribute: (k: string, v: string) => attrs1.set(k, v),
      };

      const throwingLink = {
        setAttribute: () => {
          throw new Error('link setAttribute boom');
        },
        removeAttribute: () => {
          throw new Error('link removeAttribute boom');
        },
      };
      const healthyLink = {
        setAttribute: (k: string, v: string) => attrs2.set(k, v),
        removeAttribute: (k: string) => attrs2.delete(k),
      };

      const initJs = renderSwaggerInitJs();
      vm.runInNewContext(initJs, {
        window: { addEventListener: (_ev: string, fn: () => void) => fn() },
        document: {
          getElementById: () => ({
            querySelectorAll: (sel: string) =>
              sel === 'select' ? [throwingSelect, healthySelect] : [throwingLink, healthyLink],
          }),
        },
        SwaggerUIBundle: Object.assign((cfg: { onComplete: () => void }) => cfg.onComplete(), {
          presets: { apis: {} },
          plugins: {},
        }),
        SwaggerUIStandalonePreset: {},
      });

      assert.equal(attrs1.get('aria-label'), 'Parameter option 2');
      assert.equal(attrs2.get('tabindex'), '-1');
      assert.equal(attrs2.get('role'), 'presentation');
      assert.equal(attrs2.has('href'), false);
    });

    it('keeps openApiSpec frozen with valid metadata and accessible Swagger shell', () => {
      assert.equal(Object.isFrozen(openApiSpec), true);
      assert.equal(Object.isFrozen(openApiSpec.paths), true);
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.equal(renderSwaggerHtml().includes('/api-docs/swagger-init.js'), true);
      assert.equal(renderSwaggerCss().includes('min-height: 44px'), true);
    });
  });
});
