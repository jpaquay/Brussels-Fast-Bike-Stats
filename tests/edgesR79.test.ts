import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DEFAULT_LANG,
  LANG_LOCALES,
  SUPPORTED_LANGS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMonthFullForLang,
  localizeMomentumForLang,
  localizeWeatherConditionForLang,
  translate,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import {
  BRUSSELS_BOUNDS,
  STATIONS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  getStationById,
  isValidCoordinate,
  isValidCounterId,
  isWithinBrusselsBounds,
} from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from '../src/data/swaggerDocs';

function captureI18nContext(lang?: string): ReturnType<typeof useI18n> {
  const origWindow = (globalThis as any).window;
  let captured: ReturnType<typeof useI18n> | null = null;
  try {
    if (lang) {
      (globalThis as any).window = {
        location: {
          href: `https://example.invalid/?lang=${lang}`,
          search: `?lang=${lang}`,
          hash: '',
        },
        localStorage: { getItem: () => null, setItem: () => {} },
      };
    } else {
      delete (globalThis as any).window;
    }
    const Probe = () => {
      captured = useI18n();
      return React.createElement('span', null, captured.lang);
    };
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = origWindow;
    }
  }
  assert.ok(captured, 'Expected I18nContext to be captured');
  return captured!;
}

describe('[BFBS-HARDEN-R79] src/i18n/* & src/data/* parsing, boundary, NaN/Infinity & XSS edges', () => {
  describe('1. src/i18n/useI18n.tsx — negative zero across unit/currency/locales, hash fragments & options', () => {
    it('strips negative zero across decimal, percent, unit, and currency formats in EN/FR/NL', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);
        assert.equal(ctx.lang, lang);
        assert.equal(ctx.locale, LANG_LOCALES[lang]);

        const samples: Array<{ value: number; options?: Intl.NumberFormatOptions }> = [
          { value: -0 },
          { value: -0.001, options: { maximumFractionDigits: 0 } },
          { value: -0.001, options: { minimumFractionDigits: 1, maximumFractionDigits: 1 } },
          { value: -0.0001, options: { style: 'percent', maximumFractionDigits: 0 } },
          { value: -0.001, options: { style: 'unit', unit: 'kilometer', maximumFractionDigits: 0 } },
          { value: -0.0001, options: { style: 'currency', currency: 'EUR' } },
        ];

        for (const { value, options } of samples) {
          const out = ctx.formatNumber(value, options);
          assert.ok(!/[-\u2212]/.test(out), `Unexpected minus sign for ${lang} ${JSON.stringify(options)}: ${JSON.stringify(out)}`);
          assert.ok(out.includes('0'), `Expected zero digit for ${lang}: ${JSON.stringify(out)}`);
        }

        // Genuine negative non-zero values MUST keep their minus sign
        const negKm = ctx.formatNumber(-12, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 0 });
        assert.ok(/[-\u2212]/.test(negKm), `Expected minus sign for negative km in ${lang}: ${negKm}`);
        const negEur = ctx.formatNumber(-0.01, { style: 'currency', currency: 'EUR' });
        assert.ok(/[-\u2212]/.test(negEur), `Expected minus sign for negative EUR in ${lang}: ${negEur}`);

        // Non-finite, non-number, array options, and throwing option getters
        assert.equal(ctx.formatNumber(Number.NaN), '—');
        assert.equal(ctx.formatNumber(Number.POSITIVE_INFINITY), '—');
        assert.equal(ctx.formatNumber(Number.NEGATIVE_INFINITY), '—');
        assert.equal(ctx.formatNumber('42' as any), '—');
        assert.equal(ctx.formatNumber(42, [] as any), (42).toLocaleString(ctx.locale));

        const throwingOpts = Object.defineProperty({}, 'maximumFractionDigits', {
          enumerable: true,
          get() {
            throw new Error('options getter boom');
          },
        });
        assert.equal(ctx.formatNumber(7, throwingOpts as Intl.NumberFormatOptions), (7).toLocaleString(ctx.locale));
      }
    });

    it('parses hash query lang cleanly when followed by a secondary #fragment and rejects invalid values', () => {
      const origWindow = (globalThis as any).window;
      try {
        (globalThis as any).window = {
          location: { search: '', hash: '#/map?lang=nl#section-1' },
          localStorage: { getItem: () => 'fr', setItem: () => {} },
        };
        assert.equal(resolveInitialLang(), 'nl');

        (globalThis as any).window = {
          location: { search: '', hash: '#/stats?tab=2&lang=fr-BE#chart' },
          localStorage: { getItem: () => 'en', setItem: () => {} },
        };
        assert.equal(resolveInitialLang(), 'fr');

        (globalThis as any).window = {
          location: { search: '', hash: '#/map?lang=fr<script>#x' },
          localStorage: { getItem: () => 'nl', setItem: () => {} },
        };
        assert.equal(resolveInitialLang(), 'nl');

        (globalThis as any).window = {
          location: { search: '?lang=', hash: '#/map?lang=fr#details' },
          localStorage: { getItem: () => null, setItem: () => {} },
        };
        assert.equal(resolveInitialLang(), 'fr');
      } finally {
        if (origWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = origWindow;
      }
    });

    it('preserves secondary #fragment when setLang strips lang from hash query', () => {
      const origWindow = (globalThis as any).window;
      const replacedUrls: string[] = [];
      try {
        const ctx = captureI18nContext('en');
        (globalThis as any).window = {
          location: {
            href: 'https://example.invalid/dashboard?foo=1#/map?lang=nl&view=corridor#station-list',
            search: '?foo=1',
            hash: '#/map?lang=nl&view=corridor#station-list',
          },
          localStorage: { getItem: () => null, setItem: () => {} },
          history: {
            replaceState: (_s: unknown, _t: string, url: string) => {
              replacedUrls.push(url);
            },
          },
        };

        ctx.setLang('fr');
        assert.equal(replacedUrls.length, 1);
        assert.equal(replacedUrls[0], '/dashboard?foo=1&lang=fr#/map?view=corridor#station-list');

        // Also when lang was the sole hash query parameter
        (globalThis as any).window.location = {
          href: 'https://example.invalid/dashboard#/map?lang=nl#station-list',
          search: '',
          hash: '#/map?lang=nl#station-list',
        };
        ctx.setLang('en');
        assert.equal(replacedUrls[1], '/dashboard?lang=en#/map#station-list');

        // Protocol-relative pathname normalization
        (globalThis as any).window.location = {
          href: 'https://example.invalid//evil.invalid/path?lang=en',
          search: '?lang=en',
          hash: '',
        };
        ctx.setLang('nl');
        assert.equal(replacedUrls[2], '/evil.invalid/path?lang=nl');
      } finally {
        if (origWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = origWindow;
      }
    });

    it('guards getMonthShort against negative, fractional, non-finite, and out-of-range indices', () => {
      const ctx = captureI18nContext('en');
      assert.equal(ctx.getMonthShort(-0), 'Jan');
      assert.equal(ctx.getMonthShort(0), 'Jan');
      assert.equal(ctx.getMonthShort(11), 'Dec');
      assert.equal(ctx.getMonthShort(-1), '');
      assert.equal(ctx.getMonthShort(12), '');
      assert.equal(ctx.getMonthShort(1.5), '');
      assert.equal(ctx.getMonthShort(Number.NaN), '');
      assert.equal(ctx.getMonthShort(Number.POSITIVE_INFINITY), '');
      assert.equal(ctx.getMonthShort('0' as any), '');
    });
  });

  describe('2. src/i18n/translations.ts — interpolation metacharacters, prototype & throwing-input safety', () => {
    it('does not interpret regex replacement tokens or recursively expand placeholders in interpolate()', () => {
      assert.equal(
        interpolate('Msg: {text}', { text: '$& $$ $\' $` $1' }),
        "Msg: $& $$ $' $` $1",
      );
      assert.equal(
        interpolate('{a} {b}', { a: '{b}', b: 'SECOND' }),
        '{b} SECOND',
      );
      assert.equal(
        interpolate('N={n} Z={z} Bad={bad}', { n: BigInt(9001) as any, z: -0, bad: Number.NEGATIVE_INFINITY }),
        'N=9001 Z=0 Bad={bad}',
      );
      assert.equal(
        interpolate('Obj={d} Arr={r} Map={m}', {
          d: new Date(0) as any,
          r: /test/i as any,
          m: new Map() as any,
        }),
        'Obj={d} Arr={r} Map={m}',
      );

      const nullProto = Object.create(null);
      nullProto.label = 'Station-01';
      assert.equal(interpolate('ID={label}', nullProto), 'ID=Station-01');

      const throwingVars = Object.defineProperty({}, 'x', {
        enumerable: true,
        get() {
          throw new Error('var getter boom');
        },
      });
      assert.equal(interpolate('X={x}', throwingVars), 'X={x}');
      assert.equal(interpolate('P={__proto__} C={constructor}', {}), 'P={__proto__} C={constructor}');
      assert.equal(interpolate(null as any, { a: 'b' }), '');
    });

    it('handles hostile non-string keys and prototype names across all localization helpers', () => {
      const throwingKey = {
        toString() {
          throw new Error('toString boom');
        },
      } as any;

      assert.equal(translate('en', throwingKey), '');
      assert.equal(translate('__proto__' as any, 'navMap'), translate(DEFAULT_LANG, 'navMap'));
      assert.equal(translate('constructor' as any, 'navMap'), translate(DEFAULT_LANG, 'navMap'));
      assert.equal(localizeCorridorForLang('fr', throwingKey), '');
      assert.equal(localizeCommuneForLang('nl', throwingKey), '');
      assert.equal(localizeDayShortForLang('fr', throwingKey), '');
      assert.equal(localizeWeatherConditionForLang('nl', throwingKey), '');
      assert.equal(localizeCorridorForLang('en', 'constructor'), 'constructor');
      assert.equal(localizeCommuneForLang('fr', 'toString'), 'toString');
      assert.equal(localizeDayShortForLang('nl', '__proto__'), '__proto__');
      assert.equal(localizeMonthFullForLang('nl', -0), 'Januari');
      assert.equal(localizeMonthFullForLang('fr', Number.NaN), '');
      assert.equal(localizeMonthFullForLang('en', 2.5), '');
      assert.equal(localizeMomentumForLang('fr', throwingKey), translate('fr', 'normalBadge'));
      assert.equal(localizeGearTipForLang(Symbol('bad') as any, 'Pack a waterproof rain shell'), 'Pack a waterproof rain shell');
      assert.equal(localizeGearTipForLang('fr', throwingKey), '');
      assert.ok(Object.keys(CORRIDOR_NAMES.en).length > 0);
      assert.ok(Object.keys(COMMUNE_NAMES.en).length > 0);
    });

    it('keeps WEATHER_CONDITION_LABELS aligned with every condition emitted by weatherEngine.ts', () => {
      const weatherSrc = fs.readFileSync(path.resolve(process.cwd(), 'src', 'services', 'weatherEngine.ts'), 'utf8');
      const conditions = [...new Set([...weatherSrc.matchAll(/condition:\s*"([^"]+)"/g)].map((m) => m[1]))];
      assert.ok(conditions.length >= 10);
      for (const condition of conditions) {
        for (const lang of SUPPORTED_LANGS) {
          assert.ok(
            Object.prototype.hasOwnProperty.call(WEATHER_CONDITION_LABELS[lang], condition),
            `Missing ${lang} label for weather condition "${condition}"`,
          );
          assert.ok(WEATHER_CONDITION_LABELS[lang][condition].trim().length > 0);
        }
      }
    });
  });

  describe('3. src/data/stations.ts — hostile getters, arrays, -0 normalization, antipodal & malformed IDs', () => {
    it('guards getStationById and isValidCounterId against non-strings and throwing objects', () => {
      const hostileId = {
        toString() {
          throw new Error('id toString boom');
        },
        valueOf() {
          throw new Error('id valueOf boom');
        },
      } as any;

      assert.equal(getStationById(hostileId), undefined);
      assert.equal(getStationById(null as any), undefined);
      assert.equal(getStationById(undefined as any), undefined);
      assert.equal(getStationById(Symbol('id') as any), undefined);
      assert.equal(getStationById('__proto__'), undefined);
      assert.equal(getStationById('constructor'), undefined);
      assert.equal(isValidCounterId(hostileId), false);
      assert.equal(isValidCounterId('__proto__'), false);
    });

    it('guards isValidCoordinate and isWithinBrusselsBounds against arrays, throwing getters & exact edges', () => {
      const arrWithProps: any = [];
      arrWithProps.lat = 50.85;
      arrWithProps.lng = 4.35;
      assert.equal(isValidCoordinate(arrWithProps), false);
      assert.equal(isWithinBrusselsBounds(arrWithProps), false);

      const throwingCoord = Object.defineProperty({}, 'lat', {
        enumerable: true,
        get() {
          throw new Error('lat getter boom');
        },
      });
      assert.equal(isValidCoordinate(throwingCoord), false);
      assert.equal(isWithinBrusselsBounds(throwingCoord), false);

      assert.equal(isValidCoordinate({ lat: -0, lng: -0 }), true);
      assert.equal(isValidCoordinate({ lat: -90, lng: -180 }), true);
      assert.equal(isValidCoordinate({ lat: 90, lng: 180 }), true);
      assert.equal(isValidCoordinate({ lat: -90.0001, lng: 0 }), false);
      assert.equal(isValidCoordinate({ lat: 0, lng: -180.0001 }), false);

      // Exact Brussels bounds edges
      assert.equal(isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat, lng: BRUSSELS_BOUNDS.minLng }), true);
      assert.equal(isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng }), true);
      assert.equal(isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat - 0.0001, lng: BRUSSELS_BOUNDS.minLng }), false);
      assert.equal(isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng + 0.0001 }), false);
    });

    it('computes finite Haversine distances for antipodal, polar, dateline, and -0 inputs', () => {
      assert.ok(Object.is(calculateDistanceKm({ lat: -0, lng: -0 }, { lat: 0, lng: 0 }), 0));

      const antipodal = calculateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
      assert.ok(antipodal !== null && Math.abs(antipodal - Math.PI * 6371) < 1e-6);

      const poleToPole = calculateDistanceKm({ lat: -90, lng: 0 }, { lat: 90, lng: 0 });
      assert.ok(poleToPole !== null && Math.abs(poleToPole - Math.PI * 6371) < 1e-6);

      const dateline = calculateDistanceKm({ lat: 50.85, lng: -180 }, { lat: 50.85, lng: 180 });
      assert.ok(dateline !== null && dateline < 1e-9);

      assert.equal(calculateDistanceKm({ lat: Number.NEGATIVE_INFINITY, lng: 0 }, { lat: 0, lng: 0 }), null);
    });

    it('findNearestStations skips malformed non-string IDs (no tie-break crash) and throwing getters', () => {
      const base = STATIONS[0];
      const throwingStation = Object.defineProperty({ id: 'BAD_GETTER' }, 'coordinates', {
        enumerable: true,
        get() {
          throw new Error('coords getter boom');
        },
      });
      const stations: any[] = [
        { ...base, id: undefined, coordinates: { lat: 50.85, lng: 4.35 } },
        { ...base, id: 123, coordinates: { lat: 50.85, lng: 4.35 } },
        throwingStation,
        { ...base, id: 'TIE_B', coordinates: { lat: 50.85, lng: 4.35 } },
        { ...base, id: 'TIE_A', coordinates: { lat: 50.85, lng: 4.35 } },
      ];

      const res = findNearestStations({ lat: 50.85, lng: 4.35 }, stations, 5);
      assert.deepEqual(res.map((r) => r.station.id), ['TIE_A', 'TIE_B']);
      assert.ok(Object.is(res[0].distanceKm, 0));
      assert.ok(Object.is(res[1].distanceKm, 0));

      assert.deepEqual(findNearestStations({ lat: 50.85, lng: 4.35 }, stations, Number.POSITIVE_INFINITY), []);
      assert.equal(findNearestStations({ lat: 50.85, lng: 4.35 }, stations, 1.9).length, 1);
    });

    it('getStationBounds normalizes -0 coordinates to +0 and skips throwing getters', () => {
      const throwingStation = Object.defineProperty({ id: 'BAD' }, 'coordinates', {
        enumerable: true,
        get() {
          throw new Error('coords getter boom');
        },
      });
      const bounds = getStationBounds([
        throwingStation as any,
        { ...STATIONS[0], coordinates: { lat: -0, lng: -0 } },
      ]);
      assert.ok(bounds !== null);
      assert.ok(Object.is(bounds!.minLat, 0));
      assert.ok(Object.is(bounds!.maxLat, 0));
      assert.ok(Object.is(bounds!.minLng, 0));
      assert.ok(Object.is(bounds!.maxLng, 0));
    });
  });

  describe('4. src/data/counterPhotos.ts — parity, path safety & coordinate bounds', () => {
    it('matches STATIONS 1:1 with safe local WebP paths and in-bounds coordinates', () => {
      const photoIds = Object.keys(COUNTER_PHOTOS).sort();
      const stationIds = STATIONS.map((s) => s.id).sort();
      assert.deepEqual(photoIds, stationIds);

      for (const station of STATIONS) {
        const info = COUNTER_PHOTOS[station.id];
        assert.equal(info.photo, station.photo);
        assert.equal(info.caption, station.caption);
        assert.equal(info.speedAvg, station.speedAvgLabel);
        assert.equal(info.peakHour, station.peakHourLabel);
        assert.equal(info.peakDay, station.peakDayLabel);
        assert.equal(info.district, station.district);
        assert.equal(info.lat, station.coordinates.lat);
        assert.equal(info.lng, station.coordinates.lng);
        assert.ok(isWithinBrusselsBounds({ lat: info.lat, lng: info.lng }));

        assert.match(info.photo, /^\/images\/counters\/[A-Za-z0-9_-]+\.webp$/);
        assert.ok(!info.photo.includes('..'));
        assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public', info.photo.slice(1))));
      }
    });
  });

  describe('5. src/data/swaggerDocs.ts — OpenAPI hygiene & CSP/XSS safety', () => {
    it('defines unique server URLs, valid status codes, and safe non-inline Swagger assets', () => {
      const serverUrls = openApiSpec.servers.map((s) => s.url);
      assert.equal(new Set(serverUrls).size, serverUrls.length);

      for (const [route, ops] of Object.entries(openApiSpec.paths)) {
        assert.ok(route.startsWith('/'), `Path must start with '/': ${route}`);
        for (const [method, op] of Object.entries(ops as Record<string, any>)) {
          assert.ok(['get', 'post', 'put', 'patch', 'delete'].includes(method), `Unexpected method ${method} on ${route}`);
          assert.ok(typeof op.summary === 'string' && op.summary.trim().length > 0, `Missing summary on ${method.toUpperCase()} ${route}`);
          const statusCodes = Object.keys(op.responses ?? {});
          assert.ok(statusCodes.length > 0, `Missing responses on ${method.toUpperCase()} ${route}`);
          for (const code of statusCodes) {
            assert.match(code, /^[1-5]\d\d$/, `Invalid HTTP status code "${code}" on ${method.toUpperCase()} ${route}`);
          }
        }
      }

      const html = renderSwaggerHtml();
      const inlineScripts = html.match(/<script(?![^>]*\bsrc=)[^>]*>/gi);
      assert.equal(inlineScripts, null, 'Swagger HTML must not contain inline scripts');
      assert.ok(!/javascript\s*:/i.test(html + renderSwaggerCss() + renderSwaggerInitJs()));
      assert.ok(!/queryConfigEnabled\s*:\s*true/i.test(renderSwaggerInitJs()));
    });
  });
});
