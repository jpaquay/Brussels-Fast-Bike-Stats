import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

import { patchSwaggerAccessibility } from '../src/components/DocsTab';
import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';

const ROOT_DIR = process.cwd();

interface SyntheticEl {
  tagName: string;
  parentElement: SyntheticEl | null;
  inert?: boolean;
  isConnected: boolean;
  style?: Record<string, string>;
  attrs: Map<string, string>;
  children: SyntheticEl[];
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  getClientRects(): unknown[];
  focus(): void;
  contains(other: unknown): boolean;
  closest(selector: string): SyntheticEl | null;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): SyntheticEl[];
}

function makeSyntheticEl(
  tagName: string,
  attrs: Record<string, string> = {},
  overrides: Partial<SyntheticEl> & { tabIndexGetter?: () => number; rectCount?: number } = {},
): SyntheticEl {
  const attrMap = new Map<string, string>();
  for (const [k, v] of Object.entries(attrs)) {
    attrMap.set(k.toLowerCase(), v);
  }
  const rectCount = overrides.rectCount ?? 1;
  const el: SyntheticEl = {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    isConnected: true,
    attrs: attrMap,
    children: [],
    getAttribute(name: string) {
      return attrMap.get(name.toLowerCase()) ?? null;
    },
    setAttribute(name: string, value: string) {
      attrMap.set(name.toLowerCase(), value);
    },
    removeAttribute(name: string) {
      attrMap.delete(name.toLowerCase());
    },
    hasAttribute(name: string) {
      return attrMap.has(name.toLowerCase());
    },
    getClientRects() {
      return Array.from({ length: rectCount }, () => ({ width: 10, height: 10 }));
    },
    focus() {},
    contains(other: unknown) {
      if (other === el) return true;
      return el.children.some((c) => c.contains(other));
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
  if (overrides.tabIndexGetter) {
    Object.defineProperty(el, 'tabIndex', {
      configurable: true,
      enumerable: true,
      get: overrides.tabIndexGetter,
    });
  }
  return el;
}

describe('[BFBS-HARDEN-R116] useFocusTrap hostile getter, inert property & detached container', () => {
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

  it('survives throwing tabIndex getters and excludes elements with IDL inert=true property', () => {
    const goodBtn = makeSyntheticEl('button');
    const throwingTabIndexBtn = makeSyntheticEl('button', {}, {
      tabIndexGetter: () => {
        throw new Error('Cross-origin tabIndex access denied');
      },
    });
    const inertWrapper = makeSyntheticEl('div', {}, { inert: true });
    const inertChildBtn = makeSyntheticEl('button');
    inertChildBtn.parentElement = inertWrapper;
    inertWrapper.children.push(inertChildBtn);

    const directInertBtn = makeSyntheticEl('button', {}, { inert: true });

    const container = makeSyntheticEl('div');
    container.querySelectorAll = () => [
      goodBtn,
      throwingTabIndexBtn,
      inertChildBtn,
      directInertBtn,
    ];

    const focusables = getFocusableElements(container as unknown as HTMLElement);
    assert.deepEqual(focusables, [goodBtn, throwingTabIndexBtn]);
  });

  it('does not swallow Escape or Tab when trap container is detached (isConnected === false)', () => {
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

    class FakeHTMLElement {}
    const mockDoc = {
      body: new FakeHTMLElement(),
      documentElement: new FakeHTMLElement(),
      activeElement: null as unknown,
    };

    (globalThis as Record<string, unknown>).window = mockWin;
    (globalThis as Record<string, unknown>).document = mockDoc;
    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;

    const container = makeSyntheticEl('div', {}, { isConnected: false });
    const btn = makeSyntheticEl('button', {}, { isConnected: false });
    container.querySelectorAll = () => [btn];

    let effectCleanup: (() => void) | undefined;
    let closeCount = 0;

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
      const opts: UseFocusTrapOptions = {
        isOpen: true,
        containerRef: { current: container as unknown as HTMLElement },
        onClose: () => {
          closeCount += 1;
        },
      };
      useFocusTrap(opts);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const create of pendingEffects) {
      const cleanup = create();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    }
    effectCleanup = () => {
      for (const c of cleanups) c();
    };

    try {
      assert.equal(getActiveFocusTrapDepth(), 1);

      const dispatchKey = (key: string) => {
        let prevented = false;
        let stopped = false;
        const ev = {
          key,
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
          stopPropagation() {
            stopped = true;
          },
        };
        for (const fn of listeners.get('keydown') ?? []) {
          fn(ev);
        }
        return { prevented, stopped };
      };

      const escRes = dispatchKey('Escape');
      assert.equal(escRes.prevented, false);
      assert.equal(escRes.stopped, false);
      assert.equal(closeCount, 0);

      const tabRes = dispatchKey('Tab');
      assert.equal(tabRes.prevented, false);
    } finally {
      effectCleanup?.();
    }

    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('survives throwing inert property getters when walking hidden ancestors', () => {
    const child = makeSyntheticEl('button');
    const hostileParent = makeSyntheticEl('div');
    Object.defineProperty(hostileParent, 'inert', {
      configurable: true,
      get() {
        throw new Error('Hostile inert getter');
      },
    });
    child.parentElement = hostileParent;
    hostileParent.children.push(child);

    const container = makeSyntheticEl('div');
    container.querySelectorAll = () => [child];

    const focusables = getFocusableElements(container as unknown as HTMLElement);
    assert.deepEqual(focusables, [child]);
  });
});

describe('[BFBS-HARDEN-R116] DocsTab formaction & area[target=_blank] hardening', () => {
  it('neutralizes unsafe button/input formaction values and hardens area[target=_blank] rel', () => {
    const unsafeBtn = makeSyntheticEl('button', { formaction: 'javascript:void(0)' });
    const safeBtn = makeSyntheticEl('button', { formaction: 'https://fb.netdev.be/api/healthz' });
    const unsafeInput = makeSyntheticEl('input', { formaction: 'data:text/html,<p>x</p>' });
    const safeInput = makeSyntheticEl('input', { formaction: '/api/export.csv' });
    const blankArea = makeSyntheticEl('area', {
      href: 'https://fb.netdev.be/docs',
      target: ' _BLANK ',
      rel: 'opener follow',
    });

    const container = makeSyntheticEl('div');
    container.querySelectorAll = (selector: string) => {
      if (selector === 'button[formaction]') return [unsafeBtn, safeBtn];
      if (selector === 'input[formaction]') return [unsafeInput, safeInput];
      if (selector === 'area[target]') return [blankArea];
      return [];
    };

    patchSwaggerAccessibility(container as unknown as HTMLElement, 'Server selector');

    assert.equal(unsafeBtn.getAttribute('formaction'), '#');
    assert.equal(safeBtn.getAttribute('formaction'), 'https://fb.netdev.be/api/healthz');
    assert.equal(unsafeInput.getAttribute('formaction'), '#');
    assert.equal(safeInput.getAttribute('formaction'), '/api/export.csv');
    assert.equal(blankArea.getAttribute('rel'), 'follow noopener noreferrer');
  });

  it('neutralizes protocol-relative and credentialed formaction URLs while keeping mailto safe', () => {
    const protoRelBtn = makeSyntheticEl('button', { formaction: '//example.org/collect' });
    const credInput = makeSyntheticEl('input', { formaction: 'https://user:pass@example.org/x' });
    const mailBtn = makeSyntheticEl('button', { formaction: 'mailto:demo@example.org' });
    const selfArea = makeSyntheticEl('area', {
      href: 'https://fb.netdev.be/help',
      target: '_self',
      rel: 'tag',
    });

    const container = makeSyntheticEl('div');
    container.querySelectorAll = (selector: string) => {
      if (selector === 'button[formaction]') return [protoRelBtn, mailBtn];
      if (selector === 'input[formaction]') return [credInput];
      if (selector === 'area[target]') return [selfArea];
      return [];
    };

    patchSwaggerAccessibility(container as unknown as HTMLElement, 'Server selector');

    assert.equal(protoRelBtn.getAttribute('formaction'), '#');
    assert.equal(credInput.getAttribute('formaction'), '#');
    assert.equal(mailBtn.getAttribute('formaction'), 'mailto:demo@example.org');
    assert.equal(selfArea.getAttribute('rel'), 'tag');
  });
});

describe('[BFBS-HARDEN-R116] StationDuelModal & App.tsx state/a11y invariants', () => {
  it('requires non-nullish object readings in StationDuelModal before skipping live-data fallback fetch', () => {
    const duelSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'StationDuelModal.tsx'),
      'utf8',
    );
    assert.match(duelSrc, /liveData\[stationAId\] != null &&\s*typeof liveData\[stationAId\] === 'object'/);
    assert.match(duelSrc, /liveData\[stationBId\] != null &&\s*typeof liveData\[stationBId\] === 'object'/);
  });

  it('guards InfoModal backdrop click handler with e.target === e.currentTarget in App.tsx', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(
      appSrc,
      /aria-labelledby="info-modal-title"[\s\S]*?onClick=\{\(e\) => \{\s*if \(!e \|\| e\.target === e\.currentTarget\) closeInfoModal\(\);\s*\}\}/,
    );
  });
});
