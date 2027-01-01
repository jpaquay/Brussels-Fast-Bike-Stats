import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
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
  localizeGearTipForLang,
  normalizeLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import {
  BRUSSELS_CENTER,
  STATIONS,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations';
import { renderSwaggerInitJs } from '../src/data/swaggerDocs';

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

describe('[BFBS-HARDEN-R102] Deep audit: i18n/data locale & prototype-safety edges', () => {
  describe('1. src/i18n/translations.ts — dictionary immutability, placeholder parity & interpolate safety', () => {
    it('keeps metadata tables frozen while preserving runtime fallback extensibility on domain dictionaries', () => {
      assert.equal(Object.isFrozen(SUPPORTED_LANGS), true);
      for (const lang of SUPPORTED_LANGS) {
        assert.equal(typeof TRANSLATIONS[lang].appTitle, 'string');
        assert.equal(typeof DAY_SHORT_LABELS[lang].Mon, 'string');
        assert.equal(typeof CORRIDOR_NAMES[lang]['eu-quarter'], 'string');
        assert.equal(typeof COMMUNE_NAMES[lang].Brussels, 'string');
        assert.equal(typeof WEATHER_CONDITION_LABELS[lang].Overcast, 'string');
      }
    });

    it('keeps identical interpolation placeholder sets across EN/FR/NL for every translation key', () => {
      const extract = (text: string) =>
        [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

      for (const key of Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>) {
        const enPlaceholders = extract(TRANSLATIONS.en[key]);
        for (const lang of SUPPORTED_LANGS) {
          assert.deepEqual(
            extract(TRANSLATIONS[lang][key]),
            enPlaceholders,
            `Placeholder mismatch for ${lang}.${key}`,
          );
        }
      }
    });

    it('preserves integer crosswind localization and leaves non-integer gust tips verbatim per contract', () => {
      const intTip = 'Canal crosswind advisory (gusts up to 50 km/h) — hold tight.';
      assert.ok(localizeGearTipForLang('fr', intTip).includes('50 km/h'));
      assert.ok(localizeGearTipForLang('nl', intTip).includes('50 km/u'));
      assert.equal(localizeGearTipForLang('en', intTip), intTip);

      const decimalTip = 'Canal crosswind advisory (gusts up to 42.5 km/h) — keep a firm grip.';
      assert.equal(localizeGearTipForLang('fr', decimalTip), decimalTip);
      assert.equal(localizeGearTipForLang('nl', decimalTip), decimalTip);
    });

    it('handles null-prototype vars, throwing getters, and prototype-named keys in interpolate/translate', () => {
      const nullProtoVars = Object.create(null) as Record<string, string | number>;
      nullProtoVars.count = 0;
      assert.equal(interpolate('Total: {count} / {missing}', nullProtoVars), 'Total: 0 / {missing}');

      const hostileVars: Record<string, string | number> = {
        hasOwnProperty: 'shadowed' as unknown as string,
      };
      Object.defineProperty(hostileVars, 'boom', {
        enumerable: true,
        get() {
          throw new Error('getter boom');
        },
      });
      assert.equal(interpolate('{hasOwnProperty}|{boom}|{toString}|{__proto__}', hostileVars), 'shadowed|{boom}|{toString}|{__proto__}');
      assert.equal(translate('nl', 'valueOf' as any), 'valueOf');
      assert.equal(normalizeLang('en-x-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-u-'), DEFAULT_LANG);
    });
  });

  describe('2. src/i18n/useI18n.tsx — all CLDR numbering systems & URL/hash edges', () => {
    it('strips negative zero and unwraps accounting zeros across every runtime-supported numbering system', () => {
      const intlWithSupported = Intl as typeof Intl & {
        supportedValuesOf?: (key: string) => string[];
      };
      const systems =
        typeof intlWithSupported.supportedValuesOf === 'function'
          ? intlWithSupported.supportedValuesOf('numberingSystem')
          : ['latn', 'arab', 'arabext', 'fullwide', 'hanidec'];

      assert.ok(systems.length >= 19, `Expected runtime numbering systems, got ${systems.length}`);
      const ctx = captureI18nContext('en');

      for (const numberingSystem of systems) {
        const roundedNegZero = ctx.formatNumber(-0.001, {
          numberingSystem,
          maximumFractionDigits: 2,
        } as Intl.NumberFormatOptions);
        assert.ok(
          !/[-\u2212]/.test(roundedNegZero),
          `Expected stripped minus for ${numberingSystem} -0.001, got ${JSON.stringify(roundedNegZero)}`,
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
          `Expected minus preserved for ${numberingSystem} -1.5, got ${JSON.stringify(negNonZero)}`,
        );
      }
    });

    it('strips negative zero for percent, unit, and compact formats across EN/FR/NL', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        const pct = ctx.formatNumber(-0.0001, { style: 'percent', maximumFractionDigits: 0 });
        const unit = ctx.formatNumber(-0.0001, {
          style: 'unit',
          unit: 'kilometer',
          maximumFractionDigits: 1,
        } as Intl.NumberFormatOptions);
        const compact = ctx.formatNumber(-0.0001, { notation: 'compact', maximumFractionDigits: 1 });
        assert.ok(!/[-\u2212]/.test(pct), `${lang} percent: ${pct}`);
        assert.ok(!/[-\u2212]/.test(unit), `${lang} unit: ${unit}`);
        assert.ok(!/[-\u2212]/.test(compact), `${lang} compact: ${compact}`);
      }
    });

    it('parses lang query even with repeated leading question marks', () => {
      assert.equal(withMockBrowser({ search: '??lang=fr' }, () => resolveInitialLang()), 'fr');
      assert.equal(withMockBrowser({ search: '???lang=nl' }, () => resolveInitialLang()), 'nl');
      assert.equal(withMockBrowser({ search: '??lang=de' }, () => resolveInitialLang()), DEFAULT_LANG);
    });
  });

  describe('3. src/data/stations.ts & src/data/counterPhotos.ts — sparse-array DoS & parity guards', () => {
    it('handles huge sparse arrays in O(present elements) and ignores non-index expando keys', () => {
      const sparse: any[] = [];
      sparse[0] = STATIONS[0];
      sparse[1_000_000] = STATIONS[1];
      sparse.length = 100_000_000;
      (sparse as any)['4294967295'] = {
        id: 'EXPANDO_MAX_UINT',
        coordinates: { lat: 0, lng: 0 },
      };
      (sparse as any)['custom'] = {
        id: 'EXPANDO_NAMED',
        coordinates: { lat: 0, lng: 0 },
      };

      const startedAt = Date.now();
      const nearest = findNearestStations(BRUSSELS_CENTER, sparse, 5);
      const bounds = getStationBounds(sparse);
      const elapsedMs = Date.now() - startedAt;

      assert.ok(elapsedMs < 500, `Expected fast sparse-array handling, took ${elapsedMs}ms`);
      assert.equal(nearest.length, 2);
      const returnedIds = new Set(nearest.map((r) => r.station.id));
      assert.equal(returnedIds.has(STATIONS[0].id), true);
      assert.equal(returnedIds.has(STATIONS[1].id), true);
      assert.equal(returnedIds.has('EXPANDO_MAX_UINT'), false);
      assert.equal(returnedIds.has('EXPANDO_NAMED'), false);

      assert.deepEqual(bounds, {
        minLat: Math.min(STATIONS[0].coordinates.lat, STATIONS[1].coordinates.lat),
        maxLat: Math.max(STATIONS[0].coordinates.lat, STATIONS[1].coordinates.lat),
        minLng: Math.min(STATIONS[0].coordinates.lng, STATIONS[1].coordinates.lng),
        maxLng: Math.max(STATIONS[0].coordinates.lng, STATIONS[1].coordinates.lng),
      });
    });

    it('survives sparse-length Proxy whose ownKeys trap throws', () => {
      const hostileProxy = new Proxy([] as any[], {
        get(target, prop, receiver) {
          if (prop === 'length') return 50_000;
          return Reflect.get(target, prop, receiver);
        },
        ownKeys() {
          throw new Error('ownKeys failed');
        },
      });
      assert.deepEqual(findNearestStations(BRUSSELS_CENTER, hostileProxy, 3), []);
      assert.equal(getStationBounds(hostileProxy), null);
    });

    it('maintains strict 1:1 metadata parity between STATIONS and COUNTER_PHOTOS', () => {
      assert.equal(Object.isFrozen(COUNTER_PHOTOS), true);
      assert.equal(Object.getPrototypeOf(COUNTER_PHOTOS), null);
      assert.deepEqual(Object.keys(COUNTER_PHOTOS).sort(), STATIONS.map((s) => s.id).sort());
      for (const station of STATIONS) {
        const photo = COUNTER_PHOTOS[station.id];
        assert.ok(photo, `Missing photo metadata for ${station.id}`);
        assert.equal(Object.isFrozen(photo), true);
        assert.equal(photo.photo, station.photo);
        assert.equal(photo.photo.startsWith('/images/counters/'), true);
        assert.equal(photo.photo.includes('..'), false);
        assert.equal(photo.lat, station.coordinates.lat);
        assert.equal(photo.lng, station.coordinates.lng);
        assert.equal(photo.caption, station.caption);
        assert.equal(photo.district, station.district);
      }
    });
  });

  describe('4. src/data/swaggerDocs.ts — null querySelectorAll & whitespace aria-label guards', () => {
    it('handles null querySelectorAll returns and replaces whitespace-only select aria-labels', () => {
      const source = renderSwaggerInitJs();
      let onLoad: (() => void) | undefined;
      let capturedCfg: any = null;
      const attrs: Record<string, string | null> = { 'aria-label': '   ' };
      const mockSelect = {
        getAttribute: (name: string) => attrs[name] ?? null,
        setAttribute: (name: string, val: string) => {
          attrs[name] = val;
        },
      };

      const sandbox: Record<string, any> = {
        window: {
          addEventListener: (evt: string, cb: () => void) => {
            if (evt === 'load') onLoad = cb;
          },
        },
        document: {
          getElementById: () => ({
            querySelectorAll: () => null,
          }),
        },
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

      sandbox.document = {
        getElementById: () => ({
          querySelectorAll: (selector: string) => (selector === 'select' ? [mockSelect] : []),
        }),
      };
      capturedCfg.onComplete();
      assert.equal(attrs['aria-label'], 'API Server');
    });
  });

  describe('5. Scope hygiene', () => {
    it('confirms target modules remain browser-safe and free of server imports', () => {
      for (const rel of [
        'src/i18n/translations.ts',
        'src/i18n/useI18n.tsx',
        'src/data/counterPhotos.ts',
        'src/data/stations.ts',
        'src/data/swaggerDocs.ts',
      ]) {
        const content = fs.readFileSync(rel, 'utf8');
        assert.ok(!/from\s+['"][^'"]*server(?:\.ts)?['"]/.test(content), `Unexpected server import in ${rel}`);
      }
    });
  });
});
