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
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
  type TranslationKey,
} from '../src/i18n/translations';
import { useI18n } from '../src/i18n/useI18n';
import {
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  STATIONS,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds,
  isValidCoordinate,
  isWithinBrusselsBounds,
} from '../src/data/stations';
import type { StationCoordinates, StationMetadata } from '../src/types';

const SW_PATH = path.resolve(process.cwd(), 'public', 'sw.js');

const PROTO_KEYS = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'] as const;

// ---------------------------------------------------------------------------
// Minimal Service Worker VM harness for cache-eviction & offline edge cases
// ---------------------------------------------------------------------------

interface SwHarness {
  store: Map<string, Map<string, Response>>;
  dispatchActivate: () => Promise<void>;
  dispatchFetch: (
    url: string,
    method?: string,
    opts?: { mode?: RequestMode },
  ) => Promise<Response | null>;
  setFetchImpl: (fn: (req: Request) => Promise<Response | null | undefined>) => void;
  makeBasicResponse: (body: BodyInit | null, init?: ResponseInit) => Response;
  clientsClaimCalled: boolean;
}

function createSwHarness(options?: {
  failMatchFor?: Set<string>;
  failDeleteFor?: Set<string>;
  throwMatchOnFullShellUrl?: boolean;
}): SwHarness {
  const swCode = fs.readFileSync(SW_PATH, 'utf8');
  const store = new Map<string, Map<string, Response>>();
  const listeners = new Map<string, (event: unknown) => void>();
  let fetchImpl: (req: Request) => Promise<Response | null | undefined> = async () =>
    makeBasicResponse('ok', { status: 200 });
  let clientsClaimCalled = false;

  const keyOf = (req: RequestInfo | URL): string =>
    typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;

  const makeBasicResponse = (body: BodyInit | null, init?: ResponseInit): Response => {
    const res = new Response(body, init);
    Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
    return res;
  };

  const makeCache = (name: string) => ({
    async keys() {
      const bucket = store.get(name);
      if (!bucket) return [];
      return Array.from(bucket.keys()).map((u) => new Request(u));
    },
    async match(req: RequestInfo | URL) {
      const k = keyOf(req);
      if (options?.throwMatchOnFullShellUrl && k === 'https://fb.netdev.be/') {
        throw new Error(`Simulated match error for ${k}`);
      }
      if (options?.failMatchFor?.has(k)) {
        throw new Error(`Simulated match error for ${k}`);
      }
      const hit = store.get(name)?.get(k);
      return hit ? hit.clone() : undefined;
    },
    async put(req: RequestInfo | URL, res: Response) {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map();
        store.set(name, bucket);
      }
      bucket.set(keyOf(req), res);
    },
    async delete(req: RequestInfo | URL) {
      const k = keyOf(req);
      if (options?.failDeleteFor?.has(k)) {
        throw new Error(`Simulated delete error for ${k}`);
      }
      return store.get(name)?.delete(k) ?? false;
    },
    async addAll(paths: string[]) {
      for (const p of paths) {
        const absUrl = new URL(p, 'https://fb.netdev.be').href;
        const res = makeBasicResponse(`body:${absUrl}`, { status: 200 });
        let bucket = store.get(name);
        if (!bucket) {
          bucket = new Map();
          store.set(name, bucket);
        }
        bucket.set(absUrl, res);
      }
    },
  });

  const sandbox = {
    URL,
    Headers,
    Response,
    Request,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Math,
    Promise,
    JSON,
    caches: {
      async open(name: string) {
        if (!store.has(name)) {
          store.set(name, new Map());
        }
        return makeCache(name);
      },
      async keys() {
        return Array.from(store.keys());
      },
      async delete(name: string) {
        return store.delete(name);
      },
    },
    fetch: (req: Request) => fetchImpl(req),
    self: {
      location: { origin: 'https://fb.netdev.be' },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      async skipWaiting() {
        // noop
      },
      clients: {
        async claim() {
          clientsClaimCalled = true;
        },
      },
    },
  };

  vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });

  return {
    store,
    makeBasicResponse,
    get clientsClaimCalled() {
      return clientsClaimCalled;
    },
    setFetchImpl(fn) {
      fetchImpl = fn;
    },
    async dispatchActivate() {
      const handler = listeners.get('activate');
      assert.ok(handler, 'activate listener must be registered');
      const waits: Promise<unknown>[] = [];
      handler({
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
      await Promise.all(waits);
    },
    async dispatchFetch(url, method = 'GET', opts) {
      const handler = listeners.get('fetch');
      assert.ok(handler, 'fetch listener must be registered');
      let respondedWith: Promise<Response> | null = null;
      const waits: Promise<unknown>[] = [];
      // Support non-HTTP(S) schemes cleanly via request-like stub when Request rejects
      const req = { url, method, mode: opts?.mode ?? 'cors' } as unknown as Request;
      handler({
        request: req,
        respondWith(p: Promise<Response>) {
          respondedWith = p;
        },
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
      const response = respondedWith ? await respondedWith : null;
      await Promise.all(waits);
      return response;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. i18n fallback & interpolation hardening
// ---------------------------------------------------------------------------

describe('i18n prototype safety, blank fallbacks, and interpolation hardening', () => {
  it('blocks prototype-chain leaks for lang, key, and interpolation vars', () => {
    for (const protoKey of PROTO_KEYS) {
      // Prototype lang falls back to EN
      assert.equal(
        translate(protoKey as unknown as SupportedLang, 'navDashboard'),
        TRANSLATIONS[DEFAULT_LANG].navDashboard,
      );
      // Prototype translation key returns literal key without throwing
      assert.equal(
        translate('fr', protoKey as unknown as TranslationKey),
        protoKey,
      );
      assert.equal(
        translate('nl', protoKey as unknown as TranslationKey, { count: 3 }),
        protoKey,
      );
      // Prototype placeholder in template is NOT replaced with Object.prototype methods
      assert.equal(interpolate(`{${protoKey}}`, {}), `{${protoKey}}`);

      // Prototype keys in domain localization helpers return literal string
      assert.equal(localizeCorridorForLang('fr', protoKey), protoKey);
      assert.equal(localizeCommuneForLang('nl', protoKey), protoKey);
      assert.equal(localizeDayShortForLang('en', protoKey), protoKey);
      assert.equal(localizeWeatherConditionForLang('fr', protoKey), protoKey);
      // Prototype lang in domain localization helpers falls back to EN
      assert.equal(
        localizeCorridorForLang(protoKey as unknown as SupportedLang, 'eu-quarter'),
        CORRIDOR_NAMES.en['eu-quarter'],
      );
      assert.equal(
        localizeMonthFullForLang(protoKey as unknown as SupportedLang, 0),
        'January',
      );
    }
  });

  it('falls back from empty/whitespace FR or NL entries to EN, then literal key', () => {
    const frDict = TRANSLATIONS.fr as Record<string, string>;
    const nlDict = TRANSLATIONS.nl as Record<string, string>;
    const enDict = TRANSLATIONS.en as Record<string, string>;
    const origFrNav = frDict.navDashboard;
    const origNlAll = nlDict.allCounters;
    const origEnHelp = enDict.navHelp;
    const origFrHelp = frDict.navHelp;

    try {
      frDict.navDashboard = '   ';
      nlDict.allCounters = '';
      frDict.navHelp = '';
      enDict.navHelp = '  ';

      assert.equal(translate('fr', 'navDashboard'), TRANSLATIONS.en.navDashboard);
      assert.equal(
        translate('nl', 'allCounters', { count: 18 }),
        TRANSLATIONS.en.allCounters.replace('{count}', '18'),
      );
      assert.equal(translate('fr', 'navHelp'), 'navHelp');
    } finally {
      frDict.navDashboard = origFrNav;
      nlDict.allCounters = origNlAll;
      enDict.navHelp = origEnHelp;
      frDict.navHelp = origFrHelp;
    }
  });

  it('falls back to EN for missing/blank domain dictionary entries at runtime', () => {
    const origFrCorridor = CORRIDOR_NAMES.fr['eu-quarter'];
    const origNlCommune = COMMUNE_NAMES.nl.Ixelles;
    const origFrDay = DAY_SHORT_LABELS.fr.Mon;
    const origNlWeather = WEATHER_CONDITION_LABELS.nl.Overcast;

    try {
      CORRIDOR_NAMES.fr['eu-quarter'] = '  ';
      COMMUNE_NAMES.nl.Ixelles = '';
      DAY_SHORT_LABELS.fr.Mon = '';
      WEATHER_CONDITION_LABELS.nl.Overcast = ' ';

      assert.equal(localizeCorridorForLang('fr', 'eu-quarter'), CORRIDOR_NAMES.en['eu-quarter']);
      assert.equal(localizeCommuneForLang('nl', 'Ixelles'), COMMUNE_NAMES.en.Ixelles);
      assert.equal(localizeDayShortForLang('fr', 'Mon'), DAY_SHORT_LABELS.en.Mon);
      assert.equal(localizeWeatherConditionForLang('nl', 'Overcast'), WEATHER_CONDITION_LABELS.en.Overcast);
    } finally {
      CORRIDOR_NAMES.fr['eu-quarter'] = origFrCorridor;
      COMMUNE_NAMES.nl.Ixelles = origNlCommune;
      DAY_SHORT_LABELS.fr.Mon = origFrDay;
      WEATHER_CONDITION_LABELS.nl.Overcast = origNlWeather;
    }
  });

  it('hardens interpolate against non-string templates, non-finite numbers, null, and regex tokens', () => {
    assert.equal(interpolate(null as unknown as string, { a: 1 }), '');
    assert.equal(interpolate('Count: {n}', null as unknown as Record<string, string>), 'Count: {n}');
    assert.equal(interpolate('Count: {n}', { n: Number.NaN }), 'Count: {n}');
    assert.equal(interpolate('Count: {n}', { n: Number.POSITIVE_INFINITY }), 'Count: {n}');
    assert.equal(interpolate('Count: {n}', { n: Number.NEGATIVE_INFINITY }), 'Count: {n}');
    assert.equal(interpolate('Val: {v}', { v: null as unknown as string }), 'Val: {v}');
    assert.equal(interpolate('Zero: {n}, Empty: "{s}"', { n: 0, s: '' }), 'Zero: 0, Empty: ""');
    // `$&` and `$1` must be substituted literally without regex backreference expansion
    assert.equal(interpolate('Raw: {token}', { token: '$& $1 $$' }), 'Raw: $& $1 $$');
    // Non-string inputs to localization helpers return empty string
    assert.equal(localizeCorridorForLang('en', null as unknown as string), '');
    assert.equal(localizeCommuneForLang('fr', 42 as unknown as string), '');
    assert.equal(localizeDayShortForLang('nl', undefined as unknown as string), '');
    assert.equal(localizeWeatherConditionForLang('en', {} as unknown as string), '');
  });

  it('falls back to English instead of Dutch for unknown languages in localizeGearTipForLang', () => {
    const rainTip = 'Pack a waterproof rain shell & mudguards for Brussels cobbles.';
    const windTip = 'Canal crosswind advisory (gusts up to 52 km/h) on exposed quays.';
    for (const badLang of ['en', 'de', 'es', '__proto__', '', undefined, null]) {
      assert.equal(
        localizeGearTipForLang(badLang as unknown as SupportedLang, rainTip),
        rainTip,
        `Expected EN fallback for lang=${String(badLang)}`,
      );
      assert.equal(
        localizeGearTipForLang(badLang as unknown as SupportedLang, windTip),
        windTip,
      );
    }
    assert.equal(localizeGearTipForLang('fr', null as unknown as string), '');
    assert.match(localizeGearTipForLang('fr', rainTip), /veste imperméable/i);
    assert.match(localizeGearTipForLang('nl', rainTip), /waterdicht regenjack/i);
  });

  it('guards default I18nContext formatNumber against non-finite values and getMonthShort bounds', () => {
    let captured: ReturnType<typeof useI18n> | null = null;
    function Probe() {
      captured = useI18n();
      return null;
    }
    renderToStaticMarkup(React.createElement(Probe));
    assert.ok(captured);
    const ctx = captured as ReturnType<typeof useI18n>;

    assert.equal(ctx.formatNumber(Number.NaN), '—');
    assert.equal(ctx.formatNumber(Number.POSITIVE_INFINITY), '—');
    assert.equal(ctx.formatNumber(Number.NEGATIVE_INFINITY), '—');
    assert.equal(ctx.formatNumber(0), '0');

    for (const lang of SUPPORTED_LANGS) {
      assert.equal(localizeMonthFullForLang(lang, -0), lang === 'en' ? 'January' : lang === 'fr' ? 'Janvier' : 'Januari');
    }
    for (const badIdx of [-1, 12, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(ctx.getMonthShort(badIdx), '');
    }
    assert.equal(ctx.getMonthShort(0), 'Jan');
    assert.equal(ctx.getMonthShort(11), 'Dec');
  });
});

// ---------------------------------------------------------------------------
// 2. Station geolocation, Brussels bounds & distance hardening
// ---------------------------------------------------------------------------

describe('station geolocation, Brussels bounds, and distance calculation hardening', () => {
  it('isValidCoordinate accepts valid WGS84 edges and rejects NaN, Infinity, strings, and out-of-range coords', () => {
    assert.equal(isValidCoordinate({ lat: 0, lng: 0 }), true);
    assert.equal(isValidCoordinate({ lat: -90, lng: -180 }), true);
    assert.equal(isValidCoordinate({ lat: 90, lng: 180 }), true);
    assert.equal(isValidCoordinate(BRUSSELS_CENTER), true);

    const invalid = [
      null,
      undefined,
      '50.84,4.35',
      [50.84, 4.35],
      { lat: Number.NaN, lng: 4.35 },
      { lat: 50.84, lng: Number.NaN },
      { lat: Number.POSITIVE_INFINITY, lng: 4.35 },
      { lat: 50.84, lng: Number.NEGATIVE_INFINITY },
      { lat: '50.84', lng: '4.35' },
      { lat: 90.001, lng: 4.35 },
      { lat: -90.001, lng: 4.35 },
      { lat: 50.84, lng: 180.001 },
      { lat: 50.84, lng: -180.001 },
      {},
    ];
    for (const bad of invalid) {
      assert.equal(isValidCoordinate(bad), false, `Expected invalid for ${String(bad)}`);
    }
  });

  it('isWithinBrusselsBounds validates all canonical stations, exact box edges, and rejects outside cities', () => {
    for (const station of STATIONS) {
      assert.equal(
        isWithinBrusselsBounds(station.coordinates),
        true,
        `${station.id} must lie within Brussels bounds`,
      );
    }

    assert.equal(
      isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.minLat, lng: BRUSSELS_BOUNDS.minLng }),
      true,
    );
    assert.equal(
      isWithinBrusselsBounds({ lat: BRUSSELS_BOUNDS.maxLat, lng: BRUSSELS_BOUNDS.maxLng }),
      true,
    );

    // Outside Brussels: Antwerp, Liège, Paris, null island, invalid
    assert.equal(isWithinBrusselsBounds({ lat: 51.2194, lng: 4.4025 }), false);
    assert.equal(isWithinBrusselsBounds({ lat: 50.6326, lng: 5.5797 }), false);
    assert.equal(isWithinBrusselsBounds({ lat: 48.8566, lng: 2.3522 }), false);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    assert.equal(isWithinBrusselsBounds({ lat: Number.NaN, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null), false);
  });

  it('calculateDistanceKm handles identical, symmetric, known, and invalid coordinates', () => {
    assert.equal(calculateDistanceKm(BRUSSELS_CENTER, BRUSSELS_CENTER), 0);

    const cb1101 = STATIONS.find((s) => s.id === 'CB1101')!;
    const cb1142 = STATIONS.find((s) => s.id === 'CB1142')!;
    const d1 = calculateDistanceKm(cb1101.coordinates, cb1142.coordinates);
    const d2 = calculateDistanceKm(cb1142.coordinates, cb1101.coordinates);
    assert.ok(d1 !== null && d2 !== null);
    assert.equal(d1, d2);
    assert.ok(d1 > 0.7 && d1 < 1.0, `Expected ~0.83 km between CB1101 and CB1142, got ${d1}`);

    const paris: StationCoordinates = { lat: 48.8566, lng: 2.3522 };
    const bxlParis = calculateDistanceKm(BRUSSELS_CENTER, paris);
    assert.ok(bxlParis !== null && bxlParis > 255 && bxlParis < 275);

    assert.equal(calculateDistanceKm(null, BRUSSELS_CENTER), null);
    assert.equal(calculateDistanceKm(BRUSSELS_CENTER, undefined), null);
    assert.equal(calculateDistanceKm({ lat: Number.NaN, lng: 4.35 }, BRUSSELS_CENTER), null);
    assert.equal(calculateDistanceKm(BRUSSELS_CENTER, { lat: 95, lng: 4.35 }), null);
    assert.equal(calculateDistanceKm({ lat: 50.8, lng: Number.POSITIVE_INFINITY }, BRUSSELS_CENTER), null);
  });

  it('findNearestStations handles invalid origins, empty/corrupt datasets, limits, and deterministic tie-breaks', () => {
    assert.deepEqual(findNearestStations(null, STATIONS, 3), []);
    assert.deepEqual(findNearestStations({ lat: Number.NaN, lng: 4.35 }, STATIONS, 3), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, [], 5), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, 0), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, -2), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, Number.NaN), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, STATIONS, 0.9), []);

    // Skips corrupt station coordinates and tie-breaks identical distances by station id
    const syntheticStations = [
      { ...STATIONS[0], id: 'B_TIE', coordinates: { lat: 50.8467, lng: 4.3525 } },
      { ...STATIONS[1], id: 'A_TIE', coordinates: { lat: 50.8467, lng: 4.3525 } },
      { ...STATIONS[2], id: 'BAD_NAN', coordinates: { lat: Number.NaN, lng: 4.3525 } },
      { ...STATIONS[3], id: 'BAD_INF', coordinates: { lat: 50.8467, lng: Number.POSITIVE_INFINITY } },
      null as unknown as StationMetadata,
    ];
    const nearest = findNearestStations(BRUSSELS_CENTER, syntheticStations, 5);
    assert.deepEqual(
      nearest.map((r) => [r.station.id, r.distanceKm]),
      [
        ['A_TIE', 0],
        ['B_TIE', 0],
      ],
    );

    // Canonical query returns sorted ascending distances capped by limit
    const cb1101 = STATIONS.find((s) => s.id === 'CB1101')!;
    const top3 = findNearestStations(cb1101.coordinates, STATIONS, 3);
    assert.equal(top3.length, 3);
    assert.equal(top3[0].station.id, 'CB1101');
    assert.equal(top3[0].distanceKm, 0);
    assert.ok(top3[1].distanceKm <= top3[2].distanceKm);
  });

  it('getStationBounds handles empty and corrupt datasets and encloses all canonical stations', () => {
    assert.equal(getStationBounds([]), null);
    assert.equal(
      getStationBounds([
        { ...STATIONS[0], coordinates: { lat: Number.NaN, lng: 4.35 } },
        { ...STATIONS[1], coordinates: { lat: 50.84, lng: -200 } },
      ]),
      null,
    );

    const bounds = getStationBounds(STATIONS);
    assert.ok(bounds !== null);
    assert.ok(bounds.minLat >= BRUSSELS_BOUNDS.minLat);
    assert.ok(bounds.maxLat <= BRUSSELS_BOUNDS.maxLat);
    assert.ok(bounds.minLng >= BRUSSELS_BOUNDS.minLng);
    assert.ok(bounds.maxLng <= BRUSSELS_BOUNDS.maxLng);
    assert.ok(bounds.minLat < bounds.maxLat);
    assert.ok(bounds.minLng < bounds.maxLng);
  });
});

// ---------------------------------------------------------------------------
// 3. Service Worker cache-eviction & offline fallback edge cases
// ---------------------------------------------------------------------------

describe('Service Worker cache-eviction and offline fallback hardening', () => {
  it('continues sweeping expired API entries when one cache.match throws during activate', async () => {
    const sw = createSwHarness({
      failMatchFor: new Set(['https://fb.netdev.be/api/corrupt-read']),
    });
    const apiCache = new Map<string, Response>([
      [
        'https://fb.netdev.be/api/corrupt-read',
        new Response('{"x":1}', { status: 200 }),
      ],
      [
        'https://fb.netdev.be/api/expired-after-error',
        new Response('{"old":true}', {
          status: 200,
          headers: { 'x-sw-cached-at': String(Date.now() - 2 * 60 * 60 * 1000) },
        }),
      ],
      [
        'https://fb.netdev.be/api/fresh',
        new Response('{"fresh":true}', {
          status: 200,
          headers: { 'x-sw-cached-at': String(Date.now()) },
        }),
      ],
    ]);
    sw.store.set('fb-bxl-api-v4', apiCache);

    await sw.dispatchActivate();
    assert.equal(sw.clientsClaimCalled, true);
    assert.equal(apiCache.has('https://fb.netdev.be/api/expired-after-error'), false);
    assert.equal(apiCache.has('https://fb.netdev.be/api/fresh'), true);
  });

  it('keeps trimming excess API entries even when one cache.delete fails and refreshes LRU order on re-fetch', async () => {
    const sw = createSwHarness({
      failDeleteFor: new Set(['https://fb.netdev.be/api/item-0']),
    });
    sw.setFetchImpl(async (req) =>
      sw.makeBasicResponse(req.url, { status: 200, headers: { 'Content-Type': 'text/plain' } }),
    );

    // Populate 40 entries (0..39)
    for (let i = 0; i < 40; i++) {
      await sw.dispatchFetch(`https://fb.netdev.be/api/item-${i}`);
    }
    // Re-fetch item-1 to promote it to most-recently-used
    await sw.dispatchFetch('https://fb.netdev.be/api/item-1');
    // Push 2 more entries (40, 41); item-0 delete fails, item-2 must still be evicted while item-1 stays
    await sw.dispatchFetch('https://fb.netdev.be/api/item-40');
    await sw.dispatchFetch('https://fb.netdev.be/api/item-41');

    const apiCache = sw.store.get('fb-bxl-api-v4')!;
    assert.equal(apiCache.has('https://fb.netdev.be/api/item-1'), true, 'refreshed LRU entry must be retained');
    assert.equal(apiCache.has('https://fb.netdev.be/api/item-2'), false, 'eviction must continue after failed delete');
    assert.equal(apiCache.has('https://fb.netdev.be/api/item-41'), true);
  });

  it('falls back safely when fetch resolves to null across API, immutable, and SWR handlers', async () => {
    const sw = createSwHarness();
    const apiCache = new Map<string, Response>([
      [
        'https://fb.netdev.be/api/cached',
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-sw-cached-at': String(Date.now()),
          },
        }),
      ],
    ]);
    sw.store.set('fb-bxl-api-v4', apiCache);

    sw.setFetchImpl(async () => null);

    const apiCached = await sw.dispatchFetch('https://fb.netdev.be/api/cached');
    assert.equal(apiCached?.status, 200);
    assert.deepEqual(await apiCached?.json(), { ok: true });

    const apiMiss = await sw.dispatchFetch('https://fb.netdev.be/api/uncached');
    assert.equal(apiMiss?.status, 503);
    assert.match((await apiMiss?.json()).error, /Offline/i);

    const immMiss = await sw.dispatchFetch('https://fb.netdev.be/assets/app-xyz.js');
    assert.equal(immMiss?.status, 503);

    const swrMiss = await sw.dispatchFetch('https://fb.netdev.be/images/counters/NONE.webp');
    assert.equal(swrMiss?.status, 503);
  });

  it('falls back to relative root key when full shell URL match throws during offline navigation', async () => {
    const sw = createSwHarness({ throwMatchOnFullShellUrl: true });
    sw.store.set(
      'fb-bxl-static-v4',
      new Map([['/', new Response('<html>shell</html>', { status: 200 })]]),
    );
    sw.setFetchImpl(async () => {
      throw new TypeError('Offline');
    });

    const res = await sw.dispatchFetch('https://fb.netdev.be/analytics', 'GET', { mode: 'navigate' });
    assert.equal(res?.status, 200);
    assert.equal(await res?.text(), '<html>shell</html>');
  });

  it('bypasses non-HTTP(S) schemes and malformed request URLs cleanly', async () => {
    const sw = createSwHarness();
    assert.equal(await sw.dispatchFetch('chrome-extension://abcdef/main.js'), null);
    assert.equal(await sw.dispatchFetch('data:text/plain,hello'), null);
    assert.equal(await sw.dispatchFetch('not-a-valid-url'), null);
  });
});
