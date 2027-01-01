import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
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
  STATIONS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  isValidCoordinate,
  isWithinBrusselsBounds,
} from '../src/data/stations';
import { openApiSpec, renderSwaggerInitJs } from '../src/data/swaggerDocs';

function withMockBrowser<T>(
  opts: {
    href?: string;
    search?: string;
    hash?: string;
    storage?: Record<string, string | null>;
    language?: string;
    languages?: unknown;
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

describe('[BFBS-HARDEN-R97] Deep audit: i18n/data locale, immutability, geo & prototype-safety edges', () => {
  describe('1. src/i18n/translations.ts — BCP-47 duplicate singletons, parity & prototype-safety', () => {
    it('keeps exported dictionary tables keyed identically across EN/FR/NL without prototype keys', () => {
      const tables = [
        TRANSLATIONS,
        DAY_SHORT_LABELS,
        CORRIDOR_NAMES,
        COMMUNE_NAMES,
        WEATHER_CONDITION_LABELS,
      ] as const;

      const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']);
      for (const table of tables) {
        const enKeys = Object.keys(table.en).sort();
        for (const lang of SUPPORTED_LANGS) {
          const dict = table[lang] as Record<string, string>;
          assert.deepEqual(Object.keys(dict).sort(), enKeys);
          for (const key of enKeys) {
            assert.equal(forbiddenKeys.has(key), false, `Unexpected prototype key: ${key}`);
          }
        }
      }
    });

    it('rejects duplicate RFC 5646 extension singletons while allowing repeated singletons inside private-use x-', () => {
      assert.equal(normalizeLang('fr-u-ca-gregory-u-nu-latn'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-t-en-t-fr'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-0-ab-0-cd'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-u-ca-gregory-t-en-x-a-u'), 'fr');
      assert.equal(normalizeLang('nl-x-u-u'), 'nl');
      assert.equal(normalizeLang('fr-x-x'), 'fr');
    });

    it('maintains non-empty values and clean placeholder syntax across all EN/FR/NL keys', () => {
      const enKeys = Object.keys(TRANSLATIONS.en);
      assert.equal(enKeys.length, Object.keys(TRANSLATIONS.fr).length);
      assert.equal(enKeys.length, Object.keys(TRANSLATIONS.nl).length);
      for (const lang of SUPPORTED_LANGS) {
        const dict = TRANSLATIONS[lang] as Record<string, string>;
        for (const key of enKeys) {
          const value = dict[key];
          assert.equal(typeof value, 'string');
          assert.ok(value.trim().length > 0, `Empty value for ${lang}.${key}`);
          const withoutPlaceholders = value.replace(/\{\w+\}/g, '');
          assert.ok(!/[{}]/.test(withoutPlaceholders), `Unmatched brace in ${lang}.${key}: ${value}`);
        }
      }
      assert.equal(translate('en', 'constructor' as any), 'constructor');
      assert.equal(translate('fr', '__proto__' as any), '__proto__');
    });
  });

  describe('2. src/i18n/useI18n.tsx — all 19 CLDR numbering systems, BCP-47 & navigator guards', () => {
    it('strips negative zero (plain, rounded, and accounting) across all 19 built-in numbering systems while keeping negative non-zero', () => {
      const systems = [
        'latn',
        'arab',
        'arabext',
        'beng',
        'deva',
        'fullwide',
        'gujr',
        'guru',
        'hanidec',
        'khmr',
        'knda',
        'laoo',
        'mlym',
        'mymr',
        'orya',
        'tamldec',
        'telu',
        'thai',
        'tibt',
      ];
      const ctx = captureI18nContext('en');
      for (const numberingSystem of systems) {
        const roundedNegZero = ctx.formatNumber(-0.001, {
          numberingSystem,
          maximumFractionDigits: 2,
        } as Intl.NumberFormatOptions);
        assert.ok(
          !/[-\u2212]/.test(roundedNegZero),
          `Expected no minus sign for ${numberingSystem} rounded -0.001, got ${JSON.stringify(roundedNegZero)}`,
        );

        const acctNegZero = ctx.formatNumber(-0.0001, {
          numberingSystem,
          style: 'currency',
          currency: 'USD',
          currencySign: 'accounting',
        } as Intl.NumberFormatOptions);
        assert.ok(
          !/[()]|[-\u2212]/.test(acctNegZero),
          `Expected unwrapped accounting zero for ${numberingSystem}, got ${JSON.stringify(acctNegZero)}`,
        );

        const negNonZero = ctx.formatNumber(-1.5, {
          numberingSystem,
          maximumFractionDigits: 1,
        } as Intl.NumberFormatOptions);
        assert.ok(
          /[-\u2212]/.test(negNonZero),
          `Expected negative sign preserved for ${numberingSystem} -1.5, got ${JSON.stringify(negNonZero)}`,
        );
      }
    });

    it('rejects duplicate RFC 5646 singletons across URL, hash, storage, and navigator sources', () => {
      assert.equal(
        withMockBrowser({ search: '?lang=fr-u-ca-gregory-u-nu-latn' }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
      assert.equal(
        withMockBrowser({ hash: '#/map?lang=nl-t-en-t-fr' }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
      assert.equal(
        withMockBrowser({ storage: { [LANG_STORAGE_KEY]: 'fr-u-co-search-u-kf-upper' } }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
      assert.equal(
        withMockBrowser(
          { language: 'de-DE', languages: ['fr-u-ca-gregory-u-nu-latn', 'nl-x-a-u'] },
          () => resolveInitialLang(),
        ),
        'nl',
      );
    });

    it('ignores string navigator.languages values while supporting array-like objects', () => {
      assert.equal(
        withMockBrowser({ language: 'de-DE', languages: 'fr-BE' }, () => resolveInitialLang()),
        DEFAULT_LANG,
      );
      assert.equal(
        withMockBrowser(
          { language: 'de-DE', languages: { 0: 'es-ES', 1: 'nl-BE', length: 2 } },
          () => resolveInitialLang(),
        ),
        'nl',
      );
    });

    it('preserves valid formatting options via default locale fallback when locale itself throws', () => {
      const origToLocaleString = Number.prototype.toLocaleString;
      const ctx = captureI18nContext('fr');
      try {
        Number.prototype.toLocaleString = function (locales?: any, options?: any) {
          if (locales === LANG_LOCALES.fr) {
            throw new RangeError('simulated invalid locale');
          }
          return origToLocaleString.call(this, locales, options);
        };
        assert.equal(
          ctx.formatNumber(12.345, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
          '12.35',
        );
      } finally {
        Number.prototype.toLocaleString = origToLocaleString;
      }
    });
  });

  describe('3. src/data/stations.ts — prototype safety, antimeridian precision & hostile arrays', () => {
    it('rejects prototype-inherited lat/lng coordinates', () => {
      const inherited = Object.create({ lat: BRUSSELS_CENTER.lat, lng: BRUSSELS_CENTER.lng });
      assert.equal(isValidCoordinate(inherited), false);
      assert.equal(isWithinBrusselsBounds(inherited), false);
      assert.equal(calculateDistanceKm(inherited, BRUSSELS_CENTER), null);
      assert.equal(calculateDistanceKm(BRUSSELS_CENTER, inherited), null);
      assert.deepEqual(findNearestStations(inherited, STATIONS, 3), []);
    });

    it('returns exact 0 across the antimeridian at matching latitudes', () => {
      assert.equal(calculateDistanceKm({ lat: 0, lng: -180 }, { lat: 0, lng: 180 }), 0);
      assert.equal(calculateDistanceKm({ lat: 50.85, lng: -180 }, { lat: 50.85, lng: 180 }), 0);
      assert.equal(calculateDistanceKm({ lat: -45, lng: 180 }, { lat: -45, lng: -180 }), 0);
    });

    it('survives throwing array element getters, throwing Symbol.iterator, throwing length, and inherited station fields', () => {
      const hostileStations: any[] = [];
      Object.defineProperty(hostileStations, 0, {
        enumerable: true,
        get() {
          throw new Error('boom slot 0');
        },
      });
      hostileStations[1] = Object.create({
        id: 'INHERITED_ID',
        coordinates: { lat: BRUSSELS_CENTER.lat, lng: BRUSSELS_CENTER.lng },
      });
      hostileStations[2] = STATIONS[0];
      Object.defineProperty(hostileStations, Symbol.iterator, {
        value() {
          throw new Error('hostile iterator');
        },
      });

      const nearest = findNearestStations(BRUSSELS_CENTER, hostileStations, 5);
      assert.equal(nearest.length, 1);
      assert.equal(nearest[0].station.id, STATIONS[0].id);

      const bounds = getStationBounds(hostileStations);
      assert.deepEqual(bounds, {
        minLat: STATIONS[0].coordinates.lat,
        maxLat: STATIONS[0].coordinates.lat,
        minLng: STATIONS[0].coordinates.lng,
        maxLng: STATIONS[0].coordinates.lng,
      });

      const throwingLength = new Proxy([], {
        get(target, prop, receiver) {
          if (prop === 'length') throw new Error('boom length');
          return Reflect.get(target, prop, receiver);
        },
      });
      assert.deepEqual(findNearestStations(BRUSSELS_CENTER, throwingLength, 3), []);
      assert.equal(getStationBounds(throwingLength), null);
    });
  });

  describe('4. src/data/swaggerDocs.ts — stubbed DOM guards & OpenAPI schema integrity', () => {
    it('does not throw when window.addEventListener, document.getElementById, or DOM element methods are missing', () => {
      const source = renderSwaggerInitJs();
      assert.doesNotThrow(() => new vm.Script(source, { filename: 'swagger-init.js' }));

      // Missing window event target
      assert.doesNotThrow(() => vm.runInNewContext(source, { window: {} }));

      // Missing document.getElementById and stub DOM elements missing methods
      let onLoad: (() => void) | undefined;
      let capturedCfg: any = null;
      const sandbox = {
        window: {
          addEventListener: (evt: string, cb: () => void) => {
            if (evt === 'load') onLoad = cb;
          },
        },
        document: {},
        SwaggerUIBundle: Object.assign(
          (cfg: any) => {
            capturedCfg = cfg;
          },
          { presets: { apis: { mock: true } }, plugins: {} },
        ),
        SwaggerUIStandalonePreset: function MockPreset() {},
      };
      vm.runInNewContext(source, sandbox);
      assert.ok(onLoad);
      onLoad!();
      assert.ok(capturedCfg);
      assert.doesNotThrow(() => capturedCfg.onComplete());

      (sandbox as any).document = {
        getElementById: () => ({
          querySelectorAll: () => [{}, { setAttribute: () => {} }],
        }),
      };
      assert.doesNotThrow(() => capturedCfg.onComplete());
    });

    it('keeps openApiSpec deeply frozen with type-consistent defaults and examples', () => {
      const walk = (node: any, loc: string) => {
        if (!node || typeof node !== 'object') return;
        assert.equal(Object.isFrozen(node), true, `Expected frozen node at ${loc}`);
        if (Array.isArray(node.enum)) {
          if (node.default !== undefined) {
            assert.ok(node.enum.includes(node.default), `Default not in enum at ${loc}`);
          }
          if (node.example !== undefined) {
            assert.ok(node.enum.includes(node.example), `Example not in enum at ${loc}`);
          }
        }
        if (node.example !== undefined && typeof node.type === 'string') {
          if (node.type === 'integer') assert.equal(Number.isInteger(node.example), true, `Bad integer example at ${loc}`);
          if (node.type === 'number') assert.equal(typeof node.example, 'number', `Bad number example at ${loc}`);
          if (node.type === 'boolean') assert.equal(typeof node.example, 'boolean', `Bad boolean example at ${loc}`);
          if (node.type === 'string') assert.equal(typeof node.example, 'string', `Bad string example at ${loc}`);
        }
        for (const key of Object.keys(node)) {
          walk(node[key], `${loc}.${key}`);
        }
      };
      walk(openApiSpec, 'openApiSpec');
    });
  });

  describe('5. Module boundary hygiene', () => {
    it('keeps src/i18n/* and src/data/* decoupled from server.ts', () => {
      const files = [
        'src/i18n/translations.ts',
        'src/i18n/useI18n.tsx',
        'src/data/counterPhotos.ts',
        'src/data/stations.ts',
        'src/data/swaggerDocs.ts',
      ];
      for (const rel of files) {
        const src = fs.readFileSync(rel, 'utf8');
        assert.ok(!/from\s+['"][^'"]*server(?:\.ts)?['"]/.test(src), `Unexpected server.ts import in ${rel}`);
      }
    });
  });
});
