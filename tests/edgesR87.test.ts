import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

process.env.SKIP_STANDALONE_START = '1';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';
import {
  resolveLiveVoiceWsUrl,
  useLiveVoice,
} from '../src/hooks/useLiveVoice';
import { toSafeDocsHref } from '../src/components/DocsTab';
import { toSafeHelpHref } from '../src/components/HelpTab';
import { mergeDualHistorySeries } from '../src/components/StationDuelModal';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for offline hook behavior verification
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
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void }> = [];
  let mounted = true;
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let latestValue!: TResult;
  let currentArg: TArg = initialArg;

  const dispatcher = {
    useState<S>(init: S | (() => S)) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => S)() : init;
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const prev = states[idx] as S;
        const resolved = typeof next === 'function' ? (next as (p: S) => S)(prev) : next;
        if (!Object.is(prev, resolved)) {
          states[idx] = resolved;
          if (mounted) render(currentArg);
        }
      };
      return [states[idx] as S, setState] as const;
    },
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn as T;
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
    currentArg = arg;
    stateIdx = 0;
    refIdx = 0;
    cbIdx = 0;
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
    get value() {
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

// ---------------------------------------------------------------------------
// Minimal synthetic DOM helpers for useFocusTrap tests
// ---------------------------------------------------------------------------

class FakeDocument {
  body = { nodeName: 'BODY' };
  documentElement = { nodeName: 'HTML' };
  activeElement: unknown = null;
}

class FakeHTMLElement {
  doc: FakeDocument;
  id: string;
  children: FakeHTMLElement[] = [];
  attrs = new Map<string, string>();
  tabIndex = 0;
  isConnected = true;
  focusCalls = 0;

  constructor(doc: FakeDocument, id: string) {
    this.doc = doc;
    this.id = id;
  }
  addChild(child: FakeHTMLElement) {
    this.children.push(child);
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, val: string) {
    this.attrs.set(name, val);
  }
  closest() {
    return null;
  }
  matches() {
    return false;
  }
  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
  getClientRects() {
    return [{ width: 10, height: 10 }];
  }
  querySelectorAll() {
    return this.children;
  }
  focus() {
    this.focusCalls += 1;
    this.doc.activeElement = this;
  }
}

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  url: string;
  readyState = FakeWebSocket.OPEN;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }
}

const origDescriptors = {
  HTMLElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  fetch: Object.getOwnPropertyDescriptor(globalThis, 'fetch'),
  WebSocket: Object.getOwnPropertyDescriptor(globalThis, 'WebSocket'),
};

function restoreGlobals() {
  for (const [key, desc] of Object.entries(origDescriptors)) {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
  FakeWebSocket.instances = [];
}

afterEach(() => {
  restoreGlobals();
});

// ---------------------------------------------------------------------------
// 1. useFocusTrap: throwing getComputedStyle & modified Escape keys
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R87] useFocusTrap getComputedStyle & Escape modifier guards', () => {
  it('tolerates window.getComputedStyle() throwing inside getFocusableElements()', () => {
    const fakeDoc = new FakeDocument();
    const dialogEl = new FakeHTMLElement(fakeDoc, 'dialog');
    const btn = new FakeHTMLElement(fakeDoc, 'btn');
    dialogEl.addChild(btn);

    Object.defineProperty(globalThis, 'window', {
      value: {
        getComputedStyle() {
          throw new Error('detached iframe');
        },
      },
      configurable: true,
    });

    const focusables = getFocusableElements(dialogEl as unknown as HTMLElement);
    assert.equal(focusables.length, 1);
    assert.equal(focusables[0], btn as unknown as HTMLElement);
  });

  it('ignores Escape with Ctrl, Meta, or Alt modifiers but handles unmodified Escape', () => {
    const fakeDoc = new FakeDocument();
    const dialogEl = new FakeHTMLElement(fakeDoc, 'dialog');
    const btn = new FakeHTMLElement(fakeDoc, 'inside');
    dialogEl.addChild(btn);

    let keyHandler: ((e: KeyboardEvent) => void) | null = null;
    const fakeWin = {
      addEventListener(_type: string, fn: (e: KeyboardEvent) => void) {
        keyHandler = fn;
      },
      removeEventListener() {
        keyHandler = null;
      },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };

    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHTMLElement, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: fakeWin, configurable: true });

    let closeCalls = 0;
    const containerRef = { current: dialogEl as unknown as HTMLElement };
    const runner = createHookRunner<void, UseFocusTrapOptions>(useFocusTrap, {
      isOpen: true,
      containerRef,
      onClose: () => {
        closeCalls += 1;
      },
    });

    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.ok(keyHandler);

    const dispatch = (overrides: Partial<KeyboardEvent>) => {
      let prevented = false;
      let stopped = false;
      const ev = {
        key: 'Escape',
        defaultPrevented: false,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...overrides,
      } as unknown as KeyboardEvent;
      keyHandler!(ev);
      return { prevented, stopped };
    };

    assert.deepEqual(dispatch({ ctrlKey: true }), { prevented: false, stopped: false });
    assert.deepEqual(dispatch({ metaKey: true }), { prevented: false, stopped: false });
    assert.deepEqual(dispatch({ altKey: true }), { prevented: false, stopped: false });
    assert.equal(closeCalls, 0);

    assert.deepEqual(dispatch({}), { prevented: true, stopped: true });
    assert.equal(closeCalls, 1);

    runner.unmount();
    assert.equal(getActiveFocusTrapDepth(), 0);
  });
});

// ---------------------------------------------------------------------------
// 2. useLiveVoice: control-char URL guard, missing WebSocket, turn separation, goAway dedup
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R87] useLiveVoice URL, WebSocket & transcript turn hardening', () => {
  it('rejects /api/voice-config wsUrl containing control characters', async () => {
    Object.defineProperty(globalThis, 'window', {
      value: { location: { protocol: 'https:', host: 'app.example.test' } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () => ({
        ok: true,
        json: async () => ({ wsUrl: 'wss://voice.example.test\t/live' }),
      }),
      configurable: true,
    });

    const url = await resolveLiveVoiceWsUrl('en');
    assert.equal(url, 'wss://app.example.test/live?lang=en');
  });

  it('does not throw ReferenceError when WebSocket global is undefined', async () => {
    delete (globalThis as Record<string, unknown>).WebSocket;
    Object.defineProperty(globalThis, 'window', {
      value: { location: { protocol: 'https:', host: 'app.example.test' } },
      configurable: true,
    });

    const runner = createHookRunner(useLiveVoice, { lang: 'en' });
    runner.value.sendTextMessage('hello');
    await runner.value.startRecording();
    await runner.value.connect();
    assert.equal(runner.value.error, 'WebSocket is unavailable in this browser.');
    runner.unmount();
  });

  it('separates typed sendTextMessage from an unfinished voice input turn', async () => {
    Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { location: { protocol: 'https:', host: 'app.example.test' } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () => ({ ok: false }),
      configurable: true,
    });

    const runner = createHookRunner(useLiveVoice, { lang: 'en' });
    await runner.value.connect();
    const ws = FakeWebSocket.instances[0];
    assert.ok(ws);
    ws.onopen?.();

    ws.onmessage?.({
      data: JSON.stringify({
        inputTranscription: { text: 'spoken draft', finished: false },
      }),
    });
    assert.equal(runner.value.transcriptHistory.length, 1);
    assert.equal(runner.value.transcriptHistory[0].text, 'spoken draft');
    assert.equal(runner.value.transcriptHistory[0].finished, false);

    runner.value.sendTextMessage('typed query');
    assert.equal(runner.value.transcriptHistory.length, 2);
    assert.equal(runner.value.transcriptHistory[0].text, 'spoken draft');
    assert.equal(runner.value.transcriptHistory[0].finished, true);
    assert.equal(runner.value.transcriptHistory[1].text, 'typed query');
    assert.equal(runner.value.transcriptHistory[1].finished, true);

    runner.unmount();
  });

  it('sets error and does not mutate transcriptHistory when ws.send() throws in sendTextMessage', async () => {
    Object.defineProperty(globalThis, 'WebSocket', { value: FakeWebSocket, configurable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { location: { protocol: 'https:', host: 'app.example.test' } },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: async () => ({ ok: false }),
      configurable: true,
    });

    const runner = createHookRunner(useLiveVoice, { lang: 'en' });
    await runner.value.connect();
    const ws = FakeWebSocket.instances[0];
    assert.ok(ws);
    ws.onopen?.();
    ws.send = () => {
      throw new Error('socket closed');
    };

    runner.value.sendTextMessage('unsent message');
    assert.equal(runner.value.transcriptHistory.length, 0);
    assert.equal(runner.value.error, 'Live voice connection interrupted.');

    runner.unmount();
  });
});

// ---------------------------------------------------------------------------
// 3. DocsTab & HelpTab root-relative backslash hardening
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R87] DocsTab & HelpTab backslash URL hardening', () => {
  it('rejects root-relative URLs containing backslashes in both DocsTab and HelpTab', () => {
    for (const unsafe of ['/api\\..\\admin', '/foo\\bar', '//evil.test', '/\\evil.test']) {
      assert.equal(toSafeDocsHref(unsafe), '#', `DocsTab should reject ${unsafe}`);
      assert.equal(toSafeHelpHref(unsafe), '#', `HelpTab should reject ${unsafe}`);
    }
    assert.equal(toSafeDocsHref('/api/healthz'), '/api/healthz');
    assert.equal(toSafeHelpHref('/api/healthz'), '/api/healthz');
    assert.equal(toSafeDocsHref('https://example.test/docs'), 'https://example.test/docs');
    assert.equal(toSafeHelpHref('https://example.test/docs'), 'https://example.test/docs');
  });
});

// ---------------------------------------------------------------------------
// 4. StationDuelModal calendar date & finite count fallthrough
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R87] StationDuelModal mergeDualHistorySeries date & NaN fallthrough', () => {
  it('rejects impossible calendar dates and falls through non-finite count to cnt/value', () => {
    const merged = mergeDualHistorySeries(
      {
        data: [
          { count_date: '2026-02-29', count: 1000 }, // non-leap year invalid
          { count_date: '2026-02-31', count: 2000 }, // impossible day
          { count_date: '2026-99-99', count: 3000 }, // impossible month/day
          { count_date: '2026-04-31', count: 4000 }, // April has 30 days
          { count_date: '2024-02-29', count: Number.NaN, cnt: 1500 }, // valid leap day + NaN fallthrough
          { count_date: '2026-05-10', count: Number.POSITIVE_INFINITY, value: 2300 }, // Infinity fallthrough
        ],
      },
      {
        data: [
          { count_date: '2026-05-10', count: Number.NaN, cnt: Number.NaN, value: 1900 },
        ],
      },
    );

    assert.deepEqual(merged, [
      { date: '02-29', fullDate: '2024-02-29', countA: 1500, countB: 0, delta: 1500 },
      { date: '05-10', fullDate: '2026-05-10', countA: 2300, countB: 1900, delta: 400 },
    ]);
  });

  it('guards StationDuelModal periodTotals reduction against non-finite overflow', () => {
    const src = readRepoFile('src/components/StationDuelModal.tsx');
    assert.match(src, /const totalA = historySeries\.reduce\(\(sum, pt\) => \{[\s\S]*Number\.isFinite\(next\) \? next : sum/);
    assert.match(src, /const totalB = historySeries\.reduce\(\(sum, pt\) => \{[\s\S]*Number\.isFinite\(next\) \? next : sum/);
  });
});

// ---------------------------------------------------------------------------
// 5. Component keyboard/IME/a11y/rAF invariants
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R87] Component IME, AltGraph, finite fallback & rAF guards', () => {
  it('GracqChatDrawer guards IME Enter and avoids side effects inside setChatMode updater', () => {
    const src = readRepoFile('src/components/GracqChatDrawer.tsx');
    assert.match(src, /e\.key === 'Enter' && \(e\.nativeEvent\?\.isComposing \|\| e\.nativeEvent\?\.keyCode === 229\)/);
    assert.match(src, /const chatModeRef = useRef\(chatMode\);/);
    assert.match(src, /const handleGenerateImage = \(\) => \{\s*const next = chatModeRef\.current === 'image'/);
    assert.match(src, /const handleMapsGrounding = \(\) => \{\s*const next = chatModeRef\.current === 'map'/);
  });

  it('CounterDetails, AnalyticsTab, and MapTab wrap getModifierState(AltGraph) in try/catch', () => {
    for (const rel of [
      'src/components/CounterDetails.tsx',
      'src/components/AnalyticsTab.tsx',
      'src/components/MapTab.tsx',
    ]) {
      const src = readRepoFile(rel);
      assert.match(
        src,
        /try\s*\{\s*hasAltGraph = Boolean\(e\.getModifierState\('AltGraph'\)\);\s*\}\s*catch\s*\{\s*hasAltGraph = false;\s*\}/,
        `${rel} must guard getModifierState('AltGraph') with try/catch`,
      );
    }
  });

  it('CounterDetails and AnalyticsTab fall through non-finite count fields and preserve zero YTD', () => {
    const counterSrc = readRepoFile('src/components/CounterDetails.tsx');
    assert.match(counterSrc, /typeof record\.count === 'number' && Number\.isFinite\(record\.count\)/);
    assert.match(counterSrc, /typeof record\.cnt === 'number' && Number\.isFinite\(record\.cnt\)/);
    assert.match(counterSrc, /typeof record\.value === 'number' && Number\.isFinite\(record\.value\)/);

    const analyticsSrc = readRepoFile('src/components/AnalyticsTab.tsx');
    assert.match(analyticsSrc, /typeof rec\.count === 'number' && Number\.isFinite\(rec\.count\)/);
    assert.match(analyticsSrc, /typeof rec\.cnt === 'number' && Number\.isFinite\(rec\.cnt\)/);
    assert.match(analyticsSrc, /formatNumber\(toNonNegativeFinite\(aggStats\.ytdTotal, 9576000\)\)/);
  });

  it('App.tsx guards requestAnimationFrame and cancelAnimationFrame for privacy dialog focus restore', () => {
    const appSrc = readRepoFile('src/App.tsx');
    assert.match(
      appSrc,
      /if \(typeof window\.requestAnimationFrame === 'function'\) \{[\s\S]*?window\.cancelAnimationFrame\?\.\(rafId\)|if \(typeof window\.requestAnimationFrame === 'function'\) \{[\s\S]*?typeof window\.cancelAnimationFrame === 'function'/,
    );
    assert.match(appSrc, /typeof trigger\.getClientRects === 'function' && trigger\.getClientRects\(\)\.length > 0/);
  });
});
