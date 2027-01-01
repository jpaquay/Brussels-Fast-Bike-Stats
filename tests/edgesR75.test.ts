import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CORRIDOR_NAMES,
  COMMUNE_NAMES,
  DEFAULT_LANG,
  LANG_LABELS,
  LANG_LOCALES,
  MONTH_FULL_LABELS,
  MONTH_LABELS,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  interpolate,
  localizeCorridorForLang,
  localizeGearTipForLang,
  localizeMonthFullForLang,
  localizeMomentumForLang,
  normalizeLang,
  translate,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
} from '../src/i18n/useI18n';
import { CORRIDORS, STATIONS } from '../src/data/stations';
import { formatAxisTick, formatPercentAxisTick, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import {
  escapeCsvField,
  neutralizeCsvFormula,
  calculateEcologicalImpact,
} from '../src/services/corridorIntelligence';
import type {
  AggregatedStatsResponse,
  CorridorIntelligenceReport,
  HistoricalCountsResponse,
  LiveCounterMap,
  TelemetryCacheSource,
} from '../src/types';

function loadSwSandbox(options?: {
  fetchImpl?: (req: any) => Promise<any>;
  cachesImpl?: any;
  origin?: string;
}) {
  const origin = options?.origin ?? 'https://example.invalid';
  const listeners = new Map<string, Array<(event: any) => void>>();
  const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
  const swCode = fs.readFileSync(swPath, 'utf8');

  const sandbox: Record<string, any> = {
    URL,
    Headers,
    Response,
    Request,
    Set,
    Map,
    Array,
    Number,
    String,
    Object,
    RegExp,
    Boolean,
    Promise,
    Date,
    JSON,
    decodeURIComponent,
    console: { warn() {}, error() {}, log() {} },
    fetch: options?.fetchImpl ?? (async () => new Response('ok', { status: 200 })),
    caches: options?.cachesImpl ?? {
      open: async () => null,
      keys: async () => [],
      delete: async () => false,
    },
    self: {
      location: { origin },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      addEventListener(type: string, fn: (event: any) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    },
  };
  vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });
  return {
    listeners,
    dispatchFetch(request: any): { responded: boolean; promise: Promise<Response> | null } {
      const handlers = listeners.get('fetch') ?? [];
      let captured: Promise<Response> | null = null;
      const waitQueue: Promise<unknown>[] = [];
      const event = {
        request,
        respondWith(p: Promise<Response>) {
          captured = Promise.resolve(p);
        },
        waitUntil(p: Promise<unknown>) {
          waitQueue.push(Promise.resolve(p));
        },
      };
      for (const h of handlers) h(event);
      return { responded: captured !== null, promise: captured };
    },
  };
}

function loadNdAnalyticsSandbox(hostname = 'fb.netdev.be') {
  const scriptPath = path.resolve(process.cwd(), 'public', 'nd-analytics.js');
  const code = fs.readFileSync(scriptPath, 'utf8');
  const noop = () => {};
  const timerIds: Array<ReturnType<typeof setTimeout>> = [];

  const mockWindow: any = {
    location: {
      hostname,
      pathname: '/',
      href: `https://${hostname}/`,
      search: '',
      hash: '',
    },
    history: { replaceState: noop, pushState: noop },
    localStorage: { getItem: () => null, setItem: noop },
    addEventListener: noop,
    removeEventListener: noop,
    dataLayer: [],
  };

  const sandbox: Record<string, any> = {
    window: mockWindow,
    document: {
      cookie: 'nd_consent=granted',
      readyState: 'complete',
      documentElement: { lang: 'en', appendChild: noop, scrollTop: 0, clientHeight: 800, scrollHeight: 800 },
      head: { appendChild: noop },
      body: null,
      addEventListener: noop,
      createElement: () => ({ setAttribute: noop, appendChild: noop, addEventListener: noop, style: {} }),
    },
    URL,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn: () => void, ms?: number) => {
      const id = setTimeout(fn, ms);
      timerIds.push(id);
      return id;
    },
    clearTimeout,
    console,
  };
  vm.runInNewContext(code, sandbox, { filename: 'public/nd-analytics.js' });
  const getTrackedEvents = (eventName: string) =>
    mockWindow.dataLayer
      .filter((entry: ArrayLike<any>) => entry[0] === 'event' && entry[1] === eventName)
      .map((entry: ArrayLike<any>) => ({ name: entry[1], params: entry[2] }));
  const cleanup = () => {
    for (const id of timerIds) clearTimeout(id);
  };
  return { window: mockWindow, getTrackedEvents, cleanup };
}

describe('[BFBS-HARDEN-R75] i18n, formatting, normalization, types & PWA offline hardening', () => {
  describe('1. src/i18n/translations.ts — interpolation & structural parity', () => {
    it('rejects arrays and non-primitive object/function values in interpolate()', () => {
      assert.equal(interpolate('Item {0}', ['leaked'] as any), 'Item {0}');
      assert.equal(interpolate('Val {x}', { x: { toString: () => '<script>alert(1)</script>' } } as any), 'Val {x}');
      assert.equal(interpolate('Val {x}', { x: () => 'fn-output' } as any), 'Val {x}');
      assert.equal(interpolate('Val {x}', { x: Object.create(null) } as any), 'Val {x}');
      assert.equal(interpolate('Ok {name}: {count}', { name: 'Station-A', count: 12 }), 'Ok Station-A: 12');
    });

    it('enforces placeholder, HTML-safety, and corridor/commune/month parity across EN/FR/NL', () => {
      const extractVars = (tpl: string) =>
        [...new Set([...tpl.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');
      const enKeys = Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>;

      for (const lang of SUPPORTED_LANGS) {
        assert.ok(LANG_LABELS[lang].short.length > 0);
        assert.ok(LANG_LOCALES[lang].length > 0);
        assert.equal(MONTH_LABELS[lang].length, 12);
        assert.equal(MONTH_FULL_LABELS[lang].length, 12);
        assert.equal(Object.keys(TRANSLATIONS[lang]).length, enKeys.length);

        for (const key of enKeys) {
          const enVal = TRANSLATIONS.en[key];
          const val = TRANSLATIONS[lang][key];
          assert.ok(val.trim().length > 0, `Empty translation for ${lang}.${key}`);
          assert.equal(extractVars(val), extractVars(enVal), `Placeholder mismatch for ${lang}.${key}`);
          assert.ok(!/<[a-z][\s\S]*>/i.test(val), `Unexpected HTML tag in ${lang}.${key}`);
        }
        for (const corridor of CORRIDORS) {
          assert.ok(CORRIDOR_NAMES[lang][corridor.id]?.trim().length > 0);
        }
        for (const station of STATIONS) {
          assert.ok(COMMUNE_NAMES[lang][station.commune]?.trim().length > 0);
        }
      }
      assert.equal(normalizeLang('  NL-be '), 'nl');
      assert.equal(localizeMonthFullForLang('en', -0), 'January');
      assert.equal(localizeMomentumForLang('en', 'constructor'), translate('en', 'normalBadge'));
      assert.equal(localizeCorridorForLang('fr', '__proto__'), '__proto__');
      assert.equal(localizeGearTipForLang('__proto__' as any, 'Pack a waterproof rain shell'), 'Pack a waterproof rain shell');
    });
  });

  describe('2. src/i18n/useI18n.tsx — negative zero, throwing navigator, URL hash sync', () => {
    it('strips negative zero in formatNumber and handles non-finite/non-number inputs and bad options', () => {
      let captured: ReturnType<typeof useI18n> | null = null;
      const Probe = () => {
        captured = useI18n();
        return React.createElement('span', null, captured.formatNumber(-0.001, { maximumFractionDigits: 0 }));
      };
      const html = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(Probe)));
      assert.equal(html, '<span>0</span>');
      assert.ok(captured);
      assert.equal(captured!.formatNumber(-0.04, { maximumFractionDigits: 1 }), '0');
      assert.equal(captured!.formatNumber(-0.0001, { style: 'percent', maximumFractionDigits: 0 }), '0%');
      assert.equal(captured!.formatNumber(-0), '0');
      assert.equal(captured!.formatNumber(NaN), '—');
      assert.equal(captured!.formatNumber(Infinity), '—');
      assert.equal(captured!.formatNumber('123' as any), '—');
      assert.equal(captured!.formatNumber(42, null as any), '42');
    });

    it('falls back to DEFAULT_LANG when navigator.language getter throws', () => {
      const origWindow = (globalThis as any).window;
      const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      try {
        delete (globalThis as any).window;
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          get() {
            return {
              get language() {
                throw new Error('navigator blocked');
              },
            };
          },
        });
        assert.equal(resolveInitialLang(), DEFAULT_LANG);
      } finally {
        if (origWindow !== undefined) (globalThis as any).window = origWindow;
        if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
      }
    });

    it('removes stale lang param from hash query and normalizes protocol-relative pathname in setLang', () => {
      const source = fs.readFileSync(path.resolve(process.cwd(), 'src/i18n/useI18n.tsx'), 'utf8');
      assert.match(source, /hashParams\.delete\('lang'\)/);
      assert.match(source, /url\.pathname\.startsWith\('\/\/'\)/);
    });
  });

  describe('3. public/sw.js — offline no-store headers, bypass hardening & quota-safe LRU refresh', () => {
    it('adds Cache-Control: no-store to synthetic 503 offline JSON and text responses', async () => {
      const sw = loadSwSandbox({
        fetchImpl: async () => {
          throw new TypeError('network down');
        },
      });

      const apiRes = await sw.dispatchFetch({
        method: 'GET',
        url: 'https://example.invalid/api/weather',
        headers: new Headers(),
        mode: 'cors',
      }).promise!;
      assert.equal(apiRes.status, 503);
      assert.equal(apiRes.headers.get('Cache-Control'), 'no-store');
      assert.match(apiRes.headers.get('Content-Type') || '', /application\/json/i);

      const navRes = await sw.dispatchFetch({
        method: 'GET',
        url: 'https://example.invalid/map',
        headers: new Headers(),
        mode: 'navigate',
      }).promise!;
      assert.equal(navRes.status, 503);
      assert.equal(navRes.headers.get('Cache-Control'), 'no-store');
      assert.match(navRes.headers.get('Content-Type') || '', /text\/plain/i);
    });

    it('bypasses /sw.js/*, /nd-analytics.js/*, and encoded control characters (%00, %0d, %0a)', () => {
      const sw = loadSwSandbox();
      const bypassPaths = [
        '/sw.js',
        '/sw.js/probe',
        '/nd-analytics.js',
        '/nd-analytics.js/probe',
        '/api/weather%00.js',
        '/api/weather%0d%0aSet-Cookie:x',
        '/api/weather%09',
        '/api/%252e%252e/admin',
      ];
      for (const p of bypassPaths) {
        const res = sw.dispatchFetch({
          method: 'GET',
          url: `https://example.invalid${p}`,
          headers: new Headers(),
          mode: 'cors',
        });
        assert.equal(res.responded, false, `Expected SW bypass for ${p}`);
      }
    });

    it('restores the previous cached API entry if cache.put fails during LRU refresh', async () => {
      const store = new Map<string, Response>();
      const req = {
        method: 'GET',
        url: 'https://example.invalid/api/bike-data',
        headers: new Headers(),
        mode: 'cors',
      };
      const priorHeaders = new Headers({
        'Content-Type': 'application/json',
        'x-sw-cached-at': String(Date.now()),
      });
      store.set(req.url, new Response(JSON.stringify({ ok: 'prior' }), { status: 200, headers: priorHeaders }));

      let putAttempts = 0;
      const mockCache = {
        async match(r: any) {
          const hit = store.get(typeof r === 'string' ? r : r.url);
          return hit ? hit.clone() : undefined;
        },
        async delete(r: any) {
          return store.delete(typeof r === 'string' ? r : r.url);
        },
        async put(r: any, res: Response) {
          putAttempts += 1;
          // Fail the first put (new oversized response), allow restore put.
          if (putAttempts === 1) {
            throw new Error('QuotaExceededError');
          }
          store.set(typeof r === 'string' ? r : r.url, res);
        },
        async keys() {
          return Array.from(store.keys()).map((u) => ({ url: u }));
        },
      };

      const sw = loadSwSandbox({
        cachesImpl: {
          open: async () => mockCache,
          keys: async () => ['fb-bxl-api-v4'],
          delete: async () => false,
        },
        fetchImpl: async () => {
          const res = new Response(JSON.stringify({ ok: 'fresh' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
          Object.defineProperty(res, 'type', { value: 'basic' });
          return res;
        },
      });

      const liveRes = await sw.dispatchFetch(req).promise!;
      assert.equal(liveRes.status, 200);
      assert.deepEqual(await liveRes.json(), { ok: 'fresh' });

      const restored = store.get(req.url);
      assert.ok(restored, 'Previous cached entry must be restored when quota put fails');
      assert.deepEqual(await restored!.json(), { ok: 'prior' });
    });
  });

  describe('4. public/nd-analytics.js — PII regex parity with analytics.ts', () => {
    it('scrubs encoded emails, double-encoded JWTs, IPv6, and synthetic token shapes', () => {
      const { window: win, getTrackedEvents, cleanup } = loadNdAnalyticsSandbox('fb.netdev.be');
      try {
        const syntheticJwt = `eyJ${'a'.repeat(12)}%252e${'b'.repeat(12)}`;
        const syntheticEmail = `dummy%252btag%2540example%252einvalid`;
        const syntheticToken = `ghp_${'x'.repeat(24)}`;
        const syntheticIpv6 = '2001:db8::1';

        win.ndTrack('cta_click', { cta_id: syntheticJwt });
        win.ndTrack('cta_click', { cta_id: syntheticEmail });
        win.ndTrack('cta_click', { cta_id: syntheticToken });
        win.ndTrack('cta_click', { cta_id: syntheticIpv6 });
        win.ndTrack('cta_click', { cta_id: 'share-pulse' });

        const events = getTrackedEvents('cta_click');
        assert.equal(events.length, 5);
        assert.equal(events[0].params.cta_id, undefined);
        assert.equal(events[1].params.cta_id, undefined);
        assert.equal(events[2].params.cta_id, undefined);
        assert.equal(events[3].params.cta_id, undefined);
        assert.equal(events[4].params.cta_id, 'share-pulse');
      } finally {
        cleanup();
      }
    });
  });

  describe('5. Formatting, manifest PWA icons/shortcuts, types & architecture boundaries', () => {
    it('guards manifest.webmanifest icons and shortcuts to existing public assets and valid routes', () => {
      const manifestPath = path.resolve(process.cwd(), 'public', 'manifest.webmanifest');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.start_url, '/');
      assert.equal(manifest.scope, '/');
      assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
      for (const icon of manifest.icons) {
        const assetPath = path.resolve(process.cwd(), 'public', String(icon.src).replace(/^\//, ''));
        assert.ok(fs.existsSync(assetPath), `Missing manifest icon asset: ${icon.src}`);
      }
      assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length > 0);
      for (const sc of manifest.shortcuts) {
        assert.ok(typeof sc.url === 'string' && sc.url.startsWith('/'));
      }
    });

    it('keeps formatting/normalization helpers finite and safe on edge bounds', () => {
      assert.equal(formatAxisTick(-0.4), '0');
      assert.equal(formatAxisTick(999_950), '1M');
      assert.equal(formatPercentAxisTick(-0.04), '0%');
      assert.equal(computeSafeAxisUpperBound([NaN, Infinity, -5]), 10);
      assert.equal(neutralizeCsvFormula('\u000b=1+1'), "'\u000b=1+1");
      assert.equal(escapeCsvField(-0), '0');
      assert.equal(escapeCsvField(Infinity), '');
      const eco = calculateEcologicalImpact(NaN);
      assert.equal(eco.totalPassages, 0);
      assert.equal(eco.co2AvoidedKg, 0);
    });

    it('marks existing weather report stale on refresh failure in src/App.tsx', () => {
      const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.tsx'), 'utf8');
      const staleMarkMatches = appSrc.match(/source: prev\.source === 'fallback' \? 'fallback' : 'stale-cache'/g) ?? [];
      assert.equal(staleMarkMatches.length, 2, 'Both !res.ok and catch in fetchLiveBrusselsWeather should mark weather stale');
    });

    it('maintains type-level contracts in src/types.ts and zero server.ts imports from src/', () => {
      const allowedSources: readonly TelemetryCacheSource[] = [
        'memory',
        'disk',
        'gcs',
        'live',
        'synthetic',
        'reconciled',
      ];
      const sampleMap: LiveCounterMap = { CB1101: { day_cnt: 100, hour_cnt: 10 } };
      assert.equal(allowedSources.length, 6);
      assert.equal(sampleMap.CB1101.day_cnt, 100);

      // Compile-time assertions on exported API shapes
      const _typeCheck = (
        _a: AggregatedStatsResponse | null,
        _b: CorridorIntelligenceReport | null,
        _c: HistoricalCountsResponse | null,
      ) => [_a, _b, _c];
      assert.equal(_typeCheck(null, null, null).length, 3);

      const walk = (dir: string): string[] =>
        fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return walk(full);
          return /\.(ts|tsx|js|jsx)$/.test(entry.name) ? [full] : [];
        });
      for (const file of walk(path.resolve(process.cwd(), 'src'))) {
        const content = fs.readFileSync(file, 'utf8');
        assert.ok(!/from\s+['"][^'"]*server(?:\.ts|\.cjs|\.js)?['"]/.test(content), `Forbidden server import in ${file}`);
      }
    });
  });
});
