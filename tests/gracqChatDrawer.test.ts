import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  GracqChatDrawer,
  buildChatPayloadMessages,
  formatSafeMapUrlsSection,
  isSafeGeneratedImageUrl,
  isSafeMarkdownHref,
  isSafeMarkdownImageSrc,
  safeParseJson,
  type GracqChatDrawerProps,
} from '../src/components/GracqChatDrawer';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
  DEFAULT_LANG,
  LANG_LABELS,
  LANG_LOCALES,
  MONTH_LABELS,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  translate,
  type SupportedLang,
  type TranslationKey,
} from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// Fixtures & minimal React 19 / DOM helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

function makeI18nValue(lang: SupportedLang): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (num, options) => num.toLocaleString(locale, options),
    getMonthShort: (monthIdx) => MONTH_LABELS[lang][monthIdx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (commune) => localizeCommuneForLang(lang, commune),
    localizeDayShort: (dayKey) => localizeDayShortForLang(lang, dayKey),
    localizeMonthFull: (monthIdx) => localizeMonthFullForLang(lang, monthIdx),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
    localizeWeatherCondition: (condition) =>
      localizeWeatherConditionForLang(lang, condition),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
  };
}

function withGlobals<T>(overrides: Record<string, unknown>, fn: () => T): T {
  const globalObj = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; descriptor: PropertyDescriptor | undefined }>();
  for (const [key, value] of Object.entries(overrides)) {
    const had = Object.prototype.hasOwnProperty.call(globalObj, key);
    saved.set(key, { had, descriptor: Object.getOwnPropertyDescriptor(globalObj, key) });
    if (value === undefined) {
      try {
        delete globalObj[key];
      } catch {
        Object.defineProperty(globalObj, key, {
          value: undefined,
          configurable: true,
          writable: true,
        });
      }
    } else {
      Object.defineProperty(globalObj, key, {
        value,
        configurable: true,
        writable: true,
      });
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (had && descriptor) {
        Object.defineProperty(globalObj, key, descriptor);
      } else {
        delete globalObj[key];
      }
    }
  }
}

async function withGlobalsAsync<T>(
  overrides: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<T> {
  const globalObj = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; descriptor: PropertyDescriptor | undefined }>();
  for (const [key, value] of Object.entries(overrides)) {
    const had = Object.prototype.hasOwnProperty.call(globalObj, key);
    saved.set(key, { had, descriptor: Object.getOwnPropertyDescriptor(globalObj, key) });
    if (value === undefined) {
      try {
        delete globalObj[key];
      } catch {
        Object.defineProperty(globalObj, key, {
          value: undefined,
          configurable: true,
          writable: true,
        });
      }
    } else {
      Object.defineProperty(globalObj, key, {
        value,
        configurable: true,
        writable: true,
      });
    }
  }
  try {
    return await fn();
  } finally {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (had && descriptor) {
        Object.defineProperty(globalObj, key, descriptor);
      } else {
        delete globalObj[key];
      }
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function renderDrawer(
  overrides: Partial<GracqChatDrawerProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const props: GracqChatDrawerProps = {
    isOpen: overrides.isOpen ?? true,
    onClose: overrides.onClose ?? (() => {}),
    isDark: overrides.isDark ?? true,
  };
  return withGlobals(
    {
      window: {
        location: {
          search: `?lang=${lang}`,
          href: `https://fb.netdev.be/?lang=${lang}`,
        },
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(GracqChatDrawer, props),
        ),
      ),
  );
}

class MockHTMLElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: MockHTMLElement[] = [];
  parentElement: MockHTMLElement | null = null;
  style = { display: '', visibility: '' };
  isConnected = true;
  scrollIntoViewCalls: unknown[] = [];
  private doc: MockDocument;

  constructor(tagName: string, doc: MockDocument, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    this.doc = doc;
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

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  appendChild<T extends MockHTMLElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    return child;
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
        if (part === '[inert]' && cur.hasAttribute('inert')) return cur;
        if (part === '[aria-hidden="true"]' && cur.getAttribute('aria-hidden') === 'true') {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  getClientRects(): Array<{ width: number; height: number }> {
    return [{ width: 40, height: 32 }];
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  scrollIntoView(opts?: unknown): void {
    this.scrollIntoViewCalls.push(opts);
  }

  querySelectorAll(): MockHTMLElement[] {
    const out: MockHTMLElement[] = [];
    const walk = (node: MockHTMLElement) => {
      for (const child of node.children) {
        const isFocusable =
          (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(child.tagName) &&
            !child.hasAttribute('disabled')) ||
          (child.hasAttribute('tabindex') && child.getAttribute('tabindex') !== '-1');
        if (isFocusable) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class MockDocument {
  body: MockHTMLElement;
  activeElement: MockHTMLElement | null;

  constructor() {
    this.body = new MockHTMLElement('body', this);
    this.activeElement = this.body;
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  location = { href: 'https://fb.netdev.be/', search: '', protocol: 'https:', host: 'fb.netdev.be' };
  ndTrack?: (name: string, params: Record<string, unknown>) => void;
  private keydownListeners: Array<{ listener: KeyListener; capture: boolean }> = [];
  private nextRafId = 1;
  private rafQueue = new Map<number, FrameRequestCallback>();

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

  requestAnimationFrame(cb: FrameRequestCallback): number {
    const id = this.nextRafId++;
    this.rafQueue.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    this.rafQueue.delete(id);
  }

  flushRaf(): void {
    const pending = Array.from(this.rafQueue.entries());
    this.rafQueue.clear();
    for (const [, cb] of pending) cb(0);
  }

  getComputedStyle(el: MockHTMLElement): { display: string; visibility: string } {
    return {
      display: el.style.display || 'block',
      visibility: el.style.visibility || 'visible',
    };
  }

  get keydownListenerCount(): number {
    return this.keydownListeners.length;
  }

  dispatchKeyDown(
    key: string,
    opts: { shiftKey?: boolean; isComposing?: boolean; defaultPrevented?: boolean } = {},
  ) {
    const event = {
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
    for (const entry of [...this.keydownListeners]) {
      entry.listener(event as unknown as KeyboardEvent);
    }
    return event;
  }
}

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  callback: () => void | (() => void);
  cleanup: (() => void) | undefined;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return prev.some((val, idx) => !Object.is(val, next[idx]));
}

function createDrawerHarness(lang: SupportedLang = DEFAULT_LANG) {
  let ctxValue = makeI18nValue(lang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: unknown;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const orderedRefs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }> = [];
  const callbacks: Array<{ deps: readonly unknown[] | undefined; fn: unknown }> = [];
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const render = (
    props: GracqChatDrawerProps,
    domRefs?: {
      drawerEl?: MockHTMLElement | null;
      inputEl?: MockHTMLElement | null;
      chatEndEl?: MockHTMLElement | null;
    },
    nextLang?: SupportedLang,
  ): React.ReactNode => {
    if (nextLang) ctxValue = makeI18nValue(nextLang);
    cursor = 0;
    orderedRefs.length = 0;
    const pendingEffects: EffectRecord[] = [];
    const prevDispatcher = internals.H;

    internals.H = {
      useContext: () => ctxValue,
      useState: <T,>(initial: T | (() => T)) => {
        const idx = cursor++;
        if (!(idx in states)) {
          states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
        }
        const setState = (next: T | ((prev: T) => T)) => {
          states[idx] =
            typeof next === 'function'
              ? (next as (prev: T) => T)(states[idx] as T)
              : next;
        };
        return [states[idx] as T, setState];
      },
      useRef: <T,>(initial: T) => {
        const idx = cursor++;
        if (!(idx in refs)) {
          refs[idx] = { current: initial };
        }
        orderedRefs.push(refs[idx]);
        return refs[idx] as { current: T };
      },
      useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = memos[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          const value = factory();
          memos[idx] = { deps, value };
          return value;
        }
        return prev.value as T;
      },
      useCallback: <T,>(fn: T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = callbacks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          callbacks[idx] = { deps, fn };
          return fn;
        }
        return prev.fn as T;
      },
      useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = effects[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          const rec: EffectRecord = { deps, callback, cleanup: prev?.cleanup };
          effects[idx] = rec;
          pendingEffects.push(rec);
        }
      },
    };

    let tree: React.ReactNode;
    try {
      tree = GracqChatDrawer(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    // Attach DOM refs from rendered elements by useRef call order in GracqChatDrawer:
    // orderedRefs[0]=drawerRef, orderedRefs[1]=inputRef, orderedRefs[2]=chatEndRef
    if (domRefs) {
      if (domRefs.drawerEl !== undefined && orderedRefs[0]) orderedRefs[0].current = domRefs.drawerEl;
      if (domRefs.inputEl !== undefined && orderedRefs[1]) orderedRefs[1].current = domRefs.inputEl;
      if (domRefs.chatEndEl !== undefined && orderedRefs[2]) orderedRefs[2].current = domRefs.chatEndEl;
    }

    for (const rec of pendingEffects) {
      if (rec.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
      const result = rec.callback();
      if (typeof result === 'function') {
        rec.cleanup = result;
      }
    }

    return tree;
  };

  const unmount = () => {
    for (const rec of effects) {
      if (rec?.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
    }
  };

  return { render, unmount };
}

function findElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (node === null || node === undefined || typeof node === 'boolean') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) acc.push(el);
    findElements(el.props.children as React.ReactNode, predicate, acc);
  }
  return acc;
}

function renderTreeToStaticMarkup(node: React.ReactNode): string {
  return renderToStaticMarkup(React.createElement(React.Fragment, null, node));
}

// ---------------------------------------------------------------------------
// 1. Pure resilience & URL sanitization helpers
// ---------------------------------------------------------------------------

describe('GracqChatDrawer resilience & safe fallback helpers', () => {
  it('validates generated image URLs strictly against safe image data URIs and local /images/ paths', () => {
    assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/jpg;base64,/9j/4AAQ'), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/webp;base64,UklGRg=='), true);
    assert.equal(isSafeGeneratedImageUrl('data:image/gif;base64,R0lGODlh'), true);
    assert.equal(isSafeGeneratedImageUrl('  /images/counter.png  '), true);

    assert.equal(isSafeGeneratedImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isSafeGeneratedImageUrl('data:text/html;base64,PHNjcmlwdD4='), false);
    assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,'), false);
    assert.equal(isSafeGeneratedImageUrl('data:image/png;base64,not valid!'), false);
    assert.equal(isSafeGeneratedImageUrl('javascript:alert(1)'), false);
    assert.equal(isSafeGeneratedImageUrl('//evil.example/a.png'), false);
    assert.equal(isSafeGeneratedImageUrl('https://evil.example/a.png'), false);
    assert.equal(isSafeGeneratedImageUrl(null), false);
    assert.equal(isSafeGeneratedImageUrl(undefined), false);
    assert.equal(isSafeGeneratedImageUrl(123), false);
    assert.equal(isSafeGeneratedImageUrl(''), false);
  });

  it('validates markdown href and image src helpers including case-insensitivity and whitespace', () => {
    assert.equal(isSafeMarkdownHref('https://fb.netdev.be'), true);
    assert.equal(isSafeMarkdownHref('  HTTPS://data.mobility.brussels/  '), true);
    assert.equal(isSafeMarkdownHref('http://localhost:3000/docs'), true);
    assert.equal(isSafeMarkdownHref('mailto:info@example.org'), true);
    assert.equal(isSafeMarkdownHref('MAILTO:info@example.org'), true);

    assert.equal(isSafeMarkdownHref(''), false);
    assert.equal(isSafeMarkdownHref(undefined), false);
    assert.equal(isSafeMarkdownHref('javascript:alert(1)'), false);
    assert.equal(isSafeMarkdownHref('JAVASCRIPT:alert(1)'), false);
    assert.equal(isSafeMarkdownHref('data:text/html,hi'), false);
    assert.equal(isSafeMarkdownHref('vbscript:msgbox(1)'), false);
    assert.equal(isSafeMarkdownHref('https://'), false);
    assert.equal(isSafeMarkdownHref('/relative/path'), false);

    assert.equal(isSafeMarkdownImageSrc('/images/brussels.webp'), true);
    assert.equal(isSafeMarkdownImageSrc('  /images/map.png  '), true);
    assert.equal(isSafeMarkdownImageSrc('//evil.example/x.webp'), false);
    assert.equal(isSafeMarkdownImageSrc('https://evil.example/x.webp'), false);
    assert.equal(isSafeMarkdownImageSrc(''), false);
    assert.equal(isSafeMarkdownImageSrc(undefined), false);
  });

  it('parses JSON object responses safely and returns null for HTML, empty, primitive, or array bodies', async () => {
    const okJson = new Response(JSON.stringify({ text: 'hello' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    assert.deepEqual(await safeParseJson(okJson), { text: 'hello' });

    const html502 = new Response('<html><body>502 Bad Gateway</body></html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    });
    assert.equal(await safeParseJson(html502), null);

    const empty = new Response('', { status: 500 });
    assert.equal(await safeParseJson(empty), null);

    const whitespaceOnly = new Response('   \n\t ', { status: 200 });
    assert.equal(await safeParseJson(whitespaceOnly), null);

    const arrayBody = new Response(JSON.stringify([1, 2, 3]), { status: 200 });
    assert.equal(await safeParseJson(arrayBody), null);

    const primitiveBody = new Response(JSON.stringify('plain'), { status: 200 });
    assert.equal(await safeParseJson(primitiveBody), null);

    const nullBody = new Response('null', { status: 200 });
    assert.equal(await safeParseJson(nullBody), null);
  });

  it('strips base64 image messages, blank messages, and error messages when building /api/chat payload and clamps history', () => {
    const messages = [
      { role: 'user' as const, text: 'turn 1' },
      { role: 'model' as const, text: 'data:image/png;base64,' + 'A'.repeat(40_000), type: 'image' as const },
      { role: 'model' as const, text: 'temporary error', isError: true },
      { role: 'model' as const, text: '   ' },
      { role: 'user' as const, text: 'turn 2' },
      { role: 'model' as const, text: 'reply 2' },
      { role: 'user' as const, text: 'turn 3' },
      { role: 'model' as const, text: 'reply 3' },
      { role: 'user' as const, text: 'turn 4' },
    ];

    const payload = buildChatPayloadMessages(messages, 'latest');
    assert.equal(payload.length, 6);
    assert.equal(payload.some((m) => m.text.startsWith('data:image')), false);
    assert.equal(payload.some((m) => m.text === 'temporary error'), false);
    assert.equal(payload.some((m) => m.text.trim() === ''), false);
    assert.equal(payload[0].text, 'turn 2');
    assert.equal(payload[payload.length - 1].text, 'latest');

    assert.deepEqual(buildChatPayloadMessages([], 'first'), [{ role: 'user', text: 'first' }]);
  });

  it('formats map grounding URLs safely, rejecting non-arrays and unsafe schemes', () => {
    assert.equal(formatSafeMapUrlsSection(null, 'Sources:'), '');
    assert.equal(formatSafeMapUrlsSection('https://example.com', 'Sources:'), '');
    assert.equal(formatSafeMapUrlsSection([], 'Sources:'), '');
    assert.equal(formatSafeMapUrlsSection(['javascript:alert(1)', 'data:text/html,x'], 'Sources:'), '');
    const formatted = formatSafeMapUrlsSection(
      ['https://maps.google.com/?q=Brussels', 'javascript:alert(1)', 42, '  https://data.mobility.brussels  '],
      'Sources:'
    );
    assert.equal(
      formatted,
      '\n\n**Sources:**\n- https://maps.google.com/?q=Brussels\n- https://data.mobility.brussels'
    );
  });
});

// ---------------------------------------------------------------------------
// 2. SSR rendering, WCAG 2.1 AA accessibility, theme & i18n
// ---------------------------------------------------------------------------

describe('GracqChatDrawer — rendering, WCAG 2.1 AA accessibility, theme & i18n', () => {
  it('renders nothing when isOpen is false', () => {
    const html = renderDrawer({ isOpen: false });
    assert.equal(html, '');
  });

  it('renders accessible dialog semantics, live message log, labeled controls, and hidden decorative icons', () => {
    const html = renderDrawer({ isOpen: true, isDark: true });
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.match(html, /aria-labelledby="gracq-drawer-title"/);
    assert.match(html, /<h2 id="gracq-drawer-title"/);
    assert.doesNotMatch(html, /<h[13-6]\b/);

    assert.match(html, /role="log"/);
    assert.match(html, /aria-live="polite"/);
    assert.ok(html.includes(escapeHtml(translate('en', 'gracqWelcome'))));

    // Backdrop is decorative and hidden from assistive technology
    assert.match(html, /<div[^>]*aria-hidden="true"[^>]*><\/div>/);

    // Every SVG icon must be marked aria-hidden="true"
    const svgs = html.match(/<svg\b[^>]*>/g) || [];
    assert.ok(svgs.length >= 6, `Expected at least 6 Lucide icons, found ${svgs.length}`);
    for (const svg of svgs) {
      assert.match(svg, /aria-hidden="true"/, `Decorative SVG missing aria-hidden: ${svg}`);
    }

    // Mode toggle buttons expose aria-pressed="false" initially
    const pressedAttrs = html.match(/aria-pressed="false"/g) || [];
    assert.equal(pressedAttrs.length, 2);

    // Submit button is disabled initially when input is empty
    assert.match(html, /<button[^>]*type="submit"[^>]*disabled=""/);
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'gracqSendAria'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'connectVoice'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'closePanel'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapsGrounding'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'generateImage'))}"`));
  });

  it('applies dark and light theme classes cleanly', () => {
    const darkHtml = renderDrawer({ isDark: true });
    const lightHtml = renderDrawer({ isDark: false });
    assert.match(darkHtml, /bg-\[#0f172a\]\/95 border-white\/10 text-white/);
    assert.match(lightHtml, /bg-white\/95 border-slate-200 text-slate-900/);
  });

  it('localizes title, subtitle language tag, welcome text, placeholder, and control labels across en, fr, and nl', () => {
    const keys: TranslationKey[] = [
      'gracqAssistant',
      'gracqSubtitle',
      'gracqWelcome',
      'gracqPlaceholderChat',
      'mapsGrounding',
      'generateImage',
      'closePanel',
      'connectVoice',
      'gracqSendAria',
    ];
    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderDrawer({ isOpen: true }, lang);
      assert.ok(html.includes(LANG_LABELS[lang].short));
      for (const key of keys) {
        assert.ok(
          html.includes(escapeHtml(translate(lang, key))),
          `Missing ${lang} translation for ${key}`,
        );
        assert.ok(!html.includes(key), `Raw translation key leaked in ${lang}: ${key}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Interactive controls, fetch flows, markdown XSS & focus trap
// ---------------------------------------------------------------------------

describe('GracqChatDrawer — interactive controls, API flows & keyboard focus trap', () => {
  it('toggles map and image modes with aria-pressed, sample prompts, and backdrop/close dismissal', () => {
    const doc = new MockDocument();
    const win = new MockWindow();
    let closeCount = 0;

    withGlobals({ document: doc, window: win, HTMLElement: MockHTMLElement }, () => {
      const harness = createDrawerHarness('en');
      const props: GracqChatDrawerProps = {
        isOpen: true,
        onClose: () => {
          closeCount += 1;
        },
        isDark: true,
      };

      let tree = harness.render(props);
      const getButtons = (t: React.ReactNode) =>
        findElements(t, (el) => el.type === 'button');
      const getInput = (t: React.ReactNode) =>
        findElements(t, (el) => el.type === 'input')[0];

      // Toggle Maps Grounding ON
      let mapBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'mapsGrounding'),
      )!;
      assert.equal(mapBtn.props['aria-pressed'], false);
      (mapBtn.props.onClick as () => void)();
      tree = harness.render(props);
      mapBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'mapsGrounding'),
      )!;
      assert.equal(mapBtn.props['aria-pressed'], true);
      assert.equal(getInput(tree).props.value, translate('en', 'gracqSampleMapPrompt'));
      assert.equal(getInput(tree).props.placeholder, translate('en', 'gracqPlaceholderMap'));

      // Switch directly to Generate Image mode
      let imgBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'generateImage'),
      )!;
      (imgBtn.props.onClick as () => void)();
      tree = harness.render(props);
      imgBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'generateImage'),
      )!;
      mapBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'mapsGrounding'),
      )!;
      assert.equal(imgBtn.props['aria-pressed'], true);
      assert.equal(mapBtn.props['aria-pressed'], false);
      assert.equal(getInput(tree).props.value, translate('en', 'gracqSampleImagePrompt'));
      assert.equal(getInput(tree).props.placeholder, translate('en', 'gracqPlaceholderImage'));

      // Toggle Generate Image OFF -> returns to chat mode
      (imgBtn.props.onClick as () => void)();
      tree = harness.render(props);
      imgBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'generateImage'),
      )!;
      assert.equal(imgBtn.props['aria-pressed'], false);
      assert.equal(getInput(tree).props.placeholder, translate('en', 'gracqPlaceholderChat'));

      // Close button and backdrop click both invoke onClose
      const closeBtn = getButtons(tree).find(
        (b) => b.props['aria-label'] === translate('en', 'closePanel'),
      )!;
      (closeBtn.props.onClick as () => void)();
      const backdrop = findElements(
        tree,
        (el) => el.type === 'div' && el.props['aria-hidden'] === 'true' && typeof el.props.onClick === 'function',
      )[0];
      (backdrop.props.onClick as () => void)();
      assert.equal(closeCount, 2);

      harness.unmount();
    });
  });

  it('ignores blank submissions and handles /api/chat, throttle fallback, and safe/unsafe markdown', async () => {
    const doc = new MockDocument();
    const win = new MockWindow();
    const tracked: Array<{ name: string; params: Record<string, unknown> }> = [];
    win.ndTrack = (name, params) => {
      tracked.push({ name, params });
    };

    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let respondWith: () => Promise<Response> = async () =>
      new Response(
        JSON.stringify({
          text: 'Check [Mobility](https://data.mobility.brussels) and [bad](javascript:alert(1)) ![ok](/images/bike.webp) ![evil](https://evil.example/x.png)',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    await withGlobalsAsync(
      {
        document: doc,
        window: win,
        HTMLElement: MockHTMLElement,
        fetch: async (url: string, init: RequestInit) => {
          requests.push({ url, body: JSON.parse(String(init.body)) });
          return respondWith();
        },
      },
      async () => {
        const harness = createDrawerHarness('en');
        const props: GracqChatDrawerProps = { isOpen: true, onClose: () => {}, isDark: true };
        let tree = harness.render(props);

        // Blank submission must be ignored
        let input = findElements(tree, (el) => el.type === 'input')[0];
        (input.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: '   ' },
        });
        tree = harness.render(props);
        let form = findElements(tree, (el) => el.type === 'form')[0];
        let prevented = false;
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {
            prevented = true;
          },
        });
        assert.equal(prevented, true);
        assert.equal(requests.length, 0);
        assert.equal(tracked.length, 0);

        // Valid chat submission
        input = findElements(tree, (el) => el.type === 'input')[0];
        (input.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: 'Busiest station today?' },
        });
        tree = harness.render(props);
        const submitBtn = findElements(tree, (el) => el.type === 'button' && el.props.type === 'submit')[0];
        assert.equal(submitBtn.props.disabled, false);

        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);

        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, '/api/chat');
        assert.equal(requests[0].body.lang, 'en');
        assert.deepEqual(requests[0].body.messages, [
          { role: 'user', text: 'Busiest station today?' },
        ]);
        assert.deepEqual(tracked[0], {
          name: 'ai_ask',
          params: { chat_mode: 'chat', prompt_type: 'text', ui_lang: 'en' },
        });

        // Verify safe/unsafe markdown rendering
        const html = renderTreeToStaticMarkup(tree);
        assert.match(html, /href="https:\/\/data\.mobility\.brussels"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
        assert.doesNotMatch(html, /javascript:alert/i);
        assert.match(html, /<span class="underline decoration-dotted">bad<\/span>/);
        assert.match(html, /<img src="\/images\/bike\.webp" alt="ok" loading="lazy" decoding="async"/);
        assert.doesNotMatch(html, /evil\.example/);
        assert.ok(html.includes('[evil]'));

        // Throttled 429 response renders message neutrally (not red error styling)
        respondWith = async () =>
          new Response(JSON.stringify({ text: 'Quota reached, retry later.', throttled: true }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          });
        input = findElements(tree, (el) => el.type === 'input')[0];
        (input.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: 'Another question' },
        });
        tree = harness.render(props);
        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        const throttledHtml = renderTreeToStaticMarkup(tree);
        assert.ok(throttledHtml.includes('Quota reached, retry later.'));
        assert.doesNotMatch(throttledHtml, /bg-red-950\/50/);

        // Network rejection renders localized error state
        respondWith = async () => {
          throw new Error('Network down');
        };
        input = findElements(tree, (el) => el.type === 'input')[0];
        (input.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: 'Will fail' },
        });
        tree = harness.render(props);
        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        const errorHtml = renderTreeToStaticMarkup(tree);
        assert.ok(errorHtml.includes(escapeHtml(translate('en', 'gracqError'))));
        assert.match(errorHtml, /bg-red-950\/50/);

        harness.unmount();
      },
    );
  });

  it('handles image mode (safe URL + rejected unsafe SVG) and map mode (safe URL filtering + HTML 502)', async () => {
    const doc = new MockDocument();
    const win = new MockWindow();
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let nextResponse: () => Promise<Response> = async () =>
      new Response(JSON.stringify({ imageUrl: 'data:image/png;base64,iVBORw0KGgo=' }), {
        status: 200,
      });

    await withGlobalsAsync(
      {
        document: doc,
        window: win,
        HTMLElement: MockHTMLElement,
        fetch: async (url: string, init: RequestInit) => {
          requests.push({ url, body: JSON.parse(String(init.body)) });
          return nextResponse();
        },
      },
      async () => {
        const harness = createDrawerHarness('en');
        const props: GracqChatDrawerProps = { isOpen: true, onClose: () => {}, isDark: false };
        let tree = harness.render(props);

        // 1. Safe generated image
        let imgBtn = findElements(tree, (el) => el.props['aria-label'] === translate('en', 'generateImage'))[0];
        (imgBtn.props.onClick as () => void)();
        tree = harness.render(props);
        let form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        assert.equal(requests[0].url, '/api/image');
        assert.equal(requests[0].body.aspectRatio, '16:9');
        let html = renderTreeToStaticMarkup(tree);
        assert.match(html, /src="data:image\/png;base64,iVBORw0KGgo="/);
        assert.ok(html.includes(`alt="${escapeHtml(translate('en', 'gracqGeneratedImageAlt'))}"`));
        // Mode automatically resets to chat
        imgBtn = findElements(tree, (el) => el.props['aria-label'] === translate('en', 'generateImage'))[0];
        assert.equal(imgBtn.props['aria-pressed'], false);

        // 2. Unsafe generated image (svg+xml) falls back to error message
        nextResponse = async () =>
          new Response(JSON.stringify({ imageUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }), {
            status: 200,
          });
        (imgBtn.props.onClick as () => void)();
        tree = harness.render(props);
        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        html = renderTreeToStaticMarkup(tree);
        assert.doesNotMatch(html, /svg\+xml/);
        assert.ok(html.includes(escapeHtml(translate('en', 'gracqImageFailed'))));

        // 3. Map mode with mixed safe/unsafe URLs
        nextResponse = async () =>
          new Response(
            JSON.stringify({
              text: 'Nearby bike shops:',
              urls: ['https://maps.google.com/?q=Grand+Place', 'javascript:alert(1)'],
            }),
            { status: 200 },
          );
        const mapBtn = findElements(tree, (el) => el.props['aria-label'] === translate('en', 'mapsGrounding'))[0];
        (mapBtn.props.onClick as () => void)();
        tree = harness.render(props);
        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        assert.equal(requests[2].url, '/api/maps-chat');
        html = renderTreeToStaticMarkup(tree);
        assert.ok(html.includes('Nearby bike shops:'));
        assert.ok(html.includes('https://maps.google.com/?q=Grand+Place'));
        assert.doesNotMatch(html, /javascript:alert/i);

        // 4. Map mode with non-JSON 502 HTML body degrades gracefully
        nextResponse = async () => new Response('<html>502</html>', { status: 502 });
        (mapBtn.props.onClick as () => void)();
        tree = harness.render(props);
        form = findElements(tree, (el) => el.type === 'form')[0];
        await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
          preventDefault: () => {},
        });
        tree = harness.render(props);
        html = renderTreeToStaticMarkup(tree);
        assert.match(html, /bg-red-50 border border-red-200/);
        assert.ok(html.includes(escapeHtml(translate('en', 'gracqError'))));

        harness.unmount();
      },
    );
  });

  it('tracks focus trap, handles Escape/Tab wrapping, restores trigger focus, and aborts in-flight fetch on unmount', async () => {
    const doc = new MockDocument();
    const win = new MockWindow();
    const triggerBtn = doc.body.appendChild(new MockHTMLElement('button', doc));
    doc.activeElement = triggerBtn;

    const drawerEl = doc.body.appendChild(new MockHTMLElement('div', doc));
    const mapBtn = drawerEl.appendChild(new MockHTMLElement('button', doc));
    const inputEl = drawerEl.appendChild(new MockHTMLElement('input', doc));
    const sendBtn = drawerEl.appendChild(new MockHTMLElement('button', doc));
    const chatEndEl = drawerEl.appendChild(new MockHTMLElement('div', doc));

    let closeCalls = 0;
    let aborted = false;
    let resolveFetch!: (res: Response) => void;
    const baseDepth = getActiveFocusTrapDepth();

    await withGlobalsAsync(
      {
        document: doc,
        window: win,
        HTMLElement: MockHTMLElement,
        fetch: (_url: string, init: RequestInit) =>
          new Promise<Response>((resolve) => {
            init.signal?.addEventListener('abort', () => {
              aborted = true;
            });
            resolveFetch = resolve;
          }),
      },
      async () => {
        const harness = createDrawerHarness('en');
        const props: GracqChatDrawerProps = {
          isOpen: true,
          onClose: () => {
            closeCalls += 1;
          },
          isDark: true,
        };

        const tree = harness.render(props, { drawerEl, inputEl, chatEndEl });
        assert.equal(getActiveFocusTrapDepth(), baseDepth + 1);
        assert.equal(chatEndEl.scrollIntoViewCalls.length, 1);

        // Initial focus moves to inputRef on rAF
        win.flushRaf();
        assert.equal(doc.activeElement, inputEl);

        // Tab wraps from last focusable (sendBtn) to first (mapBtn)
        doc.activeElement = sendBtn;
        const tabEvt = win.dispatchKeyDown('Tab');
        assert.equal(tabEvt.defaultPrevented, true);
        assert.equal(doc.activeElement, mapBtn);

        // Shift+Tab wraps from first (mapBtn) to last (sendBtn)
        const shiftTabEvt = win.dispatchKeyDown('Tab', { shiftKey: true });
        assert.equal(shiftTabEvt.defaultPrevented, true);
        assert.equal(doc.activeElement, sendBtn);

        // Escape during IME composition is ignored
        win.dispatchKeyDown('Escape', { isComposing: true });
        assert.equal(closeCalls, 0);

        // Already-prevented Escape is ignored
        win.dispatchKeyDown('Escape', { defaultPrevented: true });
        assert.equal(closeCalls, 0);

        // Normal Escape dismisses drawer
        const escEvt = win.dispatchKeyDown('Escape');
        assert.equal(escEvt.defaultPrevented, true);
        assert.equal(escEvt.propagationStopped, true);
        assert.equal(closeCalls, 1);

        // Start in-flight chat request and unmount before completion
        const input = findElements(tree, (el) => el.type === 'input')[0];
        (input.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: 'Pending question' },
        });
        const tree2 = harness.render(props, { drawerEl, inputEl, chatEndEl });
        const form = findElements(tree2, (el) => el.type === 'form')[0];
        const submitPromise = (
          form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>
        )({ preventDefault: () => {} });

        // Loading indicator renders while request is pending
        const loadingTree = harness.render(props, { drawerEl, inputEl, chatEndEl });
        assert.ok(
          renderTreeToStaticMarkup(loadingTree).includes(
            escapeHtml(translate('en', 'gracqThinking')),
          ),
        );

        harness.unmount();
        assert.equal(aborted, true);
        assert.equal(getActiveFocusTrapDepth(), baseDepth);
        assert.equal(win.keydownListenerCount, 0);

        // Focus restores to trigger button on rAF
        win.flushRaf();
        assert.equal(doc.activeElement, triggerBtn);

        resolveFetch(new Response(JSON.stringify({ text: 'late reply' }), { status: 200 }));
        await submitPromise;
      },
    );
  });

  it('tracks voice connect clicks safely even when window.ndTrack throws or browser audio APIs are absent', () => {
    const doc = new MockDocument();
    const win = new MockWindow();
    win.ndTrack = () => {
      throw new Error('Analytics blocked');
    };

    withGlobals({ document: doc, window: win, HTMLElement: MockHTMLElement }, () => {
      const harness = createDrawerHarness('en');
      const tree = harness.render({ isOpen: true, onClose: () => {}, isDark: true });
      const connectBtn = findElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'connectVoice'),
      )[0];
      assert.doesNotThrow(() => (connectBtn.props.onClick as () => void)());
      harness.unmount();
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Static security invariants
// ---------------------------------------------------------------------------

describe('GracqChatDrawer — static security invariants', () => {
  it('contains zero dangerous DOM sinks, eval calls, or hardcoded secrets/PII in GracqChatDrawer.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'GracqChatDrawer.tsx'),
      'utf8',
    );
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|eval\(|new Function/);
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/);
    assert.match(src, /urlTransform=\{sanitizeMarkdownUrl\}/);
    assert.match(src, /rel="noopener noreferrer"/);
  });
});
