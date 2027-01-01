import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  CORRIDORS,
  CORRIDOR_MAP,
  SHORT_STATION_LABELS,
  STATIONS,
  STATION_DAILY_BASELINES,
  STATION_MAP,
  VALID_COUNTERS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  getStationById,
  getStationsByCorridor,
  isValidCoordinate,
  isValidCounterId,
  isWithinBrusselsBounds,
} from '../src/data/stations.ts';
import {
  openApiSpec,
  renderSwaggerCss,
  renderSwaggerHtml,
  renderSwaggerInitJs,
} from '../src/data/swaggerDocs.ts';
import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  LANG_LABELS,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  MONTH_FULL_LABELS,
  MONTH_LABELS,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  normalizeLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations.ts';

const PROTOTYPE_KEYS = ['__proto__', 'toString', 'constructor', 'hasOwnProperty', 'valueOf'] as const;

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function collectUrls(value: unknown, loc: string, out: Array<{ loc: string; url: string }>): void {
  if (typeof value === 'string') {
    const matches = value.match(/https?:\/\/[^\s"'<>),;]+|wss?:\/\/[^\s"'<>),;]+/g);
    if (matches) {
      for (const url of matches) {
        out.push({ loc, url });
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => collectUrls(item, `${loc}[${idx}]`, out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      collectUrls(v, loc ? `${loc}.${k}` : k, out);
    }
  }
}

function assertDictParity(
  name: string,
  table: Record<SupportedLang, Record<string, string>>,
  checkPlaceholders = true,
): void {
  const enKeys = Object.keys(table.en).sort();
  assert.ok(enKeys.length > 0, `${name}.en must not be empty`);

  for (const lang of SUPPORTED_LANGS) {
    const dict = table[lang];
    assert.ok(dict && typeof dict === 'object', `${name}.${lang} must be an object`);
    const keys = Object.keys(dict).sort();
    assert.deepEqual(keys, enKeys, `${name}.${lang} keys must match ${name}.en exactly`);

    for (const key of keys) {
      const value = dict[key];
      assert.equal(typeof value, 'string', `${name}.${lang}.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${name}.${lang}.${key} must not be empty or whitespace`);
      assert.equal(value, value.trim(), `${name}.${lang}.${key} must not have leading/trailing whitespace`);

      if (checkPlaceholders) {
        assert.equal(
          /\{\{|\}\}/.test(value),
          false,
          `${name}.${lang}.${key} must not contain double braces: ${value}`,
        );
        const opens = (value.match(/\{/g) || []).length;
        const closes = (value.match(/\}/g) || []).length;
        assert.equal(opens, closes, `${name}.${lang}.${key} has unmatched braces: ${value}`);
        assert.equal(
          /\{[^}]*[^a-zA-Z0-9_}][^}]*\}/.test(value),
          false,
          `${name}.${lang}.${key} has non-word placeholder syntax: ${value}`,
        );
        if (lang !== 'en') {
          assert.deepEqual(
            extractPlaceholders(value),
            extractPlaceholders(table.en[key]),
            `${name}.${lang}.${key} placeholder tokens must match EN`,
          );
        }
      }
    }
  }
}

describe('Round 51: stations.ts data integrity & coordinate edge cases', () => {
  it('enforces unique IDs, coordinates, corridor IDs, and corridor colors', () => {
    assert.equal(CORRIDORS.length, 6);
    assert.equal(STATIONS.length, 18);

    const corridorIds = CORRIDORS.map((c) => c.id);
    assert.equal(new Set(corridorIds).size, CORRIDORS.length, 'Corridor IDs must be unique');

    const corridorColors = CORRIDORS.map((c) => c.color.toLowerCase());
    assert.equal(new Set(corridorColors).size, CORRIDORS.length, 'Corridor colors must be unique');
    for (const corridor of CORRIDORS) {
      assert.match(corridor.color, /^#[0-9a-fA-F]{6}$/, `Invalid hex color for ${corridor.id}`);
      assert.ok(corridor.name.trim().length > 0);
      assert.ok(corridor.description.trim().length > 0);
      assert.equal(CORRIDOR_MAP[corridor.id], corridor);
      assert.ok(getStationsByCorridor(corridor.id).length > 0, `Corridor ${corridor.id} must have stations`);
    }

    const totalPartitioned = CORRIDORS.reduce((sum, c) => sum + getStationsByCorridor(c.id).length, 0);
    assert.equal(totalPartitioned, STATIONS.length);

    const stationIds = STATIONS.map((s) => s.id);
    assert.equal(new Set(stationIds).size, STATIONS.length, 'Station IDs must be unique');
    assert.equal(VALID_COUNTERS.size, STATIONS.length);
    assert.equal(Object.keys(STATION_MAP).length, STATIONS.length);
    assert.equal(Object.keys(SHORT_STATION_LABELS).length, STATIONS.length);
    assert.equal(Object.keys(STATION_DAILY_BASELINES).length, STATIONS.length);

    const coordKeys = STATIONS.map((s) => `${s.coordinates.lat},${s.coordinates.lng}`);
    assert.equal(new Set(coordKeys).size, STATIONS.length, 'Station coordinates must be unique');
  });

  it('validates station bounds, labels, numeric ranges, lookup maps, and photo assets on disk', () => {
    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
    assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);

    const stationBounds = getStationBounds(STATIONS);
    assert.ok(stationBounds !== null);
    assert.ok(stationBounds.minLat >= BRUSSELS_BOUNDS.minLat && stationBounds.maxLat <= BRUSSELS_BOUNDS.maxLat);
    assert.ok(stationBounds.minLng >= BRUSSELS_BOUNDS.minLng && stationBounds.maxLng <= BRUSSELS_BOUNDS.maxLng);
    assert.ok(
      BRUSSELS_CENTER.lat >= stationBounds.minLat &&
        BRUSSELS_CENTER.lat <= stationBounds.maxLat &&
        BRUSSELS_CENTER.lng >= stationBounds.minLng &&
        BRUSSELS_CENTER.lng <= stationBounds.maxLng,
    );

    for (const station of STATIONS) {
      assert.ok(Object.prototype.hasOwnProperty.call(CORRIDOR_MAP, station.corridor));
      assert.equal(isValidCoordinate(station.coordinates), true, `Invalid coords for ${station.id}`);
      assert.equal(isWithinBrusselsBounds(station.coordinates), true, `Out of Brussels bounds: ${station.id}`);

      assert.ok(Number.isFinite(station.avgSpeedKmh) && station.avgSpeedKmh > 0 && station.avgSpeedKmh <= 60);
      assert.ok(Number.isInteger(station.peakHourBikes) && station.peakHourBikes > 0);
      assert.ok(Number.isInteger(station.peakDayBikes) && station.peakDayBikes > 0);
      assert.ok(station.peakHourBikes < station.peakDayBikes, `${station.id}: peakHourBikes must be < peakDayBikes`);

      assert.match(station.postalCode, /^\d{4}$/, `${station.id}: invalid postal code`);
      assert.ok(station.shortLabel.startsWith(`${station.id} — `), `${station.id}: shortLabel prefix mismatch`);
      assert.ok(station.shortLabel.endsWith(station.postalCode), `${station.id}: shortLabel postal mismatch`);
      assert.equal(station.speedAvgLabel, `${station.avgSpeedKmh} km/h`);
      assert.equal(station.peakHourLabel, `${station.peakHourBikes} bikes/h (${station.peakHourTime})`);
      assert.equal(station.peakDayLabel, `${station.peakDayBikes.toLocaleString('en-US')} bikes`);

      assert.equal(station.photo, `/images/counters/${station.id}.webp`);
      const photoDiskPath = path.join(process.cwd(), 'public', station.photo.replace(/^\//, ''));
      assert.equal(fs.existsSync(photoDiskPath), true, `Missing photo asset for ${station.id}: ${photoDiskPath}`);

      assert.equal(STATION_MAP[station.id], station);
      assert.equal(SHORT_STATION_LABELS[station.id], station.shortLabel);
      assert.equal(STATION_DAILY_BASELINES[station.id], station.peakDayBikes);
      assert.equal(getStationById(station.id), station);
      assert.equal(isValidCounterId(station.id), true);
    }
  });

  it('guards station lookup and geospatial helpers against prototype keys and degenerate inputs', () => {
    for (const key of PROTOTYPE_KEYS) {
      assert.equal(getStationById(key), undefined);
      assert.equal(isValidCounterId(key), false);
    }

    assert.equal(getStationById(null as unknown as string), undefined);
    assert.equal(isValidCounterId(null as unknown as string), false);
    assert.equal(isValidCounterId(undefined as unknown as string), false);

    // Coordinate edges
    assert.equal(isValidCoordinate({ lat: -0, lng: -0 }), true);
    assert.equal(isValidCoordinate({ lat: 90, lng: 180 }), true);
    assert.equal(isValidCoordinate({ lat: -90, lng: -180 }), true);
    assert.equal(isValidCoordinate({ lat: 90.0001, lng: 0 }), false);
    assert.equal(isValidCoordinate({ lat: 0, lng: -180.0001 }), false);
    assert.equal(isValidCoordinate({ lat: -Infinity, lng: 4.35 }), false);
    assert.equal(isValidCoordinate({ lat: new Number(50.85), lng: 4.35 }), false);
    assert.equal(isValidCoordinate([50.85, 4.35]), false);

    // Exact boundary inclusivity
    assert.equal(
      isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat, lng: BRUSSELS_BOUNDS.minLng }),
      true,
    );
    assert.equal(
      isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng }),
      true,
    );
    assert.equal(
      isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat + 0.0001, lng: BRUSSELS_BOUNDS.minLng }),
      false,
    );

    // Haversine extremes & negative zero
    assert.equal(calculateDistanceKm({ lat: -0, lng: 0 }, { lat: 0, lng: 0 }), 0);
    const antipodal = calculateDistanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
    const poleToPole = calculateDistanceKm({ lat: -90, lng: 0 }, { lat: 90, lng: 0 });
    assert.ok(antipodal !== null && Math.abs(antipodal - 20015.087) < 0.01);
    assert.ok(poleToPole !== null && Math.abs(poleToPole - 20015.087) < 0.01);
    assert.equal(calculateDistanceKm(BRUSSELS_CENTER, { lat: 50.85, lng: Infinity }), null);

    // findNearestStations limits & malformed entries
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, NaN), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, Infinity), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, 0.9), []);
    assert.equal(findNearestStations(BRUSSELS_CENTER, STATIONS, 100).length, STATIONS.length);
    const mixedStations = [
      { ...STATIONS[0], coordinates: { lat: NaN, lng: 4.35 } },
      STATIONS[1],
      STATIONS[2],
    ];
    assert.equal(findNearestStations(BRUSSELS_CENTER, mixedStations, 5).length, 2);

    // getStationBounds non-array & all-invalid handling
    assert.equal(getStationBounds(null as unknown as typeof STATIONS), null);
    assert.equal(getStationBounds([{ ...STATIONS[0], coordinates: { lat: 999, lng: 4.35 } }]), null);
  });
});

describe('Round 51: swaggerDocs.ts OpenAPI integrity, URL validation & renderer hygiene', () => {
  it('round-trips cleanly as JSON and contains only valid https/wss URLs', () => {
    assert.equal(openApiSpec.openapi, '3.0.0');
    const roundTripped = JSON.parse(JSON.stringify(openApiSpec));
    assert.deepEqual(roundTripped, openApiSpec);

    const urls: Array<{ loc: string; url: string }> = [];
    collectUrls(openApiSpec, 'openApiSpec', urls);
    assert.ok(urls.length >= 4, 'Expected OpenAPI spec to contain documented external URLs');
    for (const { loc, url } of urls) {
      const parsed = new URL(url);
      assert.ok(
        parsed.protocol === 'https:' || parsed.protocol === 'wss:',
        `Unexpected protocol at ${loc}: ${url}`,
      );
      assert.ok(parsed.hostname.includes('.'), `Malformed hostname at ${loc}: ${url}`);
    }
  });

  it('validates all paths, methods, parameters, status codes, and schema enum/range examples', () => {
    const validMethods = new Set(['get', 'post', 'put', 'delete', 'patch', 'options', 'head', 'trace']);

    const checkSchema = (schema: any, loc: string): void => {
      if (!schema || typeof schema !== 'object') return;
      if (Array.isArray(schema.enum)) {
        if (schema.example !== undefined) {
          assert.equal(
            schema.enum.includes(schema.example),
            true,
            `${loc}: example ${String(schema.example)} not in enum ${JSON.stringify(schema.enum)}`,
          );
        }
        if (schema.default !== undefined) {
          assert.equal(
            schema.enum.includes(schema.default),
            true,
            `${loc}: default ${String(schema.default)} not in enum ${JSON.stringify(schema.enum)}`,
          );
        }
      }
      if (typeof schema.minimum === 'number' && typeof schema.example === 'number') {
        assert.ok(schema.example >= schema.minimum, `${loc}: example < minimum`);
      }
      if (typeof schema.maximum === 'number' && typeof schema.example === 'number') {
        assert.ok(schema.example <= schema.maximum, `${loc}: example > maximum`);
      }
      if (schema.properties && typeof schema.properties === 'object') {
        for (const [pk, pv] of Object.entries(schema.properties)) {
          checkSchema(pv, `${loc}.${pk}`);
        }
      }
      if (schema.items) checkSchema(schema.items, `${loc}[]`);
      if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        checkSchema(schema.additionalProperties, `${loc}.*`);
      }
    };

    const entries = Object.entries(openApiSpec.paths);
    assert.ok(entries.length >= 16);

    for (const [routePath, methods] of entries) {
      assert.ok(routePath.startsWith('/'), `Path must start with '/': ${routePath}`);
      for (const [method, operation] of Object.entries(methods as Record<string, any>)) {
        assert.equal(validMethods.has(method), true, `Invalid HTTP method ${method} on ${routePath}`);
        assert.ok(typeof operation.summary === 'string' && operation.summary.trim().length > 0);
        assert.ok(typeof operation.description === 'string' && operation.description.trim().length > 0);

        if (Array.isArray(operation.parameters)) {
          const seenParams = new Set<string>();
          for (const param of operation.parameters) {
            const pk = `${param.in}:${param.name}`;
            assert.equal(seenParams.has(pk), false, `Duplicate parameter ${pk} on ${method} ${routePath}`);
            seenParams.add(pk);
            checkSchema(param.schema, `${method} ${routePath} param:${param.name}`);
          }
        }

        if (operation.requestBody?.content) {
          for (const [ct, contentObj] of Object.entries(operation.requestBody.content as Record<string, any>)) {
            checkSchema(contentObj.schema, `${method} ${routePath} req:${ct}`);
          }
        }

        assert.ok(operation.responses && typeof operation.responses === 'object');
        const statusCodes = Object.keys(operation.responses);
        assert.ok(statusCodes.length >= 1, `Missing responses on ${method} ${routePath}`);
        for (const code of statusCodes) {
          assert.match(code, /^[1-5]\d{2}$/, `Invalid status code ${code} on ${method} ${routePath}`);
          const resp = operation.responses[code];
          if (resp?.content) {
            for (const [ct, contentObj] of Object.entries(resp.content as Record<string, any>)) {
              checkSchema(contentObj.schema, `${method} ${routePath} res:${code}:${ct}`);
            }
          }
        }
      }
    }
  });

  it('produces well-formed HTML, CSS, and syntactically valid JS with existing public assets', () => {
    const html = renderSwaggerHtml();
    for (const tag of ['html', 'head', 'title', 'body', 'header', 'h1', 'a', 'div', 'script']) {
      const opens = (html.match(new RegExp(`<${tag}(\\s|>)`, 'g')) || []).length;
      const closes = (html.match(new RegExp(`</${tag}>`, 'g')) || []).length;
      assert.equal(opens, closes, `Unbalanced <${tag}> tag in renderSwaggerHtml()`);
    }

    const assetRefs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const ref of assetRefs) {
      if (ref.startsWith('/images/') || ref === '/favicon.png') {
        const diskPath = path.join(process.cwd(), 'public', ref.replace(/^\//, ''));
        assert.equal(fs.existsSync(diskPath), true, `Missing public asset referenced in Swagger HTML: ${ref}`);
      }
    }

    const css = renderSwaggerCss();
    assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
    assert.ok(css.includes(':focus-visible'));

    const initJs = renderSwaggerInitJs();
    assert.doesNotThrow(() => new Function(initJs));
  });
});

describe('Round 51: translations.ts EN/FR/NL parity & helper invariants', () => {
  it('maintains strict EN/FR/NL key, placeholder, and duplicate-free parity across all tables', () => {
    assert.equal(new Set(SUPPORTED_LANGS).size, SUPPORTED_LANGS.length);
    assert.equal(SUPPORTED_LANGS.includes(DEFAULT_LANG), true);
    assert.ok(LANG_STORAGE_KEY.trim().length > 0);

    for (const lang of SUPPORTED_LANGS) {
      assert.ok(typeof LANG_LOCALES[lang] === 'string' && /^[a-z]{2}-[A-Z]{2}$/.test(LANG_LOCALES[lang]));
      assert.ok(LANG_LABELS[lang].short.trim().length > 0);
      assert.ok(LANG_LABELS[lang].native.trim().length > 0);
      assert.equal(MONTH_LABELS[lang].length, 12);
      assert.equal(MONTH_FULL_LABELS[lang].length, 12);
      assert.ok(MONTH_LABELS[lang].every((m) => m.trim().length > 0 && m === m.trim()));
      assert.ok(MONTH_FULL_LABELS[lang].every((m) => m.trim().length > 0 && m === m.trim()));
    }

    assertDictParity('TRANSLATIONS', TRANSLATIONS, true);
    assertDictParity('CORRIDOR_NAMES', CORRIDOR_NAMES as Record<SupportedLang, Record<string, string>>, false);
    assertDictParity('COMMUNE_NAMES', COMMUNE_NAMES, false);
    assertDictParity('DAY_SHORT_LABELS', DAY_SHORT_LABELS, false);
    assertDictParity('WEATHER_CONDITION_LABELS', WEATHER_CONDITION_LABELS, false);

    // Raw source duplicate key check for EN/FR/NL translation maps
    const raw = fs.readFileSync(path.join(process.cwd(), 'src/i18n/translations.ts'), 'utf8');
    for (const name of ['EN_TRANSLATIONS', 'FR_TRANSLATIONS', 'NL_TRANSLATIONS'] as const) {
      const start = raw.indexOf(`const ${name}`);
      assert.ok(start >= 0, `Could not locate ${name} in src/i18n/translations.ts`);
      const closeIdx = raw.indexOf('\n}', start);
      const body = raw.slice(start, closeIdx);
      const seen = new Set<string>();
      for (const line of body.split('\n')) {
        const match = line.match(/^\s+([a-zA-Z0-9_]+)\s*:/);
        if (match) {
          assert.equal(seen.has(match[1]), false, `Duplicate key ${match[1]} in ${name}`);
          seen.add(match[1]);
        }
      }
      assert.equal(seen.size, Object.keys(TRANSLATIONS.en).length);
    }

    // All URLs inside translation strings must parse cleanly
    const urls: Array<{ loc: string; url: string }> = [];
    collectUrls(TRANSLATIONS, 'TRANSLATIONS', urls);
    for (const { loc, url } of urls) {
      assert.doesNotThrow(() => new URL(url), `Malformed URL in ${loc}: ${url}`);
    }
  });

  it('covers every station corridor, commune, and weatherEngine tip pattern across EN/FR/NL', () => {
    for (const corridor of CORRIDORS) {
      for (const lang of SUPPORTED_LANGS) {
        const localized = localizeCorridorForLang(lang, corridor.id);
        assert.ok(localized.trim().length > 0);
        assert.equal(localized, CORRIDOR_NAMES[lang][corridor.id]);
      }
    }

    for (const station of STATIONS) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(COMMUNE_NAMES.en, station.commune),
        true,
        `COMMUNE_NAMES.en missing commune "${station.commune}" for ${station.id}`,
      );
      for (const lang of SUPPORTED_LANGS) {
        assert.equal(localizeCommuneForLang(lang, station.commune), COMMUNE_NAMES[lang][station.commune]);
      }
    }

    const tipSamples = [
      'Pack a waterproof rain shell & mudguards — wet cobbles and tram tracks around Brussels require extra braking distance.',
      'Switch on front and rear bike lights — low visibility along tunnels, underpasses, and evening commuter corridors.',
      'Canal crosswind advisory (gusts up to 52 km/h) — keep a firm grip on exposed Canal quays and Petite Ceinture bridges.',
      'Heat & hydration alert (>28°C) — carry extra water, apply sunscreen, and favor shaded routes like Avenue Louise or Bois de la Cambre.',
      'Wear windproof gloves and a thermal base layer — brisk air chills hands quickly on faster descents.',
      "Optimal Brussels cycling kit — standard commuter gear and sunglasses are ideal for today's ride.",
    ];
    for (const tip of tipSamples) {
      assert.equal(localizeGearTipForLang('en', tip), tip);
      const fr = localizeGearTipForLang('fr', tip);
      const nl = localizeGearTipForLang('nl', tip);
      assert.notEqual(fr, tip, `FR gear tip not localized: ${tip}`);
      assert.notEqual(nl, tip, `NL gear tip not localized: ${tip}`);
      if (tip.includes('52 km/h')) {
        assert.ok(fr.includes('52 km/h'));
        assert.ok(nl.includes('52 km/u'));
      }
    }
  });

  it('handles prototype keys, malformed interpolation, and invalid indices safely', () => {
    for (const key of PROTOTYPE_KEYS) {
      assert.equal(normalizeLang(key), DEFAULT_LANG);
      assert.equal(translate('en', key as Parameters<typeof translate>[1]), key);
      assert.equal(localizeCorridorForLang('fr', key), key);
      assert.equal(localizeCommuneForLang('nl', key), key);
      assert.equal(localizeDayShortForLang('en', key), key);
      assert.equal(localizeWeatherConditionForLang('fr', key), key);
      assert.equal(interpolate(`{${key}}`, { a: 1 }), `{${key}}`);
    }

    assert.equal(interpolate(undefined as unknown as string, { a: 1 }), '');
    assert.equal(interpolate('{a}', { a: NaN }), '{a}');
    assert.equal(interpolate('{a}', { a: Infinity }), '{a}');
    assert.equal(interpolate('{a}', { a: '$&' }), '$&');
    assert.equal(interpolate('{a}', { a: null as unknown as string }), '{a}');

    assert.equal(localizeMonthFullForLang('en', -1), '');
    assert.equal(localizeMonthFullForLang('en', 12), '');
    assert.equal(localizeMonthFullForLang('en', 1.5), '');
    assert.equal(localizeMonthFullForLang('en', NaN), '');
    assert.equal(localizeGearTipForLang('fr', ''), '');
    assert.equal(localizeGearTipForLang('nl', null as unknown as string), '');
    assert.equal(localizeMomentumForLang('en', 'surge'), translate('en', 'surgeBadge'));
    assert.equal(localizeMomentumForLang('fr', 'elevated'), translate('fr', 'elevatedBadge'));
    assert.equal(localizeMomentumForLang('nl', 'quiet'), translate('nl', 'quietBadge'));
    assert.equal(localizeMomentumForLang('en', 'unknown'), translate('en', 'normalBadge'));
  });
});

describe('Round 51: secret, PII, and homelab hygiene across target data/i18n modules', () => {
  it('contains zero hardcoded secrets, emails, IPv4 addresses, control chars, or homelab references', () => {
    const targetFiles = [
      'src/data/stations.ts',
      'src/data/swaggerDocs.ts',
      'src/i18n/translations.ts',
    ];
    const secretPattern = /AIza[0-9A-Za-z_-]{10,}|sk-[0-9A-Za-z]{10,}|ghp_[0-9A-Za-z]{10,}/;
    const emailPattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
    const ipv4Pattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
    const controlCharPattern = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200D\uFEFF]/;
    const homelabPattern = /homelab|internal\.local|\.home\.arpa/i;

    for (const relPath of targetFiles) {
      const content = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(secretPattern.test(content), false, `Potential secret detected in ${relPath}`);
      assert.equal(emailPattern.test(content), false, `Email detected in ${relPath}`);
      assert.equal(ipv4Pattern.test(content), false, `IPv4 literal detected in ${relPath}`);
      assert.equal(controlCharPattern.test(content), false, `Control/zero-width char in ${relPath}`);
      assert.equal(homelabPattern.test(content), false, `Homelab ref detected in ${relPath}`);
    }
  });
});
