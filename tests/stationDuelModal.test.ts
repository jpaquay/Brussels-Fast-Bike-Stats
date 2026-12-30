import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  StationDuelModal,
  buildCompareShareUrl,
  computeDuelSummary,
  mergeDualHistorySeries,
  parseCompareQueryParam,
  pickDefaultRivalStation,
  resolveLiveReading,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { STATIONS } from '../src/data/stations';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import type { LiveCounterMap } from '../src/types';
import {
  DEFAULT_LANG,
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
} from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// Fixtures & minimal React 19 / DOM helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

function makeLiveData(overrides: LiveCounterMap = {}): LiveCounterMap {
  return {
    CB1142: {
      day_cnt: 5600,
      hour_cnt: 640,
      year_cnt: 980000,
      cnt_time: '2026-09-15T08:30:00Z',
    },
    CB1101: {
      day_cnt: 4200,
      hour_cnt: 480,
      year_cnt: 760000,
      cnt_time: '2026-09-15T08:30:00Z',
    },
    ...overrides,
  };
}

function makeProps(
  overrides: Partial<StationDuelModalProps> = {},
): StationDuelModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    initialStationA: 'CB1142',
    initialStationB: 'CB1101',
    liveData: makeLiveData(),
    ...overrides,
  };
}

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

function withGlobals<T>(
  overrides: Record<string, unknown>,
  fn: () => T,
): T {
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

function renderModal(
  overrides: Partial<StationDuelModalProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const props = makeProps(overrides);
  return withGlobals(
    {
      window: {
        location: {
          search: `?lang=${lang}`,
          href: `https://fb.netdev.be/hotspots?lang=${lang}`,
        },
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
        history: {
          replaceState: () => {},
        },
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(StationDuelModal, props),
        ),
      ),
  );
}

// ---------------------------------------------------------------------------
// Minimal DOM & React 19 hook harness for interactive/focus-trap/fetch tests
// ---------------------------------------------------------------------------

class MockElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: MockElement[] = [];
  parentElement: MockElement | null = null;
  style = { display: '', visibility: '' };
  isConnected = true;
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

  appendChild<T extends MockElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    return child;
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
    return [{ width: 40, height: 24 }];
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  querySelectorAll(): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        const isFocusable =
          (['BUTTON', 'SELECT'].includes(child.tagName) && !child.hasAttribute('disabled')) ||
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
  body: MockElement;
  activeElement: MockElement | null;

  constructor() {
    this.body = new MockElement('body', this);
    this.activeElement = this.body;
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  location = { href: 'https://fb.netdev.be/hotspots', search: '' };
  replacedUrls: string[] = [];
  throwOnReplaceState = false;
  history = {
    replaceState: (_state: unknown, _title: string, url: string) => {
      if (this.throwOnReplaceState) {
        throw new Error('SecurityError: sandboxed iframe');
      }
      this.replacedUrls.push(url);
      this.location.href = url;
    },
  };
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

  getComputedStyle(el: MockElement): { display: string; visibility: string } {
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

function createModalHarness(lang: SupportedLang = DEFAULT_LANG) {
  const ctxValue = makeI18nValue(lang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: unknown;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }> = [];
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const mount = (props: StationDuelModalProps, dialogEl?: MockElement | null): React.ReactNode => {
    cursor = 0;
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
      tree = StationDuelModal(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    if (dialogEl !== undefined) {
      for (const r of refs) {
        if (r && (r.current === null || r.current instanceof MockElement)) {
          r.current = dialogEl;
          break;
        }
      }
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

  return { mount, unmount };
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
    const props = el.props as { children?: React.ReactNode };
    if (props && props.children !== undefined) {
      findElements(props.children, predicate, acc);
    }
  }
  return acc;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement(node)) {
    return extractText((node.props as { children?: React.ReactNode }).children);
  }
  return '';
}

function createFakeTimers() {
  const scheduled = new Map<number, { fn: () => void; delay: number }>();
  const cleared: number[] = [];
  let nextId = 1;
  return {
    scheduled,
    cleared,
    setTimeout(fn: () => void, delay = 0) {
      const id = nextId++;
      scheduled.set(id, { fn, delay });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout(id: ReturnType<typeof setTimeout>) {
      const numId = id as unknown as number;
      cleared.push(numId);
      scheduled.delete(numId);
    },
  };
}

async function flushMicrotasks(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('StationDuelModal unit & accessibility tests', () => {
  describe('pure helper functions & boundary station data', () => {
    it('picks deterministic distinct rival stations', () => {
      assert.equal(pickDefaultRivalStation('CB1142'), 'CB1101');
      assert.equal(pickDefaultRivalStation('CB1101'), 'CB1142');
      assert.equal(pickDefaultRivalStation('UNKNOWN'), 'CB1101');
    });

    it('parses ?compare= query params safely across valid, duplicate, partial, and invalid values', () => {
      assert.equal(parseCompareQueryParam(''), null);
      assert.equal(parseCompareQueryParam('?tab=hotspots'), null);
      assert.equal(parseCompareQueryParam('?compare=CB1142'), null);
      assert.equal(parseCompareQueryParam('?compare=NOPE,BAD'), null);
      assert.deepEqual(parseCompareQueryParam('?compare=cb1142, cb1101'), ['CB1142', 'CB1101']);
      assert.deepEqual(parseCompareQueryParam('compare=CB1101,CB1101'), ['CB1101', 'CB1142']);
    });

    it('builds share URLs preserving origin/params and falling back on malformed hrefs', () => {
      const url = buildCompareShareUrl('CB1142', 'CB1101', 'https://fb.netdev.be/hotspots?lang=fr');
      assert.match(url, /^https:\/\/fb\.netdev\.be\/hotspots\?/);
      assert.match(url, /lang=fr/);
      assert.match(url, /compare=CB1142%2CCB1101|compare=CB1142,CB1101/);

      const fallback = buildCompareShareUrl('INVALID', 'INVALID', 'not a valid url');
      assert.equal(fallback, '?compare=CB1142%2CCB1101');
    });

    it('resolves live readings with safe clamping and baseline fallbacks', () => {
      const station = STATIONS[0];
      const empty = resolveLiveReading(station, null);
      assert.equal(empty.day_cnt, station.peakDayBikes);
      assert.equal(empty.hour_cnt, station.peakHourBikes);
      assert.equal(empty.year_cnt, Math.round(station.peakDayBikes * 185));

      const corrupt = resolveLiveReading(station, {
        day_cnt: Number.NaN,
        hour_cnt: -42,
        year_cnt: 1234.6,
        cnt_time: '2026-09-15T10:00:00Z',
      });
      assert.equal(corrupt.day_cnt, station.peakDayBikes);
      assert.equal(corrupt.hour_cnt, 0);
      assert.equal(corrupt.year_cnt, 1235);
      assert.equal(corrupt.cnt_time, '2026-09-15T10:00:00Z');
    });

    it('computes head-to-head summary metrics including zero denominators and tie winners', () => {
      const stationA = STATIONS.find((s) => s.id === 'CB1142') ?? STATIONS[0];
      const stationB = STATIONS.find((s) => s.id === 'CB1101') ?? STATIONS[1];
      const asOf = new Date('2026-09-15T08:30:00Z');

      const zeroVsPos = computeDuelSummary(
        stationA,
        stationB,
        { day_cnt: 100, hour_cnt: 0, year_cnt: 500 },
        { day_cnt: 0, hour_cnt: 0, year_cnt: 500 },
        asOf,
      );
      assert.equal(zeroVsPos.day.winner, 'A');
      assert.equal(zeroVsPos.day.deltaPct, 100);
      assert.equal(zeroVsPos.hour.winner, 'tie');
      assert.equal(zeroVsPos.hour.deltaPct, 0);
      assert.equal(zeroVsPos.ytd.winner, 'tie');

      const bWins = computeDuelSummary(
        stationA,
        stationB,
        { day_cnt: 200, hour_cnt: 10, year_cnt: 1000 },
        { day_cnt: 400, hour_cnt: 50, year_cnt: 2000 },
        asOf,
      );
      assert.equal(bWins.day.winner, 'B');
      assert.equal(bWins.day.delta, -200);
      assert.equal(bWins.day.deltaPct, -50);
    });

    it('merges dual history series across array, history, and object payloads', () => {
      const merged = mergeDualHistorySeries(
        {
          history: [
            { date: '2026/07/02', cnt: 1000 },
            { day: '2026-07-02', value: 500 },
            { cnt_date: 'short', count: 999 },
            { count_date: '2026-07-01', count: -10 },
          ],
        },
        {
          a: { count_date: '2026-07-02', count: 1200 },
          b: { count_date: '2026-07-03', count: 800 },
          bad: null,
        },
      );

      assert.deepEqual(merged, [
        { date: '07-01', fullDate: '2026-07-01', countA: 0, countB: 0, delta: 0 },
        { date: '07-02', fullDate: '2026-07-02', countA: 1500, countB: 1200, delta: 300 },
        { date: '07-03', fullDate: '2026-07-03', countA: 0, countB: 800, delta: -800 },
      ]);

      assert.deepEqual(mergeDualHistorySeries(null, undefined), []);
    });
  });

  describe('open/close state, ARIA dialog semantics & i18n/theming', () => {
    it('renders nothing when isOpen is false', () => {
      assert.equal(renderModal({ isOpen: false }), '');
    });

    it('renders accessible dialog semantics, labelled selects, chart region, and dark theme', () => {
      const html = renderModal({ isOpen: true, isDark: true });

      assert.match(html, /role="dialog"/);
      assert.match(html, /aria-modal="true"/);
      assert.match(html, /aria-labelledby="station-duel-title"/);
      assert.match(
        html,
        /<h2[^>]*id="station-duel-title"[^>]*>Head-to-Head Station Duel<\/h2>/,
      );
      assert.match(html, /tabindex="-1"/i);
      assert.match(html, /aria-label="Close station duel modal"/);
      assert.match(html, /aria-label="Select Station A"/);
      assert.match(html, /aria-label="Select Station B"/);
      assert.match(html, /aria-label="Swap Station A and Station B"/);
      assert.match(html, /role="region"[^>]*aria-label="30-Day Dual Historical Overlay \(CB1142 vs CB1101\)"/);
      assert.match(html, /bg-\[#0b1220\]/);
      assert.doesNotMatch(html, /Inspect CB1142/);
    });

    it('renders light theme, optional inspect buttons, and sanitized invalid initial IDs', () => {
      const html = renderModal({
        isOpen: true,
        isDark: false,
        initialStationA: 'INVALID_ID',
        initialStationB: 'INVALID_ID',
        liveData: {},
        onSelectStation: () => {},
      });

      assert.match(html, /bg-white border-slate-200 text-slate-900/);
      assert.match(html, /Inspect CB1142/);
      assert.match(html, /Inspect CB1101/);
      assert.match(html, /CB1142 vs CB1101/);
    });

    it('renders localized FR and NL dialog copy', () => {
      const frHtml = renderModal({ isOpen: true }, 'fr');
      assert.match(frHtml, /Duel de stations en direct/);
      assert.match(frHtml, /aria-label="Fermer le duel de stations"/);
      assert.match(frHtml, /aria-label="Sélectionner la station A"/);
      assert.match(frHtml, /aria-label="Inverser Station A et Station B"/);

      const nlHtml = renderModal({ isOpen: true }, 'nl');
      assert.match(nlHtml, /Rechtstreeks Stationduel/);
      assert.match(nlHtml, /aria-label="Stationduel sluiten"/);
      assert.match(nlHtml, /aria-label="Selecteer station A"/);
      assert.match(nlHtml, /aria-label="Wissel Station A en Station B"/);
    });
  });

  describe('Escape key, focus trap, interactions & share fallback handling', () => {
    it('wires useFocusTrap for Escape dismissal, Tab wrap, IME guard, and focus restoration', () => {
      const mockDoc = new MockDocument();
      const mockWin = new MockWindow();
      const trigger = new MockElement('button', mockDoc);
      mockDoc.body.appendChild(trigger);
      trigger.focus();

      const dialog = new MockElement('div', mockDoc, { tabindex: '-1' });
      const shareBtn = new MockElement('button', mockDoc);
      const closeBtn = new MockElement('button', mockDoc);
      const selectA = new MockElement('select', mockDoc);
      dialog.appendChild(shareBtn);
      dialog.appendChild(closeBtn);
      dialog.appendChild(selectA);
      mockDoc.body.appendChild(dialog);

      let closeCalls = 0;
      const harness = createModalHarness('en');

      withGlobals(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          fetch: async () => ({ ok: false, json: async () => null }),
        },
        () => {
          assert.equal(getActiveFocusTrapDepth(), 0);
          harness.mount(
            makeProps({ isOpen: true, onClose: () => { closeCalls += 1; } }),
            dialog,
          );
          assert.equal(getActiveFocusTrapDepth(), 1);
          assert.equal(mockWin.keydownListenerCount, 1);

          mockWin.flushRaf();
          assert.equal(mockDoc.activeElement, shareBtn);

          selectA.focus();
          const fwd = mockWin.dispatchKeyDown('Tab');
          assert.equal(fwd.defaultPrevented, true);
          assert.equal(mockDoc.activeElement, shareBtn);

          const back = mockWin.dispatchKeyDown('Tab', { shiftKey: true });
          assert.equal(back.defaultPrevented, true);
          assert.equal(mockDoc.activeElement, selectA);

          mockWin.dispatchKeyDown('Escape', { isComposing: true });
          mockWin.dispatchKeyDown('Escape', { defaultPrevented: true });
          assert.equal(closeCalls, 0);

          const esc = mockWin.dispatchKeyDown('Escape');
          assert.equal(esc.defaultPrevented, true);
          assert.equal(esc.propagationStopped, true);
          assert.equal(closeCalls, 1);

          harness.mount(
            makeProps({ isOpen: false, onClose: () => { closeCalls += 1; } }),
            null,
          );
          assert.equal(getActiveFocusTrapDepth(), 0);
          assert.equal(mockWin.keydownListenerCount, 0);
          mockWin.flushRaf();
          assert.equal(mockDoc.activeElement, trigger);
        },
      );
      harness.unmount();
    });

    it('handles backdrop click, swap, select changes, inspect callbacks, and sandboxed replaceState', () => {
      const mockWin = new MockWindow();
      mockWin.throwOnReplaceState = true;
      let closeCalls = 0;
      const selectedStations: string[] = [];
      const harness = createModalHarness('en');

      withGlobals(
        {
          window: mockWin,
          document: new MockDocument(),
          HTMLElement: MockElement,
          fetch: async () => ({ ok: false, json: async () => null }),
        },
        () => {
          try {
            const props = makeProps({
              isOpen: true,
              onClose: () => { closeCalls += 1; },
              onSelectStation: (id) => { selectedStations.push(id); },
            });

            let tree = harness.mount(props);
            assert.ok(React.isValidElement(tree));
            const backdrop = tree as React.ReactElement<Record<string, unknown>>;

            // Clicking inner dialog target should NOT close backdrop.
            (backdrop.props.onClick as (e: { target: unknown; currentTarget: unknown }) => void)({
              target: 'inner',
              currentTarget: 'backdrop',
            });
            assert.equal(closeCalls, 0);

            // Clicking backdrop itself closes modal.
            (backdrop.props.onClick as (e: { target: unknown; currentTarget: unknown }) => void)({
              target: 'backdrop',
              currentTarget: 'backdrop',
            });
            assert.equal(closeCalls, 1);

            // Swap button exchanges A and B.
            const swapBtn = findElements(
              tree,
              (el) => el.type === 'button' && el.props['aria-label'] === 'Swap Station A and Station B',
            )[0];
            assert.ok(swapBtn);
            (swapBtn.props.onClick as () => void)();
            tree = harness.mount(props);

            const selects = findElements(tree, (el) => el.type === 'select');
            assert.equal(selects.length, 2);
            assert.equal(selects[0].props.value, 'CB1101');
            assert.equal(selects[1].props.value, 'CB1142');

            // Selecting new stations updates both pickers.
            (selects[0].props.onChange as (e: { target: { value: string } }) => void)({
              target: { value: 'CB1143' },
            });
            (selects[1].props.onChange as (e: { target: { value: string } }) => void)({
              target: { value: 'CB1599' },
            });
            tree = harness.mount(props);
            const updatedSelects = findElements(tree, (el) => el.type === 'select');
            assert.equal(updatedSelects[0].props.value, 'CB1143');
            assert.equal(updatedSelects[1].props.value, 'CB1599');

            // Inspect station buttons invoke onSelectStation.
            const inspectBtns = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).startsWith('Inspect '),
            );
            assert.equal(inspectBtns.length, 2);
            (inspectBtns[0].props.onClick as () => void)();
            (inspectBtns[1].props.onClick as () => void)();
            assert.deepEqual(selectedStations, ['CB1143', 'CB1599']);
          } finally {
            harness.unmount();
          }
        },
      );
    });

    it('handles share link copy success, clipboard fallback/rejection, and timer cleanup', async () => {
      const timers = createFakeTimers();
      let copied = '';
      const mockWin = new MockWindow();
      const harness = createModalHarness('en');

      // Success path
      await withGlobalsAsync(
        {
          window: mockWin,
          document: new MockDocument(),
          HTMLElement: MockElement,
          setTimeout: timers.setTimeout,
          clearTimeout: timers.clearTimeout,
          fetch: async () => ({ ok: false, json: async () => null }),
          navigator: {
            clipboard: {
              writeText: async (text: string) => {
                copied = text;
              },
            },
          },
        },
        async () => {
          const props = makeProps({ isOpen: true });
          let tree = harness.mount(props);
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          assert.ok(shareBtn);

          await (shareBtn.props.onClick as () => Promise<void>)();
          assert.match(copied, /compare=CB1142%2CCB1101|compare=CB1142,CB1101/);
          assert.equal(timers.scheduled.size, 1);

          tree = harness.mount(props);
          assert.ok(
            findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Copied ?compare link!'),
            ).length === 1,
          );

          // Closing clears pending copy timer and resets button state.
          harness.mount(makeProps({ isOpen: false }));
          assert.equal(timers.cleared.length, 1);
          assert.equal(timers.scheduled.size, 0);
        },
      );

      // Missing clipboard & rejecting clipboard fallbacks
      await withGlobalsAsync(
        {
          window: mockWin,
          document: new MockDocument(),
          HTMLElement: MockElement,
          fetch: async () => ({ ok: false, json: async () => null }),
          navigator: {
            clipboard: {
              writeText: async () => {
                throw new Error('Clipboard blocked');
              },
            },
          },
        },
        async () => {
          const tree = harness.mount(makeProps({ isOpen: true }));
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          assert.ok(shareBtn);
          await assert.doesNotReject(() => (shareBtn.props.onClick as () => Promise<void>)());
        },
      );

      await withGlobalsAsync(
        {
          window: mockWin,
          document: new MockDocument(),
          HTMLElement: MockElement,
          fetch: async () => ({ ok: false, json: async () => null }),
          navigator: undefined,
        },
        async () => {
          try {
            const tree = harness.mount(makeProps({ isOpen: true }));
            const shareBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
            )[0];
            assert.ok(shareBtn);
            await assert.doesNotReject(() => (shareBtn.props.onClick as () => Promise<void>)());
          } finally {
            harness.unmount();
          }
        },
      );
    });

    it('fetches live data only when omitted, falls back cleanly on history failure, and aborts on unmount', async () => {
      const requestedUrls: string[] = [];
      let abortedCount = 0;
      const harness = createModalHarness('en');

      await withGlobalsAsync(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          fetch: async (url: string, init?: { signal?: AbortSignal }) => {
            requestedUrls.push(url);
            init?.signal?.addEventListener('abort', () => {
              abortedCount += 1;
            });
            if (url.includes('/api/bike-data')) {
              return {
                ok: true,
                json: async () => ({ data: makeLiveData() }),
              };
            }
            if (url.includes('featureID=CB1142')) {
              return {
                ok: true,
                json: async () => ({
                  data: [{ count_date: '2026-09-10', count: 4000 }],
                }),
              };
            }
            throw new Error('Network error');
          },
        },
        async () => {
          const props = makeProps({ isOpen: true, liveData: {} });
          harness.mount(props);
          await new Promise((r) => setTimeout(r, 300));
          await flushMicrotasks();

          assert.ok(requestedUrls.some((u) => u === '/api/bike-data'));
          assert.ok(requestedUrls.some((u) => u.includes('featureID=CB1142')));
          assert.ok(requestedUrls.some((u) => u.includes('featureID=CB1101')));

          // Re-render populates sr-only accessible table from fallback 30-day series.
          const tree = harness.mount(props);
          const tables = findElements(tree, (el) => el.type === 'table');
          assert.equal(tables.length, 1);
          assert.match(String(tables[0].props.className), /sr-only/);

          const tbody = findElements(tables[0], (el) => el.type === 'tbody')[0];
          assert.ok(tbody);
          assert.equal(
            findElements(tbody, (el) => el.type === 'tr').length,
            30,
          );

          // Unmounting triggers AbortController.abort for live and history requests.
          harness.unmount();
          assert.ok(abortedCount >= 2);
        },
      );
    });
  });
});
