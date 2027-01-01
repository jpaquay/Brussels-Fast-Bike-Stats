import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.SKIP_STANDALONE_START = '1';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r91-react-leaflet';
const STUB_LEAFLET = 'virtual:r91-leaflet';
const STUB_CSS = 'virtual:r91-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet/dist/leaflet.css') return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      source: 'export default { divIcon: (opts) => opts };',
      shortCircuit: true,
    };
  }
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

register(`data:text/javascript;base64,${Buffer.from(STUB_LOADER).toString('base64')}`);

const { resolvePrimaryCompareId } = await import('../src/App');
const { useFocusTrap, getActiveFocusTrapDepth } = await import('../src/hooks/useFocusTrap');
const { resolveLiveVoiceWsUrl } = await import('../src/hooks/useLiveVoice');
const { RideabilityCard, SPARKLINE_HEIGHT } = await import('../src/components/RideabilityCard');
const { createBikeCounterIcon } = await import('../src/components/MapTab');
const { CounterDetails } = await import('../src/components/CounterDetails');
const { STATIONS } = await import('../src/data/stations');
import type { BrusselsWeatherReport } from '../src/services/weatherEngine';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for offline useFocusTrap behavior verification
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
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

function createHookRunner() {
  const refs: Array<{ current: unknown }> = [];
  const effects: EffectSlot[] = [];
  let refIdx = 0;
  let effectIdx = 0;

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: {
        H: Record<string, unknown> | null;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  assert.ok(internals, 'React 19 internals required for hook runner');

  const dispatcher = {
    useRef<T>(initial: T) {
      const i = refIdx++;
      if (!refs[i]) refs[i] = { current: initial };
      return refs[i] as { current: T };
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const i = effectIdx++;
      const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        if (prev?.cleanup) prev.cleanup();
        effects[i] = { deps, cleanup: fn() };
      }
    },
  };

  return {
    render<T>(fn: () => T): T {
      const prevH = internals.H;
      refIdx = 0;
      effectIdx = 0;
      internals.H = dispatcher;
      try {
        return fn();
      } finally {
        internals.H = prevH;
      }
    },
    unmount() {
      for (const slot of effects) {
        if (slot?.cleanup) {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

function makeMockElement(opts?: {
  tagName?: string;
  isConnected?: boolean;
  disabled?: boolean;
  ariaHidden?: string | null;
  visible?: boolean;
  focusLog?: string[];
  label?: string;
}) {
  const attrs = new Map<string, string>();
  if (opts?.disabled) attrs.set('disabled', '');
  if (opts?.ariaHidden) attrs.set('aria-hidden', opts.ariaHidden);
  const label = opts?.label ?? 'el';
  const el = {
    tagName: opts?.tagName ?? 'BUTTON',
    isConnected: opts?.isConnected ?? true,
    tabIndex: 0,
    hasAttribute: (name: string) => attrs.has(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, val: string) => {
      attrs.set(name, val);
    },
    matches: (sel: string) => (sel === ':disabled' ? attrs.has('disabled') : false),
    closest: () => null,
    getClientRects: () => (opts?.visible === false ? [] : [{}]),
    contains: (target: unknown) => target === el,
    querySelectorAll: () => [],
    focus: () => {
      opts?.focusLog?.push(label);
    },
  };
  return el as unknown as HTMLElement;
}

describe('Round 91 edge-case hardening', () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origDocument = (globalThis as { document?: unknown }).document;
  const origHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
  const origFetch = globalThis.fetch;

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDocument;
    }
    if (origHTMLElement === undefined) {
      delete (globalThis as { HTMLElement?: unknown }).HTMLElement;
    } else {
      (globalThis as { HTMLElement?: unknown }).HTMLElement = origHTMLElement;
    }
    globalThis.fetch = origFetch;
  });

  describe('App.resolvePrimaryCompareId', () => {
    it('keeps explicitly selected station as primary compare target', () => {
      assert.equal(resolvePrimaryCompareId('CEK18', 'CB1142'), 'CEK18');
      assert.equal(resolvePrimaryCompareId('CB1142', 'CB1101'), 'CB1142');
    });

    it('avoids CB1142 vs CB1142 self-comparison when no station is selected', () => {
      assert.equal(resolvePrimaryCompareId('', 'CB1142'), 'CB1101');
      assert.equal(resolvePrimaryCompareId('', 'CB1101'), 'CB1142');
      assert.equal(resolvePrimaryCompareId('', 'CEK18'), 'CB1142');
    });
  });

  describe('useFocusTrap R91 keyboard & detached initialFocusRef guards', () => {
    it('ignores AltGraph+Escape and handles throwing getModifierState safely', () => {
      const listeners: Array<(e: KeyboardEvent) => void> = [];
      let closeCalls = 0;

      const btn = makeMockElement({ label: 'btn' });
      const container = {
        ...makeMockElement({ tagName: 'DIV', label: 'container' }),
        contains: (t: unknown) => t === container || t === btn,
        querySelectorAll: () => [btn],
      } as unknown as HTMLElement;

      class MockHTMLElement {}
      (globalThis as { HTMLElement?: unknown }).HTMLElement = MockHTMLElement;
      (globalThis as { document?: unknown }).document = {
        activeElement: btn,
        body: {},
        documentElement: {},
      };
      (globalThis as { window?: unknown }).window = {
        addEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          if (type === 'keydown') listeners.push(fn);
        },
        removeEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          const idx = listeners.indexOf(fn);
          if (idx !== -1) listeners.splice(idx, 1);
        },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      };

      const runner = createHookRunner();
      const baseDepth = getActiveFocusTrapDepth();
      runner.render(() =>
        useFocusTrap({
          isOpen: true,
          containerRef: { current: container },
          onClose: () => {
            closeCalls += 1;
          },
        }),
      );
      assert.equal(getActiveFocusTrapDepth(), baseDepth + 1);
      assert.equal(listeners.length, 1);

      // AltGraph + Escape must NOT dismiss modal
      listeners[0]({
        key: 'Escape',
        defaultPrevented: false,
        isComposing: false,
        keyCode: 27,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        getModifierState: (k: string) => k === 'AltGraph',
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as KeyboardEvent);
      assert.equal(closeCalls, 0);

      // Throwing getModifierState must not block plain Escape
      listeners[0]({
        key: 'Escape',
        defaultPrevented: false,
        isComposing: false,
        keyCode: 27,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        getModifierState: () => {
          throw new Error('synthetic error');
        },
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as KeyboardEvent);
      assert.equal(closeCalls, 1);

      runner.unmount();
      assert.equal(getActiveFocusTrapDepth(), baseDepth);
    });

    it('falls back to first focusable element when initialFocusRef node is detached', () => {
      const focusLog: string[] = [];
      const detached = makeMockElement({ label: 'detached', isConnected: false, focusLog });
      const fallbackBtn = makeMockElement({ label: 'fallback', isConnected: true, focusLog });
      const container = {
        ...makeMockElement({ tagName: 'DIV', label: 'container', focusLog }),
        contains: (t: unknown) => t === container || t === detached || t === fallbackBtn,
        querySelectorAll: () => [fallbackBtn],
      } as unknown as HTMLElement;

      class MockHTMLElement {}
      (globalThis as { HTMLElement?: unknown }).HTMLElement = MockHTMLElement;
      (globalThis as { document?: unknown }).document = {
        activeElement: {},
        body: {},
        documentElement: {},
      };
      (globalThis as { window?: unknown }).window = {
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      };

      const runner = createHookRunner();
      runner.render(() =>
        useFocusTrap({
          isOpen: true,
          containerRef: { current: container },
          initialFocusRef: { current: detached },
        }),
      );

      assert.deepEqual(focusLog, ['fallback']);
      runner.unmount();
    });
  });

  describe('useLiveVoice.resolveLiveVoiceWsUrl whitespace lang handling', () => {
    it('omits lang query parameter when lang is whitespace-only and trims valid values', async () => {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({}), { status: 200 })) as typeof fetch;
      (globalThis as { window?: unknown }).window = {
        location: { protocol: 'https:', host: 'example.test' },
      };

      const blankUrl = await resolveLiveVoiceWsUrl('   ');
      assert.equal(blankUrl, 'wss://example.test/live');

      const paddedUrl = await resolveLiveVoiceWsUrl('  nl  ');
      assert.equal(paddedUrl, 'wss://example.test/live?lang=nl');
    });
  });

  describe('RideabilityCard sparkline zero-rain bar bounds', () => {
    it('keeps zero-precipitation baseline bars inside the SVG viewBox', () => {
      const weather: BrusselsWeatherReport = {
        city: 'Brussels',
        temperature: 18,
        apparentTemperature: 18,
        humidity: 55,
        windSpeed: 10,
        windGusts: 16,
        rain: 0,
        precipitation: 0,
        cloudCover: 15,
        weatherCode: 1,
        isDay: true,
        condition: 'Mainly clear',
        rideabilityScore: 88,
        rideabilityTier: 'Optimal',
        impactPct: '+18%',
        gearTips: [],
        bestRideWindow: null,
        hourly: [
          {
            time: '2026-06-01T08:00',
            temperature: 17,
            precipitationProbability: 0,
            precipitation: 0,
            windSpeed: 9,
            windGusts: 14,
            weatherCode: 1,
            isDay: true,
            rideabilityScore: 88,
            rideabilityTier: 'Optimal',
          },
          {
            time: '2026-06-01T09:00',
            temperature: 18,
            precipitationProbability: 0,
            precipitation: 0,
            windSpeed: 10,
            windGusts: 16,
            weatherCode: 1,
            isDay: true,
            rideabilityScore: 90,
            rideabilityTier: 'Optimal',
          },
        ],
        source: 'live',
        stale: false,
        updatedAt: '2026-06-01T08:00:00Z',
      };

      const html = renderToStaticMarkup(
        React.createElement(RideabilityCard, {
          weather,
          isLoading: false,
          onRefresh: () => {},
          isDark: false,
        }),
      );

      const expectedY = `y="${SPARKLINE_HEIGHT - 1.5}"`;
      assert.ok(html.includes(expectedY), `Expected baseline bar at ${expectedY}`);
      assert.ok(
        !html.includes(`y="${SPARKLINE_HEIGHT}" height="1.5"`),
        'Zero-rain bar must not extend below SVG viewBox',
      );
    });
  });

  describe('MapTab.createBikeCounterIcon fractional iconSize guard', () => {
    it('clamps sub-pixel positive iconSize to at least 1px instead of rounding to 0', () => {
      const station = STATIONS[0];
      const icon = createBikeCounterIcon(
        station,
        '42',
        {
          ratio: 0.1,
          iconSize: 0.3,
          haloRadius: 16,
          haloColor: '#10b981',
          haloOpacity: 0.2,
          badgeColorClass: 'bg-emerald-600 text-white',
          hasSurgeHalo: false,
        },
        undefined,
        false,
      );

      const opts = icon as unknown as { iconSize: [number, number]; html: string };
      assert.deepEqual(opts.iconSize, [1, 1]);
      assert.match(String(opts.html), /width:1px;height:1px;/);
    });
  });

  describe('CounterDetails whitespace counterId normalization', () => {
    it('resolves whitespace-padded canonical counter IDs cleanly via SSR', () => {
      const html = renderToStaticMarkup(
        React.createElement(CounterDetails, {
          counterId: '  CB1142  ',
          onClose: () => {},
          isDark: false,
        }),
      );

      assert.ok(html.includes('CB1142'));
      assert.ok(!html.includes('Brussels Station'));
    });
  });

  describe('GracqChatDrawer R91 chatModeRef sync contract', () => {
    it('updates chatModeRef synchronously when resetting mode on submit', () => {
      const src = readRepoFile('src/components/GracqChatDrawer.tsx');
      assert.match(
        src,
        /if \(chatMode === 'image' && !forceInput\) \{\s*chatModeRef\.current = 'chat';\s*setChatMode\('chat'\);/,
      );
      assert.match(
        src,
        /if \(chatMode === 'map' && !forceInput\) \{\s*chatModeRef\.current = 'chat';\s*setChatMode\('chat'\);/,
      );
    });
  });
});
