import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

process.env.SKIP_STANDALONE_START = '1';

const { getFocusableElements, useFocusTrap, getActiveFocusTrapDepth } = await import(
  '../src/hooks/useFocusTrap'
);
const { isEditableTarget, shouldIgnoreShortcutEvent } = await import(
  '../src/hooks/useKeyboardShortcuts'
);
const { resolveLiveVoiceWsUrl, useLiveVoice } = await import('../src/hooks/useLiveVoice');
const { clampSimulatedTemp } = await import('../src/components/AnalyticsTab');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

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
  const states: unknown[] = [];
  const effects: EffectSlot[] = [];
  let refIdx = 0;
  let stateIdx = 0;
  let effectIdx = 0;

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: {
        H: Record<string, unknown> | null;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;

  function run<T>(render: () => T): T {
    const prev = internals.H;
    const pendingEffects: Array<{ idx: number; fn: () => (() => void) | void; deps: readonly unknown[] | undefined }> = [];
    refIdx = 0;
    stateIdx = 0;
    effectIdx = 0;
    internals.H = {
      useState(init: unknown) {
        const idx = stateIdx++;
        if (idx >= states.length) {
          states[idx] = typeof init === 'function' ? (init as () => unknown)() : init;
        }
        const setState = (val: unknown) => {
          states[idx] = typeof val === 'function' ? (val as (p: unknown) => unknown)(states[idx]) : val;
        };
        return [states[idx], setState];
      },
      useRef(initial: unknown) {
        const idx = refIdx++;
        if (idx >= refs.length) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
      },
      useCallback(fn: unknown) {
        return fn;
      },
      useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
        const idx = effectIdx++;
        const existing = effects[idx];
        if (!existing || depsChanged(existing.deps, deps)) {
          pendingEffects.push({ idx, fn, deps });
        }
      },
    };
    let result: T;
    try {
      result = render();
    } finally {
      internals.H = prev;
    }
    for (const item of pendingEffects) {
      const existing = effects[item.idx];
      if (existing && typeof existing.cleanup === 'function') {
        existing.cleanup();
      }
      effects[item.idx] = { deps: item.deps, cleanup: item.fn() };
    }
    return result;
  }

  function unmount() {
    for (const slot of effects) {
      if (slot && typeof slot.cleanup === 'function') {
        slot.cleanup();
      }
    }
    effects.length = 0;
  }

  return { run, unmount };
}

function makeFakeElement(options: {
  attrs?: Record<string, string>;
  tabIndex?: number;
  connected?: boolean;
  hasRects?: boolean;
  closestThrows?: boolean;
  noClosest?: boolean;
  getAttributeThrows?: boolean;
}) {
  const attrs = new Map<string, string>(Object.entries(options.attrs ?? {}));
  let focusCount = 0;
  const el: Record<string, unknown> = {
    tabIndex: options.tabIndex ?? 0,
    isConnected: options.connected ?? true,
    hasAttribute(name: string) {
      return attrs.has(name);
    },
    getAttribute(name: string) {
      if (options.getAttributeThrows) throw new Error('hostile getAttribute');
      return attrs.has(name) ? attrs.get(name)! : null;
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value);
    },
    getClientRects() {
      return options.hasRects === false ? [] : [{ width: 10, height: 10 }];
    },
    matches() {
      return false;
    },
    focus() {
      focusCount += 1;
    },
    getFocusCount() {
      return focusCount;
    },
  };
  if (!options.noClosest) {
    el.closest = () => {
      if (options.closestThrows) throw new Error('synthetic closest error');
      return null;
    };
  }
  return el;
}

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalHTMLElement = globalThis.HTMLElement;
const originalWebSocket = globalThis.WebSocket;
const originalFetch = globalThis.fetch;

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    delete (globalThis as Record<string, unknown>).document;
  } else {
    globalThis.document = originalDocument;
  }
  if (originalHTMLElement === undefined) {
    delete (globalThis as Record<string, unknown>).HTMLElement;
  } else {
    globalThis.HTMLElement = originalHTMLElement;
  }
  if (originalWebSocket === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocket;
  } else {
    globalThis.WebSocket = originalWebSocket;
  }
  if (originalFetch === undefined) {
    delete (globalThis as Record<string, unknown>).fetch;
  } else {
    globalThis.fetch = originalFetch;
  }
});

describe('[BFBS-HARDEN-R96] useFocusTrap inert/aria-hidden visibility & unmount rAF cleanup', () => {
  it('excludes inert and aria-hidden elements even when closest() is absent or throws', () => {
    const visibleBtn = makeFakeElement({ noClosest: true });
    const inertBtn = makeFakeElement({ attrs: { inert: '' }, noClosest: true });
    const hiddenBtn = makeFakeElement({ attrs: { 'aria-hidden': 'true' }, closestThrows: true });
    const hostileAttrBtn = makeFakeElement({ getAttributeThrows: true, noClosest: true });

    const container = {
      querySelectorAll() {
        return [visibleBtn, inertBtn, hiddenBtn, hostileAttrBtn];
      },
    } as unknown as HTMLElement;

    const focusables = getFocusableElements(container);
    assert.deepEqual(focusables, [visibleBtn, hostileAttrBtn]);
  });

  it('cancels a pending focus-restore rAF when unmounting after closing', () => {
    class MockHTMLElement {}
    (globalThis as Record<string, unknown>).HTMLElement = MockHTMLElement;

    const trigger = Object.assign(new MockHTMLElement(), makeFakeElement({ noClosest: true })) as unknown as HTMLElement & {
      getFocusCount: () => number;
    };
    const body = Object.assign(new MockHTMLElement(), makeFakeElement({}));
    const docEl = Object.assign(new MockHTMLElement(), makeFakeElement({}));

    let nextRafId = 1;
    const rafQueue = new Map<number, () => void>();
    const cancelledIds: number[] = [];

    globalThis.document = {
      activeElement: trigger,
      body,
      documentElement: docEl,
    } as unknown as Document;

    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame(cb: () => void) {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id: number) {
        cancelledIds.push(id);
        rafQueue.delete(id);
      },
      getComputedStyle() {
        return { display: 'block', visibility: 'visible' };
      },
    } as unknown as Window & typeof globalThis;

    const container = Object.assign(new MockHTMLElement(), makeFakeElement({}), {
      contains(node: unknown) {
        return node === container;
      },
      querySelectorAll() {
        return [];
      },
    }) as unknown as HTMLElement;
    const containerRef = { current: container };

    const runner = createHookRunner();
    runner.run(() => useFocusTrap({ isOpen: true, containerRef }));
    assert.equal(getActiveFocusTrapDepth(), 1);

    // Close modal -> schedules restoreRafRef callback
    runner.run(() => useFocusTrap({ isOpen: false, containerRef }));
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.ok(rafQueue.size >= 1, 'expected a pending restore rAF after close');
    const pendingRestoreIds = Array.from(rafQueue.keys());

    // Unmount before rAF fires -> pending restore rAF must be cancelled
    runner.unmount();
    for (const id of pendingRestoreIds) {
      assert.ok(cancelledIds.includes(id), `expected restore rAF ${id} to be cancelled on unmount`);
    }
    assert.equal(rafQueue.size, 0);
    assert.equal(trigger.getFocusCount(), 0);
  });

  it('does not restore focus to an inert trigger when closest() is unavailable', () => {
    class MockHTMLElement {}
    (globalThis as Record<string, unknown>).HTMLElement = MockHTMLElement;

    const trigger = Object.assign(
      new MockHTMLElement(),
      makeFakeElement({ attrs: { inert: '' }, noClosest: true }),
    ) as unknown as HTMLElement & { getFocusCount: () => number };
    const body = Object.assign(new MockHTMLElement(), makeFakeElement({}));
    const docEl = Object.assign(new MockHTMLElement(), makeFakeElement({}));

    globalThis.document = {
      activeElement: trigger,
      body,
      documentElement: docEl,
    } as unknown as Document;

    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      getComputedStyle() {
        return { display: 'block', visibility: 'visible' };
      },
    } as unknown as Window & typeof globalThis;

    const container = Object.assign(new MockHTMLElement(), makeFakeElement({}), {
      contains(node: unknown) {
        return node === container;
      },
      querySelectorAll() {
        return [];
      },
    }) as unknown as HTMLElement;
    const containerRef = { current: container };

    const runner = createHookRunner();
    runner.run(() => useFocusTrap({ isOpen: true, containerRef }));
    runner.run(() => useFocusTrap({ isOpen: false, containerRef }));
    runner.unmount();

    assert.equal(trigger.getFocusCount(), 0);
  });
});

describe('[BFBS-HARDEN-R96] useKeyboardShortcuts hostile DOM getter resilience', () => {
  it('survives throwing isContentEditable and getAttribute getters safely', () => {
    const hostileNode = {
      tagName: 'DIV',
      get isContentEditable(): boolean {
        throw new Error('cross-origin getter denied');
      },
      getAttribute(): string | null {
        throw new Error('hostile attribute read');
      },
      closest() {
        throw new Error('hostile closest');
      },
      parentElement: null,
      parentNode: null,
    } as unknown as EventTarget;

    assert.equal(isEditableTarget(hostileNode), false);
    assert.equal(
      shouldIgnoreShortcutEvent({ key: 't', target: hostileNode }),
      false,
    );
  });

  it('still recognizes an editable parent when a child node has throwing getters', () => {
    const editableParent = {
      tagName: 'INPUT',
      parentElement: null,
      parentNode: null,
    } as unknown as EventTarget;
    const child = {
      tagName: 'SPAN',
      get isContentEditable(): boolean {
        throw new Error('denied');
      },
      getAttribute(): string | null {
        throw new Error('denied');
      },
      parentElement: editableParent,
    } as unknown as EventTarget;

    assert.equal(isEditableTarget(child), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 'g', target: child }), true);
  });
});

describe('[BFBS-HARDEN-R96] useLiveVoice AudioContext leak, reconnect state & URL separator edges', () => {
  it('avoids creating Output AudioContext when WebSocket is unavailable', async () => {
    let audioCtxCreated = 0;
    class MockAudioContext {
      state = 'running';
      constructor() {
        audioCtxCreated += 1;
      }
      resume() {
        return Promise.resolve();
      }
      close() {
        this.state = 'closed';
        return Promise.resolve();
      }
    }

    globalThis.window = {
      AudioContext: MockAudioContext,
      location: { protocol: 'https:', host: 'example.invalid' },
    } as unknown as Window & typeof globalThis;
    delete (globalThis as Record<string, unknown>).WebSocket;

    const runner = createHookRunner();
    const voice = runner.run(() => useLiveVoice({ lang: 'en' }));
    await voice.connect();
    runner.unmount();

    assert.equal(audioCtxCreated, 0);
  });

  it('does not reset reconnect state when connect() is called while socket is already open', async () => {
    const src = readRepoFile('src/hooks/useLiveVoice.ts');
    assert.match(
      src,
      /const connect = useCallback\(async \(\) => \{\s*if \(isWebSocketOpenOrConnecting\(wsRef\.current\)\) \{\s*return;\s*\}\s*reconnectAttemptsRef\.current = 0;\s*resumeRecordingAfterReconnectRef\.current = false;/,
    );
  });

  it('does not produce malformed ?& or && separators when appending lang to voice WS URL', async () => {
    globalThis.window = {
      location: { protocol: 'https:', host: 'example.invalid' },
    } as unknown as Window & typeof globalThis;
    globalThis.fetch = async () =>
      ({
        ok: true,
        json: async () => ({ wsUrl: 'wss://voice.example.invalid/live?' }),
      }) as unknown as Response;

    const url = await resolveLiveVoiceWsUrl('fr');
    assert.equal(url, 'wss://voice.example.invalid/live?lang=fr');
    assert.equal(url.includes('?&'), false);
    assert.equal(url.includes('&&'), false);
  });

  it('safely handles throwing stream.getTracks() during stopMediaStreamSafely teardown', () => {
    const src = readRepoFile('src/hooks/useLiveVoice.ts');
    assert.match(
      src,
      /function stopMediaStreamSafely\(stream: MediaStream \| null \| undefined\): void \{[\s\S]*?try \{\s*tracks = stream\.getTracks\(\);\s*\} catch \{\s*return;\s*\}/,
    );
  });
});

describe('[BFBS-HARDEN-R96] ShareSnapshotModal, AnalyticsTab, MapTab & App.tsx hardening', () => {
  it('ShareSnapshotModal guards throwing error.message getters inside isNativeShareAbort', () => {
    const src = readRepoFile('src/components/ShareSnapshotModal.tsx');
    assert.match(
      src,
      /function isNativeShareAbort\(err: unknown\): boolean \{[\s\S]*?try \{\s*const message = \(err as \{ message\?: unknown \}\)\.message;/,
    );
  });

  it('AnalyticsTab keeps aria-valuenow clamped with clampSimulatedTemp', () => {
    assert.equal(clampSimulatedTemp('999', 21), 55);
    assert.equal(clampSimulatedTemp('-99', 21), -15);
    assert.equal(clampSimulatedTemp('NaN', 21), 21);

    const src = readRepoFile('src/components/AnalyticsTab.tsx');
    assert.match(src, /aria-valuenow=\{clampSimulatedTemp\(simulatedTemp, 21\)\}/);
  });

  it('MapTab ignores modifier-key Escape chords when clearing instant search', () => {
    const src = readRepoFile('src/components/MapTab.tsx');
    assert.match(
      src,
      /e\.key === 'Escape' &&\s*searchQuery &&\s*!e\.altKey &&\s*!e\.ctrlKey &&\s*!e\.metaKey/,
    );
  });

  it('App.tsx guards privacy trigger closest() and rejects hidden/inert/aria-hidden triggers', () => {
    const src = readRepoFile('src/App.tsx');
    assert.match(
      src,
      /insideHiddenAncestor = Boolean\(trigger\.closest\('\[hidden\], \[inert\], \[aria-hidden="true"\]'\)\);/,
    );
    assert.match(src, /!trigger\.hasAttribute\('hidden'\)/);
    assert.match(src, /!trigger\.hasAttribute\('inert'\)/);
    assert.match(src, /!isAriaHidden/);
  });

  it('keeps edited files free of unsafe HTML sinks and secret-like literal prefixes', () => {
    const targets = [
      'src/hooks/useFocusTrap.ts',
      'src/hooks/useKeyboardShortcuts.ts',
      'src/hooks/useLiveVoice.ts',
      'src/components/ShareSnapshotModal.tsx',
      'src/components/AnalyticsTab.tsx',
      'src/components/MapTab.tsx',
      'src/App.tsx',
      'tests/edgesR96.test.ts',
    ];
    const forbiddenSinkRe = /\bdangerouslySetInnerHTML\b|\binnerHTML\s*=|\bdocument\.write\s*\(/;
    const prefixA = ['AI', 'za', 'Sy'].join('');
    const prefixB = ['gh', 'p_'].join('');
    const prefixC = ['s', 'k-'].join('');
    for (const rel of targets) {
      const content = readRepoFile(rel);
      assert.equal(forbiddenSinkRe.test(content), false, `unsafe sink in ${rel}`);
      assert.equal(content.includes(prefixA), false, `unexpected prefix in ${rel}`);
      assert.equal(content.includes(prefixB), false, `unexpected prefix in ${rel}`);
      assert.equal(content.includes(prefixC), false, `unexpected prefix in ${rel}`);
    }
  });
});
