import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  BRUSSELS_BOUNDS,
  CORRIDORS,
  CORRIDOR_MAP,
  SHORT_STATION_LABELS,
  STATIONS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  getStationById,
  isValidCoordinate,
  isValidCounterId,
  isWithinBrusselsBounds,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerInitJs } from '../src/data/swaggerDocs';
import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DEFAULT_LANG,
  SUPPORTED_LANGS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  normalizeLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';
import { I18nProvider, resolveInitialLang, useI18n, type I18nContextValue } from '../src/i18n/useI18n';
import type { StationMetadata } from '../src/types';

function withMockBrowser(
  opts: {
    search?: string;
    hash?: string;
    pathname?: string;
    href?: string;
    storage?: Record<string, string>;
    languages?: readonly string[];
    language?: string;
  },
  fn: () => void
): void {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevNavigator = (globalThis as Record<string, unknown>).navigator;
  const store = new Map<string, string>(Object.entries(opts.storage ?? {}));
  const pathname = opts.pathname ?? '/';
  const search = opts.search ?? '';
  const hash = opts.hash ?? '';
  const href = opts.href ?? `https://example.invalid${pathname}${search}${hash}`;

  const mockWindow = {
    location: { pathname, search, hash, href },
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, val: string) => {
        store.set(key, String(val));
      },
    },
    history: {
      replaceState: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  if (opts.languages !== undefined || opts.language !== undefined) {
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        language: opts.language ?? '',
        languages: opts.languages ?? [],
      },
      configurable: true,
      writable: true,
    });
  }

  try {
    fn();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
    if (opts.languages !== undefined || opts.language !== undefined) {
      if (prevNavigator === undefined) {
        delete (globalThis as Record<string, unknown>).navigator;
      } else {
        Object.defineProperty(globalThis, 'navigator', {
          value: prevNavigator,
          configurable: true,
          writable: true,
        });
      }
    }
  }
}

function captureI18nForLang(lang: SupportedLang): I18nContextValue {
  let ctx: I18nContextValue | undefined;
  function Probe() {
    ctx = useI18n();
    return null;
  }
  withMockBrowser({ search: `?lang=${lang}` }, () => {
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
  });
  assert.ok(ctx, `expected I18nContextValue for lang=${lang}`);
  return ctx;
}

describe('[BFBS-HARDEN-R122] Deep audit: src/i18n & src/data edges (no src/utils directory exists)', () => {
  describe('1. src/i18n/useI18n.tsx — option snapshot consistency & URL/locale edges', () => {
    it('snapshots formatNumber options once so stateful signDisplay getters cannot drop "+" on rounded -0', () => {
      const i18n = captureI18nForLang('en');
      let calls = 0;
      const flippingSignOpts = {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
        get signDisplay(): Intl.NumberFormatOptions['signDisplay'] {
          calls += 1;
          return calls === 1 ? 'always' : 'auto';
        },
      };
      assert.equal(i18n.formatNumber(-0.1, flippingSignOpts), '+0');
      assert.equal(calls, 1);
    });

    it('snapshots formatNumber options once so stateful maximumFractionDigits getters cannot corrupt real negatives', () => {
      const i18n = captureI18nForLang('en');
      let calls = 0;
      const flippingFracOpts = {
        get maximumFractionDigits(): number {
          calls += 1;
          return calls === 1 ? 2 : 0;
        },
      };
      assert.equal(i18n.formatNumber(-0.1, flippingFracOpts), '-0.1');
      assert.equal(calls, 1);
    });

    it('snapshots inherited Intl.NumberFormatOptions and survives hostile Proxy / __proto__ option bags', () => {
      const i18n = captureI18nForLang('en');
      const inheritedOpts = Object.create({
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
        signDisplay: 'always',
      }) as Intl.NumberFormatOptions;
      assert.equal(i18n.formatNumber(-0.001, inheritedOpts), '+0');

      const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"maximumFractionDigits":0}');
      assert.equal(i18n.formatNumber(-0.001, protoPayload), '0');
      assert.equal(({} as Record<string, unknown>).polluted, undefined);

      const hostileProxy = new Proxy(
        {},
        {
          ownKeys() {
            throw new Error('blocked ownKeys');
          },
          has() {
            throw new Error('blocked has');
          },
        }
      );
      assert.equal(i18n.formatNumber(-12.5, hostileProxy as Intl.NumberFormatOptions), '-12.5');
    });

    it('handles negative-zero and real-negative formatting parity across representative currencies and locales', () => {
      const sampleCurrencies = ['EUR', 'USD', 'JPY', 'BHD', 'SLL', 'ZWL', 'BYR'];
      const displays: Array<Intl.NumberFormatOptions['currencyDisplay']> = ['symbol', 'code', 'name'];
      const signs: Array<Intl.NumberFormatOptions['currencySign']> = ['standard', 'accounting'];
      const signDisplays: Array<Intl.NumberFormatOptions['signDisplay']> = ['auto', 'always', 'exceptZero'];

      for (const [lang, locale] of [
        ['en', 'en-GB'],
        ['fr', 'fr-BE'],
        ['nl', 'nl-BE'],
      ] as const) {
        const i18n = captureI18nForLang(lang);
        for (const currency of sampleCurrencies) {
          for (const currencyDisplay of displays) {
            for (const currencySign of signs) {
              for (const signDisplay of signDisplays) {
                const opts: Intl.NumberFormatOptions = {
                  style: 'currency',
                  currency,
                  currencyDisplay,
                  currencySign,
                  signDisplay,
                  maximumFractionDigits: 0,
                };
                const nf = new Intl.NumberFormat(locale, opts);
                assert.equal(
                  i18n.formatNumber(-0.0001, opts),
                  nf.format(0),
                  `${lang}/${currency}/${currencyDisplay}/${currencySign}/${signDisplay} -0.0001`
                );
                assert.equal(
                  i18n.formatNumber(-12.34, opts),
                  nf.format(-12.34),
                  `${lang}/${currency}/${currencyDisplay}/${currencySign}/${signDisplay} -12.34`
                );
              }
            }
          }
        }
      }
    });

    it('respects URL search precedence over hash when search has a non-empty invalid lang', () => {
      withMockBrowser(
        {
          search: '?lang=   ',
          hash: '#/map?lang=nl',
          storage: { 'fb-bxl-lang': 'fr' },
        },
        () => {
          assert.equal(resolveInitialLang(), 'nl');
        }
      );

      withMockBrowser(
        {
          search: '?lang=de',
          hash: '#/map?lang=nl',
          storage: { 'fb-bxl-lang': 'fr' },
        },
        () => {
          assert.equal(resolveInitialLang(), 'fr');
        }
      );

      withMockBrowser(
        {
          search: '',
          hash: '#/map?tab=stats',
          storage: {},
          language: 'de-DE',
          languages: ['es-ES', 'fr-BE'],
        },
        () => {
          assert.equal(resolveInitialLang(), 'fr');
        }
      );
    });
  });

  describe('2. src/i18n/translations.ts — interpolate single-read memoization & dictionary parity', () => {
    it('reads stateful or throwing getters at most once per key across repeated placeholders', () => {
      let idCalls = 0;
      const statefulVars: Record<string, string | number> = {
        get id(): string {
          idCalls += 1;
          return `ST-${idCalls}`;
        },
      };
      assert.equal(interpolate('{id} vs {id} ({id})', statefulVars), 'ST-1 vs ST-1 (ST-1)');
      assert.equal(idCalls, 1);

      let badCalls = 0;
      const throwingVars: Record<string, string | number> = {};
      Object.defineProperty(throwingVars, 'station', {
        enumerable: true,
        get() {
          badCalls += 1;
          throw new Error('boom');
        },
      });
      assert.equal(interpolate('{station} / {station}', throwingVars), '{station} / {station}');
      assert.equal(badCalls, 1);
    });

    it('handles single-pass replacement, replacement tokens, -0, bigint, booleans, and non-finite numbers', () => {
      const nullProto = Object.create(null) as Record<string, string | number>;
      nullProto.a = '{b}';
      nullProto.b = 'INJECTED';
      nullProto.tok = '$& $1 $$';
      nullProto.negZero = -0;
      nullProto.inf = Infinity;
      assert.equal(interpolate('{a} {tok} {negZero} {inf}', nullProto), '{b} $& $1 $$ 0 {inf}');
      assert.equal(
        interpolate('{flag} {big} {sym}', {
          flag: true as unknown as string,
          big: 42n as unknown as number,
          sym: Symbol('x') as unknown as string,
        }),
        'true 42 {sym}'
      );
      assert.equal(translate('en', 'navMap'), 'Map');
    });

    it('enforces BCP-47 edge cases, month/momentum bounds, and weather condition parity', () => {
      assert.equal(normalizeLang('en-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-u-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-u-ca-gregory-u-nu-latn'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-x-a-x-b'), 'nl');
      assert.equal(normalizeLang(`fr-${'a'.repeat(130)}`), DEFAULT_LANG);
      assert.equal(normalizeLang('FR\u00a0'), 'fr');
      assert.equal(normalizeLang('fr\u200b'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr\u0000'), DEFAULT_LANG);

      assert.equal(localizeMonthFullForLang('fr', -0), 'Janvier');
      assert.equal(localizeMonthFullForLang('nl', 12), '');
      assert.equal(localizeMonthFullForLang('en', 1.5), '');
      assert.equal(localizeMomentumForLang('fr', '  SURGE '), translate('fr', 'surgeBadge'));
      assert.equal(localizeMomentumForLang('nl', '__proto__'), translate('nl', 'normalBadge'));

      // Every weather condition key emitted by weatherEngine.ts exists in EN/FR/NL
      const expectedConditions = [
        'Thunderstorm Warning',
        'Snow / Icy Tracks',
        'Rainy / Wet Tracks',
        'Strong Crosswinds',
        'Extreme Heatwave (>37°C)',
        'Hot & Clear Sky',
        'Chilly & Dry',
        'Sunny & Excellent',
        'Sunny & Clear',
        'Partly Cloudy',
        'Overcast',
        'Breezy & Overcast',
        'Breezy',
        'Chilly & Overcast',
        'Foggy / Low Visibility',
        'Light Rain / Drizzle',
        'Clear Night',
        'Offline Seasonal Estimate',
      ];
      for (const lang of SUPPORTED_LANGS) {
        for (const cond of expectedConditions) {
          assert.ok(
            Object.prototype.hasOwnProperty.call(WEATHER_CONDITION_LABELS[lang], cond),
            `Missing WEATHER_CONDITION_LABELS[${lang}][${cond}]`
          );
          assert.ok(WEATHER_CONDITION_LABELS[lang][cond].trim().length > 0);
        }
        for (const corridor of CORRIDORS) {
          assert.ok(Object.prototype.hasOwnProperty.call(CORRIDOR_NAMES[lang], corridor.id));
        }
        for (const station of STATIONS) {
          assert.ok(Object.prototype.hasOwnProperty.call(COMMUNE_NAMES[lang], station.commune));
        }
      }
    });
  });

  describe('3. src/data/stations.ts & src/data/counterPhotos.ts — non-integer Proxy length & geo edges', () => {
    it('floors non-integer finite length values on array-like Proxies for dense and sparse scans', () => {
      const origin = { lat: 50.8467, lng: 4.3525 };

      const denseBase: StationMetadata[] = [
        { ...STATIONS[0], id: 'IN_RANGE_0', coordinates: { lat: 50.8467, lng: 4.3525 } },
        { ...STATIONS[1], id: 'IN_RANGE_1', coordinates: { lat: 50.85, lng: 4.36 } },
        { ...STATIONS[2], id: 'OUT_OF_RANGE_2', coordinates: { lat: 51.0, lng: 4.9 } },
      ];
      const denseNonInt = new Proxy(denseBase, {
        get(target, prop, receiver) {
          if (prop === 'length') return 2.7;
          return Reflect.get(target, prop, receiver);
        },
      });
      const denseNearest = findNearestStations(origin, denseNonInt, 10);
      assert.deepEqual(
        denseNearest.map((r) => r.station.id),
        ['IN_RANGE_0', 'IN_RANGE_1']
      );
      const denseBounds = getStationBounds(denseNonInt);
      assert.deepEqual(denseBounds, {
        minLat: 50.8467,
        maxLat: 50.85,
        minLng: 4.3525,
        maxLng: 4.36,
      });

      const sparseBase = new Array<StationMetadata>(1600);
      sparseBase[1500] = { ...STATIONS[0], id: 'SPARSE_OUT', coordinates: { lat: 51.0, lng: 4.9 } };
      sparseBase[1499] = { ...STATIONS[1], id: 'SPARSE_IN', coordinates: { lat: 50.848, lng: 4.355 } };
      const sparseNonInt = new Proxy(sparseBase, {
        get(target, prop, receiver) {
          if (prop === 'length') return 1500.9;
          return Reflect.get(target, prop, receiver);
        },
      });
      const sparseNearest = findNearestStations(origin, sparseNonInt, 10);
      assert.deepEqual(
        sparseNearest.map((r) => r.station.id),
        ['SPARSE_IN']
      );
      const sparseBounds = getStationBounds(sparseNonInt);
      assert.deepEqual(sparseBounds, {
        minLat: 50.848,
        maxLat: 50.848,
        minLng: 4.355,
        maxLng: 4.355,
      });
    });

    it('rejects hostile Proxy coordinates and keeps frozen null-prototype lookup maps intact', () => {
      const hostileCoord = new Proxy(
        {},
        {
          has() {
            return true;
          },
          getOwnPropertyDescriptor() {
            throw new Error('blocked descriptor');
          },
        }
      );
      assert.equal(isValidCoordinate(hostileCoord), false);
      assert.equal(isWithinBrusselsBounds(hostileCoord), false);
      assert.equal(calculateDistanceKm({ lat: 50.85, lng: 4.35 }, hostileCoord as any), null);

      assert.equal(isValidCounterId('__proto__'), false);
      assert.equal(isValidCounterId('constructor'), false);
      assert.equal(getStationById('toString'), undefined);

      for (const map of [STATION_MAP, CORRIDOR_MAP, SHORT_STATION_LABELS, STATION_DAILY_BASELINES, COUNTER_PHOTOS]) {
        assert.equal(Object.getPrototypeOf(map), null);
        assert.equal(Object.isFrozen(map), true);
      }

      const bounds = getStationBounds();
      assert.ok(bounds !== null);
      assert.ok(bounds.minLat >= BRUSSELS_BOUNDS.minLat && bounds.maxLat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(bounds.minLng >= BRUSSELS_BOUNDS.minLng && bounds.maxLng <= BRUSSELS_BOUNDS.maxLng);
    });
  });

  describe('4. src/data/swaggerDocs.ts — ES5 init hardening against null presets, Infinity & throwing slots', () => {
    function runInitScript(opts: {
      standalonePreset?: unknown;
      selects?: unknown;
      nestedLinks?: unknown;
    }): { bundleCalls: number } {
      let bundleCalls = 0;
      let loadHandler: (() => void) | undefined;

      const SwaggerUIBundle = Object.assign(
        (cfg: { onComplete?: () => void }) => {
          bundleCalls += 1;
          if (typeof cfg.onComplete === 'function') {
            cfg.onComplete();
          }
        },
        { presets: { apis: {} }, plugins: {} }
      );

      const context = {
        window: {
          addEventListener(event: string, fn: () => void) {
            if (event === 'load') loadHandler = fn;
          },
        },
        document: {
          getElementById(id: string) {
            if (id !== 'swagger-ui') return null;
            return {
              querySelectorAll(selector: string) {
                if (selector === 'select') return opts.selects;
                return opts.nestedLinks;
              },
            };
          },
        },
        SwaggerUIBundle,
        SwaggerUIStandalonePreset:
          'standalonePreset' in opts ? opts.standalonePreset : {},
      };

      vm.runInNewContext(renderSwaggerInitJs(), context, { timeout: 2000 });
      assert.ok(typeof loadHandler === 'function', 'expected load handler registration');
      loadHandler();
      return { bundleCalls };
    }

    it('skips SwaggerUIBundle invocation when SwaggerUIStandalonePreset is null', () => {
      const { bundleCalls } = runInitScript({ standalonePreset: null });
      assert.equal(bundleCalls, 0);
    });

    it('survives Infinity/throwing length getters and throwing element slots while hardening valid siblings', () => {
      const labeled: Array<Record<string, string>> = [];
      const linkAttrs: Array<Record<string, string>> = [];
      let removedHref = 0;

      const goodSelect = {
        getAttribute: () => '   ',
        setAttribute: (k: string, v: string) => {
          labeled.push({ [k]: v });
        },
      };
      const goodLink = {
        setAttribute: (k: string, v: string) => {
          linkAttrs.push({ [k]: v });
        },
        removeAttribute: (k: string) => {
          if (k === 'href') removedHref += 1;
        },
      };

      const throwingSelects = new Proxy(
        { length: 2 },
        {
          get(target, prop) {
            if (prop === 'length') return target.length;
            if (prop === '0') throw new Error('bad select slot');
            if (prop === '1') return goodSelect;
            return undefined;
          },
        }
      );
      const throwingLinks = new Proxy(
        { length: 2 },
        {
          get(target, prop) {
            if (prop === 'length') return target.length;
            if (prop === '0') throw new Error('bad link slot');
            if (prop === '1') return goodLink;
            return undefined;
          },
        }
      );

      assert.doesNotThrow(() => {
        const res = runInitScript({ selects: throwingSelects, nestedLinks: throwingLinks });
        assert.equal(res.bundleCalls, 1);
      });
      assert.deepEqual(labeled, [{ 'aria-label': 'Parameter option 2' }]);
      assert.deepEqual(linkAttrs, [{ tabindex: '-1' }, { role: 'presentation' }]);
      assert.equal(removedHref, 1);

      // Hostile Infinity length and throwing length getter must terminate cleanly without hanging
      let infCalls = 0;
      const infList = {
        get length() {
          infCalls += 1;
          return Infinity;
        },
      };
      const throwingLen = {
        get length() {
          throw new Error('length getter failed');
        },
      };
      assert.doesNotThrow(() => {
        runInitScript({ selects: infList, nestedLinks: throwingLen });
      });
      assert.equal(infCalls, 1, 'selects.length should be read exactly once');
      assert.equal(Object.isFrozen(openApiSpec), true);
    });
  });

  describe('5. Scope hygiene', () => {
    it('confirms no src/utils directory exists and audited files contain no server imports or token prefixes', () => {
      const root = process.cwd();
      assert.equal(fs.existsSync(path.join(root, 'src/utils')), false);
      const audited = [
        'src/i18n/translations.ts',
        'src/i18n/useI18n.tsx',
        'src/data/stations.ts',
        'src/data/counterPhotos.ts',
        'src/data/swaggerDocs.ts',
      ];
      const forbiddenPrefixes = [
        ['AIza', 'Sy'].join(''),
        ['ghp', '_'].join(''),
        ['sk', '-'].join(''),
      ];
      for (const rel of audited) {
        const src = fs.readFileSync(path.join(root, rel), 'utf8');
        assert.doesNotMatch(src, /from\s+['"](express|node:|fs|http|ws)/);
        for (const prefix of forbiddenPrefixes) {
          assert.equal(src.includes(prefix), false, `${rel} contains forbidden prefix`);
        }
      }
    });
  });
});
