import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';

process.env.SKIP_STANDALONE_START = '1';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r106-react-leaflet';
const STUB_LEAFLET = 'virtual:r106-leaflet';
const STUB_CSS = 'virtual:r106-css';
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', shortCircuit: true, source: 'export default {};' };
  if (url === STUB_LEAFLET) {
    return { format: 'module', shortCircuit: true, source: 'export default { divIcon: (o) => o };' };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const MapContainer = () => null; export const TileLayer = () => null; export const Marker = () => null; export const Popup = () => null; export const CircleMarker = () => null;',
    };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(STUB_LOADER)}`);

const { getFocusableElements, useFocusTrap, getActiveFocusTrapDepth } = await import(
  '../src/hooks/useFocusTrap'
);
const { isEditableTarget, useAppKeyboardShortcuts } = await import(
  '../src/hooks/useKeyboardShortcuts'
);
const { isSafePhotoUrl } = await import('../src/components/MapTab');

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
  const effects: EffectSlot[] = [];
  let refIdx = 0;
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
    const pendingEffects: Array<{
      idx: number;
      fn: () => (() => void) | void;
      deps: readonly unknown[] | undefined;
    }> = [];
    refIdx = 0;
    effectIdx = 0;
    internals.H = {
      useRef(initial: unknown) {
        const idx = refIdx++;
        if (idx >= refs.length) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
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
    // React runs effect cleanups in declaration order
    for (const slot of effects) {
      if (slot && typeof slot.cleanup === 'function') {
        slot.cleanup();
      }
    }
    effects.length = 0;
  }

  return { run, unmount };
}

const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
const origDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
const origHTMLElementDesc = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');

function restoreGlobals() {
  if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
  else delete (globalThis as { window?: unknown }).window;
  if (origDocumentDesc) Object.defineProperty(globalThis, 'document', origDocumentDesc);
  else delete (globalThis as { document?: unknown }).document;
  if (origHTMLElementDesc) Object.defineProperty(globalThis, 'HTMLElement', origHTMLElementDesc);
  else delete (globalThis as { HTMLElement?: unknown }).HTMLElement;
}

afterEach(() => {
  restoreGlobals();
});

describe('[BFBS-HARDEN-R106] useFocusTrap unmount-while-open rAF cleanup & hostile DOM guards', () => {
  it('cancels the initial-focus rAF on unmount while open and uses safeCancelAnimationFrame without leaking listeners', () => {
    class MockHTMLElement {}
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: MockHTMLElement,
      configurable: true,
      writable: true,
    });

    let nextRafId = 1;
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    const cancelledIds: number[] = [];
    let keydownListener: ((e: KeyboardEvent) => void) | null = null;

    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          if (type === 'keydown') keydownListener = fn;
        },
        removeEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          if (type === 'keydown' && keydownListener === fn) keydownListener = null;
        },
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          const id = nextRafId++;
          rafCallbacks.set(id, cb);
          return id;
        },
        cancelAnimationFrame: (id: number) => {
          cancelledIds.push(id);
          rafCallbacks.delete(id);
        },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      },
      configurable: true,
      writable: true,
    });

    let triggerFocused = false;
    const trigger = Object.assign(new MockHTMLElement(), {
      isConnected: true,
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => null,
      getClientRects: () => [{ width: 100, height: 32 }],
      matches: () => false,
      focus: () => {
        triggerFocused = true;
      },
    }) as unknown as HTMLElement;

    const body = Object.assign(new MockHTMLElement(), {}) as unknown as HTMLElement;
    const docEl = Object.assign(new MockHTMLElement(), {}) as unknown as HTMLElement;
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: trigger,
        body,
        documentElement: docEl,
      },
      configurable: true,
      writable: true,
    });

    const container = Object.assign(new MockHTMLElement(), {
      isConnected: true,
      contains: () => false,
      querySelectorAll: () => [],
      hasAttribute: () => true,
      setAttribute: () => {},
      focus: () => {},
    }) as unknown as HTMLElement;

    const runner = createHookRunner();
    const containerRef = { current: container };
    runner.run(() => useFocusTrap({ isOpen: true, containerRef }));
    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.ok(keydownListener);
    assert.ok(rafCallbacks.has(1), 'initial focus rAF queued');

    // Unmount directly while isOpen is true: initial focus rAF is cancelled,
    // listener is removed, and focus restore rAF is queued cleanly.
    runner.unmount();
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(keydownListener, null);
    assert.ok(cancelledIds.includes(1), 'initial focus rAF must be cancelled on unmount');
    assert.equal(triggerFocused, false);
    for (const cb of rafCallbacks.values()) cb(0);
    assert.equal(triggerFocused, true, 'restore rAF returns focus to trigger element');
  });

  it('survives throwing getClientRects() in getFocusableElements without crashing', () => {
    const throwingEl = {
      tagName: 'BUTTON',
      tabIndex: 0,
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => null,
      matches: () => false,
      getClientRects: () => {
        throw new Error('getClientRects boom');
      },
    } as unknown as HTMLElement;

    const visibleBtn = {
      tagName: 'BUTTON',
      tabIndex: 0,
      hasAttribute: () => false,
      getAttribute: () => null,
      closest: () => null,
      matches: () => false,
      getClientRects: () => [{ width: 80, height: 32 }],
    } as unknown as HTMLElement;

    const container = {
      querySelectorAll: () => [throwingEl, visibleBtn],
    } as unknown as HTMLElement;

    const focusables = getFocusableElements(container);
    assert.deepEqual(focusables, [visibleBtn]);
  });

  it('survives throwing container.setAttribute() and window.cancelAnimationFrame() during trap lifecycle', () => {
    class MockHTMLElement {}
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: MockHTMLElement,
      configurable: true,
      writable: true,
    });

    let keydownListener: ((e: KeyboardEvent) => void) | null = null;
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          if (type === 'keydown') keydownListener = fn;
        },
        removeEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
          if (type === 'keydown' && keydownListener === fn) keydownListener = null;
        },
        requestAnimationFrame: () => 42,
        cancelAnimationFrame: () => {
          throw new Error('cancelAnimationFrame boom');
        },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      },
      configurable: true,
      writable: true,
    });

    const body = Object.assign(new MockHTMLElement(), {}) as unknown as HTMLElement;
    const docEl = Object.assign(new MockHTMLElement(), {}) as unknown as HTMLElement;
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: body,
        body,
        documentElement: docEl,
      },
      configurable: true,
      writable: true,
    });

    let focusCalls = 0;
    const container = Object.assign(new MockHTMLElement(), {
      isConnected: true,
      contains: () => false,
      querySelectorAll: () => [],
      hasAttribute: () => false,
      setAttribute: () => {
        throw new Error('read-only attribute');
      },
      focus: () => {
        focusCalls += 1;
      },
    }) as unknown as HTMLElement;

    const runner = createHookRunner();
    const containerRef = { current: container };
    runner.run(() => useFocusTrap({ isOpen: true, containerRef }));
    assert.ok(keydownListener);

    let prevented = false;
    assert.doesNotThrow(() => {
      keydownListener!({
        key: 'Tab',
        defaultPrevented: false,
        isComposing: false,
        keyCode: 9,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as KeyboardEvent);
    });
    assert.equal(prevented, true);
    assert.equal(focusCalls, 1);

    assert.doesNotThrow(() => runner.unmount());
    assert.equal(getActiveFocusTrapDepth(), 0);
  });
});

describe('[BFBS-HARDEN-R106] useKeyboardShortcuts hostile getter resilience & teardown safety', () => {
  it('survives throwing tagName, parentElement, and parentNode getters in isEditableTarget', () => {
    const hostileChild = {
      get tagName() {
        throw new Error('tagName boom');
      },
      get isContentEditable() {
        return false;
      },
      getAttribute: () => null,
      closest: () => null,
      get parentElement() {
        throw new Error('parentElement boom');
      },
      get parentNode() {
        throw new Error('parentNode boom');
      },
    } as unknown as EventTarget;

    assert.equal(isEditableTarget(hostileChild), false);

    const editableParent = {
      tagName: 'TEXTAREA',
      parentElement: null,
      parentNode: null,
    } as unknown as EventTarget;

    const childWithThrowingTag = {
      get tagName() {
        throw new Error('tagName boom');
      },
      getAttribute: () => null,
      closest: () => null,
      parentElement: editableParent,
    } as unknown as EventTarget;

    assert.equal(isEditableTarget(childWithThrowingTag), true);
  });

  it('does not throw during unmount if global window is removed before cleanup runs', () => {
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });

    const runner = createHookRunner();
    runner.run(() =>
      useAppKeyboardShortcuts({
        enabled: true,
        onAction: () => {},
      }),
    );

    delete (globalThis as { window?: unknown }).window;
    assert.doesNotThrow(() => runner.unmount());
  });
});

describe('[BFBS-HARDEN-R106] MapTab encoded traversal guard & window teardown safety', () => {
  it('rejects percent-encoded traversal and control sequences in relative photo URLs', () => {
    assert.equal(isSafePhotoUrl('/images/counters/CB1142.webp'), true);
    assert.equal(isSafePhotoUrl('/images/%2e%2e/secret.webp'), false);
    assert.equal(isSafePhotoUrl('/images/%252e%252e/secret.webp'), false);
    assert.equal(isSafePhotoUrl('/images/foo%5cbar.webp'), false);
    assert.equal(isSafePhotoUrl('/images/bad%00.webp'), false);
    assert.equal(isSafePhotoUrl('/images/%E0%A4%A.webp'), false);
    assert.equal(isSafePhotoUrl('https://cdn.example.com/bike.webp'), true);
    assert.equal(isSafePhotoUrl('https://user@cdn.example.com/bike.webp'), false);
  });

  it('guards typeof window !== "undefined" in MapTab shortcut cleanup', () => {
    const src = readRepoFile('src/components/MapTab.tsx');
    const idx = src.indexOf("window.addEventListener('keydown', handleKeyDown);");
    assert.ok(idx !== -1);
    const cleanupSlice = src.slice(idx, idx + 220);
    assert.ok(cleanupSlice.includes("typeof window !== 'undefined'"));
    assert.ok(cleanupSlice.includes("typeof window.removeEventListener === 'function'"));
  });
});

describe('[BFBS-HARDEN-R106] Blob export empty-URL/failed-click safety, matchMedia & modal aria-keyshortcuts', () => {
  it('CounterDetails guards empty blob URLs and revokes immediately if link.click() throws', () => {
    const src = readRepoFile('src/components/CounterDetails.tsx');
    const start = src.indexOf('const handleDownloadCsv = () => {');
    assert.ok(start !== -1);
    const body = src.slice(start, start + 1900);
    assert.ok(body.includes('if (!url) return;'));
    assert.ok(body.includes('let didClick = false;'));
    assert.ok(body.includes('didClick = true;'));
    assert.ok(body.includes('if (didClick) {'));
  });

  it('AnalyticsTab guards empty blob URLs and defers revoke timer until click succeeds', () => {
    const src = readRepoFile('src/components/AnalyticsTab.tsx');
    const start = src.indexOf('const handleExportHistoricalCsv = () => {');
    assert.ok(start !== -1);
    const body = src.slice(start, start + 2100);
    assert.ok(body.includes('if (!url) return;'));
    assert.ok(body.includes('let didClick = false;'));
    assert.ok(body.includes('if (didClick) {'));
    assert.ok(body.includes("typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'"));
  });

  it('ShareSnapshotModal triggerBlobDownload rejects empty URLs before clicking or scheduling revoke', () => {
    const src = readRepoFile('src/components/ShareSnapshotModal.tsx');
    const start = src.indexOf('function triggerBlobDownload(');
    assert.ok(start !== -1);
    const body = src.slice(start, start + 900);
    assert.ok(body.includes('if (!url) return false;'));
  });

  it('GracqChatDrawer wraps window.matchMedia in try/catch and sets aria-keyshortcuts="Escape" on close button', () => {
    const src = readRepoFile('src/components/GracqChatDrawer.tsx');
    const matchIdx = src.indexOf("window.matchMedia('(prefers-reduced-motion: reduce)')");
    assert.ok(matchIdx !== -1);
    const surrounding = src.slice(Math.max(0, matchIdx - 120), matchIdx + 160);
    assert.ok(surrounding.includes('try {'));
    assert.ok(surrounding.includes('} catch {'));

    const closeIdx = src.indexOf("title={t('closePanel')}");
    assert.ok(closeIdx !== -1);
    const closeBtn = src.slice(Math.max(0, closeIdx - 520), closeIdx + 40);
    assert.ok(closeBtn.includes('aria-keyshortcuts="Escape"'));
  });

  it('App.tsx guards trigger.getClientRects() & cancelAnimationFrame and marks modal close buttons with aria-keyshortcuts="Escape"', () => {
    const src = readRepoFile('src/App.tsx');
    const rectsIdx = src.indexOf('hasClientRects = typeof trigger.getClientRects');
    assert.ok(rectsIdx !== -1);
    const rectsBlock = src.slice(Math.max(0, rectsIdx - 40), rectsIdx + 180);
    assert.ok(rectsBlock.includes('try {'));
    assert.ok(rectsBlock.includes('} catch {'));

    const rafIdx = src.indexOf('window.cancelAnimationFrame(rafId);');
    assert.ok(rafIdx !== -1);
    const rafBlock = src.slice(Math.max(0, rafIdx - 160), rafIdx + 140);
    assert.ok(rafBlock.includes("typeof window !== 'undefined'"));
    assert.ok(rafBlock.includes('try {'));

    const infoTitleIdx = src.indexOf('id="info-modal-title"');
    assert.ok(infoTitleIdx !== -1);
    const infoCloseIdx = src.indexOf('onClick={closeInfoModal}', infoTitleIdx);
    assert.ok(infoCloseIdx !== -1);
    const infoCloseBtn = src.slice(infoCloseIdx, infoCloseIdx + 200);
    assert.ok(infoCloseBtn.includes('aria-keyshortcuts="Escape"'));

    const privacyTitleIdx = src.indexOf('id="fb-privacy-dialog-title"');
    assert.ok(privacyTitleIdx !== -1);
    const privacyCloseIdx = src.indexOf('onClick={() => closePrivacyDialog()}', privacyTitleIdx);
    assert.ok(privacyCloseIdx !== -1);
    const privacyCloseBtn = src.slice(privacyCloseIdx, privacyCloseIdx + 200);
    assert.ok(privacyCloseBtn.includes('aria-keyshortcuts="Escape"'));
  });
});
