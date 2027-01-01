import assert from 'node:assert/strict';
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
  DEFAULT_LANG,
  interpolate,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  normalizeLang,
  SUPPORTED_LANGS,
  translate,
  TRANSLATIONS,
  type SupportedLang,
} from '../src/i18n/translations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import {
  BRUSSELS_BOUNDS,
  calculateDistanceKm,
  CORRIDOR_MAP,
  findNearestStations,
  getStationBounds,
  getStationsByCorridor,
  isValidCounterId,
  isWithinBrusselsBounds,
  SHORT_STATION_LABELS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  STATIONS,
  VALID_COUNTERS,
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
  onReplaceState?: (url: string) => void;
}

function withMockBrowser<T>(opts: MockBrowserOptions, fn: () => T): T {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const search = opts.search ?? '';
  const hash = opts.hash ?? '';
  const pathname = opts.pathname ?? '/';
  const href = opts.href ?? `https://example.invalid${pathname}${search}${hash}`;
  const storage = new Map<string, string>();
  if (typeof opts.storedLang === 'string') {
    storage.set(LANG_STORAGE_KEY, opts.storedLang);
  }

  const mockWindow = {
    location: { search, hash, pathname, href },
    localStorage: {
      getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
    },
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        opts.onReplaceState?.(url);
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: mockWindow,
  });
  try {
    return fn();
  } finally {
    if (hadWindow && prevWindowDesc) {
      Object.defineProperty(globalThis, 'window', prevWindowDesc);
    } else {
      delete (globalThis as { window?: unknown }).window;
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

describe('[BFBS-HARDEN-R117] Deep audit: src/i18n & src/data validation & formatting edges (no src/utils directory exists)', () => {
  describe('src/i18n/useI18n.tsx accounting currency & URL search normalization', () => {
    it('matches formatNumber(0) for accounting currency negative zero with signDisplay: "always" across EN/FR/NL', () => {
      for (const lang of SUPPORTED_LANGS) {
        const i18n = captureI18nForLang(lang);
        for (const currency of ['EUR', 'JPY', 'USD'] as const) {
          const opts: Intl.NumberFormatOptions = {
            style: 'currency',
            currency,
            currencySign: 'accounting',
            signDisplay: 'always',
          };
          const zero = i18n.formatNumber(0, opts);
          const negZero = i18n.formatNumber(-0, opts);
          const roundedNegZero = i18n.formatNumber(-0.0001, opts);
          assert.equal(negZero, zero, `${lang}/${currency}: -0 mismatch`);
          assert.equal(
            roundedNegZero,
            zero,
            `${lang}/${currency}: -0.0001 mismatch (got ${JSON.stringify(roundedNegZero)} vs ${JSON.stringify(zero)})`,
          );

          const realNeg = i18n.formatNumber(-12.34, opts);
          assert.notEqual(realNeg, zero, `${lang}/${currency}: real negative collapsed to zero`);
          assert.ok(realNeg.includes('(') || realNeg.includes('-') || realNeg.includes('\u2212'));
        }
      }
    });

    it('matches formatNumber(0) for accounting currency negative zero with signDisplay: "always" across all CLDR numbering systems', () => {
      const i18n = captureI18nForLang('en');
      const intlWithSupported = Intl as typeof Intl & {
        supportedValuesOf?: (key: string) => string[];
      };
      const systems =
        typeof intlWithSupported.supportedValuesOf === 'function'
          ? intlWithSupported.supportedValuesOf('numberingSystem')
          : ['latn', 'arab', 'arabext'];

      for (const ns of systems) {
        const opts: Intl.NumberFormatOptions = {
          numberingSystem: ns,
          style: 'currency',
          currency: 'EUR',
          currencySign: 'accounting',
          signDisplay: 'always',
        };
        const expected = i18n.formatNumber(0, opts);
        const actual = i18n.formatNumber(-0.0001, opts);
        assert.equal(
          actual,
          expected,
          `numberingSystem=${ns}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
        );
      }
    });

    it('handles signDisplay: "exceptZero"/"negative", compact/scientific/engineering, and throwing options getter safely', () => {
      const i18n = captureI18nForLang('en');
      assert.equal(
        i18n.formatNumber(-0.0001, {
          style: 'currency',
          currency: 'EUR',
          currencySign: 'accounting',
          signDisplay: 'exceptZero',
        }),
        i18n.formatNumber(0, {
          style: 'currency',
          currency: 'EUR',
          currencySign: 'accounting',
          signDisplay: 'exceptZero',
        }),
      );
      assert.equal(
        i18n.formatNumber(-0.0001, {
          maximumFractionDigits: 0,
          signDisplay: 'negative' as Intl.NumberFormatOptions['signDisplay'],
        }),
        '0',
      );
      assert.equal(i18n.formatNumber(-0.0001, { notation: 'compact', maximumFractionDigits: 0 }), '0');
      assert.equal(
        i18n.formatNumber(-0.0001, { notation: 'compact', maximumFractionDigits: 0, signDisplay: 'always' }),
        '+0',
      );
      assert.equal(i18n.formatNumber(-0.0001, { notation: 'scientific', signDisplay: 'always' }), '-1E-4');
      assert.equal(i18n.formatNumber(-0.0001, { notation: 'engineering', signDisplay: 'always' }), '-100E-6');
      assert.equal(
        i18n.formatNumber(-0.001, {
          maximumFractionDigits: 2,
          roundingMode: 'trunc',
        } as Intl.NumberFormatOptions),
        '0',
      );

      const throwingOpts: Record<string, unknown> = {};
      Object.defineProperty(throwingOpts, 'signDisplay', {
        enumerable: true,
        get() {
          throw new Error('throwing signDisplay getter');
        },
      });
      assert.doesNotThrow(() => {
        const res = i18n.formatNumber(-0.001, throwingOpts as Intl.NumberFormatOptions);
        assert.equal(typeof res, 'string');
      });
    });

    it('normalizes repeated leading question marks in window.location.search inside setLang so reloads reflect the new language', () => {
      let replaced = '';
      withMockBrowser(
        {
          pathname: '/map',
          search: '??lang=fr&view=2',
          hash: '#/panel??lang=nl&station=CB1101',
          href: 'https://example.invalid/map??lang=fr&view=2#/panel??lang=nl&station=CB1101',
          onReplaceState: (url) => {
            replaced = url;
          },
        },
        () => {
          const i18n = captureI18nForLang('fr');
          i18n.setLang('nl');
        },
      );
      assert.equal(replaced, '/map?lang=nl&view=2#/panel?station=CB1101');

      const parsedAfterReload = new URL(replaced, 'https://example.invalid');
      const reloadedLang = withMockBrowser(
        {
          pathname: parsedAfterReload.pathname,
          search: parsedAfterReload.search,
          hash: parsedAfterReload.hash,
          href: parsedAfterReload.href,
        },
        () => resolveInitialLang(),
      );
      assert.equal(reloadedLang, 'nl');

      let tripleReplaced = '';
      withMockBrowser(
        {
          pathname: '//evil.example',
          search: '???lang=nl&tab=stats',
          hash: '',
          href: 'https://example.invalid//evil.example???lang=nl&tab=stats',
          onReplaceState: (url) => {
            tripleReplaced = url;
          },
        },
        () => {
          const i18n = captureI18nForLang('nl');
          i18n.setLang('fr');
        },
      );
      assert.equal(tripleReplaced, '/evil.example?lang=fr&tab=stats');
    });

    it('exposes consistent locale tags matching LANG_LOCALES across all supported languages', () => {
      for (const lang of SUPPORTED_LANGS) {
        const i18n = captureI18nForLang(lang);
        assert.equal(i18n.lang, lang);
        assert.equal(i18n.locale, LANG_LOCALES[lang]);
      }
    });
  });

  describe('src/i18n/translations.ts formatting, parity, and edge safety', () => {
    it('maintains trimmed strings, no double spaces, balanced braces, and API/path token parity across EN/FR/NL', () => {
      const enKeys = Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>;
      for (const key of enKeys) {
        const pathSets: Record<SupportedLang, string> = { en: '', fr: '', nl: '' };
        for (const lang of SUPPORTED_LANGS) {
          const value = TRANSLATIONS[lang][key];
          assert.equal(value, value.trim(), `${lang}.${key} has leading/trailing whitespace`);
          assert.equal(/\s{2,}/.test(value), false, `${lang}.${key} contains consecutive spaces`);
          assert.equal(/\{[^}]*$/.test(value), false, `${lang}.${key} has unclosed placeholder brace`);
          assert.equal(/^[^{]*\}/.test(value), false, `${lang}.${key} has unmatched closing brace`);
          const tokens = value.match(/\/(?:api\/[a-z0-9._-]+|docs|live)\b/g) ?? [];
          pathSets[lang] = [...tokens].sort().join(',');
        }
        assert.equal(pathSets.fr, pathSets.en, `API path token mismatch on fr.${key}`);
        assert.equal(pathSets.nl, pathSets.en, `API path token mismatch on nl.${key}`);
      }
    });

    it('guards interpolate against empty strings, non-finite numbers, boxed objects, arrays, Dates, and throwing getters', () => {
      assert.equal(interpolate('n={count}', { count: '' }), 'n=');
      assert.equal(interpolate('n={count}', { count: -0 }), 'n=0');
      assert.equal(interpolate('n={count}', { count: Number.NaN }), 'n={count}');
      assert.equal(interpolate('n={count}', { count: Number.POSITIVE_INFINITY }), 'n={count}');
      assert.equal(interpolate('n={count}', { count: BigInt(42) as unknown as number }), 'n=42');
      assert.equal(interpolate('n={count}', { count: Object(5) as unknown as number }), 'n={count}');
      assert.equal(interpolate('n={count}', { count: [1, 2] as unknown as number }), 'n={count}');
      assert.equal(interpolate('n={toISOString}', new Date() as unknown as Record<string, string>), 'n={toISOString}');
      assert.equal(interpolate('0={0}', ['zero'] as unknown as Record<string, string>), '0={0}');
      assert.equal(interpolate('raw={v}', { v: '$& $$ $1' }), 'raw=$& $$ $1');

      const throwingVars: Record<string, string | number> = {};
      Object.defineProperty(throwingVars, 'count', {
        enumerable: true,
        get() {
          throw new Error('boom');
        },
      });
      assert.equal(interpolate('n={count}', throwingVars), 'n={count}');
      assert.equal(translate('__proto__' as SupportedLang, 'navMap'), 'Map');
    });

    it('handles month index -0/bounds, momentum case normalization, gear tip boundaries, and BCP-47 edge inputs', () => {
      assert.equal(localizeMonthFullForLang('fr', -0), 'Janvier');
      assert.equal(localizeMonthFullForLang('en', -1), '');
      assert.equal(localizeMonthFullForLang('nl', 12), '');
      assert.equal(localizeMonthFullForLang('en', Number.NaN), '');
      assert.equal(localizeMonthFullForLang('en', 2.5), '');

      assert.equal(localizeMomentumForLang('fr', '  SURGE  '), 'PIC');
      assert.equal(localizeMomentumForLang('nl', 'elevated'), 'STIJGING');
      assert.equal(localizeMomentumForLang('en', 'quiet'), 'QUIET');
      assert.equal(localizeMomentumForLang('en', 'unknown-status'), 'STEADY');

      assert.equal(localizeGearTipForLang('fr', '   '), '');
      assert.equal(localizeGearTipForLang('en', '  keep spacing  '), '  keep spacing  ');
      assert.equal(
        localizeGearTipForLang('fr', 'Canal crosswind advisory (gusts up to 0 km/h)'),
        "Alerte vent latéral sur le Canal (rafales jusqu'à 0 km/h) — gardez une prise ferme sur les quais exposés et les ponts de la Petite Ceinture.",
      );
      assert.equal(
        localizeGearTipForLang('fr', 'Canal crosswind advisory (gusts up to 42.5 km/h)'),
        'Canal crosswind advisory (gusts up to 42.5 km/h)',
      );
      assert.equal(normalizeLang('fr-u-ca-x-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-BE-1997-u-nu-latn'), 'fr');
      assert.equal(normalizeLang(`fr-${'a'.repeat(140)}`), DEFAULT_LANG);
    });
  });

  describe('src/data/stations.ts & counterPhotos.ts formatting and geo invariants', () => {
    it('keeps strict internal formatting consistency across all 18 STATIONS records and frozen lookup maps', () => {
      assert.equal(STATIONS.length, 18);
      for (const station of STATIONS) {
        assert.equal(station.photo.endsWith(`/${station.id}.webp`), true, `${station.id} photo path mismatch`);
        assert.equal(
          station.shortLabel.startsWith(`${station.id} — `),
          true,
          `${station.id} shortLabel prefix mismatch`,
        );
        assert.equal(
          station.shortLabel.endsWith(`, ${station.postalCode}`),
          true,
          `${station.id} shortLabel postal suffix mismatch`,
        );
        assert.match(station.postalCode, /^\d{4}$/);
        assert.equal(station.corridor in CORRIDOR_MAP, true);
        assert.equal(station.speedAvgLabel.includes(String(station.avgSpeedKmh)), true);
        assert.equal(station.peakHourLabel.includes(String(station.peakHourBikes)), true);
        assert.equal(station.peakHourLabel.includes(station.peakHourTime), true);
        assert.equal(station.peakDayLabel.includes(station.peakDayBikes.toLocaleString('en-US')), true);
        assert.equal(isWithinBrusselsBounds(station.coordinates), true);
        assert.equal(SHORT_STATION_LABELS[station.id], station.shortLabel);
        assert.equal(STATION_DAILY_BASELINES[station.id], station.peakDayBikes);
        assert.equal(Object.isFrozen(COUNTER_PHOTOS[station.id]), true);
      }

      assert.equal(Object.getPrototypeOf(STATION_MAP), null);
      assert.equal(Object.getPrototypeOf(CORRIDOR_MAP), null);
      assert.equal(Object.getPrototypeOf(SHORT_STATION_LABELS), null);
      assert.equal(Object.getPrototypeOf(STATION_DAILY_BASELINES), null);
      assert.equal(Object.getPrototypeOf(COUNTER_PHOTOS), null);
    });

    it('isolates getStationsByCorridor results and shields isValidCounterId from VALID_COUNTERS mutation', () => {
      const first = getStationsByCorridor('eu-quarter');
      const originalCount = first.length;
      first.push(STATIONS[0]);
      assert.equal(getStationsByCorridor('eu-quarter').length, originalCount);
      assert.equal(getStationsByCorridor('__proto__' as typeof STATIONS[number]['corridor']).length, 0);

      const syntheticId = 'SYNTH_R117_ID';
      VALID_COUNTERS.add(syntheticId);
      try {
        assert.equal(isValidCounterId(syntheticId), false);
      } finally {
        VALID_COUNTERS.delete(syntheticId);
      }
      assert.equal(isValidCounterId('CB1101'), true);
    });

    it('maintains Haversine symmetry, near-antimeridian stability, tie-breaking, and -0 bounds normalization', () => {
      const pairs = [
        [{ lat: 0, lng: 0 }, { lat: 0, lng: 180 }],
        [{ lat: 50.8467, lng: 4.3525 }, { lat: -50.8467, lng: -175.6475 }],
        [{ lat: 50.85, lng: -180 }, { lat: 50.85, lng: 180 }],
        [{ lat: 90, lng: 12 }, { lat: -90, lng: -34 }],
      ] as const;
      for (const [a, b] of pairs) {
        const d1 = calculateDistanceKm(a, b);
        const d2 = calculateDistanceKm(b, a);
        assert.equal(d1, d2);
        assert.ok(d1 !== null && Number.isFinite(d1) && d1 >= 0);
      }
      assert.equal(calculateDistanceKm({ lat: 50.85, lng: -180 }, { lat: 50.85, lng: 180 }), 0);
      const nearAnti = calculateDistanceKm({ lat: 50.85, lng: -179.9999999999 }, { lat: 50.85, lng: 179.9999999999 });
      assert.ok(nearAnti !== null && nearAnti >= 0 && nearAnti < 0.001);

      const exactCorners = [
        isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat, lng: BRUSSELS_BOUNDS.minLng }),
        isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng }),
        isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat - 1e-12, lng: BRUSSELS_BOUNDS.minLng }),
      ];
      assert.deepEqual(exactCorners, [true, true, false]);

      const dupStations = [
        { ...STATIONS[0], id: 'ST_B', coordinates: { lat: 50.85, lng: 4.35 } },
        { ...STATIONS[0], id: 'ST_A', coordinates: { lat: 50.85, lng: 4.35 } },
      ];
      const nearest = findNearestStations({ lat: 50.85, lng: 4.35 }, dupStations, 2);
      assert.deepEqual(
        nearest.map((r) => r.station.id),
        ['ST_A', 'ST_B'],
      );
      assert.equal(Object.is(nearest[0].distanceKm, 0), true);
      assert.equal(findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, Infinity).length, 0);
      assert.equal(findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, 0.9).length, 0);
      assert.equal(findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, 2.9).length, 2);

      const boundsNegZero = getStationBounds([{ ...STATIONS[0], coordinates: { lat: -0, lng: -0 } }]);
      assert.deepEqual(boundsNegZero, { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0 });
      assert.equal(Object.is(boundsNegZero?.minLat, 0), true);
      assert.equal(Object.is(boundsNegZero?.minLng, 0), true);
    });
  });

  describe('src/data/swaggerDocs.ts OpenAPI invariants & DOM failure isolation', () => {
    it('isolates throwing getElementById and querySelectorAll calls inside renderSwaggerInitJs onComplete', () => {
      const js = renderSwaggerInitJs();

      const runWithContainer = (getElementById: (id: string) => unknown) => {
        let onComplete: (() => void) | undefined;
        const bundle = Object.assign(
          (cfg: { onComplete?: () => void }) => {
            onComplete = cfg.onComplete;
          },
          { presets: { apis: {} }, plugins: { DownloadUrl: {} } },
        );
        vm.runInNewContext(js, {
          window: { addEventListener: (_event: string, cb: () => void) => cb() },
          document: { getElementById },
          SwaggerUIBundle: bundle,
          SwaggerUIStandalonePreset: {},
        });
        assert.ok(onComplete, 'expected SwaggerUIBundle onComplete callback');
        return onComplete;
      };

      const throwingGetEl = runWithContainer(() => {
        throw new Error('dom lookup failed');
      });
      assert.doesNotThrow(() => throwingGetEl());

      let linkHardened = false;
      const throwingSelectQuery = runWithContainer(() => ({
        querySelectorAll: (sel: string) => {
          if (sel === 'select') throw new Error('select selector failed');
          return [
            {
              setAttribute: (k: string, v: string) => {
                if (k === 'tabindex' && v === '-1') linkHardened = true;
              },
              removeAttribute: () => {},
            },
          ];
        },
      }));
      assert.doesNotThrow(() => throwingSelectQuery());
      assert.equal(linkHardened, true);

      let selectLabelled = false;
      const throwingLinkQuery = runWithContainer(() => ({
        querySelectorAll: (sel: string) => {
          if (sel !== 'select') throw new Error('link selector failed');
          return [
            {
              getAttribute: () => '',
              setAttribute: (k: string, v: string) => {
                if (k === 'aria-label' && v === 'API Server') selectLabelled = true;
              },
            },
          ];
        },
      }));
      assert.doesNotThrow(() => throwingLinkQuery());
      assert.equal(selectLabelled, true);
    });

    it('enforces OpenAPI enum/default/example consistency and secret-free shell output', () => {
      for (const [pathKey, methods] of Object.entries(openApiSpec.paths)) {
        for (const [method, rawOp] of Object.entries(methods as Record<string, Record<string, unknown>>)) {
          const responses = rawOp.responses as Record<string, unknown> | undefined;
          assert.ok(responses && Object.keys(responses).length > 0, `${method} ${pathKey} missing responses`);
          const params = rawOp.parameters as Array<{
            name: string;
            in: string;
            required?: boolean;
            schema?: { enum?: unknown[]; default?: unknown; example?: unknown };
          }> | undefined;
          if (Array.isArray(params)) {
            for (const p of params) {
              if (p.in === 'path') {
                assert.equal(p.required, true, `${method} ${pathKey} path param ${p.name} must be required`);
              }
              if (p.schema?.enum && p.schema.example !== undefined) {
                assert.equal(
                  p.schema.enum.includes(p.schema.example),
                  true,
                  `${method} ${pathKey} param ${p.name} example not in enum`,
                );
              }
              if (p.schema?.enum && p.schema.default !== undefined) {
                assert.equal(
                  p.schema.enum.includes(p.schema.default),
                  true,
                  `${method} ${pathKey} param ${p.name} default not in enum`,
                );
              }
            }
          }
        }
      }

      const combined = JSON.stringify(openApiSpec) + renderSwaggerHtml() + renderSwaggerCss() + renderSwaggerInitJs();
      const forbiddenPrefixes = [
        ['AI', 'za', 'Sy'].join(''),
        ['gh', 'p', '_'].join(''),
        ['s', 'k', '-'].join(''),
      ];
      for (const prefix of forbiddenPrefixes) {
        assert.equal(combined.includes(prefix), false, `unexpected token prefix detected: ${prefix}`);
      }
    });
  });
});
