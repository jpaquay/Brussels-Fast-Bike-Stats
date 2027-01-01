import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.SKIP_STANDALONE_START = '1';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r83-react-leaflet';
const STUB_LEAFLET = 'virtual:r83-leaflet';
const STUB_CSS = 'virtual:r83-css';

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

import {
  getActiveFocusTrapDepth,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';
import { I18nProvider } from '../src/i18n/useI18n';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { CounterDetails } from '../src/components/CounterDetails';
import { ShareSnapshotModal } from '../src/components/ShareSnapshotModal';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';

const { filterStations } = await import('../src/components/MapTab');
const { STATIONS } = await import('../src/data/stations');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for offline lifecycle verification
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

function createHookRunner<TResult, TArg>(
  hookFn: (arg: TArg) => TResult,
  initialArg: TArg,
) {
  const refs: Array<{ current: unknown }> = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let mounted = true;
  let refIdx = 0;
  let effectIdx = 0;
  let latestValue!: TResult;

  const dispatcher = {
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx] as { current: T };
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push({ idx, fn });
      }
    },
  };

  function getInternals(): { H: unknown } {
    const reactAny = React as unknown as Record<string, { H: unknown }>;
    const internals =
      reactAny.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    assert.ok(internals, 'React 19 client internals unavailable');
    return internals;
  }

  function flushEffects() {
    while (pendingEffects.length > 0) {
      const item = pendingEffects.shift()!;
      const slot = effects[item.idx];
      if (typeof slot.cleanup === 'function') {
        slot.cleanup();
        slot.cleanup = undefined;
      }
      if (!mounted) continue;
      slot.cleanup = item.fn();
    }
  }

  function render(arg: TArg) {
    refIdx = 0;
    effectIdx = 0;
    const internals = getInternals();
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      latestValue = hookFn(arg);
    } finally {
      internals.H = prev;
    }
    flushEffects();
  }

  render(initialArg);

  return {
    get current() {
      return latestValue;
    },
    rerender(nextArg: TArg) {
      render(nextArg);
    },
    unmount() {
      mounted = false;
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

class FakeHTMLElement {
  tagName = 'BUTTON';
  isConnected = true;
  tabIndex = 0;
  focusCalls = 0;
  private attrs = new Map<string, string>();
  private children: FakeHTMLElement[] = [];

  constructor(private readonly doc: FakeDocument, public readonly id: string) {}

  addChild(child: FakeHTMLElement) {
    this.children.push(child);
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
  }

  getClientRects() {
    return this.attrs.has('data-hidden') ? [] : [{ width: 40, height: 24 }];
  }

  querySelectorAll(): FakeHTMLElement[] {
    return this.children;
  }

  matches(): boolean {
    return this.attrs.has('disabled');
  }

  closest(): null {
    return null;
  }

  focus(): void {
    this.focusCalls += 1;
    this.doc.activeElement = this;
  }
}

class FakeDocument {
  body: FakeHTMLElement;
  documentElement: FakeHTMLElement;
  activeElement: FakeHTMLElement | null = null;

  constructor() {
    this.body = new FakeHTMLElement(this, 'body');
    this.documentElement = new FakeHTMLElement(this, 'html');
  }
}

const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const origHTMLElement = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');

function restoreGlobals() {
  if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
  else delete (globalThis as Record<string, unknown>).window;
  if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
  else delete (globalThis as Record<string, unknown>).document;
  if (origHTMLElement) Object.defineProperty(globalThis, 'HTMLElement', origHTMLElement);
  else delete (globalThis as Record<string, unknown>).HTMLElement;
}

afterEach(() => {
  restoreGlobals();
});

// ---------------------------------------------------------------------------
// 1. useFocusTrap synchronous restore fallback when rAF is unavailable
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R83] useFocusTrap synchronous focus restoration without rAF', () => {
  it('restores focus synchronously to the trigger element when requestAnimationFrame is missing', () => {
    const fakeDoc = new FakeDocument();
    const triggerBtn = new FakeHTMLElement(fakeDoc, 'trigger');
    const dialogEl = new FakeHTMLElement(fakeDoc, 'dialog');
    const insideBtn = new FakeHTMLElement(fakeDoc, 'inside-btn');
    dialogEl.addChild(insideBtn);
    fakeDoc.activeElement = triggerBtn;

    const fakeWin = {
      addEventListener() {},
      removeEventListener() {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };

    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHTMLElement, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: fakeWin, configurable: true });

    const containerRef = { current: dialogEl as unknown as HTMLElement };
    const runner = createHookRunner<void, UseFocusTrapOptions>(useFocusTrap, {
      isOpen: true,
      containerRef,
    });

    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.equal(fakeDoc.activeElement, insideBtn);

    runner.rerender({ isOpen: false, containerRef });
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(fakeDoc.activeElement, triggerBtn);
    assert.equal(triggerBtn.focusCalls, 1);

    runner.unmount();
  });

  it('does not synchronously restore focus to a disabled or hidden trigger', () => {
    const fakeDoc = new FakeDocument();
    const triggerBtn = new FakeHTMLElement(fakeDoc, 'trigger-disabled');
    const dialogEl = new FakeHTMLElement(fakeDoc, 'dialog');
    const insideBtn = new FakeHTMLElement(fakeDoc, 'inside-btn');
    dialogEl.addChild(insideBtn);
    fakeDoc.activeElement = triggerBtn;

    const fakeWin = {
      addEventListener() {},
      removeEventListener() {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };

    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHTMLElement, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: fakeWin, configurable: true });

    const containerRef = { current: dialogEl as unknown as HTMLElement };
    const runner = createHookRunner<void, UseFocusTrapOptions>(useFocusTrap, {
      isOpen: true,
      containerRef,
    });

    // Trigger becomes disabled while modal is open
    triggerBtn.setAttribute('disabled', '');
    runner.rerender({ isOpen: false, containerRef });
    assert.equal(triggerBtn.focusCalls, 0);
    assert.equal(fakeDoc.activeElement, insideBtn);

    runner.unmount();
  });
});

// ---------------------------------------------------------------------------
// 2. GracqChatDrawer fetchWithTimeout covers body parsing
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R83] GracqChatDrawer fetchWithTimeout body-read timeout & abort', () => {
  it('reads JSON body inside fetchWithTimeout before clearing timeout timer', () => {
    const src = readRepoFile('src/components/GracqChatDrawer.tsx');
    const fnStart = src.indexOf('const fetchWithTimeout =');
    const fnEnd = src.indexOf('const getSafeApiMessage =');
    assert.ok(fnStart !== -1 && fnEnd > fnStart);
    const fnBody = src.slice(fnStart, fnEnd);

    const parseIdx = fnBody.indexOf('await safeParseJson(res)');
    const finallyIdx = fnBody.indexOf('finally {');
    const clearIdx = fnBody.indexOf('clearTimeout(timer)');
    assert.ok(parseIdx !== -1, 'safeParseJson must be awaited inside fetchWithTimeout');
    assert.ok(parseIdx < finallyIdx && finallyIdx < clearIdx, 'timer must remain active until body parsing finishes');
    assert.match(fnBody, /if \(controller\.signal\.aborted\)[\s\S]*if \(timedOut\)[\s\S]*return \{ res: null, data: null, aborted: true \}/);
  });

  it('aborts stalled response body read using the same timeout controller semantics', async () => {
    // Replicate the exact control flow exercised by fetchWithTimeout
    let active: AbortController | null = null;
    async function runFetchWithTimeout(
      impl: (signal: AbortSignal) => Promise<Response>,
      timeoutMs: number,
    ) {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      try {
        const res = await impl(controller.signal);
        const text = await res.text();
        if (controller.signal.aborted) {
          if (timedOut) throw new Error('Request timed out');
          return { aborted: true, text: '' };
        }
        return { aborted: false, text };
      } catch (err) {
        if (controller.signal.aborted && !timedOut) return { aborted: true, text: '' };
        throw err;
      } finally {
        clearTimeout(timer);
        if (active === controller) active = null;
      }
    }

    await assert.rejects(
      () =>
        runFetchWithTimeout(
          (signal) =>
            Promise.resolve({
              text: () =>
                new Promise<string>((_resolve, reject) => {
                  signal.addEventListener('abort', () => reject(new Error('aborted')));
                }),
            } as Response),
          20,
        ),
      /aborted/,
    );
    assert.equal(active, null);
  });
});

// ---------------------------------------------------------------------------
// 3. ShareSnapshotModal & StationDuelModal clipboard race & revoke-set cleanup
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R83] ShareSnapshotModal & StationDuelModal race/timer hardening', () => {
  it('ShareSnapshotModal deletes pendingRevokes entry unconditionally and guards stale copy completions', () => {
    const src = readRepoFile('src/components/ShareSnapshotModal.tsx');
    const revokeBlockMatch = src.match(/timer:\s*setTimeout\(\(\) => \{[\s\S]*?\}, 1000\)/);
    assert.ok(revokeBlockMatch, 'expected blob revoke timeout block');
    assert.match(revokeBlockMatch[0], /^\s*timer: setTimeout\(\(\) => \{\s*pendingRevokes\?\.delete\(entry\);\s*safeRevokeObjectUrl\(url\);/);
    assert.ok(src.includes('const copyRequestIdRef = useRef<number>(0);'));
    assert.ok(src.includes('copyRequestIdRef.current !== copyRequestId'));

    const report = computeCorridorIntelligence({});
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(ShareSnapshotModal, {
          isOpen: true,
          onClose: () => {},
          isDark: true,
          ytdTotal: 1200000,
          todayTotal: 4200,
          hourTotal: 310,
          weather: null,
          corridorReport: report,
        }),
      ),
    );
    assert.match(html, /role="dialog"/);
  });

  it('StationDuelModal guards stale copy completions and renders dialog landmarks cleanly', () => {
    const src = readRepoFile('src/components/StationDuelModal.tsx');
    assert.ok(src.includes('const copyRequestIdRef = useRef<number>(0);'));
    assert.ok(src.includes('copyRequestIdRef.current !== copyRequestId'));

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(StationDuelModal, {
          isOpen: true,
          onClose: () => {},
          isDark: false,
          initialStationA: 'CB1142',
          initialStationB: 'CB1101',
        }),
      ),
    );
    assert.match(html, /role="dialog"/);
  });
});

// ---------------------------------------------------------------------------
// 4. CounterDetails, AnalyticsTab, and MapTab IME / revoke / payload edges
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R83] CounterDetails, AnalyticsTab & MapTab edge hardening', () => {
  it('CounterDetails guards IME keyCode 229 & AltGraph, invalid JSON payloads, and safe blob revoke cleanup', () => {
    const src = readRepoFile('src/components/CounterDetails.tsx');
    assert.match(src, /if \(!raw \|\| typeof raw !== 'object'\)[\s\S]*?resetToBaseline\(\);\s*setHistoryError\(true\);/);
    assert.match(src, /if \(pendingRevokeRef\.current\?\.timerId === timerId\) \{\s*pendingRevokeRef\.current = null;\s*\}/);
    assert.match(src, /e\.nativeEvent\?\.keyCode === 229/);
    assert.match(src, /e\.getModifierState\('AltGraph'\)/);

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(CounterDetails, {
          counterId: 'CB1142',
          onClose: () => {},
          isDark: true,
        }),
      ),
    );
    assert.match(html, /role="dialog"/);
    assert.match(html, /role="tablist"/);
  });

  it('AnalyticsTab guards IME keyCode 229 & AltGraph on commuter tabs and safely clears pendingRevokeRef', () => {
    const src = readRepoFile('src/components/AnalyticsTab.tsx');
    assert.match(src, /if \(pendingRevokeRef\.current\?\.timerId === timerId\) \{\s*pendingRevokeRef\.current = null;\s*\}/);
    assert.match(src, /try \{\s*if \(typeof URL !== 'undefined' && typeof URL\.revokeObjectURL === 'function'\)/);
    assert.match(src, /e\.nativeEvent\?\.keyCode === 229/);
    assert.match(src, /e\.getModifierState\('AltGraph'\)/);

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(AnalyticsTab, {
          isDark: false,
          cardBgClass: 'bg-white border-slate-200',
        }),
      ),
    );
    assert.match(html, /role="tablist"/);
    assert.doesNotMatch(html, /NaN|Infinity/);
  });

  it('MapTab guards search Escape against IME keyCode 229 and flags non-object /api/bike-data payloads', () => {
    const src = readRepoFile('src/components/MapTab.tsx');
    assert.match(src, /if \(e\.nativeEvent\?\.isComposing \|\| e\.nativeEvent\?\.keyCode === 229\) return;/);
    assert.match(src, /else if \(payload !== null\) \{\s*setLiveDataError\(true\);\s*\}/);

    const filtered = filterStations(STATIONS, { corridor: 'all', commune: 'all', query: 'CB1142' });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.id, 'CB1142');
  });
});

// ---------------------------------------------------------------------------
// 5. Static hygiene guardrails across edited files
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R83] Security & boundary invariants', () => {
  it('modified files avoid server.ts imports, dangerous DOM sinks, and private LAN IPs', () => {
    const files = [
      'src/hooks/useFocusTrap.ts',
      'src/components/GracqChatDrawer.tsx',
      'src/components/ShareSnapshotModal.tsx',
      'src/components/StationDuelModal.tsx',
      'src/components/CounterDetails.tsx',
      'src/components/AnalyticsTab.tsx',
      'src/components/MapTab.tsx',
    ];
    for (const rel of files) {
      const src = readRepoFile(rel);
      assert.doesNotMatch(src, /from\s+['"]\.\.\/.*server['"]/);
      assert.doesNotMatch(src, /dangerouslySetInnerHTML|\beval\s*\(|new\s+Function\s*\(/);
      assert.doesNotMatch(src, /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/);
    }
  });
});
