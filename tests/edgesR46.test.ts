import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
} from '../src/hooks/useFocusTrap';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
  useAppKeyboardShortcuts,
  type AppShortcutAction,
  type KeyboardEventLike,
} from '../src/hooks/useKeyboardShortcuts';

import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';

// ---------------------------------------------------------------------------
// Minimal React hook runner & DOM/window shim (zero external dependencies)
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function mountHook<TProps, TReturn = void>(
  hookFn: (props: TProps) => TReturn,
  initialProps: TProps,
  extraRefs?: Map<number, { current: unknown }>,
) {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const refs: Array<{ current: unknown }> = [];
  const effects: EffectSlot[] = [];
  let pendingEffects: Array<{ slot: EffectSlot; create: () => (() => void) | void; deps: readonly unknown[] | undefined }> = [];

  const render = (props: TProps): TReturn => {
    let refIdx = 0;
    let effectIdx = 0;
    pendingEffects = [];

    const prevDispatcher = internals.H;
    internals.H = {
      useRef<T>(initialValue: T) {
        const idx = refIdx++;
        if (idx >= refs.length) {
          refs.push(extraRefs?.get(idx) ?? { current: initialValue });
        }
        return refs[idx];
      },
      useEffect(create: () => (() => void) | void, deps?: readonly unknown[]) {
        if (effectIdx >= effects.length) {
          const slot: EffectSlot = { deps: undefined, cleanup: undefined };
          effects.push(slot);
          pendingEffects.push({ slot, create, deps });
        } else {
          const slot = effects[effectIdx];
          if (depsChanged(slot.deps, deps)) {
            pendingEffects.push({ slot, create, deps });
          }
        }
        effectIdx++;
      },
    };

    let result: TReturn;
    try {
      result = hookFn(props);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const pending of pendingEffects) {
      if (typeof pending.slot.cleanup === 'function') {
        pending.slot.cleanup();
      }
      pending.slot.deps = pending.deps;
      pending.slot.cleanup = pending.create();
    }

    return result;
  };

  render(initialProps);

  return {
    rerender: render,
    unmount() {
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

class MockElement {
  readonly tagName: string;
  private readonly attrs = new Map<string, string>();
  readonly children: MockElement[] = [];
  parentElement: MockElement | null = null;
  style = { display: '', visibility: '' };
  isConnected = false;
  focusCount = 0;
  focusCalls: Array<FocusOptions | undefined> = [];
  private rectCount = 1;

  constructor(tagName: string, attrs: Record<string, string> = {}, private readonly doc: MockDocument) {
    this.tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      this.attrs.set(k.toLowerCase(), v);
    }
  }

  get tabIndex(): number {
    const raw = this.attrs.get('tabindex');
    if (raw !== undefined) {
      const parsed = Number.parseInt(raw, 10);
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    if (this.tagName === 'A' && this.hasAttribute('href')) return 0;
    if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)) return 0;
    return -1;
  }

  appendChild<T extends MockElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    child.setConnected(this.isConnected);
    return child;
  }

  setConnected(connected: boolean): void {
    this.isConnected = connected;
    for (const c of this.children) {
      c.setConnected(connected);
    }
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  contains(other: unknown): boolean {
    let cur = other as MockElement | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector: string): MockElement | null {
    const parts = selector.split(',').map((s) => s.trim());
    let cur: MockElement | null = this;
    while (cur) {
      for (const part of parts) {
        if (matchesSimpleSelector(cur, part)) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  getClientRects(): Array<Record<string, number>> {
    return this.rectCount > 0 ? Array.from({ length: this.rectCount }, () => ({ width: 10, height: 10 })) : [];
  }

  focus(options?: FocusOptions): void {
    this.focusCount += 1;
    this.focusCalls.push(options);
    this.doc.activeElement = this;
  }

  querySelectorAll(selector: string): MockElement[] {
    const parts = selector.split(',').map((s) => s.trim());
    const result: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (parts.some((p) => matchesSimpleSelector(child, p))) {
          result.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return result;
  }
}

function matchesSimpleSelector(el: MockElement, selector: string): boolean {
  let rest = selector;
  const tagMatch = rest.match(/^[a-zA-Z]+/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const notRe = /:not\(\[([a-zA-Z-]+)(?:="([^"]*)")?\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = notRe.exec(rest)) !== null) {
    const [, attr, expected] = m;
    if (expected === undefined ? el.hasAttribute(attr) : el.getAttribute(attr) === expected) return false;
  }
  rest = rest.replace(notRe, '');
  const attrRe = /\[([a-zA-Z-]+)(?:="([^"]*)")?\]/g;
  while ((m = attrRe.exec(rest)) !== null) {
    const [, attr, expected] = m;
    if (expected === undefined ? !el.hasAttribute(attr) : el.getAttribute(attr) !== expected) return false;
  }
  return true;
}

class MockDocument {
  readonly documentElement: MockElement;
  readonly body: MockElement;
  activeElement: MockElement | null;

  constructor() {
    this.documentElement = new MockElement('HTML', {}, this);
    this.documentElement.isConnected = true;
    this.body = this.documentElement.appendChild(new MockElement('BODY', {}, this));
    this.activeElement = this.body;
  }

  createElement(tag: string, attrs: Record<string, string> = {}): MockElement {
    return new MockElement(tag, attrs, this);
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  private nextRafId = 1;
  readonly rafQueue = new Map<number, FrameRequestCallback>();
  readonly listeners = new Map<string, Array<{ fn: KeyListener; capture: boolean }>>();
  getComputedStyle: ((el: MockElement) => { display: string; visibility: string }) | undefined = (el) => el.style;

  requestAnimationFrame(cb: FrameRequestCallback): number {
    const id = this.nextRafId++;
    this.rafQueue.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    this.rafQueue.delete(id);
  }

  flushRaf(): void {
    const batch = Array.from(this.rafQueue.entries());
    this.rafQueue.clear();
    for (const [, cb] of batch) {
      cb(0);
    }
  }

  addEventListener(type: string, fn: KeyListener, capture?: boolean): void {
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, capture: Boolean(capture) });
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: KeyListener, capture?: boolean): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const cap = Boolean(capture);
    const idx = list.findIndex((entry) => entry.fn === fn && entry.capture === cap);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchKeyDown(init: Partial<KeyboardEvent> & { key: string }): { defaultPrevented: boolean } {
    let defaultPrevented = Boolean(init.defaultPrevented);
    const event = {
      ...init,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      },
      stopPropagation() {},
    } as unknown as KeyboardEvent;

    for (const entry of [...(this.listeners.get('keydown') ?? [])]) {
      entry.fn(event);
    }
    return { defaultPrevented };
  }

  keydownListenerCount(): number {
    return (this.listeners.get('keydown') ?? []).length;
  }
}

function restoreGlobal(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

describe('[BFBS-HARDEN-R46] useFocusTrap edge/a11y/cleanup hardening', () => {
  let doc: MockDocument;
  let win: MockWindow;
  let savedDoc: PropertyDescriptor | undefined;
  let savedWin: PropertyDescriptor | undefined;
  let savedHtmlEl: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    savedWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    savedHtmlEl = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');

    doc = new MockDocument();
    win = new MockWindow();
    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'HTMLElement', { value: MockElement, configurable: true, writable: true });
  });

  afterEach(() => {
    restoreGlobal('document', savedDoc);
    restoreGlobal('window', savedWin);
    restoreGlobal('HTMLElement', savedHtmlEl);
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('filters out visibility:collapse, descendants of [hidden] ancestors, and handles missing getComputedStyle', () => {
    const container = doc.body.appendChild(doc.createElement('div'));
    const valid = container.appendChild(doc.createElement('button'));

    const collapsed = container.appendChild(doc.createElement('button'));
    collapsed.style.visibility = 'collapse';

    const hiddenParent = container.appendChild(doc.createElement('div', { hidden: '' }));
    hiddenParent.appendChild(doc.createElement('button'));

    assert.deepEqual(getFocusableElements(container as unknown as HTMLElement), [valid]);

    // Missing getComputedStyle still honors [hidden] ancestor filtering without throwing
    win.getComputedStyle = undefined;
    assert.deepEqual(getFocusableElements(container as unknown as HTMLElement), [valid, collapsed]);
  });

  it('preserves trap, active focus, and trigger restoration when initialFocusRef identity changes while open', () => {
    const trigger = doc.body.appendChild(doc.createElement('button'));
    const container = doc.body.appendChild(doc.createElement('div'));
    const first = container.appendChild(doc.createElement('button'));
    const second = container.appendChild(doc.createElement('button'));

    trigger.focus();
    const containerRef = { current: container as unknown as HTMLElement };
    const trap = mountHook(useFocusTrap, {
      isOpen: true,
      containerRef,
      initialFocusRef: { current: first as unknown as HTMLElement },
    });

    win.flushRaf();
    assert.equal(doc.activeElement, first);
    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.equal(win.keydownListenerCount(), 1);

    // User moves focus to the second control inside the modal
    second.focus();
    const secondCountBefore = second.focusCount;
    const firstCountBefore = first.focusCount;

    // Parent re-renders with a brand-new initialFocusRef wrapper object while isOpen stays true
    trap.rerender({
      isOpen: true,
      containerRef,
      initialFocusRef: { current: first as unknown as HTMLElement },
    });
    win.flushRaf();

    assert.equal(doc.activeElement, second);
    assert.equal(first.focusCount, firstCountBefore);
    assert.equal(second.focusCount, secondCountBefore);
    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.equal(win.keydownListenerCount(), 1);

    // Closing still restores focus to the original trigger and cleans up the listener
    trap.rerender({
      isOpen: false,
      containerRef,
      initialFocusRef: { current: first as unknown as HTMLElement },
    });
    win.flushRaf();

    assert.equal(doc.activeElement, trigger);
    assert.equal(win.keydownListenerCount(), 0);
    assert.equal(getActiveFocusTrapDepth(), 0);
    trap.unmount();
  });

  it('never captures or restores focus to document.documentElement', () => {
    const container = doc.body.appendChild(doc.createElement('div'));
    container.appendChild(doc.createElement('button'));
    doc.activeElement = doc.documentElement;
    const initialCount = doc.documentElement.focusCount;

    const trap = mountHook(useFocusTrap, {
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
    });
    win.flushRaf();
    trap.unmount();
    win.flushRaf();

    assert.equal(doc.documentElement.focusCount, initialCount);
  });

  it('skips initial focus on detached container and sets tabindex="-1" before Tab focus on dynamically empty container', () => {
    const detached = doc.createElement('div');
    const detachedBtn = detached.appendChild(doc.createElement('button'));
    const trapDetached = mountHook(useFocusTrap, {
      isOpen: true,
      containerRef: { current: detached as unknown as HTMLElement },
    });
    win.flushRaf();
    assert.equal(detachedBtn.focusCount, 0);
    trapDetached.unmount();

    // Container opens with a button that later becomes disabled (empty focusables on Tab)
    const container = doc.body.appendChild(doc.createElement('div'));
    const onlyBtn = container.appendChild(doc.createElement('button'));
    const trapDynamic = mountHook(useFocusTrap, {
      isOpen: true,
      containerRef: { current: container as unknown as HTMLElement },
    });
    win.flushRaf();
    assert.equal(doc.activeElement, onlyBtn);
    assert.equal(container.hasAttribute('tabindex'), false);

    onlyBtn.setAttribute('disabled', '');
    const res = win.dispatchKeyDown({ key: 'Tab' });
    assert.equal(res.defaultPrevented, true);
    assert.equal(container.getAttribute('tabindex'), '-1');
    assert.equal(doc.activeElement, container);

    // Tab during IME composition must not be hijacked
    const imeRes = win.dispatchKeyDown({ key: 'Tab', isComposing: true });
    assert.equal(imeRes.defaultPrevented, false);

    trapDynamic.unmount();
    assert.equal(win.keydownListenerCount(), 0);
  });
});

describe('[BFBS-HARDEN-R46] useKeyboardShortcuts edge/cleanup hardening', () => {
  let savedWin: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  });

  afterEach(() => {
    restoreGlobal('window', savedWin);
  });

  it('walks parentElement when closest() misses case/whitespace-padded editable attrs or throws', () => {
    const upperCeParent = {
      tagName: 'DIV',
      getAttribute: (name: string) => (name === 'contenteditable' ? ' TRUE ' : null),
      closest: () => null,
      parentElement: null,
    };
    const childInUpperCe = {
      tagName: 'SPAN',
      getAttribute: () => null,
      closest: () => null,
      parentElement: upperCeParent,
    };
    assert.equal(isEditableTarget(childInUpperCe as unknown as EventTarget), true);

    const paddedRoleParent = {
      tagName: 'DIV',
      getAttribute: (name: string) => (name === 'role' ? ' TextBox ' : null),
      parentElement: null,
    };
    const childWithThrowingClosest = {
      tagName: 'SPAN',
      getAttribute: () => null,
      closest: () => {
        throw new Error('selector failure');
      },
      parentElement: paddedRoleParent,
    };
    assert.equal(isEditableTarget(childWithThrowingClosest as unknown as EventTarget), true);

    const nonEditableParent = {
      tagName: 'DIV',
      getAttribute: () => null,
      closest: () => null,
      parentElement: null,
    };
    const nonEditableChild = {
      tagName: 'SPAN',
      getAttribute: () => null,
      closest: () => null,
      parentElement: nonEditableParent,
    };
    assert.equal(isEditableTarget(nonEditableChild as unknown as EventTarget), false);
  });

  it('blocks AltGraph modifier events and tolerates throwing getModifierState()', () => {
    const altGrEvent: KeyboardEventLike = {
      key: '1',
      getModifierState: (state) => state === 'AltGraph',
    };
    assert.equal(shouldIgnoreShortcutEvent(altGrEvent), true);
    assert.equal(resolveAppShortcut(altGrEvent), null);

    const throwingModEvent: KeyboardEventLike = {
      key: '2',
      getModifierState: () => {
        throw new Error('not supported');
      },
    };
    assert.equal(shouldIgnoreShortcutEvent(throwingModEvent), false);
    assert.deepEqual(resolveAppShortcut(throwingModEvent), {
      type: 'tab',
      tab: 'hotspots',
      key: '2',
    });
  });

  it('guards missing window listener APIs, missing event.preventDefault, and cleans up on disable/unmount', () => {
    // Window without addEventListener must not throw
    Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
    assert.doesNotThrow(() => {
      const m = mountHook(useAppKeyboardShortcuts, { enabled: true, onAction: () => {} });
      m.unmount();
    });

    const win = new MockWindow();
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });

    const seen: AppShortcutAction[] = [];
    const mounted = mountHook(useAppKeyboardShortcuts, {
      enabled: true,
      onAction: (action) => seen.push(action),
    });
    assert.equal(win.keydownListenerCount(), 1);

    // Synthetic event without preventDefault() still dispatches cleanly
    const listeners = win.listeners.get('keydown') ?? [];
    assert.doesNotThrow(() => {
      listeners[0].fn({ key: 't' } as unknown as KeyboardEvent);
    });
    assert.deepEqual(seen, [{ type: 'toggle-theme', key: 't' }]);

    // Disabling removes listener without leaking
    mounted.rerender({ enabled: false, onAction: (action) => seen.push(action) });
    assert.equal(win.keydownListenerCount(), 0);
    mounted.unmount();
    assert.equal(win.keydownListenerCount(), 0);
  });
});

describe('[BFBS-HARDEN-R46] ErrorBoundary & ErrorBoundaryFallback edge/a11y hardening', () => {
  it('falls back to default headingId when headingId contains internal whitespace', () => {
    const html = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'View failed',
        description: 'Try again shortly.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        headingId: 'bad heading id',
        onRetry: () => {},
      }),
    );

    assert.match(html, /id="error-boundary-heading"/);
    assert.match(html, /aria-labelledby="error-boundary-heading"/);
    assert.match(html, /aria-describedby="error-boundary-heading-description"/);
  });

  it('autoFocusRetry skips detached refs and focuses connected refs safely', () => {
    const doc = new MockDocument();
    const detachedBtn = doc.createElement('button');
    const detachedRefs = new Map<number, { current: unknown }>([[0, { current: detachedBtn }]]);

    const mDetached = mountHook(
      (props: { autoFocusRetry: boolean }) =>
        ErrorBoundaryFallback({
          title: 'Fallback',
          description: 'Desc',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          autoFocusRetry: props.autoFocusRetry,
          onRetry: () => {},
        }),
      { autoFocusRetry: true },
      detachedRefs,
    );
    assert.equal(detachedBtn.focusCount, 0);
    mDetached.unmount();

    const connectedBtn = doc.body.appendChild(doc.createElement('button'));
    const connectedRefs = new Map<number, { current: unknown }>([[0, { current: connectedBtn }]]);
    const mConnected = mountHook(
      (props: { autoFocusRetry: boolean }) =>
        ErrorBoundaryFallback({
          title: 'Fallback',
          description: 'Desc',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          autoFocusRetry: props.autoFocusRetry,
          onRetry: () => {},
        }),
      { autoFocusRetry: true },
      connectedRefs,
    );
    assert.equal(connectedBtn.focusCount, 1);
    assert.deepEqual(connectedBtn.focusCalls[0], { preventScroll: true });
    mConnected.unmount();
  });

  it('preserves error state across NaN and -0/0 resetKeys and clears on real key change', () => {
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'ok'),
      resetKey: Number.NaN,
      onError: () => {
        throw new Error('report error');
      },
      onReset: () => {
        throw new Error('reset error');
      },
    });
    boundary.setState = (updater) => {
      const next = typeof updater === 'function' ? updater(boundary.state, boundary.props) : updater;
      if (next) boundary.state = { ...boundary.state, ...next };
    };

    assert.doesNotThrow(() =>
      boundary.componentDidCatch(new Error('SECRET_INTERNAL_STACK'), { componentStack: 'at View' }),
    );

    boundary.state = { hasError: true };
    boundary.componentDidUpdate({ ...boundary.props, resetKey: Number.NaN });
    assert.equal(boundary.state.hasError, true);

    (boundary as { props: typeof boundary.props }).props = { ...boundary.props, resetKey: 0 };
    boundary.componentDidUpdate({ ...boundary.props, resetKey: -0 });
    assert.equal(boundary.state.hasError, true);

    (boundary as { props: typeof boundary.props }).props = { ...boundary.props, resetKey: 'tab-b' };
    boundary.componentDidUpdate({ ...boundary.props, resetKey: 'tab-a' });
    assert.equal(boundary.state.hasError, false);

    boundary.state = { hasError: true };
    assert.doesNotThrow(() => boundary.handleRetry());
    assert.equal(boundary.state.hasError, false);
  });
});
