import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';

const serverModule = await import('../server.ts');
const {
  app,
  isTrustedFastlyProxyIp,
  isAuthorizedLiveWsRequest,
  getClientIp,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  resetServerStateForTesting,
} = serverModule;

import {
  FB_SWR_BIKES_KEY,
  FB_SWR_TTL_MS,
  FB_SWR_WEATHER_KEY,
  isValidBikesCachePayload,
  isValidWeatherCachePayload,
  parseFilterStateFromUrl,
  parseTabFromUrl,
  parseUrlFilterParams,
  readSwrCache,
  sanitizeStationParam,
  writeSwrCache,
} from '../src/App.tsx';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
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
} from '../src/i18n/translations.ts';

const ROOT_DIR = process.cwd();
const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as any).window;
const originalLiveWsUrl = process.env.LIVE_WS_URL;
const originalNodeEnv = process.env.NODE_ENV;
const originalDisableHostCheck = process.env.DISABLE_HOST_CHECK;

function makeMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

describe('[BFBS-HARDEN-R56] server.ts hardening & edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetServerStateForTesting();
    if (originalLiveWsUrl === undefined) delete process.env.LIVE_WS_URL;
    else process.env.LIVE_WS_URL = originalLiveWsUrl;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalDisableHostCheck === undefined) delete process.env.DISABLE_HOST_CHECK;
    else process.env.DISABLE_HOST_CHECK = originalDisableHostCheck;
  });

  it('isTrustedFastlyProxyIp validates Fastly IPv6 syntax strictly and rejects malformed/non-string values', () => {
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40::1'), true);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e42:100::abcd'), true);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40:0:0:0:0:0:1'), true);

    assert.equal(isTrustedFastlyProxyIp('2a04:4e40::::::::'), false);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40:::1'), false);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40:12345::1'), false);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40::1::2'), false);
    assert.equal(isTrustedFastlyProxyIp('2a04:4e40:1:2:3:4:5:6:7'), false);
    assert.equal(isTrustedFastlyProxyIp(null as unknown as string), false);
    assert.equal(isTrustedFastlyProxyIp(undefined as unknown as string), false);
    assert.equal(isTrustedFastlyProxyIp({} as unknown as string), false);
  });

  it('isAuthorizedLiveWsRequest survives array or non-string Host headers in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.DISABLE_HOST_CHECK;
    process.env.LIVE_WS_URL = 'wss://bbbc-backend.example.run.app/live';

    assert.equal(
      isAuthorizedLiveWsRequest({
        headers: { host: ['bbbc-backend.example.run.app'] as unknown as string },
      } as unknown as http.IncomingMessage),
      false,
    );
    assert.equal(
      isAuthorizedLiveWsRequest({
        headers: { host: 42 as unknown as string },
      } as unknown as http.IncomingMessage),
      false,
    );
    assert.equal(
      isAuthorizedLiveWsRequest({
        headers: { host: 'bbbc-backend.example.run.app:443' },
      } as unknown as http.IncomingMessage),
      true,
    );
  });

  it('getClientIp ignores array XFF headers and safely unwraps single Fastly hop', () => {
    assert.equal(
      getClientIp({
        headers: { 'x-forwarded-for': ['198.51.100.1', '151.101.2.132'] as unknown as string },
        socket: { remoteAddress: '198.51.100.9' },
      } as unknown as http.IncomingMessage),
      '198.51.100.9',
    );
    assert.equal(
      getClientIp({
        headers: { 'x-forwarded-for': '203.0.113.5, 2a04:4e40::1' },
        socket: { remoteAddress: '198.51.100.9' },
      } as unknown as http.IncomingMessage),
      '203.0.113.5',
    );
  });

  it('handles malformed JSON, non-object bike payloads, and array features in /api/export.csv & /api/corridors', async () => {
    const badJsonRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 TestBrowser',
      },
      body: '{"messages": [',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.error, 'Bad Request');

    // Upstream returns non-plain-object JSON array -> server rejects and falls back safely
    globalThis.fetch = async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(baseUrl)) {
        return originalFetch(url, init);
      }
      if (target.includes('request=live')) {
        return new Response(JSON.stringify({ data: ['not', 'a', 'record'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('request=devices')) {
        return new Response(
          JSON.stringify({
            features: [{ id: 'CB1101', properties: { road_en: { bad: true } } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const devRes = await fetch(`${baseUrl}/api/bike-devices`);
    assert.equal(devRes.status, 200);

    const corridorsRes = await fetch(`${baseUrl}/api/corridors`);
    assert.equal(corridorsRes.status, 200);
    const corridorsBody = await corridorsRes.json();
    assert.ok(Array.isArray(corridorsBody.corridors));
    assert.ok(corridorsBody.regionalTotals.dayCount > 0);

    const csvRes = await fetch(`${baseUrl}/api/export.csv`);
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.startsWith('feature_id,corridor,road_name,day_cnt,hour_cnt,year_cnt,cnt_time,source'));
    assert.ok(!csvText.includes('[object Object]'));

    const healthRes = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.caches.bikeData.stations, 0);
  });

  it('rejects formula prefixes and non-finite numbers in sanitizeCsvCell and builds safe Gracq digest', async () => {
    assert.equal(sanitizeCsvCell('\u200b=1+1'), `"'\u200b=1+1"`);
    assert.equal(sanitizeCsvCell(Number.POSITIVE_INFINITY), '');
    assert.equal(sanitizeCsvCell(Number.NaN), '');

    const prompt = await buildGracqSystemInstruction('en');
    assert.match(prompt, /\[LIVE BRUSSELS DIGEST\]/);
  });

  it('preserves SKIP_STANDALONE_START guard and hardens WebSocket/image/maps-chat/SPA cache handlers in server.ts', () => {
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    assert.match(serverSrc, /if\s*\(!process\.env\.FUNCTION_TARGET\s*&&\s*!process\.env\.SKIP_STANDALONE_START\)/);
    assert.match(serverSrc, /const safeSend = \(payload: Record<string, unknown>\) =>/);
    assert.match(serverSrc, /if \(cleanedUp \|\| !session\) return;/);
    assert.match(serverSrc, /const cleanData = typeof inlineData\?\.data === "string" \? inlineData\.data\.replace\(\/\\s\+\/g, ""\) : "";/);
    assert.match(serverSrc, /parsed\.protocol === "http:" \|\| parsed\.protocol === "https:"/);
    assert.match(serverSrc, /res\.setHeader\("Cache-Control", "no-cache, must-revalidate"\);\s*res\.sendFile\(path\.join\(distPath, 'index\.html'\)\);/);
  });
});

describe('[BFBS-HARDEN-R56] App.tsx & main.tsx hardening & edge cases', () => {
  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = originalWindow;
  });

  it('validates SWR cache payloads, purges expired/future-skewed/corrupt entries, and handles prototype keys', () => {
    const storage = makeMockLocalStorage();
    (globalThis as any).window = { localStorage: storage };

    assert.equal(isValidWeatherCachePayload({ temperature: 18, rideabilityScore: 84 }), true);
    assert.equal(isValidWeatherCachePayload({ temperature: Number.NaN, rideabilityScore: 84 }), false);
    assert.equal(isValidWeatherCachePayload({ temperature: 18, rideabilityScore: Number.POSITIVE_INFINITY }), false);
    assert.equal(isValidWeatherCachePayload(['bad']), false);

    assert.equal(isValidBikesCachePayload({ data: { CB1101: { day_cnt: 100 } } }), true);
    assert.equal(isValidBikesCachePayload({ data: ['bad'] }), false);
    assert.equal(isValidBikesCachePayload({ data: null }), false);

    assert.equal(writeSwrCache(FB_SWR_WEATHER_KEY, { temperature: 17, rideabilityScore: 80 }), true);
    assert.deepEqual(readSwrCache(FB_SWR_WEATHER_KEY, isValidWeatherCachePayload), {
      temperature: 17,
      rideabilityScore: 80,
    });

    // Expired entry is purged
    storage.setItem(
      FB_SWR_BIKES_KEY,
      JSON.stringify({ savedAt: Date.now() - FB_SWR_TTL_MS - 1000, payload: { data: {} } }),
    );
    assert.equal(readSwrCache(FB_SWR_BIKES_KEY, isValidBikesCachePayload), null);
    assert.equal(storage.getItem(FB_SWR_BIKES_KEY), null);

    // Corrupt JSON is purged
    storage.setItem(FB_SWR_BIKES_KEY, '{corrupt');
    assert.equal(readSwrCache(FB_SWR_BIKES_KEY, isValidBikesCachePayload), null);
    assert.equal(storage.getItem(FB_SWR_BIKES_KEY), null);

    // Prototype/malformed station params are rejected
    assert.equal(sanitizeStationParam('__proto__'), '');
    assert.equal(sanitizeStationParam('constructor'), '');
    assert.equal(sanitizeStationParam('cb1101'), 'CB1101');

    assert.deepEqual(parseFilterStateFromUrl('/stats', '?station=cb1101&compare=cb1101', ''), {
      tab: 'analytics',
      station: 'CB1101',
      compare: '',
    });
    assert.equal(parseTabFromUrl('/api-docs', '', ''), 'docs');
    assert.equal(parseUrlFilterParams('?tab=map#ignored').get('tab'), 'map');
  });

  it('guards App.tsx against stale metadata, non-array devices, non-OK bike JSON, invalid weather, and non-finite KPIs', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /if \(isValidWeatherCachePayload\(data\)\) \{\s*setRealWeather\(data\);/);
    assert.match(appSrc, /if \(!res\.ok\) \{\s*setBikeDataSource\('fallback'\);\s*return;\s*\}/);
    assert.match(appSrc, /Array\.isArray\(data\?\.features\)/);
    assert.match(appSrc, /setSelectedCounterMeta\(null\);\s*setCompareCounterId\(next\.compare\);/);
    assert.match(appSrc, /const nextCompare = compareCounterId === counterId \? '' : compareCounterId;/);
    assert.match(appSrc, /const toFiniteOrNull = \(v: unknown\): number \| null =>/);
    assert.match(appSrc, /setSelectedCounterId\(''\);\s*setSelectedCounterMeta\(null\);/);
    assert.doesNotMatch(appSrc, /from ['"].*server(\.ts)?['"]/);
  });

  it('guards src/main.tsx root mount against missing #root while preserving production /sw.js registration', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'main.tsx'), 'utf8');
    assert.match(mainSrc, /const rootEl = typeof document !== 'undefined' \? document\.getElementById\('root'\) : null;/);
    assert.match(mainSrc, /if \(rootEl\) \{\s*createRoot\(rootEl\)\.render\(/);
    assert.doesNotMatch(mainSrc, /getElementById\('root'\)!/);
    assert.match(mainSrc, /import\.meta\.env\.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator/);
    assert.match(mainSrc, /navigator\.serviceWorker\.register\('\/sw\.js', \{ scope: '\/' \}\)/);
    assert.doesNotMatch(mainSrc, /from ['"].*server(\.ts)?['"]/);
  });
});

describe('[BFBS-HARDEN-R56] translations.ts key/placeholder parity & edge cases', () => {
  it('maintains 100% key, non-empty value, and {placeholder} parity across EN, FR, and NL', () => {
    const enKeys = Object.keys(TRANSLATIONS.en);
    const getPlaceholders = (s: string) =>
      Array.from(s.matchAll(/\{(\w+)\}/g))
        .map((m) => m[1])
        .sort()
        .join(',');

    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(Object.keys(TRANSLATIONS[lang]).sort(), [...enKeys].sort(), `Key mismatch in ${lang}`);
      for (const key of enKeys) {
        const val = (TRANSLATIONS[lang] as Record<string, string>)[key];
        assert.ok(typeof val === 'string' && val.trim().length > 0, `Empty value for ${lang}.${key}`);
        assert.equal(
          getPlaceholders(val),
          getPlaceholders((TRANSLATIONS.en as Record<string, string>)[key]),
          `Placeholder mismatch for ${lang}.${key}`,
        );
      }
      assert.equal(MONTH_LABELS[lang].length, 12);
      assert.equal(MONTH_FULL_LABELS[lang].length, 12);
    }

    for (const tbl of [CORRIDOR_NAMES, COMMUNE_NAMES, DAY_SHORT_LABELS, WEATHER_CONDITION_LABELS]) {
      const ref = Object.keys(tbl.en).sort();
      for (const lang of SUPPORTED_LANGS) {
        assert.deepEqual(Object.keys(tbl[lang]).sort(), ref);
      }
    }
  });

  it('keeps strict BCP-47 hyphen normalization and handles throwing/symbol/null-proto vars in interpolate', () => {
    assert.equal(normalizeLang('fr-BE'), 'fr');
    assert.equal(normalizeLang('nl-NL'), 'nl');
    assert.equal(normalizeLang('EN-GB'), 'en');
    assert.equal(normalizeLang('fr_BE'), DEFAULT_LANG);
    assert.equal(normalizeLang('de-DE'), DEFAULT_LANG);

    const throwingVars = {} as Record<string, string | number>;
    Object.defineProperty(throwingVars, 'count', {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    assert.equal(interpolate('Bikes: {count}', throwingVars), 'Bikes: {count}');

    const nullProtoObj = Object.create(null);
    assert.equal(
      interpolate('Val: {x}, Sym: {s}, Bad: {n}', { x: nullProtoObj, s: Symbol('t') as any, n: Number.NaN }),
      'Val: {x}, Sym: {s}, Bad: {n}',
    );
    assert.equal(interpolate('Safe: {name}', { name: '$&' }), 'Safe: $&');
    assert.equal(interpolate('Proto: {__proto__}', {} as any), 'Proto: {__proto__}');
  });

  it('trims leading whitespace and keeps integer wind gusts matching in localizeGearTipForLang', () => {
    assert.match(
      localizeGearTipForLang('fr', '  Canal crosswind advisory (gusts up to 48 km/h) — hold firm'),
      /48 km\/h/,
    );
    assert.equal(
      localizeGearTipForLang('nl', 'Canal crosswind advisory (gusts up to 48.5 km/h)'),
      'Canal crosswind advisory (gusts up to 48.5 km/h)',
    );
    assert.match(
      localizeGearTipForLang('nl', '\tPack a waterproof rain shell & mudguards'),
      /waterdicht regenjack/i,
    );
    assert.equal(localizeGearTipForLang('fr', '   '), '');
    assert.equal(translate('en', 'navDashboard'), 'Dashboard');
    assert.equal(localizeCorridorForLang('fr', 'toString' as any), 'toString');
    assert.equal(localizeCommuneForLang('nl', 'constructor'), 'constructor');
    assert.equal(localizeDayShortForLang('fr', 'valueOf'), 'valueOf');
    assert.equal(localizeWeatherConditionForLang('nl', '__proto__'), '__proto__');
    assert.equal(localizeMonthFullForLang('en', 1.5), '');
    assert.equal(localizeMomentumForLang('fr', 'surge'), 'PIC');
  });
});
