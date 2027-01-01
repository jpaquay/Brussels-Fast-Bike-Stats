import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  LANG_STORAGE_KEY,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
  type TranslationKey,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  CORRIDOR_MAP,
  CORRIDORS,
  SHORT_STATION_LABELS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  STATIONS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { renderSwaggerInitJs } from '../src/data/swaggerDocs';
import type { StationMetadata } from '../src/types';

const PROTO_KEYS = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'] as const;

function captureI18nContext(lang: SupportedLang): ReturnType<typeof useI18n> {
  const origWindow = (globalThis as any).window;
  let captured: ReturnType<typeof useI18n> | null = null;
  try {
    (globalThis as any).window = {
      location: {
        href: `https://example.invalid/?lang=${encodeURIComponent(lang)}`,
        search: `?lang=${encodeURIComponent(lang)}`,
        hash: '',
      },
      localStorage: { getItem: () => null, setItem: () => {} },
    };
    const Probe = () => {
      captured = useI18n();
      return React.createElement('span', null, captured.lang);
    };
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
  } finally {
    if (origWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = origWindow;
  }
  assert.ok(captured, 'Expected I18nContext to be captured');
  return captured!;
}

function withMockBrowser<T>(
  opts: {
    search?: string;
    hash?: string;
    stored?: string | null;
    language?: unknown;
    languages?: unknown;
  },
  fn: () => T,
): T {
  const origWindow = (globalThis as any).window;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    (globalThis as any).window = {
      location: {
        search: opts.search ?? '',
        hash: opts.hash ?? '',
      },
      localStorage: {
        getItem: (k: string) => (k === LANG_STORAGE_KEY ? (opts.stored ?? null) : null),
        setItem: () => {},
      },
    };
    const navObj: Record<string, unknown> = {};
    if ('language' in opts) {
      if (typeof opts.language === 'function') {
        Object.defineProperty(navObj, 'language', { get: opts.language as () => unknown });
      } else {
        navObj.language = opts.language;
      }
    }
    if ('languages' in opts) {
      if (typeof opts.languages === 'function') {
        Object.defineProperty(navObj, 'languages', { get: opts.languages as () => unknown });
      } else {
        navObj.languages = opts.languages;
      }
    }
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: navObj,
    });
    return fn();
  } finally {
    if (origWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = origWindow;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete (globalThis as any).navigator;
  }
}

describe('[BFBS-HARDEN-R88] i18n & data deep edge-case hardening', () => {
  describe('1. src/i18n/useI18n.tsx — non-ASCII/accounting/trailing negative zero', () => {
    it('strips negative zero across arab, arabext, and deva numbering systems while keeping negative non-zero', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        for (const numberingSystem of ['arab', 'arabext', 'deva'] as const) {
          const negZero = ctx.formatNumber(-0.001, { numberingSystem, maximumFractionDigits: 0 });
          assert.ok(
            !/[-\u2212]/.test(negZero),
            `Expected no minus sign for ${lang}/${numberingSystem} -0.001, got ${JSON.stringify(negZero)}`,
          );

          const negOne = ctx.formatNumber(-1, { numberingSystem, maximumFractionDigits: 0 });
          assert.ok(
            /[-\u2212]/.test(negOne),
            `Expected minus sign preserved for ${lang}/${numberingSystem} -1, got ${JSON.stringify(negOne)}`,
          );
        }
      }
    });

    it('strips combined parens+minus and trailing-minus negative zeros without altering non-zero text', () => {
      const origToLocale = Number.prototype.toLocaleString;
      const ctx = captureI18nContext('en');
      const cases: Array<[string, string]> = [
        ['(-0)', '0'],
        ['(-€0.00)', '€0.00'],
        ['(\u22120,00\u00a0€)', '0,00\u00a0€'],
        ['0-', '0'],
        ['0,00\u00a0€\u2212', '0,00\u00a0€'],
        ['\u061c-٠', '\u061c٠'],
        ['(-1.00)', '(-1.00)'],
        ['1-', '1-'],
      ];
      try {
        for (const [raw, expected] of cases) {
          Number.prototype.toLocaleString = function () {
            return raw;
          };
          assert.equal(ctx.formatNumber(-0.001), expected, `Failed for formatted=${JSON.stringify(raw)}`);
        }
      } finally {
        Number.prototype.toLocaleString = origToLocale;
      }
    });
  });

  describe('2. src/i18n/useI18n.tsx — duplicate URL lang params & navigator.languages fallback', () => {
    it('resolves valid explicit lang from duplicate search and hash query params', () => {
      assert.equal(
        withMockBrowser({ search: '?lang=&lang=fr', hash: '#/map?lang=nl', stored: 'en' }, resolveInitialLang),
        'fr',
      );
      assert.equal(
        withMockBrowser({ search: '?lang=xx&lang=nl-BE', stored: 'en' }, resolveInitialLang),
        'nl',
      );
      // Explicit non-empty invalid search param must not fall through to hash
      assert.equal(
        withMockBrowser({ search: '?lang=de', hash: '#/map?lang=fr', stored: 'nl' }, resolveInitialLang),
        'nl',
      );
      assert.equal(
        withMockBrowser({ search: '', hash: '#/map?lang=&lang=fr#details', stored: 'en' }, resolveInitialLang),
        'fr',
      );
    });

    it('falls back to navigator.languages when navigator.language is empty, unsupported, or throws', () => {
      assert.equal(
        withMockBrowser({ language: 'de-DE', languages: ['de-DE', 'fr-BE', 'en-GB'] }, resolveInitialLang),
        'fr',
      );
      assert.equal(
        withMockBrowser({ language: '', languages: ['es-ES', 'nl-NL'] }, resolveInitialLang),
        'nl',
      );
      assert.equal(
        withMockBrowser(
          {
            language: () => {
              throw new Error('blocked language');
            },
            languages: ['fr-Latn-BE', 'en-GB'],
          },
          resolveInitialLang,
        ),
        'fr',
      );
      // Survives throwing entry in navigator.languages
      const flakyList: unknown[] = [];
      Object.defineProperty(flakyList, 0, {
        get() {
          throw new Error('entry boom');
        },
      });
      flakyList[1] = 'de-AT';
      flakyList[2] = 'nl-BE';
      assert.equal(
        withMockBrowser({ language: 'ja-JP', languages: flakyList }, resolveInitialLang),
        'nl',
      );
      // Respects 32-entry scan cap
      const longList = Array.from({ length: 40 }, () => 'de-DE');
      longList[35] = 'fr-BE';
      assert.equal(
        withMockBrowser({ language: 'de-DE', languages: longList }, resolveInitialLang),
        DEFAULT_LANG,
      );
    });
  });

  describe('3. src/i18n/translations.ts — parity, placeholder & prototype/interpolation edges', () => {
    it('maintains placeholder token parity and non-empty values across EN/FR/NL', () => {
      const placeholderRe = /\{(\w+)\}/g;
      const tokens = (s: string) => [...s.matchAll(placeholderRe)].map((m) => m[1]).sort().join(',');
      const enKeys = Object.keys(TRANSLATIONS.en) as TranslationKey[];

      for (const lang of SUPPORTED_LANGS) {
        const keys = Object.keys(TRANSLATIONS[lang]);
        assert.deepEqual(keys.sort(), [...enKeys].sort(), `Key mismatch for ${lang}`);
        for (const key of enKeys) {
          const val = TRANSLATIONS[lang][key];
          assert.ok(typeof val === 'string' && val.trim().length > 0, `Blank value for ${lang}.${key}`);
          assert.equal(tokens(val), tokens(TRANSLATIONS.en[key]), `Placeholder mismatch for ${lang}.${key}`);
        }
      }
      for (const table of [CORRIDOR_NAMES, COMMUNE_NAMES, DAY_SHORT_LABELS, WEATHER_CONDITION_LABELS]) {
        const base = Object.keys(table.en).sort();
        assert.deepEqual(Object.keys(table.fr).sort(), base);
        assert.deepEqual(Object.keys(table.nl).sort(), base);
      }
    });

    it('guards interpolate and localization helpers against prototype keys, non-finite numbers, and regex tokens', () => {
      assert.equal(interpolate('A={a} B={b} C={c}', { a: -0, b: '$&', c: '$$' }), 'A=0 B=$& C=$$');
      assert.equal(interpolate('N={n} I={i}', { n: Number.NaN, i: Number.POSITIVE_INFINITY }), 'N={n} I={i}');
      const throwingVars = Object.defineProperty({}, 'x', {
        enumerable: true,
        get() {
          throw new Error('getter boom');
        },
      }) as Record<string, string | number>;
      assert.equal(interpolate('X={x}', throwingVars), 'X={x}');

      for (const key of PROTO_KEYS) {
        assert.equal(translate(key as unknown as SupportedLang, 'navMap'), TRANSLATIONS[DEFAULT_LANG].navMap);
        assert.equal(translate('en', key as unknown as TranslationKey), key);
        assert.equal(localizeCorridorForLang('fr', key), key);
        assert.equal(localizeCommuneForLang('nl', key), key);
        assert.equal(localizeDayShortForLang('en', key), key);
        assert.equal(localizeWeatherConditionForLang('fr', key), key);
        assert.equal(localizeMomentumForLang('nl', key), TRANSLATIONS.nl.normalBadge);
      }
      assert.equal(localizeMonthFullForLang('en', -1), '');
      assert.equal(localizeMonthFullForLang('fr', 12), '');
      assert.equal(localizeMonthFullForLang('nl', -0), 'Januari');
    });
  });

  describe('4. src/data/stations.ts & src/data/counterPhotos.ts — null-prototype, immutability & geo precision', () => {
    it('exports frozen null-prototype lookup maps immune to prototype-chain leakage', () => {
      for (const map of [CORRIDOR_MAP, STATION_MAP, SHORT_STATION_LABELS, STATION_DAILY_BASELINES, COUNTER_PHOTOS]) {
        assert.equal(Object.getPrototypeOf(map), null);
        assert.equal(Object.isFrozen(map), true);
        for (const protoKey of PROTO_KEYS) {
          assert.equal((map as Record<string, unknown>)[protoKey], undefined);
        }
      }
      assert.equal(Object.isFrozen(BRUSSELS_BOUNDS), true);
      assert.equal(Object.isFrozen(BRUSSELS_CENTER), true);
      assert.equal(Object.isFrozen(CORRIDORS), true);
      assert.equal(Object.isFrozen(STATIONS), true);
      for (const corridor of CORRIDORS) {
        assert.equal(Object.isFrozen(corridor), true);
      }
      for (const station of STATIONS) {
        assert.equal(Object.isFrozen(station), true);
        assert.equal(Object.isFrozen(station.coordinates), true);
        assert.equal(Object.isFrozen(COUNTER_PHOTOS[station.id]), true);
      }
    });

    it('findNearestStations sorts by exact unrounded distance before rounding and uses code-unit tie-breaks', () => {
      const origin = { lat: 50.85, lng: 4.35 };
      // Both round to 1.000 km at 3 decimals, but ZZ_CLOSER is strictly nearer than AA_FARTHER
      const makeStation = (id: string, lat: number, lng: number): StationMetadata => ({
        ...STATIONS[0],
        id,
        coordinates: { lat, lng },
      });
      const closer = makeStation('ZZ_CLOSER', 50.85 + 0.008993, 4.35);
      const farther = makeStation('AA_FARTHER', 50.85 + 0.008997, 4.35);
      const dCloser = calculateDistanceKm(origin, closer.coordinates)!;
      const dFarther = calculateDistanceKm(origin, farther.coordinates)!;
      assert.ok(dCloser < dFarther);
      assert.equal(Math.round(dCloser * 1000) / 1000, Math.round(dFarther * 1000) / 1000);

      const ranked = findNearestStations(origin, [farther, closer], 2);
      assert.equal(ranked[0].station.id, 'ZZ_CLOSER');
      assert.equal(ranked[1].station.id, 'AA_FARTHER');

      // Exact coordinate tie uses deterministic ASCII code-unit ordering
      const tieB = makeStation('b_station', 50.86, 4.35);
      const tieA = makeStation('A_station', 50.86, 4.35);
      const tied = findNearestStations(origin, [tieB, tieA], 2);
      assert.equal(tied[0].station.id, 'A_station');
      assert.equal(tied[1].station.id, 'b_station');
    });

    it('handles antimeridian wrap-around, antipodal points, and -0 bounds normalization', () => {
      const wrapKm = calculateDistanceKm({ lat: 0, lng: 179.9 }, { lat: 0, lng: -179.9 });
      assert.ok(wrapKm !== null && wrapKm > 20 && wrapKm < 25, `Unexpected wrap distance: ${wrapKm}`);

      const antipodalKm = calculateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
      assert.ok(antipodalKm !== null && Math.abs(antipodalKm - Math.PI * 6371) < 1e-6);

      const bounds = getStationBounds([
        { ...STATIONS[0], id: 'DUMMY_ZERO', coordinates: { lat: -0, lng: -0 } },
      ]);
      assert.ok(bounds !== null);
      assert.equal(Object.is(bounds.minLat, 0), true);
      assert.equal(Object.is(bounds.maxLat, 0), true);
      assert.equal(Object.is(bounds.minLng, 0), true);
      assert.equal(Object.is(bounds.maxLng, 0), true);
    });
  });

  describe('5. src/data/swaggerDocs.ts — missing vendor globals & defensive onComplete', () => {
    it('does not throw when SwaggerUIBundle or preset globals are missing', () => {
      const source = renderSwaggerInitJs();
      assert.doesNotThrow(() => new vm.Script(source, { filename: 'swagger-init.js' }));

      let onLoad: (() => void) | undefined;
      const sandbox = {
        window: {
          addEventListener: (evt: string, cb: () => void) => {
            if (evt === 'load') onLoad = cb;
          },
        },
        document: { getElementById: () => null },
      };
      vm.runInNewContext(source, sandbox);
      assert.ok(onLoad);
      assert.doesNotThrow(() => onLoad!());
    });

    it('runs cleanly when DownloadUrl plugin is absent and skips null DOM nodes in onComplete', () => {
      const source = renderSwaggerInitJs();
      let onLoad: (() => void) | undefined;
      let capturedCfg: any = null;
      const sandbox = {
        window: {
          addEventListener: (evt: string, cb: () => void) => {
            if (evt === 'load') onLoad = cb;
          },
        },
        document: {
          getElementById: () => ({
            querySelectorAll: () => [null],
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
      onLoad!();
      assert.ok(capturedCfg);
      assert.deepEqual([...capturedCfg.plugins], []);
      assert.doesNotThrow(() => capturedCfg.onComplete());
    });
  });

  describe('6. Boundary hygiene', () => {
    it('keeps src/i18n/* and src/data/* decoupled from server.ts', () => {
      const files = [
        'src/i18n/translations.ts',
        'src/i18n/useI18n.tsx',
        'src/data/counterPhotos.ts',
        'src/data/stations.ts',
        'src/data/swaggerDocs.ts',
      ];
      for (const rel of files) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        assert.doesNotMatch(content, /from\s+['"][^'"]*server(?:\.ts|\.js)?['"]/, `${rel} must not import server.ts`);
      }
    });
  });
});
