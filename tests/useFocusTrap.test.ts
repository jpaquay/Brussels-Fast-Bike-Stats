import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';

// ---------------------------------------------------------------------------
// Minimal DOM & window shim tailored to useFocusTrap (zero external test deps)
// ---------------------------------------------------------------------------

interface MockStyle {
  display: string;
  visibility: string;
}

class MockHTMLElement {
  readonly tagName: string;
  private readonly attrs = new Map<string, string>();
  readonly children: MockHTMLElement[] = [];
  parentElement: MockHTMLElement | null = null;
  style: MockStyle = { display: '', visibility: '' };
  isConnected = false;
  private rectCount = 1;
  throwsOnFocus = false;
  focusCount = 0;

  constructor(
    tagName: string,
    attrs: Record<string, string> = {},
    private readonly doc: MockDocument,
  ) {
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

  setRectCount(count: number): this {
    this.rectCount = count;
    return this;
  }

  appendChild<T extends MockHTMLElement>(child: T): T {
    if (child.parentElement) {
      child.parentElement.removeChild(child);
    }
    child.parentElement = this;
    this.children.push(child);
    child.setConnectedRecursive(this.isConnected);
    return child;
  }

  removeChild(child: MockHTMLElement): MockHTMLElement {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child.setConnectedRecursive(false);
    }
    return child;
  }

  private setConnectedRecursive(connected: boolean): void {
    this.isConnected = connected;
    for (const c of this.children) {
      c.setConnectedRecursive(connected);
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

  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase());
  }

  contains(other: unknown): boolean {
    let cur = other as MockHTMLElement | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector: string): MockHTMLElement | null {
    const parts = selector.split(',').map((s) => s.trim());
    let cur: MockHTMLElement | null = this;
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

  focus(): void {
    this.focusCount += 1;
    if (this.throwsOnFocus) {
      throw new Error('Cannot focus element');
    }
    this.doc.activeElement = this;
  }

  querySelectorAll(selector: string): MockHTMLElement[] {
    const parts = selector.split(',').map((s) => s.trim());
    const result: MockHTMLElement[] = [];
    const walk = (node: MockHTMLElement) => {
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

function matchesSimpleSelector(el: MockHTMLElement, selector: string): boolean {
  let rest = selector;

  // Optional leading tag name
  const tagMatch = rest.match(/^[a-zA-Z]+/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  // :not([attr]) or :not([attr="value"])
  const notRe = /:not\(\[([a-zA-Z-]+)(?:="([^"]*)")?\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = notRe.exec(rest)) !== null) {
    const [, attr, expected] = m;
    if (expected === undefined) {
      if (el.hasAttribute(attr)) return false;
    } else if (el.getAttribute(attr) === expected) {
      return false;
    }
  }
  rest = rest.replace(notRe, '');

  // [attr] or [attr="value"]
  const attrRe = /\[([a-zA-Z-]+)(?:="([^"]*)")?\]/g;
  while ((m = attrRe.exec(rest)) !== null) {
    const [, attr, expected] = m;
    if (expected === undefined) {
      if (!el.hasAttribute(attr)) return false;
    } else if (el.getAttribute(attr) !== expected) {
      return false;
    }
  }

  return true;
}

class MockDocument {
  readonly body: MockHTMLElement;
  activeElement: MockHTMLElement | null;

  constructor() {
    this.body = new MockHTMLElement('BODY', {}, this);
    this.body.isConnected = true;
    this.activeElement = this.body;
  }

  createElement(tag: string, attrs: Record<string, string> = {}): MockHTMLElement {
    return new MockHTMLElement(tag, attrs, this);
  }
}

interface DispatchedKeyEvent {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  propagationStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  private nextRafId = 1;
  private rafQueue = new Map<number, FrameRequestCallback>();
  private keydownListeners: Array<{ listener: KeyListener; capture: boolean }> = [];

  requestAnimationFrame(cb: FrameRequestCallback): number {
    const id = this.nextRafId++;
    this.rafQueue.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    this.rafQueue.delete(id);
  }

  flushNextFrame(): number {
    const pending = Array.from(this.rafQueue.entries());
    this.rafQueue.clear();
    for (const [, cb] of pending) {
      cb(0);
    }
    return pending.length;
  }

  get pendingFrameCount(): number {
    return this.rafQueue.size;
  }

  get keydownListenerCount(): number {
    return this.keydownListeners.length;
  }

  addEventListener(type: string, listener: KeyListener, capture = false): void {
    if (type !== 'keydown') return;
    this.keydownListeners.push({ listener, capture });
  }

  removeEventListener(type: string, listener: KeyListener, capture = false): void {
    if (type !== 'keydown') return;
    const idx = this.keydownListeners.findIndex(
      (entry) => entry.listener === listener && entry.capture === capture,
    );
    if (idx !== -1) this.keydownListeners.splice(idx, 1);
  }

  getComputedStyle(el: MockHTMLElement): { display: string; visibility: string } {
    return {
      display: el.style.display || 'block',
      visibility: el.style.visibility || 'visible',
    };
  }

  dispatchKeyDown(
    key: string,
    opts: { shiftKey?: boolean; isComposing?: boolean; defaultPrevented?: boolean } = {},
  ): DispatchedKeyEvent {
    const event: DispatchedKeyEvent = {
      key,
      shiftKey: opts.shiftKey ?? false,
      isComposing: opts.isComposing ?? false,
      defaultPrevented: opts.defaultPrevented ?? false,
      propagationStopped: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {
        event.propagationStopped = true;
      },
    };
    // Snapshot listener list so removals inside a handler don't skip siblings.
    for (const entry of [...this.keydownListeners]) {
      entry.listener(event as unknown as KeyboardEvent);
    }
    return event;
  }
}

// ---------------------------------------------------------------------------
// Minimal React 19 hook runner for useRef + useEffect
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

interface MountedHook<TProps> {
  rerender(nextProps: TProps): void;
  unmount(): void;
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

function mountHook<TProps>(
  hookFn: (props: TProps) => void,
  initialProps: TProps,
): MountedHook<TProps> {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const refs: Array<{ current: unknown }> = [];
  const effects: EffectSlot[] = [];
  let pendingEffects: Array<{ slot: EffectSlot; create: () => (() => void) | void; deps: readonly unknown[] | undefined }> = [];

  const render = (props: TProps) => {
    let refIdx = 0;
    let effectIdx = 0;
    pendingEffects = [];

    const prevDispatcher = internals.H;
    internals.H = {
      useRef<T>(initialValue: T) {
        if (refIdx >= refs.length) {
          refs.push({ current: initialValue });
        }
        return refs[refIdx++];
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

    try {
      hookFn(props);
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

function asRef(el: MockHTMLElement | null): React.RefObject<HTMLElement | null> {
  return { current: el as unknown as HTMLElement | null };
}

function mountFocusTrap(opts: UseFocusTrapOptions): MountedHook<UseFocusTrapOptions> {
  return mountHook(useFocusTrap, opts);
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('useFocusTrap & getFocusableElements unit and accessibility tests', () => {
  let doc: MockDocument;
  let win: MockWindow;
  let savedDocument: PropertyDescriptor | undefined;
  let savedWindow: PropertyDescriptor | undefined;
  let savedHTMLElement: PropertyDescriptor | undefined;
  const activeMounts: Array<MountedHook<UseFocusTrapOptions>> = [];

  const track = (m: MountedHook<UseFocusTrapOptions>) => {
    activeMounts.push(m);
    return m;
  };

  beforeEach(() => {
    savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    savedHTMLElement = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');

    doc = new MockDocument();
    win = new MockWindow();

    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: MockHTMLElement,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    while (activeMounts.length > 0) {
      activeMounts.pop()?.unmount();
    }
    win.flushNextFrame();

    if (savedDocument) {
      Object.defineProperty(globalThis, 'document', savedDocument);
    } else {
      Reflect.deleteProperty(globalThis, 'document');
    }
    if (savedWindow) {
      Object.defineProperty(globalThis, 'window', savedWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (savedHTMLElement) {
      Object.defineProperty(globalThis, 'HTMLElement', savedHTMLElement);
    } else {
      Reflect.deleteProperty(globalThis, 'HTMLElement');
    }

    assert.equal(getActiveFocusTrapDepth(), 0, 'focus-trap stack must be empty after test teardown');
  });

  describe('getFocusableElements filtering', () => {
    it('returns enabled, visible focusable controls in DOM order', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const link = container.appendChild(doc.createElement('a', { href: '#details' }));
      const btn = container.appendChild(doc.createElement('button'));
      const input = container.appendChild(doc.createElement('input', { type: 'text' }));
      const select = container.appendChild(doc.createElement('select'));
      const textarea = container.appendChild(doc.createElement('textarea'));
      const tabZero = container.appendChild(doc.createElement('div', { tabindex: '0' }));
      const tabPos = container.appendChild(doc.createElement('span', { tabindex: '2' }));

      const focusables = getFocusableElements(container as unknown as HTMLElement);
      assert.deepEqual(focusables, [link, btn, input, select, textarea, tabZero, tabPos]);
    });

    it('skips disabled, hidden, negative-tabindex, aria-hidden, inert, display:none, visibility:hidden, and zero-rect elements', () => {
      const container = doc.body.appendChild(doc.createElement('div'));

      // Valid elements (should survive)
      const firstValid = container.appendChild(doc.createElement('button'));
      const lastValid = container.appendChild(doc.createElement('a', { href: '/home' }));

      // Disabled / non-focusable / hidden inputs & controls
      container.appendChild(doc.createElement('button', { disabled: '' }));
      container.appendChild(doc.createElement('input', { disabled: '', type: 'text' }));
      container.appendChild(doc.createElement('select', { disabled: '' }));
      container.appendChild(doc.createElement('textarea', { disabled: '' }));
      container.appendChild(doc.createElement('input', { type: 'hidden' }));
      container.appendChild(doc.createElement('a')); // no href
      container.appendChild(doc.createElement('a', { href: '#x', disabled: '' })); // explicit disabled attr
      container.appendChild(doc.createElement('div', { tabindex: '-1' }));
      container.appendChild(doc.createElement('button', { tabindex: '-1' }));
      container.appendChild(doc.createElement('a', { href: '#y', tabindex: '-1' }));
      container.appendChild(doc.createElement('div', { tabindex: '-2' }));
      container.appendChild(doc.createElement('button', { hidden: '' }));
      container.appendChild(doc.createElement('button', { 'aria-hidden': 'true' }));
      container.appendChild(doc.createElement('div', { tabindex: '0', 'aria-hidden': 'true' }));

      const displayNone = container.appendChild(doc.createElement('button'));
      displayNone.style.display = 'none';

      const visibilityHidden = container.appendChild(doc.createElement('button'));
      visibilityHidden.style.visibility = 'hidden';

      const zeroRect = container.appendChild(doc.createElement('button'));
      zeroRect.setRectCount(0);

      // Ancestors marking subtrees inert / aria-hidden
      const inertWrapper = container.appendChild(doc.createElement('div', { inert: '' }));
      inertWrapper.appendChild(doc.createElement('button'));

      const ariaHiddenWrapper = container.appendChild(doc.createElement('div', { 'aria-hidden': 'true' }));
      ariaHiddenWrapper.appendChild(doc.createElement('a', { href: '#hidden' }));

      const focusables = getFocusableElements(container as unknown as HTMLElement);
      assert.deepEqual(focusables, [firstValid, lastValid]);
    });

    it('returns an empty array for an empty or fully disabled/hidden container', () => {
      const empty = doc.body.appendChild(doc.createElement('div'));
      assert.deepEqual(getFocusableElements(empty as unknown as HTMLElement), []);

      empty.appendChild(doc.createElement('button', { disabled: '' }));
      empty.appendChild(doc.createElement('input', { type: 'hidden' }));
      const hiddenBtn = empty.appendChild(doc.createElement('button'));
      hiddenBtn.style.display = 'none';
      assert.deepEqual(getFocusableElements(empty as unknown as HTMLElement), []);
    });
  });

  describe('initial focus and SSR safety', () => {
    it('focuses the first focusable element on open via requestAnimationFrame', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const first = container.appendChild(doc.createElement('button'));
      container.appendChild(doc.createElement('button'));

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      assert.equal(getActiveFocusTrapDepth(), 1);
      assert.equal(doc.activeElement, doc.body, 'initial focus is deferred to rAF');

      win.flushNextFrame();
      assert.equal(doc.activeElement, first);
    });

    it('honors initialFocusRef when inside the container and visible, otherwise falls back to first focusable', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const first = container.appendChild(doc.createElement('button'));
      const preferred = container.appendChild(doc.createElement('input', { type: 'text' }));
      const outside = doc.body.appendChild(doc.createElement('button'));

      const m1 = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          initialFocusRef: asRef(preferred),
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, preferred);
      m1.unmount();
      win.flushNextFrame();

      // Hidden initialFocusRef falls back to first focusable element
      preferred.style.display = 'none';
      const m2 = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          initialFocusRef: asRef(preferred),
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);
      m2.unmount();
      win.flushNextFrame();

      // Outside initialFocusRef falls back to first focusable element
      preferred.style.display = '';
      const m3 = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          initialFocusRef: asRef(outside),
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);
      m3.unmount();
      win.flushNextFrame();

      // Disabled or aria-hidden initialFocusRef falls back to first enabled focusable element
      preferred.setAttribute('disabled', '');
      const m4 = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          initialFocusRef: asRef(preferred),
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);
      m4.unmount();
      win.flushNextFrame();

      preferred.removeAttribute('disabled');
      preferred.setAttribute('aria-hidden', 'true');
      const m5 = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          initialFocusRef: asRef(preferred),
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);
      m5.unmount();
    });

    it('does not attach listeners or alter focus when isOpen is false or document/window are undefined', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button'));

      const closed = track(mountFocusTrap({ isOpen: false, containerRef: asRef(container) }));
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.equal(win.keydownListenerCount, 0);
      assert.equal(win.pendingFrameCount, 0);
      closed.unmount();

      Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true, writable: true });
      const ssr = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      assert.equal(getActiveFocusTrapDepth(), 0);
      ssr.unmount();
    });

    it('swallows focus() errors safely without throwing', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const badBtn = container.appendChild(doc.createElement('button'));
      badBtn.throwsOnFocus = true;

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      assert.doesNotThrow(() => win.flushNextFrame());
      assert.equal(badBtn.focusCount, 1);
    });
  });

  describe('Tab and Shift+Tab wraparound', () => {
    it('wraps forward Tab from last to first and Shift+Tab from first to last, leaving middle tabs native', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const first = container.appendChild(doc.createElement('button'));
      const middle = container.appendChild(doc.createElement('input', { type: 'text' }));
      const last = container.appendChild(doc.createElement('a', { href: '#last' }));

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);

      // Shift+Tab on first wraps to last
      const shiftFromFirst = win.dispatchKeyDown('Tab', { shiftKey: true });
      assert.equal(shiftFromFirst.defaultPrevented, true);
      assert.equal(doc.activeElement, last);

      // Tab on last wraps to first
      const tabFromLast = win.dispatchKeyDown('Tab');
      assert.equal(tabFromLast.defaultPrevented, true);
      assert.equal(doc.activeElement, first);

      // Tab on first (not last) lets browser advance naturally
      const tabFromFirst = win.dispatchKeyDown('Tab');
      assert.equal(tabFromFirst.defaultPrevented, false);

      // Tab and Shift+Tab on middle element let browser advance naturally
      middle.focus();
      assert.equal(win.dispatchKeyDown('Tab').defaultPrevented, false);
      assert.equal(win.dispatchKeyDown('Tab', { shiftKey: true }).defaultPrevented, false);

      // Shift+Tab on last lets browser step backward naturally
      last.focus();
      assert.equal(win.dispatchKeyDown('Tab', { shiftKey: true }).defaultPrevented, false);
    });

    it('pulls stray focus outside the container back to first on Tab and last on Shift+Tab', () => {
      const outside = doc.body.appendChild(doc.createElement('button'));
      const container = doc.body.appendChild(doc.createElement('div'));
      const first = container.appendChild(doc.createElement('button'));
      const last = container.appendChild(doc.createElement('button'));

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();

      outside.focus();
      const tabEvt = win.dispatchKeyDown('Tab');
      assert.equal(tabEvt.defaultPrevented, true);
      assert.equal(doc.activeElement, first);

      outside.focus();
      const shiftTabEvt = win.dispatchKeyDown('Tab', { shiftKey: true });
      assert.equal(shiftTabEvt.defaultPrevented, true);
      assert.equal(doc.activeElement, last);
    });

    it('skips disabled and hidden elements during Tab/Shift+Tab wraparound and reacts to dynamic DOM changes', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button', { disabled: '' }));
      const firstEnabled = container.appendChild(doc.createElement('button'));
      const middleEnabled = container.appendChild(doc.createElement('button'));
      const lastHidden = container.appendChild(doc.createElement('button'));
      lastHidden.style.display = 'none';

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, firstEnabled);

      // Shift+Tab wraps directly to middleEnabled (skipping disabled first & hidden last)
      win.dispatchKeyDown('Tab', { shiftKey: true });
      assert.equal(doc.activeElement, middleEnabled);

      // Tab wraps directly back to firstEnabled
      win.dispatchKeyDown('Tab');
      assert.equal(doc.activeElement, firstEnabled);

      // Dynamically reveal lastHidden and confirm Tab/Shift+Tab immediately include it
      lastHidden.style.display = '';
      win.dispatchKeyDown('Tab', { shiftKey: true });
      assert.equal(doc.activeElement, lastHidden);

      win.dispatchKeyDown('Tab');
      assert.equal(doc.activeElement, firstEnabled);
    });

    it('keeps focus on a single focusable element for both Tab and Shift+Tab', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const only = container.appendChild(doc.createElement('button'));

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, only);

      assert.equal(win.dispatchKeyDown('Tab').defaultPrevented, true);
      assert.equal(doc.activeElement, only);
      assert.equal(win.dispatchKeyDown('Tab', { shiftKey: true }).defaultPrevented, true);
      assert.equal(doc.activeElement, only);
    });
  });

  describe('empty focusable container edge case', () => {
    it('adds tabindex="-1" to container when missing, focuses it on open, and keeps focus on Tab/Shift+Tab', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      // Only non-focusable / disabled children
      container.appendChild(doc.createElement('p'));
      container.appendChild(doc.createElement('button', { disabled: '' }));

      assert.equal(container.hasAttribute('tabindex'), false);
      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();

      assert.equal(container.getAttribute('tabindex'), '-1');
      assert.equal(doc.activeElement, container);

      // Move focus away and verify both Tab and Shift+Tab lock focus back on container
      doc.activeElement = doc.body;
      const tabEvt = win.dispatchKeyDown('Tab');
      assert.equal(tabEvt.defaultPrevented, true);
      assert.equal(doc.activeElement, container);

      doc.activeElement = doc.body;
      const shiftEvt = win.dispatchKeyDown('Tab', { shiftKey: true });
      assert.equal(shiftEvt.defaultPrevented, true);
      assert.equal(doc.activeElement, container);
    });

    it('preserves an existing tabindex attribute on an empty container', () => {
      const container = doc.body.appendChild(doc.createElement('div', { tabindex: '0' }));
      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();

      assert.equal(container.getAttribute('tabindex'), '0');
      assert.equal(doc.activeElement, container);
    });
  });

  describe('Escape handling and key guards', () => {
    it('invokes onClose, prevents default, and stops propagation on Escape', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button'));
      let closeCalls = 0;

      track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          onClose: () => {
            closeCalls++;
          },
        }),
      );

      const evt = win.dispatchKeyDown('Escape');
      assert.equal(closeCalls, 1);
      assert.equal(evt.defaultPrevented, true);
      assert.equal(evt.propagationStopped, true);
    });

    it('always invokes the latest onClose callback after rerender', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button'));
      const calls: string[] = [];

      const mounted = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          onClose: () => calls.push('v1'),
        }),
      );
      mounted.rerender({
        isOpen: true,
        containerRef: asRef(container),
        onClose: () => calls.push('v2'),
      });

      win.dispatchKeyDown('Escape');
      assert.deepEqual(calls, ['v2']);
    });

    it('ignores Escape during IME composition and ignores already-prevented Escape/Tab events', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const first = container.appendChild(doc.createElement('button'));
      const last = container.appendChild(doc.createElement('button'));
      let closeCalls = 0;

      track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(container),
          onClose: () => {
            closeCalls++;
          },
        }),
      );
      win.flushNextFrame();
      assert.equal(doc.activeElement, first);

      const composingEvt = win.dispatchKeyDown('Escape', { isComposing: true });
      assert.equal(closeCalls, 0);
      assert.equal(composingEvt.defaultPrevented, false);

      win.dispatchKeyDown('Escape', { defaultPrevented: true });
      assert.equal(closeCalls, 0);

      last.focus();
      win.dispatchKeyDown('Tab', { defaultPrevented: true });
      assert.equal(doc.activeElement, last, 'defaultPrevented Tab must not wrap focus');

      // Unrelated keys are ignored
      const enterEvt = win.dispatchKeyDown('Enter');
      assert.equal(enterEvt.defaultPrevented, false);
      assert.equal(closeCalls, 0);
    });

    it('does not preventDefault on Escape when onClose is omitted', () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button'));

      track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      const evt = win.dispatchKeyDown('Escape');
      assert.equal(evt.defaultPrevented, false);
      assert.equal(evt.propagationStopped, false);
    });
  });

  describe('focus restoration on close and unmount', () => {
    it('restores focus to the trigger element on unmount and cleans up listener/stack', () => {
      const trigger = doc.body.appendChild(doc.createElement('button'));
      trigger.focus();

      const container = doc.body.appendChild(doc.createElement('div'));
      const innerBtn = container.appendChild(doc.createElement('button'));

      const mounted = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, innerBtn);
      assert.equal(win.keydownListenerCount, 1);
      assert.equal(getActiveFocusTrapDepth(), 1);

      mounted.unmount();
      assert.equal(win.keydownListenerCount, 0);
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.equal(doc.activeElement, innerBtn, 'restore is scheduled on rAF');

      win.flushNextFrame();
      assert.equal(doc.activeElement, trigger);
    });

    it('restores focus when isOpen flips from true to false and skips restore if trigger was disconnected', () => {
      const trigger = doc.body.appendChild(doc.createElement('button'));
      trigger.focus();

      const container = doc.body.appendChild(doc.createElement('div'));
      const innerBtn = container.appendChild(doc.createElement('button'));

      const mounted = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, innerBtn);

      // Disconnect trigger AFTER cleanup schedules restore rAF
      mounted.rerender({ isOpen: false, containerRef: asRef(container) });
      doc.body.removeChild(trigger);
      const countBefore = trigger.focusCount;
      win.flushNextFrame();
      assert.equal(trigger.focusCount, countBefore, 'disconnected trigger must not receive focus');
    });

    it('does not attempt to restore focus to document.body or an element already inside the container', () => {
      doc.activeElement = doc.body;
      const container = doc.body.appendChild(doc.createElement('div'));
      const innerBtn = container.appendChild(doc.createElement('button'));

      const mounted = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, innerBtn);

      const bodyFocusBefore = doc.body.focusCount;
      mounted.unmount();
      win.flushNextFrame();
      assert.equal(doc.body.focusCount, bodyFocusBefore);

      // Simulate native <dialog>.showModal() moving focus inside container before trap activation
      innerBtn.focus();
      const innerFocusBefore = innerBtn.focusCount;
      const mountedInner = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      mountedInner.unmount();
      win.flushNextFrame();
      assert.equal(innerBtn.focusCount, innerFocusBefore + 1, 'must not restore focus to an inner dialog node on close');
    });

    it('cancels pending restore rAF when reopened quickly and cancels pending initial focus rAF on immediate unmount', () => {
      const trigger = doc.body.appendChild(doc.createElement('button'));
      trigger.focus();

      const container = doc.body.appendChild(doc.createElement('div'));
      const innerBtn = container.appendChild(doc.createElement('button'));

      const mounted = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      win.flushNextFrame();
      assert.equal(doc.activeElement, innerBtn);

      // Close -> schedules restore rAF
      mounted.rerender({ isOpen: false, containerRef: asRef(container) });
      assert.equal(win.pendingFrameCount, 1);

      // Reopen before rAF fires -> cancels restore rAF and schedules initial focus rAF
      const triggerFocusBefore = trigger.focusCount;
      mounted.rerender({ isOpen: true, containerRef: asRef(container) });
      win.flushNextFrame();
      assert.equal(trigger.focusCount, triggerFocusBefore, 'cancelled restore rAF must not steal focus back');
      assert.equal(doc.activeElement, innerBtn);

      // Unmount before a newly scheduled initial-focus rAF runs
      mounted.rerender({ isOpen: false, containerRef: asRef(container) });
      win.flushNextFrame();
      trigger.focus();
      const m2 = track(mountFocusTrap({ isOpen: true, containerRef: asRef(container) }));
      const innerFocusBefore = innerBtn.focusCount;
      m2.unmount();
      win.flushNextFrame();
      assert.equal(innerBtn.focusCount, innerFocusBefore, 'cancelled initial focus rAF must not run');
    });
  });

  describe('nested focus traps', () => {
    it('lets only the topmost trap handle Escape/Tab and restores control to the outer trap when closed', () => {
      const pageTrigger = doc.body.appendChild(doc.createElement('button'));
      pageTrigger.focus();

      const outerContainer = doc.body.appendChild(doc.createElement('div'));
      const outerBtn1 = outerContainer.appendChild(doc.createElement('button'));
      const outerBtn2 = outerContainer.appendChild(doc.createElement('button'));

      const innerContainer = doc.body.appendChild(doc.createElement('div'));
      const innerBtn1 = innerContainer.appendChild(doc.createElement('button'));
      const innerBtn2 = innerContainer.appendChild(doc.createElement('button'));

      let outerClosed = 0;
      let innerClosed = 0;

      const outer = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(outerContainer),
          onClose: () => {
            outerClosed++;
          },
        }),
      );
      assert.equal(getActiveFocusTrapDepth(), 1);
      win.flushNextFrame();
      assert.equal(doc.activeElement, outerBtn1);

      outerBtn2.focus();
      const inner = track(
        mountFocusTrap({
          isOpen: true,
          containerRef: asRef(innerContainer),
          onClose: () => {
            innerClosed++;
          },
        }),
      );
      assert.equal(getActiveFocusTrapDepth(), 2);
      win.flushNextFrame();
      assert.equal(doc.activeElement, innerBtn1);

      // Tab wraps strictly inside inner modal
      innerBtn2.focus();
      win.dispatchKeyDown('Tab');
      assert.equal(doc.activeElement, innerBtn1);

      // Escape only closes inner modal
      win.dispatchKeyDown('Escape');
      assert.equal(innerClosed, 1);
      assert.equal(outerClosed, 0);

      inner.unmount();
      assert.equal(getActiveFocusTrapDepth(), 1);
      win.flushNextFrame();
      assert.equal(doc.activeElement, outerBtn2, 'focus returns to outer modal trigger');

      // Outer modal now handles Tab and Escape again
      win.dispatchKeyDown('Tab');
      assert.equal(doc.activeElement, outerBtn1);
      win.dispatchKeyDown('Escape');
      assert.equal(outerClosed, 1);

      outer.unmount();
      assert.equal(getActiveFocusTrapDepth(), 0);
      win.flushNextFrame();
      assert.equal(doc.activeElement, pageTrigger);
    });
  });
});
