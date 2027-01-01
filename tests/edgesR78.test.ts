import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';

import {
  getActiveFocusTrapDepth,
  useFocusTrap,
} from '../src/hooks/useFocusTrap';
import {
  resolveLiveVoiceWsUrl,
  useLiveVoice,
  type UseLiveVoiceOptions,
} from '../src/hooks/useLiveVoice';
import {
  DocsTab,
  toSafeDocsHref,
} from '../src/components/DocsTab';
import { isSafeMarkdownHref } from '../src/components/GracqChatDrawer';
import { getSafeShareUrl } from '../src/components/ShareSnapshotModal';
import { buildCompareShareUrl } from '../src/components/StationDuelModal';
import { I18nProvider } from '../src/i18n/useI18n';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r78-react-leaflet';
const STUB_LEAFLET = 'virtual:r78-leaflet';
const STUB_CSS = 'virtual:r78-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet/dist/leaflet.css') return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', source: 'export default {};', shortCircuit: true };
  if (url === STUB_LEAFLET) return { format: 'module', source: 'export default { divIcon: (opts) => opts };', shortCircuit: true };
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      source: 'export const MapContainer = () => null; export const TileLayer = () => null; export const Marker = () => null; export const Popup = () => null; export const CircleMarker = () => null;',
      shortCircuit: true,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(STUB_LOADER)}`, import.meta.url);

const { isSafePhotoUrl, toSafeMarkerColor } = await import('../src/components/MapTab');

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for offline lifecycle tests
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}
interface CallbackSlot {
  deps: readonly unknown[] | undefined;
  fn: unknown;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function createHookRunner<TResult, TArg>(
  hookFn: (arg: TArg) => TResult,
  initialArg: TArg,
) {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: CallbackSlot[] = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let mounted = true;
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let currentArg = initialArg;
  let latestValue!: TResult;

  const dispatcher = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        if (!mounted) return;
        states[idx] =
          typeof next === 'function'
            ? (next as (prev: T) => T)(states[idx] as T)
            : next;
        render(currentArg);
      };
      return [states[idx] as T, setState] as const;
    },
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) {
      const idx = cbIdx++;
      const slot = callbacks[idx];
      if (!slot || depsChanged(slot.deps, deps)) {
        callbacks[idx] = { deps, fn };
      }
      return callbacks[idx].fn as T;
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const idx = effectIdx++;
      const slot = effects[idx];
      if (!slot || depsChanged(slot.deps, deps)) {
        effects[idx] = { deps, cleanup: slot?.cleanup };
        pendingEffects.push({ idx, fn });
      }
    },
  };

  function flushEffects() {
    while (pendingEffects.length > 0) {
      const item = pendingEffects.shift()!;
      const prevCleanup = effects[item.idx]?.cleanup;
      if (typeof prevCleanup === 'function') prevCleanup();
      effects[item.idx].cleanup = item.fn();
    }
  }

  function render(arg: TArg): TResult {
    currentArg = arg;
    stateIdx = 0;
    refIdx = 0;
    cbIdx = 0;
    effectIdx = 0;
    const internals = (
      React as unknown as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    if (!internals) throw new Error('React internals unavailable');
    const prevH = internals.H;
    internals.H = dispatcher;
    try {
      latestValue = hookFn(arg);
    } finally {
      internals.H = prevH;
    }
    flushEffects();
    return latestValue;
  }

  function unmount() {
    mounted = false;
    for (let i = effects.length - 1; i >= 0; i--) {
      const cleanup = effects[i]?.cleanup;
      if (typeof cleanup === 'function') {
        effects[i].cleanup = undefined;
        cleanup();
      }
    }
  }

  render(initialArg);
  return {
    get current() {
      return latestValue;
    },
    rerender: render,
    unmount,
  };
}

// ---------------------------------------------------------------------------
// Global restore helpers
// ---------------------------------------------------------------------------

const origWindow = (globalThis as Record<string, unknown>).window;
const origDocument = (globalThis as Record<string, unknown>).document;
const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
const origFetch = globalThis.fetch;
const origWebSocket = (globalThis as Record<string, unknown>).WebSocket;

function restoreGlobals() {
  if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
  else (globalThis as Record<string, unknown>).window = origWindow;
  if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
  else (globalThis as Record<string, unknown>).document = origDocument;
  if (origHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
  else (globalThis as Record<string, unknown>).HTMLElement = origHTMLElement;
  globalThis.fetch = origFetch;
  if (origWebSocket === undefined) delete (globalThis as Record<string, unknown>).WebSocket;
  else (globalThis as Record<string, unknown>).WebSocket = origWebSocket;
}

afterEach(() => {
  restoreGlobals();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R78] useFocusTrap partial window rAF guards', () => {
  it('focuses synchronously without throwing when requestAnimationFrame/cancelAnimationFrame are missing', () => {
    class MockEl {
      isConnected = true;
      tabIndex = 0;
      focused = false;
      attrs = new Map<string, string>();
      hasAttribute(name: string) {
        return this.attrs.has(name);
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      }
      setAttribute(name: string, val: string) {
        this.attrs.set(name, val);
      }
      contains(target: unknown) {
        return target === this;
      }
      closest() {
        return null;
      }
      matches() {
        return false;
      }
      getClientRects() {
        return [{ width: 100, height: 40 }];
      }
      querySelectorAll() {
        return [btn];
      }
      focus() {
        this.focused = true;
      }
    }

    const btn = new MockEl();
    const container = new MockEl();
    const listeners = new Map<string, Set<EventListener>>();

    (globalThis as Record<string, unknown>).HTMLElement = MockEl;
    (globalThis as Record<string, unknown>).document = {
      activeElement: null,
      body: {},
      documentElement: {},
    };
    (globalThis as Record<string, unknown>).window = {
      addEventListener(type: string, fn: EventListener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        listeners.get(type)?.delete(fn);
      },
      getComputedStyle() {
        return { display: 'block', visibility: 'visible' };
      },
      // Intentionally omit requestAnimationFrame and cancelAnimationFrame
    };

    const startDepth = getActiveFocusTrapDepth();
    const containerRef = { current: container as unknown as HTMLElement };
    const runner = createHookRunner(
      (isOpen: boolean) => useFocusTrap({ isOpen, containerRef }),
      true,
    );

    assert.equal(getActiveFocusTrapDepth(), startDepth + 1);
    assert.equal(btn.focused, true, 'must focus initial element synchronously when rAF is absent');
    assert.equal(listeners.get('keydown')?.size, 1);

    runner.rerender(false);
    assert.equal(getActiveFocusTrapDepth(), startDepth);
    assert.equal(listeners.get('keydown')?.size ?? 0, 0);

    runner.unmount();
    assert.equal(getActiveFocusTrapDepth(), startDepth);
  });
});

describe('[BFBS-HARDEN-R78] useLiveVoice AbortSignal cleanup for /api/voice-config', () => {
  it('skips fetching /api/voice-config when caller signal is already aborted', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('should not be called');
    }) as typeof fetch;

    const controller = new AbortController();
    controller.abort();
    const url = await resolveLiveVoiceWsUrl('en', controller.signal);
    assert.equal(fetchCalls, 0);
    assert.match(url, /^wss?:\/\/localhost\/live\?lang=en$/);
  });

  it('aborts in-flight /api/voice-config fetch immediately on disconnect()', async () => {
    let observedSignal: AbortSignal | undefined;
    let resolveFetch!: (val: Response) => void;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        resolveFetch = resolve;
        init?.signal?.addEventListener(
          'abort',
          () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
          { once: true },
        );
      });
    }) as typeof fetch;

    class MockWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = MockWebSocket.OPEN;
      constructor(_url: string) {
        throw new Error('WebSocket should not open after disconnect during config fetch');
      }
    }

    (globalThis as Record<string, unknown>).window = {
      location: { protocol: 'https:', host: 'example.test' },
    };
    (globalThis as Record<string, unknown>).WebSocket = MockWebSocket;

    const runner = createHookRunner(
      (opts: UseLiveVoiceOptions) => useLiveVoice(opts),
      { lang: 'en' },
    );

    const connectPromise = runner.current.connect();
    await Promise.resolve();
    assert.ok(observedSignal, 'expected AbortSignal to be passed to /api/voice-config');
    assert.equal(observedSignal!.aborted, false);

    runner.current.disconnect();
    assert.equal(observedSignal!.aborted, true, 'disconnect() must abort pending voice-config fetch');

    resolveFetch?.(new Response('{}', { status: 200 }));
    await connectPromise;
    assert.equal(runner.current.isConnected, false);
    runner.unmount();
  });
});

describe('[BFBS-HARDEN-R78] DocsTab URL hardening & script lifecycle recovery', () => {
  it('toSafeDocsHref rejects schemeless http(s):, embedded credentials, and empty mailto:', () => {
    assert.equal(toSafeDocsHref('https://example.org/docs'), 'https://example.org/docs');
    assert.equal(toSafeDocsHref('http://localhost:3000/api'), 'http://localhost:3000/api');
    assert.equal(toSafeDocsHref('mailto:ops@example.org'), 'mailto:ops@example.org');
    assert.equal(toSafeDocsHref('/api-docs/openapi.json'), '/api-docs/openapi.json');
    assert.equal(toSafeDocsHref('#section'), '#section');

    assert.equal(toSafeDocsHref('https:evil.example'), '#');
    assert.equal(toSafeDocsHref('http:evil.example'), '#');
    assert.equal(toSafeDocsHref('https://user:pass@example.org/api'), '#');
    assert.equal(toSafeDocsHref('https://token@example.org/api'), '#');
    assert.equal(toSafeDocsHref('mailto:'), '#');
    assert.equal(toSafeDocsHref('mailto:   '), '#');
    assert.equal(toSafeDocsHref('mailto:?subject=test'), '#');
  });

  it('tracks data-swagger-load-state and cleans up scripts failing after unmount', () => {
    type Listener = () => void;
    class MockNode {
      tagName: string;
      id = '';
      src = '';
      href = '';
      rel = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      attrs = new Map<string, string>();
      listeners = new Map<string, Set<Listener>>();
      children: MockNode[] = [];
      parentNode: MockNode | null = null;
      constructor(tag: string) {
        this.tagName = tag.toUpperCase();
      }
      setAttribute(name: string, val: string) {
        this.attrs.set(name, val);
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      }
      addEventListener(type: string, fn: Listener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      removeEventListener(type: string, fn: Listener) {
        this.listeners.get(type)?.delete(fn);
      }
      dispatch(type: string) {
        for (const fn of Array.from(this.listeners.get(type) ?? [])) {
          this.listeners.get(type)?.delete(fn);
          fn();
        }
      }
      appendChild(child: MockNode) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      }
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
          this.parentNode = null;
        }
      }
      querySelectorAll() {
        return [];
      }
    }

    const head = new MockNode('head');
    const getById = (id: string) => head.children.find((c) => c.id === id) ?? null;
    (globalThis as Record<string, unknown>).document = {
      head,
      getElementById: getById,
      createElement: (tag: string) => new MockNode(tag),
    };
    (globalThis as Record<string, unknown>).window = {};

    const internals = (
      React as unknown as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
    const savedH = internals.H;
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    const effects: EffectSlot[] = [];
    let si = 0;
    let ri = 0;
    let ei = 0;
    const runQueue: Array<{ idx: number; fn: () => (() => void) | void }> = [];

    const mockDispatcher = {
      useState<T>(init: T | (() => T)) {
        const idx = si++;
        if (!(idx in states)) states[idx] = typeof init === 'function' ? (init as () => T)() : init;
        return [states[idx] as T, (v: T) => { states[idx] = v; }] as const;
      },
      useRef<T>(init: T) {
        const idx = ri++;
        if (!(idx in refs)) refs[idx] = { current: init };
        return refs[idx] as { current: T };
      },
      useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
        const idx = ei++;
        if (!effects[idx] || depsChanged(effects[idx].deps, deps)) {
          effects[idx] = { deps, cleanup: effects[idx]?.cleanup };
          runQueue.push({ idx, fn });
        }
      },
      useContext() {
        return { lang: 'en', t: (k: string) => k };
      },
    };

    const mount = () => {
      si = 0;
      ri = 0;
      ei = 0;
      internals.H = mockDispatcher;
      try {
        DocsTab({ isDark: false, cardBgClass: '' });
      } finally {
        internals.H = savedH;
      }
      while (runQueue.length > 0) {
        const q = runQueue.shift()!;
        const prevCleanup = effects[q.idx].cleanup;
        if (typeof prevCleanup === 'function') prevCleanup();
        effects[q.idx].cleanup = q.fn();
      }
    };

    const cleanupAll = () => {
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') {
          const fn = slot.cleanup;
          slot.cleanup = undefined;
          fn();
        }
      }
    };

    mount();
    const bundle1 = getById('swagger-ui-bundle-js');
    assert.ok(bundle1, 'expected bundle script to be appended');
    assert.equal(bundle1!.getAttribute('data-swagger-load-state'), 'loading');

    // Unmount before script finishes loading; onload/onerror cleared
    cleanupAll();
    assert.equal(bundle1!.onload, null);
    assert.equal(bundle1!.onerror, null);

    // Browser fires DOM error event after unmount -> persistent {once:true} listener removes dead tag
    bundle1!.dispatch('error');
    assert.equal(getById('swagger-ui-bundle-js'), null, 'dead script must be removed after unmount error');

    // Remount creates a fresh script tag instead of hanging forever
    states.length = 0;
    refs.length = 0;
    effects.length = 0;
    mount();
    const bundle2 = getById('swagger-ui-bundle-js');
    assert.ok(bundle2 && bundle2 !== bundle1, 'remount must inject a fresh bundle script');
    assert.equal(bundle2!.getAttribute('data-swagger-load-state'), 'loading');
    cleanupAll();

    // Remount onto a loaded script whose global is still missing must fail fast to 'error'
    bundle2!.setAttribute('data-swagger-load-state', 'loaded');
    states.length = 0;
    refs.length = 0;
    effects.length = 0;
    mount();
    assert.equal(states[0], 'error', 'must fail fast to error when loaded script lacks global');
    cleanupAll();

    // Sanity check DocsTab export with provider context
    assert.ok(React.createElement(I18nProvider, null, React.createElement(DocsTab, { isDark: false, cardBgClass: '' })));
  });

  it('DocsTab fails fast when remounting onto a loaded script whose global is still missing', () => {
    const src = fs.readFileSync(path.resolve('src/components/DocsTab.tsx'), 'utf8');
    assert.match(src, /getScriptLoadState\(existingBundle\) === 'loaded'/);
    assert.match(src, /getScriptLoadState\(existingPreset\) === 'loaded'/);
    assert.match(src, /attachScriptLifecycleGuards/);
  });
});

describe('[BFBS-HARDEN-R78] URL & CSS XSS hardening across Gracq, Share, Duel, Map & Analytics', () => {
  it('isSafeMarkdownHref rejects schemeless http(s): and embedded credentials', () => {
    assert.equal(isSafeMarkdownHref('https://example.org/path'), true);
    assert.equal(isSafeMarkdownHref('http://localhost:3000/docs'), true);
    assert.equal(isSafeMarkdownHref('mailto:info@example.org'), true);

    assert.equal(isSafeMarkdownHref('https:evil.example'), false);
    assert.equal(isSafeMarkdownHref('http:evil.example'), false);
    assert.equal(isSafeMarkdownHref('https://user:pass@example.org/'), false);
    assert.equal(isSafeMarkdownHref('http://admin@example.org/'), false);
    assert.equal(isSafeMarkdownHref('mailto:?subject=hi'), false);
  });

  it('getSafeShareUrl rejects control chars and embedded credentials', () => {
    assert.equal(
      getSafeShareUrl('https://example.org/map?lang=en'),
      'https://example.org/map?lang=en',
    );
    assert.equal(
      getSafeShareUrl('https://example.org/\r\nX-Injected: 1'),
      'https://fb.netdev.be',
    );
    assert.equal(
      getSafeShareUrl('https://user:secret@example.org/map'),
      'https://fb.netdev.be',
    );
    assert.equal(getSafeShareUrl('https:evil.example'), 'https://fb.netdev.be');
  });

  it('buildCompareShareUrl rejects control chars, schemeless http(s):, and embedded credentials', () => {
    assert.equal(
      buildCompareShareUrl('CB1142', 'CB1101', 'https://example.org/hotspots?lang=fr'),
      'https://example.org/hotspots?lang=fr&compare=CB1142%2CCB1101',
    );
    assert.match(
      buildCompareShareUrl('CB1142', 'CB1101', 'https://user:pass@example.org/hotspots'),
      /^\?compare=CB1142%2CCB1101$/,
    );
    assert.match(
      buildCompareShareUrl('CB1142', 'CB1101', 'https://example.org/\n/hotspots'),
      /^\?compare=CB1142%2CCB1101$/,
    );
    assert.match(
      buildCompareShareUrl('CB1142', 'CB1101', 'https:evil.example'),
      /^\?compare=CB1142%2CCB1101$/,
    );
  });

  it('MapTab toSafeMarkerColor rejects invalid 5-digit and 7-digit hex strings', () => {
    assert.equal(toSafeMarkerColor('#abc'), '#abc');
    assert.equal(toSafeMarkerColor('#abcd'), '#abcd');
    assert.equal(toSafeMarkerColor('#10b981'), '#10b981');
    assert.equal(toSafeMarkerColor('#10b981cc'), '#10b981cc');

    assert.equal(toSafeMarkerColor('#12345'), '#10b981');
    assert.equal(toSafeMarkerColor('#1234567'), '#10b981');
  });

  it('MapTab isSafePhotoUrl rejects traversal segments, backslashes, and embedded credentials', () => {
    assert.equal(isSafePhotoUrl('/images/counters/CB1142.webp'), true);
    assert.equal(isSafePhotoUrl('https://example.org/photo.webp'), true);
    assert.equal(isSafePhotoUrl('http://example.org/photo.webp'), true);

    assert.equal(isSafePhotoUrl('/images/../api/internal'), false);
    assert.equal(isSafePhotoUrl('/images/foo\\bar.webp'), false);
    assert.equal(isSafePhotoUrl('https://user:pass@example.org/photo.webp'), false);
    assert.equal(isSafePhotoUrl('https:evil.example/photo.webp'), false);
  });

  it('AnalyticsTab guards blob URL creation/append failures, GracqChatDrawer guards matchMedia null, and MapTab guards IME/AltGraph', () => {
    const analyticsSrc = fs.readFileSync(path.resolve('src/components/AnalyticsTab.tsx'), 'utf8');
    assert.match(analyticsSrc, /let didScheduleRevoke = false;/);
    assert.match(analyticsSrc, /if \(!didScheduleRevoke\)/);

    const gracqSrc = fs.readFileSync(path.resolve('src/components/GracqChatDrawer.tsx'), 'utf8');
    assert.match(gracqSrc, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\?\.matches/);

    const mapSrc = fs.readFileSync(path.resolve('src/components/MapTab.tsx'), 'utf8');
    assert.match(mapSrc, /e\.nativeEvent\?\.keyCode === 229/);
    assert.match(mapSrc, /e\.getModifierState\('AltGraph'\)/);
  });
});
