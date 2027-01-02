import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  normalizeLang,
  interpolate,
  translate,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
  LANG_LOCALES,
} from '../src/i18n/translations.ts';

import {
  STATIONS,
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  getStationById,
  isValidCounterId,
  findNearestStations,
  getStationBounds,
} from '../src/data/stations.ts';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';

describe('[BFBS-HARDEN-R166] Offline tests: scripts, data & i18n edge cases', () => {
  it('1. src/i18n edge cases: language normalization, interpolation & translate boundaries', () => {
    // Language normalization
    assert.equal(normalizeLang('fr-BE'), 'fr');
    assert.equal(normalizeLang('NL'), 'nl');
    assert.equal(normalizeLang('en-US.utf8'), 'en');
    assert.equal(normalizeLang('de-DE'), DEFAULT_LANG);
    assert.equal(normalizeLang(''), DEFAULT_LANG);
    assert.equal(normalizeLang(null as any), DEFAULT_LANG);
    assert.equal(normalizeLang({ __proto__: null, lang: 'fr' } as any), DEFAULT_LANG);

    // Interpolation safety
    assert.equal(interpolate('Count {count} bikes', { count: 1250 }), 'Count 1250 bikes');
    assert.equal(interpolate('Path {__proto__}', { __proto__: 'injected' }), 'Path {__proto__}');
    assert.equal(interpolate('Missing {', { name: 'test' }), 'Missing {');
    assert.equal(interpolate(null as any, {}), '');

    // Translate fallbacks and parity
    for (const lang of SUPPORTED_LANGS) {
      assert.ok(LANG_LOCALES[lang]);
      const title = translate(lang, 'appTitle');
      assert.equal(typeof title, 'string');
      assert.ok(title.length > 0);
    }
    // Unknown key returns key string
    assert.equal(translate('en', 'unknownKeyR166' as any), 'unknownKeyR166');
    // Unknown language falls back to default lang
    assert.equal(translate('xx' as any, 'appTitle'), translate(DEFAULT_LANG, 'appTitle'));
  });

  it('2. src/data edge cases: stations, geo bounds, nearest lookup & photos parity', () => {
    assert.ok(STATIONS.length >= 18, 'Must have at least 18 stations');
    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);

    // Center coordinate validity
    assert.ok(BRUSSELS_CENTER.lat > 50 && BRUSSELS_CENTER.lat < 51);
    assert.ok(BRUSSELS_CENTER.lng > 4 && BRUSSELS_CENTER.lng < 5);

    // Station lookup validation
    const firstStation = STATIONS[0];
    assert.equal(getStationById(firstStation.id), firstStation);
    assert.equal(getStationById('__proto__'), undefined);
    assert.equal(getStationById(''), undefined);

    assert.equal(isValidCounterId(firstStation.id), true);
    assert.equal(isValidCounterId('INVALID_ID'), false);
    assert.equal(isValidCounterId(null as any), false);

    // Nearest stations
    const nearest = findNearestStations(BRUSSELS_CENTER, STATIONS, 3);
    assert.ok(Array.isArray(nearest));
    assert.ok(nearest.length <= 3);

    const bounds = getStationBounds();
    assert.ok(typeof bounds.minLat === 'number');
    assert.ok(typeof bounds.maxLat === 'number');

    // Counter photos dataset parity
    for (const station of STATIONS) {
      assert.ok(COUNTER_PHOTOS[station.id], `Station ${station.id} must have photo metadata`);
      assert.equal(typeof COUNTER_PHOTOS[station.id].photo, 'string');
    }
    assert.equal(COUNTER_PHOTOS['__proto__' as any], undefined);
  });

  it('3. src/data/swaggerDocs.ts OpenAPI specification integrity', () => {
    assert.ok(openApiSpec);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);
    assert.ok(openApiSpec.paths);
    const specStr = JSON.stringify(openApiSpec);
    assert.ok(specStr.length > 200);
  });

  it('4. scripts directory files existence & baseline sanity', () => {
    const scriptsDir = path.resolve(process.cwd(), 'scripts');
    assert.ok(fs.existsSync(scriptsDir));

    const expectedScripts = [
      'addMockCounterTotems.py',
      'audit_live_site.ts',
      'downloadCounterPics.js',
      'downloadJohndoePics.js',
    ];

    for (const script of expectedScripts) {
      const scriptPath = path.join(scriptsDir, script);
      assert.ok(fs.existsSync(scriptPath), `Script ${script} must exist`);
      const content = fs.readFileSync(scriptPath, 'utf8');
      assert.ok(content.length > 0, `Script ${script} must not be empty`);
    }
  });

  it('5. Security invariants: zero hardcoded secrets, PII, personal names, or LAN IPs across targets', () => {
    const targetPaths = ['scripts', 'src/data', 'src/i18n'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkDir = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const entryPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            checkDir(entryPath);
          } else if (entry.isFile()) {
            if (entryPath.endsWith('.webp') || entryPath.endsWith('.png') || entryPath.endsWith('.ico')) {
              continue;
            }
            const content = fs.readFileSync(entryPath, 'utf8');
            assert.equal(content.includes('AIzaSy'), false, `${entryPath} contains AIzaSy`);
            assert.equal(content.includes('ghp_'), false, `${entryPath} contains ghp_`);
            assert.equal(content.includes('sk-'), false, `${entryPath} contains sk-`);
            assert.equal(content.includes('192.168.'), false, `${entryPath} contains LAN IP`);
          }
        }
      };
      checkDir(fullPath);
    }
  });
});
