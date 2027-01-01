import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeWeatherConditionForLang,
  normalizeLang,
  type SupportedLang,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  STATIONS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  isWithinBrusselsBounds,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
} from '../src/data/swaggerDocs';

function withMockBrowser<T>(
  opts: {
    href?: string;
    search?: string;
    hash?: string;
    storage?: Record<string, string | null>;
    language?: string;
    languages?: unknown;
    onReplaceState?: (url: string) => void;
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
      history: {
        replaceState: (_state: unknown, _title: string, url: string) => {
          opts.onReplaceState?.(url);
        },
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

describe('[BFBS-HARDEN-R107] Deep audit: i18n/data locale, immutability, geo & prototype-safety edges', () => {
  describe('1. src/i18n/translations.ts — dictionary parity, placeholder symmetry & prototype safety', () => {
    it('keeps identical key sets and non-empty strings across all domain dictionaries (EN/FR/NL)', () => {
      const tables = [
        { name: 'DAY_SHORT_LABELS', table: DAY_SHORT_LABELS },
        { name: 'CORRIDOR_NAMES', table: CORRIDOR_NAMES },
        { name: 'COMMUNE_NAMES', table: COMMUNE_NAMES },
        { name: 'WEATHER_CONDITION_LABELS', table: WEATHER_CONDITION_LABELS },
        { name: 'TRANSLATIONS', table: TRANSLATIONS },
      ] as const;

      for (const { name, table } of tables) {
        const expectedKeys = Object.keys(table.en).sort();
        for (const lang of SUPPORTED_LANGS) {
          const nested = table[lang] as Record<string, string>;
          assert.deepEqual(Object.keys(nested).sort(), expectedKeys, `Key mismatch in ${name}.${lang}`);
          for (const key of expectedKeys) {
            assert.equal(typeof nested[key], 'string', `Non-string entry at ${name}.${lang}.${key}`);
            assert.ok(nested[key].trim().length > 0, `Blank entry at ${name}.${lang}.${key}`);
          }
        }
      }
    });

    it('keeps interpolation placeholders in strict parity across EN, FR, and NL', () => {
      const extractVars = (template: string) => (template.match(/\{(\w+)\}/g) ?? []).sort();
      for (const key of Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>) {
        const expected = extractVars(TRANSLATIONS.en[key]);
        assert.deepEqual(extractVars(TRANSLATIONS.fr[key]), expected, `FR placeholder mismatch on ${key}`);
        assert.deepEqual(extractVars(TRANSLATIONS.nl[key]), expected, `NL placeholder mismatch on ${key}`);
      }
    });

    it('guards prototype keys and null-prototype / throwing-getter interpolation variables', () => {
      const protoKeys = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];
      for (const key of protoKeys) {
        assert.equal(localizeCorridorForLang('en', key), key);
        assert.equal(localizeCommuneForLang('fr', key), key);
        assert.equal(localizeDayShortForLang('nl', key), key);
        assert.equal(localizeWeatherConditionForLang('fr', key), key);
      }

      const nullProtoVars = Object.create(null) as Record<string, string | number>;
      nullProtoVars.count = 42;
      assert.equal(interpolate('Bikes: {count} ({missing})', nullProtoVars), 'Bikes: 42 ({missing})');

      const hostileVars: Record<string, string | number> = {};
      Object.defineProperty(hostileVars, 'count', {
        enumerable: true,
        get() {
          throw new Error('getter failure');
        },
      });
      assert.equal(interpolate('Bikes: {count}', hostileVars), 'Bikes: {count}');

      assert.equal(normalizeLang('fr-Latn-BE-12345678'), 'fr');
      assert.equal(normalizeLang('fr-u-a'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-u-ca-gregory-1'), DEFAULT_LANG);
      assert.equal(normalizeLang('en-x-a-b'), 'en');
    });
  });

  describe('2. src/i18n/useI18n.tsx — digit-bearing currency negative zero, numbering systems & hash queries', () => {
    it('strips negative zero when currency display names contain year digits (SLL, ZWL) while keeping real negatives', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        for (const currency of ['SLL', 'ZWL']) {
          for (const currencySign of ['standard', 'accounting'] as const) {
            const opts: Intl.NumberFormatOptions = {
              style: 'currency',
              currency,
              currencyDisplay: 'name',
              currencySign,
            };
            const roundedNegZero = ctx.formatNumber(-0.0001, opts);
            const positiveZero = ctx.formatNumber(0, opts);
            assert.equal(
              roundedNegZero,
              positiveZero,
              `Expected negative zero stripped for ${lang} ${currency} (${currencySign})`,
            );

            const realNeg = ctx.formatNumber(-1.5, opts);
            assert.match(realNeg, /[-\u2212]/, `Expected minus preserved for ${lang} ${currency} -1.5`);
          }
        }
      }
    });

    it('strips rounded and accounting negative zero across all runtime-supported CLDR numbering systems', () => {
      const intlWithSupported = Intl as typeof Intl & {
        supportedValuesOf?: (key: string) => string[];
      };
      const systems =
        typeof intlWithSupported.supportedValuesOf === 'function'
          ? intlWithSupported.supportedValuesOf('numberingSystem')
          : ['latn'];
      const ctx = captureI18nContext('en');

      for (const numberingSystem of systems) {
        const negZero = ctx.formatNumber(-0.001, {
          numberingSystem,
          maximumFractionDigits: 2,
        } as Intl.NumberFormatOptions);
        assert.equal(
          /[-\u2212]/.test(negZero),
          false,
          `Unexpected minus in ${numberingSystem} rounded -0.001: ${JSON.stringify(negZero)}`,
        );

        const acctNegZero = ctx.formatNumber(-0.0001, {
          numberingSystem,
          style: 'currency',
          currency: 'USD',
          currencySign: 'accounting',
        } as Intl.NumberFormatOptions);
        assert.equal(
          /[-\u2212()]/.test(acctNegZero),
          false,
          `Unexpected sign/parens in ${numberingSystem} accounting -0.0001: ${JSON.stringify(acctNegZero)}`,
        );

        const negValue = ctx.formatNumber(-1.5, {
          numberingSystem,
          maximumFractionDigits: 1,
        } as Intl.NumberFormatOptions);
        assert.equal(
          /[-\u2212]/.test(negValue),
          true,
          `Missing minus in ${numberingSystem} -1.5: ${JSON.stringify(negValue)}`,
        );
      }
    });

    it('coerces non-string toLocaleString return values safely without throwing', () => {
      const origToLocaleString = Number.prototype.toLocaleString;
      const ctx = captureI18nContext('en');
      try {
        Number.prototype.toLocaleString = function () {
          return 42 as unknown as string;
        };
        assert.equal(ctx.formatNumber(42), '42');
        assert.equal(ctx.formatNumber(-0.001), '42');
      } finally {
        Number.prototype.toLocaleString = origToLocaleString;
      }
    });

    it('parses and cleans multi-? hash query strings consistently with location.search', () => {
      assert.equal(
        withMockBrowser({ hash: '#/map??lang=fr' }, () => resolveInitialLang()),
        'fr',
      );
      assert.equal(
        withMockBrowser({ hash: '#/map??lang=nl&view=2#section' }, () => resolveInitialLang()),
        'nl',
      );

      let replacedUrl = '';
      let capturedSetLang: ((lang: SupportedLang) => void) | null = null;
      withMockBrowser(
        {
          href: 'https://example.invalid/map#/map??lang=nl&view=2#section',
          hash: '#/map??lang=nl&view=2#section',
          onReplaceState: (url) => {
            replacedUrl = url;
          },
        },
        () => {
          const Probe = () => {
            capturedSetLang = useI18n().setLang;
            return React.createElement('span');
          };
          renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
          assert.ok(capturedSetLang);
          capturedSetLang!('fr');
        },
      );
      assert.equal(replacedUrl, '/map?lang=fr#/map?view=2#section');
    });
  });

  describe('3. src/data/stations.ts — Array.prototype slot isolation & geo precision edges', () => {
    it('ignores polluted Array.prototype numeric slots in findNearestStations and getStationBounds', () => {
      const hadSlot0 = Object.prototype.hasOwnProperty.call(Array.prototype, 0);
      const prevDesc = Object.getOwnPropertyDescriptor(Array.prototype, 0);
      const fakeStation = {
        ...STATIONS[0],
        id: 'PROTO_POLLUTED',
        coordinates: { lat: BRUSSELS_CENTER.lat, lng: BRUSSELS_CENTER.lng },
      };

      try {
        Object.defineProperty(Array.prototype, 0, {
          value: fakeStation,
          configurable: true,
          writable: true,
        });
        // Sparse array with hole at index 0 and valid station at index 1
        const sparseStations: any[] = [];
        sparseStations[1] = STATIONS[1];

        const nearest = findNearestStations(BRUSSELS_CENTER, sparseStations, 5);
        assert.equal(nearest.length, 1);
        assert.equal(nearest[0].station.id, STATIONS[1].id);

        const bounds = getStationBounds(sparseStations);
        assert.deepEqual(bounds, {
          minLat: STATIONS[1].coordinates.lat,
          maxLat: STATIONS[1].coordinates.lat,
          minLng: STATIONS[1].coordinates.lng,
          maxLng: STATIONS[1].coordinates.lng,
        });
      } finally {
        if (hadSlot0 && prevDesc) {
          Object.defineProperty(Array.prototype, 0, prevDesc);
        } else {
          delete (Array.prototype as any)[0];
        }
      }
    });

    it('maintains Haversine accuracy, bounds coverage, and safe limit handling', () => {
      const halfCircumference = Math.PI * 6371;
      const poleToPole = calculateDistanceKm({ lat: 90, lng: 0 }, { lat: -90, lng: 0 });
      assert.ok(poleToPole !== null && Math.abs(poleToPole - halfCircumference) < 0.001);

      const antipodal = calculateDistanceKm({ lat: 50.85, lng: 4.35 }, { lat: -50.85, lng: -175.65 });
      assert.ok(antipodal !== null && Math.abs(antipodal - halfCircumference) < 0.01);

      const nearAntimeridian = calculateDistanceKm({ lat: 0, lng: -179.9995 }, { lat: 0, lng: 179.9995 });
      assert.ok(nearAntimeridian !== null && Math.abs(nearAntimeridian - 0.1112) < 0.001);

      assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
      assert.equal(STATIONS.every((s) => isWithinBrusselsBounds(s.coordinates)), true);
      const actualBounds = getStationBounds(STATIONS);
      assert.ok(actualBounds);
      assert.ok(actualBounds!.minLat >= BRUSSELS_BOUNDS.minLat);
      assert.ok(actualBounds!.maxLat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(actualBounds!.minLng >= BRUSSELS_BOUNDS.minLng);
      assert.ok(actualBounds!.maxLng <= BRUSSELS_BOUNDS.maxLng);

      assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, -0).length, 0);
      assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, Number.NaN).length, 0);
      assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, Infinity).length, 0);
      assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, 1.9).length, 1);
      assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, 1e9).length, STATIONS.length);

      const negZeroBounds = getStationBounds([{ ...STATIONS[0], coordinates: { lat: -0, lng: -0 } }]);
      assert.deepEqual(negZeroBounds, { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0 });
      assert.equal(Object.is(negZeroBounds!.minLat, 0), true);
      assert.equal(Object.is(negZeroBounds!.minLng, 0), true);
    });
  });

  describe('4. src/data/counterPhotos.ts & src/data/swaggerDocs.ts — assets & OpenAPI integrity', () => {
    it('references existing WebP assets under public/ for all 18 stations', () => {
      assert.equal(Object.keys(COUNTER_PHOTOS).length, STATIONS.length);
      for (const station of STATIONS) {
        const info = COUNTER_PHOTOS[station.id];
        assert.ok(info, `Missing COUNTER_PHOTOS entry for ${station.id}`);
        assert.equal(info.photo, station.photo);
        assert.equal(info.lat, station.coordinates.lat);
        assert.equal(info.lng, station.coordinates.lng);
        const diskPath = path.join(process.cwd(), 'public', info.photo.replace(/^\/+/, ''));
        assert.equal(fs.existsSync(diskPath), true, `Missing asset on disk: ${diskPath}`);
      }
    });

    it('enforces OpenAPI structural invariants and CSP-safe Swagger HTML/CSS output', () => {
      const validMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
      const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);

      for (const [route, pathItem] of Object.entries(openApiSpec.paths)) {
        for (const [method, op] of Object.entries(pathItem as Record<string, any>)) {
          assert.equal(validMethods.has(method), true, `Invalid method ${method} on ${route}`);
          assert.equal(typeof op.summary, 'string');
          assert.ok(op.responses && typeof op.responses === 'object');

          const seenParams = new Set<string>();
          for (const param of op.parameters ?? []) {
            const key = `${param.in}:${param.name}`;
            assert.equal(seenParams.has(key), false, `Duplicate parameter ${key} on ${method} ${route}`);
            seenParams.add(key);
          }
          for (const status of Object.keys(op.responses)) {
            assert.ok(
              status === 'default' || /^[1-5]\d\d$/.test(status),
              `Invalid status code ${status} on ${method} ${route}`,
            );
          }
        }
      }

      const walk = (node: unknown, loc: string) => {
        if (!node || typeof node !== 'object') return;
        const obj = node as Record<string, unknown>;
        if (Array.isArray(obj.enum)) {
          assert.equal(new Set(obj.enum).size, obj.enum.length, `Duplicate enum values at ${loc}`);
        }
        if (typeof obj.minimum === 'number' && typeof obj.maximum === 'number') {
          assert.ok(obj.minimum <= obj.maximum, `minimum > maximum at ${loc}`);
        }
        for (const key of Object.keys(obj)) {
          assert.equal(forbiddenKeys.has(key), false, `Forbidden key ${key} at ${loc}`);
          walk(obj[key], `${loc}.${key}`);
        }
      };
      walk(openApiSpec, 'openApiSpec');

      const html = renderSwaggerHtml();
      assert.equal(html.includes('lang="en"'), true);
      assert.equal(/<script(?![^>]*\bsrc=)/i.test(html), false);
      assert.equal(/<style/i.test(html), false);
      assert.equal(renderSwaggerCss().includes(':focus-visible'), true);
    });
  });
});
