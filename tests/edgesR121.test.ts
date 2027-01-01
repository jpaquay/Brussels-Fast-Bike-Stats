import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

import {
  getActiveFocusTrapDepth,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';
import {
  isEditableTarget,
  resolveAppShortcut,
  shouldIgnoreShortcutEvent,
} from '../src/hooks/useKeyboardShortcuts';
import { isModifiedNavigationClick } from '../src/App';

const ROOT_DIR = process.cwd();

interface SyntheticNode {
  tagName: string;
  parentElement: SyntheticNode | null;
  parentNode: SyntheticNode | null;
  isConnected?: boolean;
  disabled?: boolean;
  attrs: Map<string, string>;
  children: SyntheticNode[];
  focusCount: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  hasAttribute(name: string): boolean;
  getClientRects(): unknown[];
  focus(): void;
  contains(other: unknown): boolean;
  closest(): null;
  matches(): boolean;
  querySelectorAll(): SyntheticNode[];
}

function makeNode(
  tagName: string,
  attrs: Record<string, string> = {},
  overrides: Partial<SyntheticNode> & {
    isConnectedGetter?: () => boolean;
    rectCount?: number;
  } = {},
): SyntheticNode {
  const attrMap = new Map<string, string>();
  for (const [k, v] of Object.entries(attrs)) {
    attrMap.set(k.toLowerCase(), v);
  }
  const rectCount = overrides.rectCount ?? 1;
  const node: SyntheticNode = {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    parentNode: null,
    isConnected: true,
    attrs: attrMap,
    children: [],
    focusCount: 0,
    getAttribute(name: string) {
      return attrMap.get(name.toLowerCase()) ?? null;
    },
    setAttribute(name: string, value: string) {
      attrMap.set(name.toLowerCase(), value);
    },
    hasAttribute(name: string) {
      return attrMap.has(name.toLowerCase());
    },
    getClientRects() {
      return Array.from({ length: rectCount }, () => ({ width: 10, height: 10 }));
    },
    focus() {
      this.focusCount += 1;
    },
    contains(other: unknown) {
      if (other === this) return true;
      return this.children.some((c) => c.contains(other));
    },
    closest() {
      return null;
    },
    matches() {
      return false;
    },
    querySelectorAll() {
      return [];
    },
    ...overrides,
  };
  if (overrides.isConnectedGetter) {
    Object.defineProperty(node, 'isConnected', {
      configurable: true,
      enumerable: true,
      get: overrides.isConnectedGetter,
    });
  }
  return node;
}

function runUseFocusTrap(opts: UseFocusTrapOptions): () => void {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const refs: Array<{ current: unknown }> = [];
  const pendingEffects: Array<() => void | (() => void)> = [];
  const cleanups: Array<() => void> = [];
  const prevDispatcher = internals.H;

  let refIdx = 0;
  internals.H = {
    useRef<T>(init: T) {
      if (refIdx >= refs.length) refs.push({ current: init });
      return refs[refIdx++];
    },
    useEffect(fn: () => void | (() => void)) {
      pendingEffects.push(fn);
    },
  };

  try {
    useFocusTrap(opts);
  } finally {
    internals.H = prevDispatcher;
  }

  for (const create of pendingEffects) {
    const cleanup = create();
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  }

  return () => {
    for (const c of cleanups) c();
  };
}

describe('[BFBS-HARDEN-R121] useFocusTrap restoreFocus, addEventListener rollback & hostile globals', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;
  const originalHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;

  afterEach(() => {
    if (originalWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = originalWindow;
    if (originalDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = originalDocument;
    if (originalHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
    else (globalThis as Record<string, unknown>).HTMLElement = originalHTMLElement;
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('skips restoring focus on close when restoreFocus is false, and restores by default', () => {
    class FakeHTMLElement {
      isConnected = true;
    }

    const trigger = Object.assign(new FakeHTMLElement(), makeNode('button'));
    const modalBtn = Object.assign(new FakeHTMLElement(), makeNode('button'));
    const container = Object.assign(new FakeHTMLElement(), makeNode('div'));
    container.children.push(modalBtn);
    container.querySelectorAll = () => [modalBtn];

    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const mockWin = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(type, list.filter((item) => item !== fn));
      },
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };
    const mockDoc = {
      body: new FakeHTMLElement(),
      documentElement: new FakeHTMLElement(),
      activeElement: trigger,
    };

    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;

    const cleanupNoRestore = runUseFocusTrap({
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
      restoreFocus: false,
    });
    try {
      assert.equal(getActiveFocusTrapDepth(), 1);
      assert.equal(modalBtn.focusCount, 1);
    } finally {
      cleanupNoRestore();
    }
    assert.equal(trigger.focusCount, 0);
    assert.equal(getActiveFocusTrapDepth(), 0);

    const cleanupWithRestore = runUseFocusTrap({
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
    });
    try {
      assert.equal(getActiveFocusTrapDepth(), 1);
    } finally {
      cleanupWithRestore();
    }
    assert.equal(trigger.focusCount, 1);
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('rolls back activeTrapStack and cancels initial rAF when window.addEventListener throws', () => {
    const cancelledIds: number[] = [];
    const mockWin = {
      addEventListener() {
        throw new Error('Blocked listener registration');
      },
      removeEventListener() {},
      requestAnimationFrame: () => 42,
      cancelAnimationFrame: (id: number) => {
        cancelledIds.push(id);
      },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };
    const mockDoc = {
      body: makeNode('body'),
      documentElement: makeNode('html'),
      activeElement: null,
    };

    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    delete (globalThis as Record<string, unknown>).HTMLElement;

    const container = makeNode('div');
    const cleanup = runUseFocusTrap({
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
    });

    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.deepEqual(cancelledIds, [42]);
    cleanup();
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('survives throwing document.activeElement, requestAnimationFrame, and isConnected getters', () => {
    class FakeHTMLElement {}
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const mockWin = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(type, list.filter((item) => item !== fn));
      },
      requestAnimationFrame() {
        throw new Error('rAF unavailable');
      },
      cancelAnimationFrame() {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    };
    const mockDoc = {
      body: new FakeHTMLElement(),
      documentElement: new FakeHTMLElement(),
    };
    Object.defineProperty(mockDoc, 'activeElement', {
      configurable: true,
      get() {
        throw new Error('Cross-origin activeElement blocked');
      },
    });

    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;

    const hostileBtn = makeNode('button', {}, {
      isConnectedGetter: () => {
        throw new Error('Detached node getter threw');
      },
    });
    const container = makeNode('div');
    container.querySelectorAll = () => [hostileBtn];

    let closeCalls = 0;
    const cleanup = runUseFocusTrap({
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
      initialFocusRef: { current: hostileBtn as unknown as HTMLElement },
      onClose: () => {
        closeCalls += 1;
      },
    });
    try {
      assert.equal(getActiveFocusTrapDepth(), 1);
      let prevented = false;
      for (const fn of listeners.get('keydown') ?? []) {
        fn({
          key: 'Escape',
          defaultPrevented: false,
          isComposing: false,
          keyCode: 0,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          preventDefault() {
            prevented = true;
          },
          stopPropagation() {},
        });
      }
      assert.equal(prevented, true);
      assert.equal(closeCalls, 1);
    } finally {
      cleanup();
    }
    assert.equal(getActiveFocusTrapDepth(), 0);
  });
});

describe('[BFBS-HARDEN-R121] useKeyboardShortcuts Shadow DOM contenteditable="false" island', () => {
  it('allows global shortcuts from a contenteditable="false" island inside a Shadow DOM editable ancestor', () => {
    const ceTrueHost = makeNode('div', { contenteditable: 'true' });
    const ceFalseIsland = makeNode('div', { contenteditable: ' FALSE ' });
    const chipButton = makeNode('button');
    chipButton.parentElement = ceFalseIsland;
    ceFalseIsland.parentElement = ceTrueHost;

    const ev = {
      key: 'g',
      target: ceTrueHost as unknown as EventTarget,
      composedPath: () => [
        chipButton as unknown as EventTarget,
        ceFalseIsland as unknown as EventTarget,
        ceTrueHost as unknown as EventTarget,
      ],
    };

    assert.equal(shouldIgnoreShortcutEvent(ev), false);
    assert.deepEqual(resolveAppShortcut(ev), { type: 'toggle-chat', key: 'g' });
  });

  it('still blocks shortcuts when a real form control or textbox role appears inside a contenteditable="false" path', () => {
    const ceTrueHost = makeNode('div', { contenteditable: 'true' });
    const ceFalseIsland = makeNode('div', { contenteditable: 'false' });
    const nestedInput = makeNode('input');

    const evInput = {
      key: '1',
      target: ceTrueHost as unknown as EventTarget,
      composedPath: () => [
        ceFalseIsland as unknown as EventTarget,
        nestedInput as unknown as EventTarget,
        ceTrueHost as unknown as EventTarget,
      ],
    };
    assert.equal(shouldIgnoreShortcutEvent(evInput), true);
    assert.equal(resolveAppShortcut(evInput), null);

    const textboxEl = makeNode('div', { role: 'textbox' });
    assert.equal(
      isEditableTarget(textboxEl as unknown as EventTarget, { ignoreContentEditable: true }),
      true,
    );
    assert.equal(
      isEditableTarget(ceTrueHost as unknown as EventTarget, { ignoreContentEditable: true }),
      false,
    );
  });
});

describe('[BFBS-HARDEN-R121] App navigation click guards & a11y/focus source invariants', () => {
  it('detects modifier-key and non-primary mouse button navigation clicks', () => {
    assert.equal(isModifiedNavigationClick(null), false);
    assert.equal(isModifiedNavigationClick(undefined), false);
    assert.equal(isModifiedNavigationClick({ button: 0 }), false);
    assert.equal(isModifiedNavigationClick({}), false);
    assert.equal(isModifiedNavigationClick({ metaKey: true, button: 0 }), true);
    assert.equal(isModifiedNavigationClick({ ctrlKey: true, button: 0 }), true);
    assert.equal(isModifiedNavigationClick({ shiftKey: true, button: 0 }), true);
    assert.equal(isModifiedNavigationClick({ altKey: true, button: 0 }), true);
    assert.equal(isModifiedNavigationClick({ button: 1 }), true);
    assert.equal(isModifiedNavigationClick({ button: 2 }), true);
  });

  it('guards App tab/docs links, privacy dialog focus handoff, theme group role, and roving tablist defaultPrevented', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /if \(isModifiedNavigationClick\(e\)\) return;\s*if \(e\) e\.preventDefault\(\);/);
    assert.match(appSrc, /if \(isModifiedNavigationClick\(e\)\) return;\s*closeInfoModal\(\);/);
    assert.match(appSrc, /useFocusTrap\(\{\s*isOpen: isPrivacyOpen,\s*containerRef: privacyDialogRef,\s*onClose: closePrivacyDialog,\s*restoreFocus: false,/);
    assert.match(appSrc, /typeof HTMLElement !== 'undefined'/);
    assert.match(appSrc, /ariaHiddenVal\.trim\(\)\.toLowerCase\(\) === 'true'/);
    assert.match(appSrc, /role="group"\s+aria-label=\{`\$\{t\('lightMode'\)\} \/ \$\{t\('darkMode'\)\}`\}/);

    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'MapTab.tsx'), 'utf8');
    assert.match(mapSrc, /handleRovingTabKeyDown[\s\S]*?if \(e\.defaultPrevented\) return;/);

    const counterSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'CounterDetails.tsx'),
      'utf8',
    );
    assert.match(counterSrc, /counter-preset-tab-[\s\S]*?onKeyDown=\{\(e\) => \{\s*if \(e\.defaultPrevented\) return;/);

    const analyticsSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'AnalyticsTab.tsx'),
      'utf8',
    );
    assert.match(analyticsSrc, /commuter-tab-[\s\S]*?onKeyDown=\{\(e\) => \{\s*if \(e\.defaultPrevented\) return;/);
  });
});
