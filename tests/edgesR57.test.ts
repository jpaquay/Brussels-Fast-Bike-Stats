import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import viteConfigFn from '../vite.config';
import {
  normalizeBaseUrl,
  isCacheControlSane,
  runLiveSiteAudit,
  formatMarkdownReport,
  type AuditReport,
} from '../scripts/audit_live_site.ts';
import {
  getFocusableElements,
  getActiveFocusTrapDepth,
  useFocusTrap,
} from '../src/hooks/useFocusTrap';
import {
  isEditableTarget,
  resolveAppShortcut,
  type KeyboardEventLike,
} from '../src/hooks/useKeyboardShortcuts';
import {
  resolveLiveVoiceWsUrl,
  useLiveVoice,
} from '../src/hooks/useLiveVoice';

// ---------------------------------------------------------------------------
// Shared global restore helper & minimal React hook runner (matches R46/R47)
// ---------------------------------------------------------------------------

function restoreGlobal(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

function setGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function createHookHost<P, R>(hookFn: (props: P) => R, initialProps: P) {
  let latest!: R;
  let currentProps = initialProps;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] }> = [];
  const effects: Array<{ fn: () => void | (() => void); deps: readonly unknown[]; cleanup?: () => void }> = [];
  let mounted = true;
  let stateUpdatesAfterUnmount = 0;
  let isRendering = false;
  let pendingRerender = false;

  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effIdx = 0;

  function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  }

  const dispatcher = {
    useState<T>(init: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setter = (val: T | ((prev: T) => T)) => {
        if (!mounted) {
          stateUpdatesAfterUnmount += 1;
          return;
        }
        const next = typeof val === 'function' ? (val as (prev: T) => T)(states[idx] as T) : val;
        if (!Object.is(states[idx], next)) {
          states[idx] = next;
          if (!isRendering) {
            render();
          } else {
            pendingRerender = true;
          }
        }
      };
      return [states[idx] as T, setter];
    },
    useRef<T>(init: T): { current: T } {
      const idx = refIdx++;
      if (!refs[idx]) {
        refs[idx] = { current: init };
      }
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn as T;
    },
    useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
      const idx = effIdx++;
      const prev = effects[idx];
      if (!prev || !deps || depsChanged(prev.deps, deps)) {
        effects[idx] = { fn, deps: deps ?? [], cleanup: prev?.cleanup };
      }
    },
  };

  function runEffects() {
    for (let i = 0; i < effects.length; i++) {
      const slot = effects[i];
      if (slot && typeof slot.fn === 'function') {
        const fn = slot.fn;
        slot.fn = undefined as unknown as () => void;
        if (slot.cleanup) {
          slot.cleanup();
          slot.cleanup = undefined;
        }
        const res = fn();
        if (typeof res === 'function') {
          slot.cleanup = res;
        }
      }
    }
  }

  function render() {
    isRendering = true;
    try {
      do {
        pendingRerender = false;
        stateIdx = 0;
        refIdx = 0;
        cbIdx = 0;
        effIdx = 0;
        const internals = (
          React as unknown as {
            __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
          }
        ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
        const prevH = internals?.H;
        if (internals) {
          internals.H = dispatcher;
        }
        try {
          latest = hookFn(currentProps);
        } finally {
          if (internals) {
            internals.H = prevH;
          }
        }
        runEffects();
      } while (pendingRerender && mounted);
    } finally {
      isRendering = false;
    }
  }

  render();

  return {
    get current() {
      return latest;
    },
    get stateUpdatesAfterUnmount() {
      return stateUpdatesAfterUnmount;
    },
    rerender(nextProps: P) {
      currentProps = nextProps;
      render();
    },
    unmount() {
      mounted = false;
      for (const slot of effects) {
        if (slot?.cleanup) {
          const cleanup = slot.cleanup;
          slot.cleanup = undefined;
          cleanup();
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 1. vite.config.ts
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R57] vite.config.ts ESM & manualChunks hardening', () => {
  it('evaluates cleanly under native ESM and normalizes Windows & non-node_modules paths', () => {
    const config = typeof viteConfigFn === 'function'
      ? viteConfigFn({ mode: 'production', command: 'build' })
      : viteConfigFn;

    assert.ok(config.resolve?.alias && typeof config.resolve.alias === 'object');
    const alias = config.resolve.alias as Record<string, string>;
    assert.ok(alias['@'].length > 0);

    const output = config.build?.rollupOptions?.output;
    assert.ok(output && !Array.isArray(output));
    const manualChunks = output.manualChunks;
    assert.equal(typeof manualChunks, 'function');
    const split = manualChunks as (id: string) => string | undefined;

    // Non-string input must not throw
    assert.equal(split(null as unknown as string), undefined);
    assert.equal(split(undefined as unknown as string), undefined);

    // App source paths containing "node_modules" as a substring must NOT be misclassified
    assert.equal(split('/workspace/src/my_node_modules_helper/react/index.ts'), undefined);

    // Windows backslash paths must still split into expected vendor chunks
    assert.equal(split('C:\\repo\\node_modules\\react\\index.js'), 'vendor-react');
    assert.equal(split('C:\\repo\\node_modules\\react-dom\\client.js'), 'vendor-react');
    assert.equal(split('C:\\repo\\node_modules\\leaflet\\dist\\leaflet.js'), 'vendor-maps');
    assert.equal(split('C:\\repo\\node_modules\\recharts\\es6\\index.js'), 'vendor-charts');
    assert.equal(split('C:\\repo\\node_modules\\remark-gfm\\index.js'), 'vendor-markdown');
    assert.equal(split('C:\\repo\\node_modules\\framer-motion\\dist\\es\\index.js'), 'vendor-motion');

    // Unrelated packages stay ungrouped
    assert.equal(split('/workspace/node_modules/lodash/index.js'), undefined);
  });
});

// ---------------------------------------------------------------------------
// 2. scripts/audit_live_site.ts
// ---------------------------------------------------------------------------

function getCheck(report: AuditReport, id: string) {
  const found = report.checks.find((c) => c.id === id);
  assert.ok(found, `Expected check "${id}" in report`);
  return found;
}

describe('[BFBS-HARDEN-R57] scripts/audit_live_site.ts URL, header & body-read hardening', () => {
  it('normalizeBaseUrl rejects non-strings, embedded credentials, query strings, and fragments', () => {
    assert.throws(() => normalizeBaseUrl(null as unknown as string), /non-empty http\(s\) URL/);
    assert.throws(() => normalizeBaseUrl('https://user:pass@fb.netdev.be'), /Credentials/);
    assert.throws(() => normalizeBaseUrl('https://user@fb.netdev.be'), /Credentials/);
    assert.throws(() => normalizeBaseUrl('https://fb.netdev.be?token=abc'), /query parameters or URL fragments/);
    assert.throws(() => normalizeBaseUrl('https://fb.netdev.be#section'), /query parameters or URL fragments/);
    assert.equal(normalizeBaseUrl('https://fb.netdev.be/sub///'), 'https://fb.netdev.be/sub');
  });

  it('isCacheControlSane inspects all max-age and s-maxage directives and rejects malformed values', () => {
    assert.equal(isCacheControlSane('public, max-age=60, max-age=31536000', 86_400).ok, false);
    assert.equal(isCacheControlSane('public, max-age=60, s-maxage=86400', 3_600).ok, false);
    assert.equal(isCacheControlSane('public, max-age=-1', 3_600).ok, false);
    assert.equal(isCacheControlSane('public, max-age=100abc', 3_600).ok, false);
    assert.equal(isCacheControlSane('public, max-age="300", s-maxage="600"', 3_600).ok, true);
    assert.equal(isCacheControlSane('public, max-age="7200"', 3_600).ok, false);
  });

  it('flags missing CSP accurately, rejects malformed/duplicate HSTS, detects HTTPS downgrade, and rejects spoofed text/html JS', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(urlStr).pathname;

      if (pathname === '/') {
        return new Response('<html></html>', {
          status: 200,
          headers: {
            'content-type': 'text/html',
            'strict-transport-security': 'max-age=31536000; max-age=0',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
          },
        });
      }
      if (pathname === '/api/healthz') {
        return new Response('["ok"]', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (pathname === '/nd-analytics.js') {
        // Simulate a redirected response downgraded from https -> http
        const res = new Response('/* js */', { status: 200 });
        Object.defineProperty(res, 'redirected', { value: true });
        Object.defineProperty(res, 'url', { value: 'http://fb.netdev.be/nd-analytics.js' });
        return res;
      }
      if (pathname === '/sw.js') {
        return new Response('/* sw */', {
          status: 200,
          headers: { 'cache-control': 'no-cache' },
        });
      }
      if (pathname === '/server.cjs') {
        // Spoofed Content-Type: text/html serving JS source
        return new Response('var secret = require("express");', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const report = await runLiveSiteAudit({
      baseUrl: 'https://fb.netdev.be',
      fetchImpl: mockFetch,
    });

    assert.equal(report.passed, false);
    assert.equal(getCheck(report, 'home-hsts').passed, false);
    assert.equal(getCheck(report, 'home-csp-no-unpkg').passed, false);
    assert.equal(getCheck(report, 'home-csp-no-unpkg').actual, 'missing CSP');
    assert.equal(getCheck(report, 'healthz-json-body').passed, false);
    assert.equal(getCheck(report, 'nd-analytics-fetch').passed, false);
    assert.match(getCheck(report, 'nd-analytics-fetch').actual, /downgrade/i);
    assert.equal(getCheck(report, 'server-cjs-not-exposed').passed, false);
  });

  it('catches mid-body read failures gracefully without throwing and normalizes standalone CR in markdown', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(urlStr).pathname;
      if (pathname === '/api/healthz') {
        return {
          status: 200,
          redirected: false,
          url: urlStr,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => {
            throw new DOMException('Body stream timed out', 'TimeoutError');
          },
        } as unknown as Response;
      }
      if (pathname === '/server.cjs') {
        return {
          status: 200,
          redirected: false,
          url: urlStr,
          headers: new Headers({ 'content-type': 'text/plain' }),
          text: async () => {
            throw new Error('ECONNRESET\rline2');
          },
        } as unknown as Response;
      }
      return new Response('<html></html>', {
        status: pathname === '/' ? 200 : 404,
        headers: {
          'content-type': 'text/html',
          'strict-transport-security': 'max-age=31536000',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'",
          'referrer-policy': 'strict-origin-when-cross-origin',
          'permissions-policy': 'camera=()',
        },
      });
    }) as typeof fetch;

    const report = await runLiveSiteAudit({
      baseUrl: 'https://fb.netdev.be',
      fetchImpl: mockFetch,
    });

    assert.equal(getCheck(report, 'healthz-json-body').passed, false);
    assert.match(getCheck(report, 'healthz-json-body').actual, /body read failed/i);
    assert.equal(getCheck(report, 'server-cjs-not-exposed').passed, false);
    assert.match(getCheck(report, 'server-cjs-not-exposed').actual, /body read failed/i);

    const md = formatMarkdownReport(report);
    assert.equal(md.includes('\r'), false);
  });
});

// ---------------------------------------------------------------------------
// 3. src/hooks/useFocusTrap.ts
// ---------------------------------------------------------------------------

class MiniElement {
  tagName: string;
  attrs = new Map<string, string>();
  children: MiniElement[] = [];
  parent: MiniElement | null = null;
  isConnected = false;
  focusCount = 0;
  style: Record<string, string> = {};
  doc: MiniDocument;

  constructor(doc: MiniDocument, tagName: string) {
    this.doc = doc;
    this.tagName = tagName.toUpperCase();
  }

  get tabIndex(): number {
    const raw = this.attrs.get('tabindex');
    if (raw !== undefined) {
      const n = Number(raw);
      if (Number.isFinite(n)) return n;
    }
    return this.tagName === 'BUTTON' ? 0 : -1;
  }

  appendChild(child: MiniElement): MiniElement {
    child.parent = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, val: string) {
    this.attrs.set(name.toLowerCase(), val);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }

  closest(_selector: string): MiniElement | null {
    return null;
  }

  matches(_selector: string): boolean {
    return false;
  }

  getClientRects() {
    return [{ width: 10, height: 10 }];
  }

  querySelectorAll(): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (node: MiniElement) => {
      for (const c of node.children) {
        if (c.tagName === 'BUTTON') out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  focus() {
    this.focusCount += 1;
    this.doc.activeElement = this;
  }
}

class MiniDocument {
  body: MiniElement;
  documentElement: MiniElement;
  activeElement: MiniElement | null;

  constructor() {
    this.documentElement = new MiniElement(this, 'html');
    this.documentElement.isConnected = true;
    this.body = new MiniElement(this, 'body');
    this.body.isConnected = true;
    this.activeElement = this.body;
  }

  createElement(tag: string) {
    return new MiniElement(this, tag);
  }
}

class MiniWindow {
  nextRafId = 1;
  rafs = new Map<number, FrameRequestCallback>();
  listeners: Array<{ type: string; fn: (e: KeyboardEvent) => void; capture?: boolean }> = [];

  getComputedStyle(el: MiniElement) {
    return { display: el.style.display ?? 'block', visibility: el.style.visibility ?? 'visible' };
  }

  requestAnimationFrame(cb: FrameRequestCallback): number {
    const id = this.nextRafId++;
    this.rafs.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number) {
    this.rafs.delete(id);
  }

  flushRaf() {
    const pending = [...this.rafs.entries()];
    this.rafs.clear();
    for (const [, cb] of pending) cb(0);
  }

  addEventListener(type: string, fn: (e: KeyboardEvent) => void, capture?: boolean) {
    this.listeners.push({ type, fn, capture });
  }

  removeEventListener(type: string, fn: (e: KeyboardEvent) => void, capture?: boolean) {
    this.listeners = this.listeners.filter(
      (l) => !(l.type === type && l.fn === fn && l.capture === capture),
    );
  }
}

describe('[BFBS-HARDEN-R57] useFocusTrap restoration & SSR hardening', () => {
  let savedDoc: PropertyDescriptor | undefined;
  let savedWin: PropertyDescriptor | undefined;
  let savedHtmlEl: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    savedWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    savedHtmlEl = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement');
  });

  afterEach(() => {
    restoreGlobal('document', savedDoc);
    restoreGlobal('window', savedWin);
    restoreGlobal('HTMLElement', savedHtmlEl);
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('getFocusableElements works when global window is undefined', () => {
    const doc = new MiniDocument();
    const container = doc.body.appendChild(doc.createElement('div'));
    const btn = container.appendChild(doc.createElement('button'));
    setGlobal('window', undefined);

    assert.deepEqual(getFocusableElements(container as unknown as HTMLElement), [btn]);
  });

  it('does not steal focus from a newly opened modal when a prior nested trap restore rAF runs late', () => {
    const doc = new MiniDocument();
    const win = new MiniWindow();
    setGlobal('document', doc);
    setGlobal('window', win);
    setGlobal('HTMLElement', MiniElement);

    const triggerA = doc.body.appendChild(doc.createElement('button'));
    const modalA = doc.body.appendChild(doc.createElement('div'));
    const btnInA = modalA.appendChild(doc.createElement('button'));

    const modalB = doc.body.appendChild(doc.createElement('div'));
    modalB.appendChild(doc.createElement('button'));

    const modalC = doc.body.appendChild(doc.createElement('div'));
    const btnInC = modalC.appendChild(doc.createElement('button'));

    // 1. Open A, focus btnInA
    triggerA.focus();
    const trapA = createHookHost(useFocusTrap, {
      isOpen: true,
      containerRef: { current: modalA as unknown as HTMLElement },
    });
    win.flushRaf();
    assert.equal(doc.activeElement, btnInA);

    // 2. Open nested B (captures restore target = btnInA, stackIdx = 1)
    const trapB = createHookHost(useFocusTrap, {
      isOpen: true,
      containerRef: { current: modalB as unknown as HTMLElement },
    });
    win.flushRaf();

    // 3. Close B (schedules deferred restore rAF for btnInA), WITHOUT flushing rAF yet
    trapB.unmount();

    // 4. Close A (stack = []), then open new top-level C (stack = [C], length === 1 === B's old stackIdx!)
    trapA.unmount();
    const trapC = createHookHost(useFocusTrap, {
      isOpen: true,
      containerRef: { current: modalC as unknown as HTMLElement },
    });

    // 5. Flush all rAFs — C must hold focus, B's stale restore rAF must NOT steal focus back to btnInA
    win.flushRaf();
    assert.equal(doc.activeElement, btnInC);

    trapC.unmount();
    win.flushRaf();
  });
});

// ---------------------------------------------------------------------------
// 4. src/hooks/useKeyboardShortcuts.ts
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R57] useKeyboardShortcuts undefined attr & prototype hardening', () => {
  it('handles synthetic DOM mocks returning undefined from getAttribute without throwing', () => {
    const mockTarget = {
      tagName: 'DIV',
      getAttribute: () => undefined,
      parentElement: null,
    };
    assert.equal(isEditableTarget(mockTarget as unknown as EventTarget), false);
    assert.doesNotThrow(() =>
      resolveAppShortcut({ key: 't', target: mockTarget as unknown as EventTarget } as KeyboardEventLike),
    );
  });

  it('ignores polluted Object.prototype entries matching single-char keys', () => {
    const proto = Object.prototype as Record<string, unknown>;
    const hadKey = Object.prototype.hasOwnProperty.call(proto, 'x');
    const prevVal = proto.x;
    proto.x = 'dashboard';
    try {
      const action = resolveAppShortcut({ key: 'x', target: null });
      assert.equal(action, null);
    } finally {
      if (hadKey) {
        proto.x = prevVal;
      } else {
        delete proto.x;
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 5. src/hooks/useLiveVoice.ts
// ---------------------------------------------------------------------------

class MockAudioContext {
  state: 'running' | 'suspended' | 'closed' = 'running';
  currentTime = 0;
  destination = {};
  audioWorklet = undefined;
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
  createMediaStreamSource(_s: MediaStream) {
    return { connect: () => {}, disconnect: () => {} };
  }
  createScriptProcessor() {
    return {
      onaudioprocess: null as unknown,
      connect: () => {},
      disconnect: () => {},
    };
  }
  createGain() {
    return { gain: { value: 1 }, connect: () => {}, disconnect: () => {} };
  }
  createBuffer() {
    return { duration: 0.1, getChannelData: () => new Float32Array(1) };
  }
  createBufferSource() {
    return {
      buffer: null,
      onended: null,
      connect: () => {},
      disconnect: () => {},
      start: () => {},
      stop: () => {},
    };
  }
}

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.CONNECTING;
  url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
  send() {}
  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
  simulateOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }
  simulateMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
  simulateDrop() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
}

describe('[BFBS-HARDEN-R57] useLiveVoice URL, goAway, ScriptProcessor & lifecycle hardening', () => {
  const saved: Record<string, PropertyDescriptor | undefined> = {};
  const keys = ['window', 'fetch', 'WebSocket', 'AudioWorkletNode', 'navigator', 'AbortSignal'];

  beforeEach(() => {
    MockWebSocket.instances = [];
    for (const k of keys) {
      saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    }
  });

  afterEach(() => {
    for (const k of keys) {
      restoreGlobal(k, saved[k]);
    }
  });

  it('resolveLiveVoiceWsUrl rejects mixed-content ws://, credentials, and fragments on https pages', async () => {
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' } });
    // Also verify non-function AbortSignal.timeout does not crash
    setGlobal('AbortSignal', { timeout: 'not-a-function' });

    const invalidUrls = [
      'ws://voice.example.com/live',
      'wss://user:secret@voice.example.com/live',
      'wss://voice.example.com/live#fragment',
    ];
    let idx = 0;
    setGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ wsUrl: invalidUrls[idx++] }),
    }));

    assert.equal(await resolveLiveVoiceWsUrl('en'), 'wss://fb.netdev.be/live?lang=en');
    assert.equal(await resolveLiveVoiceWsUrl('fr'), 'wss://fb.netdev.be/live?lang=fr');
    assert.equal(await resolveLiveVoiceWsUrl('nl'), 'wss://fb.netdev.be/live?lang=nl');
    assert.equal(idx, 3);
  });

  it('cleans up ScriptProcessorNode and GainNode when graph wiring throws', async () => {
    let processorDisconnected = 0;
    let gainDisconnected = 0;
    let onaudioprocessCleared = false;
    let stoppedTracks = 0;

    class WiringFailCtx extends MockAudioContext {
      override createMediaStreamSource() {
        return {
          connect: () => {
            throw new Error('wire failed');
          },
          disconnect: () => {},
        };
      }
      override createScriptProcessor() {
        let handler: unknown = null;
        return {
          get onaudioprocess() {
            return handler;
          },
          set onaudioprocess(fn: unknown) {
            if (fn === null && handler !== null) onaudioprocessCleared = true;
            handler = fn;
          },
          connect: () => {},
          disconnect: () => {
            processorDisconnected += 1;
          },
        };
      }
      override createGain() {
        return {
          gain: { value: 1 },
          connect: () => {},
          disconnect: () => {
            gainDisconnected += 1;
          },
        };
      }
    }

    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: WiringFailCtx });
    setGlobal('WebSocket', MockWebSocket);
    setGlobal('AudioWorkletNode', undefined);
    setGlobal('fetch', undefined);
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
        }),
      },
    });

    const origErr = console.error;
    console.error = () => {};
    try {
      const hook = createHookHost(useLiveVoice, { lang: 'en' });
      await hook.current.connect();
      MockWebSocket.instances[0].simulateOpen();
      await hook.current.startRecording();

      assert.equal(onaudioprocessCleared, true);
      assert.equal(processorDisconnected, 1);
      assert.equal(gainDisconnected, 1);
      assert.equal(stoppedTracks, 1);
      assert.equal(hook.current.isRecording, false);
      hook.unmount();
    } finally {
      console.error = origErr;
    }
  });

  it('respects manual stopRecording during goAway grace window, clears stale reconnecting state on failed reconnect, and resets turn state on disconnect', async () => {
    setGlobal('window', { location: { protocol: 'https:', host: 'fb.netdev.be' }, AudioContext: MockAudioContext });
    setGlobal('WebSocket', MockWebSocket);
    setGlobal('AudioWorkletNode', undefined);
    setGlobal('fetch', undefined);
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => {} }],
        }),
      },
    });

    const hook = createHookHost(useLiveVoice, { lang: 'en' });
    await hook.current.connect();
    const ws1 = MockWebSocket.instances[0];
    ws1.simulateOpen();
    await hook.current.startRecording();
    assert.equal(hook.current.isRecording, true);

    ws1.simulateMessage({ goAway: { timeLeft: '500ms' } });
    assert.equal(hook.current.isReconnecting, true);

    // User manually stops recording during grace window
    hook.current.stopRecording();
    assert.equal(hook.current.isRecording, false);

    // Wait for reconnect timer (500ms * 0.25 clamped -> 150ms)
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(MockWebSocket.instances.length, 2);

    // Simulate ws2 failing before opening -> must clear isReconnecting & resume flag
    const ws2 = MockWebSocket.instances[1];
    ws2.simulateDrop();
    assert.equal(hook.current.isReconnecting, false);
    assert.equal(hook.current.isConnected, false);

    // Manual reconnect afterwards must NOT auto-start mic
    await hook.current.connect();
    MockWebSocket.instances[2].simulateOpen();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(hook.current.isRecording, false);

    // Verify disconnect resets turn finished flags so next session does not merge into prior unfinished turn
    const ws3 = MockWebSocket.instances[2];
    ws3.simulateMessage({ outputTranscription: { text: 'First session partial', finished: false } });
    assert.equal(hook.current.outputTranscript, 'First session partial');
    hook.current.disconnect();
    await hook.current.connect();
    const ws4 = MockWebSocket.instances[3];
    ws4.simulateOpen();
    ws4.simulateMessage({ outputTranscription: { text: 'Fresh session', finished: true } });
    assert.equal(hook.current.outputTranscript, 'Fresh session');

    hook.unmount();
    assert.equal(typeof renderToStaticMarkup(React.createElement('span', null, 'ok')), 'string');
  });
});
