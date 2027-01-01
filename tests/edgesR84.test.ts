import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DEFAULT_LANG,
  LANG_STORAGE_KEY,
  SUPPORTED_LANGS,
  localizeGearTipForLang,
  normalizeLang,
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
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { renderSwaggerCss, renderSwaggerHtml, renderSwaggerInitJs } from '../src/data/swaggerDocs';

function captureI18nContext(lang: string): ReturnType<typeof useI18n> {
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

describe('[BFBS-HARDEN-R84] src/i18n/* & src/data/* formatting/geo/bounds/XSS edges', () => {
  describe('1. src/i18n/useI18n.tsx — accounting negative zero & strict BCP-47 URL/storage parsing', () => {
    it('strips accounting-sign negative zero and compact negative zero across EN/FR/NL while keeping negative non-zero', () => {
      for (const lang of SUPPORTED_LANGS) {
        const ctx = captureI18nContext(lang);

        const acctZero = ctx.formatNumber(-0.0001, {
          style: 'currency',
          currency: 'EUR',
          currencySign: 'accounting',
        });
        assert.ok(
          !/[()]|[-\u2212]/.test(acctZero),
          `Expected accounting negative zero to be unwrapped for ${lang}: ${JSON.stringify(acctZero)}`,
        );
        assert.ok(acctZero.includes('0'), `Expected zero digit for ${lang}: ${JSON.stringify(acctZero)}`);

        const compactZero = ctx.formatNumber(-0.0001, {
          notation: 'compact',
          maximumFractionDigits: 0,
        });
        assert.ok(
          !/[-\u2212]/.test(compactZero),
          `Expected compact negative zero to be stripped for ${lang}: ${JSON.stringify(compactZero)}`,
        );
        assert.ok(compactZero.includes('0'));

        const acctNeg = ctx.formatNumber(-0.01, {
          style: 'currency',
          currency: 'EUR',
          currencySign: 'accounting',
        });
        assert.ok(
          acctNeg.includes('(') && acctNeg.includes(')') && acctNeg.includes('1'),
          `Expected genuine negative accounting value to keep parentheses for ${lang}: ${JSON.stringify(acctNeg)}`,
        );
      }
    });

    it('rejects malformed or XSS-like hyphenated language tags in search, hash, and storage', () => {
      const origWindow = (globalThis as any).window;
      const origNavigator = (globalThis as any).navigator;
      try {
        const badTags = [
          'fr-',
          'nl-',
          'en-',
          'fr-<script>alert(1)</script>',
          'nl-../etc/passwd',
          'en-bad value',
          'fr-sub\r\nheader',
          'fr-123456789',
          'nl-a',
        ];

        for (const bad of badTags) {
          // Search param rejected -> falls back to storage ('nl')
          (globalThis as any).window = {
            location: { search: `?lang=${encodeURIComponent(bad)}`, hash: '' },
            localStorage: {
              getItem: (k: string) => (k === LANG_STORAGE_KEY ? 'nl' : null),
              setItem: () => {},
            },
          };
          assert.equal(resolveInitialLang(), 'nl', `Search param should reject ${JSON.stringify(bad)}`);

          // Hash query param rejected -> falls back to storage ('fr')
          (globalThis as any).window = {
            location: { search: '', hash: `#/map?lang=${encodeURIComponent(bad)}#section` },
            localStorage: {
              getItem: (k: string) => (k === LANG_STORAGE_KEY ? 'fr' : null),
              setItem: () => {},
            },
          };
          assert.equal(resolveInitialLang(), 'fr', `Hash param should reject ${JSON.stringify(bad)}`);

          // Stored value rejected -> falls back to navigator ('en')
          (globalThis as any).window = {
            location: { search: '', hash: '' },
            localStorage: {
              getItem: (k: string) => (k === LANG_STORAGE_KEY ? bad : null),
              setItem: () => {},
            },
          };
          Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { language: 'de-DE' },
          });
          assert.equal(resolveInitialLang(), DEFAULT_LANG, `Storage should reject ${JSON.stringify(bad)}`);
        }

        // Valid BCP-47 tags are still accepted
        for (const [tag, expected] of [
          ['fr-BE', 'fr'],
          ['nl-NL', 'nl'],
          ['en-GB', 'en'],
          ['fr-Latn-BE', 'fr'],
          ['en-150', 'en'],
        ] as const) {
          (globalThis as any).window = {
            location: { search: `?lang=${tag}`, hash: '' },
            localStorage: { getItem: () => null, setItem: () => {} },
          };
          assert.equal(resolveInitialLang(), expected, `Expected valid BCP-47 tag ${tag}`);
        }
      } finally {
        if (origWindow === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = origWindow;
        if (origNavigator === undefined) delete (globalThis as any).navigator;
        else {
          Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: origNavigator,
          });
        }
      }
    });
  });

  describe('2. src/i18n/translations.ts — BCP-47 normalization & gear tip edge cases', () => {
    it('normalizeLang rejects malformed hyphenated suffixes and accepts valid BCP-47 tags', () => {
      assert.equal(normalizeLang('fr-'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-<script>'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-../x'), DEFAULT_LANG);
      assert.equal(normalizeLang('en-bad\nvalue'), DEFAULT_LANG);
      assert.equal(normalizeLang('fr-toolongsubtag'), DEFAULT_LANG);
      assert.equal(normalizeLang('nl-x'), DEFAULT_LANG);

      assert.equal(normalizeLang('FR-be'), 'fr');
      assert.equal(normalizeLang('  nl-NL  '), 'nl');
      assert.equal(normalizeLang('en-150'), 'en');
      assert.equal(normalizeLang('fr-Latn-BE'), 'fr');
    });

    it('localizeGearTipForLang handles whitespace-only input consistently across EN/FR/NL', () => {
      for (const lang of SUPPORTED_LANGS) {
        assert.equal(localizeGearTipForLang(lang, '   \t\n  '), '');
      }

      // Leading/trailing whitespace is still trimmed before prefix matching
      const paddedTip = '  Optimal Brussels cycling kit — dummy suffix  ';
      assert.ok(localizeGearTipForLang('fr', paddedTip).startsWith('Équipement vélo optimal'));
      assert.ok(localizeGearTipForLang('nl', paddedTip).startsWith('Ideale Brusselse fietsuitrusting'));
      assert.equal(localizeGearTipForLang('en', paddedTip), paddedTip);
    });
  });

  describe('3. src/data/stations.ts — single-read TOCTOU getter safety', () => {
    it('isWithinBrusselsBounds reads lat/lng getters only once (immune to second-read throws)', () => {
      let latReads = 0;
      let lngReads = 0;
      const flakyCoord = {
        get lat() {
          latReads += 1;
          if (latReads > 1) throw new Error('second lat read boom');
          return BRUSSELS_CENTER.lat;
        },
        get lng() {
          lngReads += 1;
          if (lngReads > 1) throw new Error('second lng read boom');
          return BRUSSELS_CENTER.lng;
        },
      };

      assert.equal(isWithinBrusselsBounds(flakyCoord), true);
      assert.equal(latReads, 1);
      assert.equal(lngReads, 1);

      let mutatingReads = 0;
      const mutatingCoord = {
        get lat() {
          mutatingReads += 1;
          return mutatingReads === 1 ? BRUSSELS_CENTER.lat : 999;
        },
        lng: BRUSSELS_CENTER.lng,
      };
      assert.equal(isWithinBrusselsBounds(mutatingCoord), true);
      assert.equal(mutatingReads, 1);
    });

    it('calculateDistanceKm reads from/to coordinate getters once and rejects invalid mutations safely', () => {
      let fromLatReads = 0;
      let toLngReads = 0;
      const flakyFrom = {
        get lat() {
          fromLatReads += 1;
          if (fromLatReads > 1) throw new Error('from.lat re-read boom');
          return 50.8467;
        },
        lng: 4.3525,
      };
      const flakyTo = {
        lat: 50.8467,
        get lng() {
          toLngReads += 1;
          if (toLngReads > 1) throw new Error('to.lng re-read boom');
          return 4.3685;
        },
      };

      const d = calculateDistanceKm(flakyFrom, flakyTo);
      assert.ok(d !== null && Number.isFinite(d) && d > 1.0 && d < 1.3);
      assert.equal(fromLatReads, 1);
      assert.equal(toLngReads, 1);
      assert.equal(isValidCoordinate({ lat: 50.85, lng: 4.35 }), true);
    });

    it('findNearestStations snapshots station.id and station.coordinates once during sorting and handles -0 limit', () => {
      let idReadsA = 0;
      let idReadsB = 0;
      let coordReadsA = 0;

      const base = STATIONS[0];
      const stationA = Object.defineProperties({ ...base }, {
        id: {
          enumerable: true,
          get() {
            idReadsA += 1;
            if (idReadsA > 1) throw new Error('id A re-read boom');
            return 'DUMMY_A';
          },
        },
        coordinates: {
          enumerable: true,
          get() {
            coordReadsA += 1;
            if (coordReadsA > 1) throw new Error('coords A re-read boom');
            return { lat: 50.85, lng: 4.35 };
          },
        },
      });
      const stationB = Object.defineProperties({ ...base }, {
        id: {
          enumerable: true,
          get() {
            idReadsB += 1;
            if (idReadsB > 1) throw new Error('id B re-read boom');
            return 'DUMMY_B';
          },
        },
        coordinates: {
          enumerable: true,
          value: { lat: 50.85, lng: 4.35 },
        },
      });

      const res = findNearestStations({ lat: 50.85, lng: 4.35 }, [stationB, stationA], 5);
      assert.equal(res.length, 2);
      assert.strictEqual(res[0].station, stationA);
      assert.strictEqual(res[1].station, stationB);
      assert.equal(idReadsA, 1);
      assert.equal(idReadsB, 1);
      assert.equal(coordReadsA, 1);

      assert.deepEqual(findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, -0), []);
      assert.deepEqual(findNearestStations({ lat: 50.85, lng: 4.35 }, STATIONS, Number.NaN), []);
    });

    it('getStationBounds reads coordinate getters once per station', () => {
      let reads = 0;
      const flakyStation = Object.defineProperty({ ...STATIONS[0] }, 'coordinates', {
        enumerable: true,
        get() {
          reads += 1;
          if (reads > 1) throw new Error('bounds coords re-read boom');
          return { lat: 50.84, lng: 4.36 };
        },
      });
      const bounds = getStationBounds([flakyStation]);
      assert.deepEqual(bounds, { minLat: 50.84, maxLat: 50.84, minLng: 4.36, maxLng: 4.36 });
      assert.equal(reads, 1);
    });
  });

  describe('4. Static CSS/HTML/photo/boundary hygiene for src/data/* & src/i18n/*', () => {
    it('keeps renderSwaggerCss free of url(), @import, expression(), and javascript:', () => {
      const css = renderSwaggerCss();
      assert.ok(!/url\s*\(/i.test(css));
      assert.ok(!/@import\b/i.test(css));
      assert.ok(!/expression\s*\(/i.test(css));
      assert.ok(!/javascript\s*:/i.test(css));
      assert.ok(!/\bon\w+\s*=/i.test(renderSwaggerHtml()));
      assert.ok(!/eval\s*\(|new\s+Function\b/i.test(renderSwaggerInitJs()));
    });

    it('keeps COUNTER_PHOTOS free of HTML/script payloads and non-finite coords', () => {
      for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
        assert.ok(Number.isFinite(info.lat) && Number.isFinite(info.lng), `Non-finite coord for ${id}`);
        for (const field of [info.caption, info.district, info.speedAvg, info.peakHour, info.peakDay, info.photo]) {
          assert.ok(field.trim().length > 0, `Empty field for ${id}`);
          assert.ok(!/<[a-z/!]|javascript:/i.test(field), `Unsafe pattern in ${id}: ${field}`);
        }
      }
    });

    it('ensures src/i18n/* and src/data/* never import server.ts', () => {
      const root = process.cwd();
      for (const rel of [
        'src/i18n/translations.ts',
        'src/i18n/useI18n.tsx',
        'src/data/counterPhotos.ts',
        'src/data/stations.ts',
        'src/data/swaggerDocs.ts',
      ]) {
        const src = fs.readFileSync(path.resolve(root, rel), 'utf8');
        assert.ok(!/from\s+['"][^'"]*server(?:\.ts)?['"]/.test(src), `Unexpected server.ts import in ${rel}`);
      }
    });
  });
});
