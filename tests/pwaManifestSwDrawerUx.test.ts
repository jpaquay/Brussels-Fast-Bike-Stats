import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  GracqChatDrawer,
  type GracqChatDrawerProps,
} from '../src/components/GracqChatDrawer';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
  LANG_LOCALES,
  MONTH_LABELS,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
} from '../src/i18n/translations';

const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 24, `PNG file too small: ${filePath}`);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function createSwHarness() {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();
  const fetchCalls: string[] = [];

  const getBucket = (name: string) => {
    let bucket = store.get(name);
    if (!bucket) {
      bucket = new Map<string, Response>();
      store.set(name, bucket);
    }
    return bucket;
  };

  const toKey = (req: string | { url: string }) => (typeof req === 'string' ? req : req.url);

  let fetchImpl: (req: Request) => Promise<Response> = async (req) => {
    const res = new Response(`body:${req.url}`, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
    Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
    return res;
  };

  const makeBasicResponse = (
    body: BodyInit | null,
    init?: ResponseInit,
    extra: { redirected?: boolean } = {},
  ) => {
    const res = new Response(body, init);
    Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
    if (extra.redirected) {
      Object.defineProperty(res, 'redirected', { value: true, configurable: true });
    }
    return res;
  };

  const cachesMock = {
    async open(name: string) {
      const bucket = getBucket(name);
      return {
        async addAll(urls: string[]) {
          for (const url of urls) {
            const res = await fetchImpl(new Request(`https://fb.netdev.be${url}`));
            bucket.set(`https://fb.netdev.be${url}`, res.clone());
          }
        },
        async keys() {
          return Array.from(bucket.keys()).map((url) => ({ url }));
        },
        async match(req: string | { url: string }) {
          const hit = bucket.get(toKey(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req: string | { url: string }, res: Response) {
          bucket.set(toKey(req), res.clone());
        },
        async delete(req: string | { url: string }) {
          return bucket.delete(toKey(req));
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  const sandbox = {
    self: {
      location: { origin: 'https://fb.netdev.be' },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: cachesMock,
    fetch: (req: Request) => {
      fetchCalls.push(req.url);
      return fetchImpl(req);
    },
    Headers,
    Response,
    URL,
    Date,
    Number,
  };

  const swCode = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });

  return {
    store,
    fetchCalls,
    makeBasicResponse,
    setFetchImpl(fn: (req: Request) => Promise<Response>) {
      fetchImpl = fn;
    },
    async dispatchInstall() {
      const handler = listeners.get('install');
      assert.ok(handler, 'sw.js must register install listener');
      const tasks: Promise<unknown>[] = [];
      handler({ waitUntil: (p: Promise<unknown>) => tasks.push(p) });
      await Promise.all(tasks);
    },
    async dispatchFetch(
      url: string,
      options: { method?: string; mode?: RequestMode } = {},
    ): Promise<Response | null> {
      const handler = listeners.get('fetch');
      assert.ok(handler, 'sw.js must register fetch listener');
      const req = {
        url,
        method: options.method ?? 'GET',
        mode: options.mode ?? 'cors',
        headers: new Headers(),
      };
      let responsePromise: Promise<Response> | null = null;
      const bgTasks: Promise<unknown>[] = [];
      handler({
        request: req,
        respondWith(p: Promise<Response>) {
          responsePromise = p;
        },
        waitUntil(p: Promise<unknown>) {
          bgTasks.push(p);
        },
      });
      if (!responsePromise) return null;
      const res = await responsePromise;
      await Promise.all(bgTasks);
      return res;
    },
  };
}

function makeI18nValue(lang: SupportedLang): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (num, options) => num.toLocaleString(locale, options),
    getMonthShort: (monthIdx) => MONTH_LABELS[lang][monthIdx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (commune) => localizeCommuneForLang(lang, commune),
    localizeDayShort: (dayKey) => localizeDayShortForLang(lang, dayKey),
    localizeMonthFull: (monthIdx) => localizeMonthFullForLang(lang, monthIdx),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
    localizeWeatherCondition: (condition) => localizeWeatherConditionForLang(lang, condition),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
  };
}

interface EffectRecord {
  deps?: readonly unknown[];
  callback: () => void | (() => void);
  cleanup?: () => void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function createDrawerHarness(lang: SupportedLang = 'en') {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps?: readonly unknown[]; value: unknown }> = [];
  const callbacks: Array<{ deps?: readonly unknown[]; fn: unknown }> = [];
  const effects: EffectRecord[] = [];
  const i18nValue = makeI18nValue(lang);

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const render = (
    props: GracqChatDrawerProps,
    domRefs?: { chatEndEl?: unknown },
  ): React.ReactNode => {
    let cursor = 0;
    const pendingEffects: EffectRecord[] = [];
    const orderedRefs: Array<{ current: unknown }> = [];
    const prevDispatcher = internals.H;

    internals.H = {
      useContext: () => i18nValue,
      useState: <T,>(initial: T | (() => T)) => {
        const idx = cursor++;
        if (!(idx in states)) {
          states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
        }
        const setState = (next: T | ((prev: T) => T)) => {
          states[idx] =
            typeof next === 'function' ? (next as (prev: T) => T)(states[idx] as T) : next;
        };
        return [states[idx] as T, setState];
      },
      useRef: <T,>(initial: T) => {
        const idx = cursor++;
        if (!(idx in refs)) refs[idx] = { current: initial };
        orderedRefs.push(refs[idx]);
        return refs[idx] as { current: T };
      },
      useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = memos[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          const value = factory();
          memos[idx] = { deps, value };
          return value;
        }
        return prev.value as T;
      },
      useCallback: <T,>(fn: T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = callbacks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          callbacks[idx] = { deps, fn };
          return fn;
        }
        return prev.fn as T;
      },
      useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = effects[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          const rec: EffectRecord = { deps, callback, cleanup: prev?.cleanup };
          effects[idx] = rec;
          pendingEffects.push(rec);
        }
      },
    };

    let tree: React.ReactNode;
    try {
      tree = GracqChatDrawer(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    if (domRefs?.chatEndEl !== undefined && orderedRefs[2]) {
      orderedRefs[2].current = domRefs.chatEndEl;
    }

    for (const rec of pendingEffects) {
      if (rec.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
      const res = rec.callback();
      if (typeof res === 'function') rec.cleanup = res;
    }
    return tree;
  };

  const unmount = () => {
    for (const rec of effects) {
      if (rec?.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
    }
  };

  return { render, unmount };
}

function findElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (node === null || node === undefined || typeof node === 'boolean') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) acc.push(el);
    findElements(el.props.children as React.ReactNode, predicate, acc);
  }
  return acc;
}

function withWindow<T>(mockWindow: Record<string, unknown>, fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const had = Object.prototype.hasOwnProperty.call(g, 'window');
  const prev = Object.getOwnPropertyDescriptor(g, 'window');
  Object.defineProperty(g, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  try {
    return fn();
  } finally {
    if (had && prev) Object.defineProperty(g, 'window', prev);
    else delete g.window;
  }
}

describe('PWA manifest.webmanifest metadata & shortcut parity', () => {
  it('declares dir, display_override, prefer_related_applications, and valid /map + /hotspots + /analytics shortcuts', () => {
    const manifestPath = path.join(PUBLIC_DIR, 'manifest.webmanifest');
    assert.equal(
      fs.existsSync(path.join(PUBLIC_DIR, 'manifest.json')),
      false,
      'Canonical manifest is public/manifest.webmanifest; avoid duplicate public/manifest.json',
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      start_url: string;
      scope: string;
      lang: string;
      dir: string;
      display: string;
      display_override: string[];
      prefer_related_applications: boolean;
      theme_color: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
      shortcuts: Array<{
        name: string;
        short_name: string;
        description: string;
        url: string;
        icons: Array<{ src: string; sizes: string; type: string }>;
      }>;
    };

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'firebase.json'), 'utf8'));
    const rewriteSources = new Set<string>(
      (fbConfig.hosting[0].rewrites as Array<{ source: string }>).map((r) => r.source),
    );

    assert.equal(manifest.id, '/');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.lang, 'en');
    assert.equal(manifest.dir, 'ltr');
    assert.equal(manifest.prefer_related_applications, false);
    assert.equal(manifest.display, 'standalone');
    assert.deepEqual(manifest.display_override, ['standalone', 'minimal-ui']);
    assert.match(indexHtml, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);

    const metaTheme = /<meta\s+name="theme-color"\s+content="(#[0-9a-fA-F]{6})"\s*\/>/.exec(
      indexHtml,
    )?.[1];
    assert.equal(manifest.theme_color, metaTheme);

    for (const icon of manifest.icons) {
      const dims = readPngDimensions(path.join(PUBLIC_DIR, icon.src.slice(1)));
      assert.equal(`${dims.width}x${dims.height}`, icon.sizes);
      assert.equal(icon.type, 'image/png');
      assert.match(icon.purpose, /^(any|maskable)$/);
    }

    const urls = new Set(manifest.shortcuts.map((s) => s.url));
    assert.ok(urls.has('/hotspots'));
    assert.ok(urls.has('/analytics'));
    assert.ok(urls.has('/map'));
    for (const shortcut of manifest.shortcuts) {
      assert.ok(shortcut.name.trim().length > 0);
      assert.ok(shortcut.short_name.trim().length > 0);
      assert.ok(shortcut.description.trim().length > 0);
      assert.ok(rewriteSources.has(shortcut.url), `Shortcut ${shortcut.url} missing SPA rewrite`);
      for (const icon of shortcut.icons) {
        const dims = readPngDimensions(path.join(PUBLIC_DIR, icon.src.slice(1)));
        assert.equal(`${dims.width}x${dims.height}`, icon.sizes);
      }
    }
  });
});

describe('public/sw.js offline shell, bypass normalization & cache poisoning guards', () => {
  it('precaches /boot.css alongside core app shell assets', async () => {
    const sw = createSwHarness();
    await sw.dispatchInstall();
    const staticCache = sw.store.get('fb-bxl-static-v4');
    assert.ok(staticCache);
    for (const asset of ['/', '/boot.css', '/manifest.webmanifest', '/favicon.png']) {
      assert.ok(fs.existsSync(path.join(PUBLIC_DIR, asset === '/' ? 'manifest.webmanifest' : asset.slice(1))));
      assert.ok(staticCache.has(`https://fb.netdev.be${asset}`), `Expected ${asset} precached`);
    }
  });

  it('bypasses double-encoded and duplicate-slash sensitive paths without calling fetch', async () => {
    const sw = createSwHarness();
    const bypassPaths = [
      '/api/%2561dmin/backfill',
      '/api/%2563hat',
      '/api//admin/cache',
      '/api//chat',
      '//live',
      '/api///healthz',
    ];
    for (const p of bypassPaths) {
      assert.equal(
        await sw.dispatchFetch(`https://fb.netdev.be${p}`),
        null,
        `Expected SW bypass for ${p}`,
      );
    }
    assert.equal(sw.fetchCalls.length, 0);
  });

  it('does not cache redirected responses or HTTP 200 HTML payloads on /api/* routes', async () => {
    const sw = createSwHarness();

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }, { redirected: true }),
    );
    const redirectedApi = await sw.dispatchFetch('https://fb.netdev.be/api/redirected');
    assert.equal(redirectedApi?.status, 200);
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/redirected'), false);

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse('<html>SPA fallback</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }, { redirected: true }),
    );
    await sw.dispatchFetch('https://fb.netdev.be/old-route', { mode: 'navigate' });
    assert.equal(sw.store.get('fb-bxl-static-v4')?.has('https://fb.netdev.be/'), false);

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse('<html>not json</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );
    const htmlApi = await sw.dispatchFetch('https://fb.netdev.be/api/unknown-html');
    assert.equal(htmlApi?.status, 200);
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/unknown-html'), false);
  });

  it('evicts previously cached API and SWR static entries when upstream returns Vary: *', async () => {
    const sw = createSwHarness();

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ v: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await sw.dispatchFetch('https://fb.netdev.be/api/vary-evict');
    await sw.dispatchFetch('https://fb.netdev.be/images/counters/CB1101.webp');
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/vary-evict'), true);
    assert.equal(
      sw.store.get('fb-bxl-static-v4')?.has('https://fb.netdev.be/images/counters/CB1101.webp'),
      true,
    );

    sw.setFetchImpl(async () =>
      sw.makeBasicResponse(JSON.stringify({ v: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', Vary: 'Accept-Encoding, *' },
      }),
    );
    await sw.dispatchFetch('https://fb.netdev.be/api/vary-evict');
    await sw.dispatchFetch('https://fb.netdev.be/images/counters/CB1101.webp');
    assert.equal(sw.store.get('fb-bxl-api-v4')?.has('https://fb.netdev.be/api/vary-evict'), false);
    assert.equal(
      sw.store.get('fb-bxl-static-v4')?.has('https://fb.netdev.be/images/counters/CB1101.webp'),
      false,
    );
  });
});

describe('GracqChatDrawer keyboard focus, live-region & reduced-motion UX', () => {
  it('exposes dialog tabIndex=-1, focus-visible rings on all buttons, distinct input aria-label, and aria-relevant log', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(GracqChatDrawer, { isOpen: true, onClose: () => {}, isDark: true }),
      ),
    );

    assert.match(html, /role="dialog"[^>]*tabindex="-1"/i);
    assert.match(html, /role="log"[^>]*aria-relevant="additions text"/);
    assert.match(html, /<input[^>]*autoComplete="off"/i);
    assert.match(html, /<input[^>]*enterKeyHint="send"/i);
    assert.ok(
      html.includes(`aria-label="${translate('en', 'gracqPlaceholderChat')}"`),
      'Input aria-label must match chat mode placeholder instead of duplicating log label',
    );

    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    assert.ok(buttons.length >= 5);
    for (const btn of buttons) {
      assert.match(btn, /focus-visible:ring-2/, `Button missing focus-visible ring: ${btn}`);
    }
  });

  it('announces mode changes via sr-only polite status region and updates input aria-label per mode', () => {
    const harness = createDrawerHarness('en');
    const props: GracqChatDrawerProps = { isOpen: true, onClose: () => {}, isDark: false };

    let tree = harness.render(props);
    const getStatusNode = (t: React.ReactNode) =>
      findElements(
        t,
        (el) =>
          el.props.role === 'status' &&
          typeof el.props.className === 'string' &&
          el.props.className.includes('sr-only'),
      )[0];
    const getInput = (t: React.ReactNode) => findElements(t, (el) => el.type === 'input')[0];

    assert.equal(getStatusNode(tree).props['aria-live'], 'polite');
    assert.equal(getStatusNode(tree).props['aria-atomic'], 'true');
    assert.equal(getStatusNode(tree).props.children, '');
    assert.equal(getInput(tree).props['aria-label'], translate('en', 'gracqPlaceholderChat'));

    const mapBtn = findElements(
      tree,
      (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'mapsGrounding'),
    )[0];
    (mapBtn.props.onClick as () => void)();
    tree = harness.render(props);
    assert.equal(getStatusNode(tree).props.children, translate('en', 'mapsGrounding'));
    assert.equal(getInput(tree).props['aria-label'], translate('en', 'gracqPlaceholderMap'));

    const imgBtn = findElements(
      tree,
      (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'generateImage'),
    )[0];
    (imgBtn.props.onClick as () => void)();
    tree = harness.render(props);
    assert.equal(getStatusNode(tree).props.children, translate('en', 'generateImage'));
    assert.equal(getInput(tree).props['aria-label'], translate('en', 'gracqPlaceholderImage'));

    harness.unmount();
  });

  it('respects prefers-reduced-motion when scrolling chat messages into view', () => {
    const scrollCalls: unknown[] = [];
    const chatEndEl = { scrollIntoView: (opts: unknown) => scrollCalls.push(opts) };

    withWindow(
      {
        matchMedia: (query: string) => ({
          matches: query === '(prefers-reduced-motion: reduce)',
        }),
      },
      () => {
        const harness = createDrawerHarness('en');
        harness.render({ isOpen: true, onClose: () => {}, isDark: true }, { chatEndEl });
        harness.unmount();
      },
    );

    withWindow(
      {
        matchMedia: () => ({ matches: false }),
      },
      () => {
        const harness = createDrawerHarness('en');
        harness.render({ isOpen: true, onClose: () => {}, isDark: true }, { chatEndEl });
        harness.unmount();
      },
    );

    assert.deepEqual(scrollCalls, [{ behavior: 'auto' }, { behavior: 'smooth' }]);
  });
});
