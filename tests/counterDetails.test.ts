import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CounterDetails,
  buildStationHistoryCsv,
  type CounterDetailsProps,
  type DailyHistoryRow,
} from '../src/components/CounterDetails';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { STATIONS } from '../src/data/stations';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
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
import type { LiveCounterReading, StationMetadata } from '../src/types';

// ---------------------------------------------------------------------------
// Fixtures & minimal React 19 / DOM helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

const PRIMARY_STATION: StationMetadata = STATIONS.find((s) => s.id === 'CB1142') ?? STATIONS[0];

function makeLiveCount(overrides: Partial<LiveCounterReading> = {}): LiveCounterReading {
  return {
    day_cnt: 5600,
    hour_cnt: 640,
    year_cnt: 980000,
    cnt_time: '2026-09-15T08:30:00Z',
    ...overrides,
  };
}

function makeProps(overrides: Partial<CounterDetailsProps> = {}): CounterDetailsProps {
  return {
    counterId: PRIMARY_STATION.id,
    liveCount: makeLiveCount(),
    onClose: () => {},
    isDark: true,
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
  overrides: Partial<CounterDetailsProps> = {},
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
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({
          matches: false,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(CounterDetails, props),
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
  href = '';
  isConnected = true;
  focusCount = 0;
  clickCount = 0;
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

  removeChild<T extends MockElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    child.parentElement = null;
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
    this.focusCount += 1;
    this.doc.activeElement = this;
  }

  click(): void {
    this.clickCount += 1;
  }

  querySelectorAll(selector?: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (selector === '[role="tab"]') {
          if (child.getAttribute('role') === 'tab') out.push(child);
        } else {
          const isFocusable =
            (['BUTTON', 'SELECT'].includes(child.tagName) && !child.hasAttribute('disabled')) ||
            (child.hasAttribute('tabindex') && child.getAttribute('tabindex') !== '-1');
          if (isFocusable) out.push(child);
        }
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
  createdElements: MockElement[] = [];

  constructor() {
    this.body = new MockElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tagName: string): MockElement {
    const el = new MockElement(tagName, this);
    this.createdElements.push(el);
    return el;
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  location = { href: 'https://fb.netdev.be/hotspots', search: '' };
  trackedEvents: Array<{ name: string; params: Record<string, string> }> = [];
  ndTrack = (name: string, params: Record<string, string>) => {
    this.trackedEvents.push({ name, params });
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

function createDrawerHarness(lang: SupportedLang = DEFAULT_LANG) {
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

  const mount = (props: CounterDetailsProps, drawerEl?: MockElement | null): React.ReactNode => {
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
      tree = CounterDetails(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    if (drawerEl !== undefined) {
      for (const r of refs) {
        if (r && (r.current === null || r.current instanceof MockElement)) {
          r.current = drawerEl;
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
    findElements(el.props.children as React.ReactNode, predicate, acc);
  }
  return acc;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    return extractText(el.props.children as React.ReactNode);
  }
  return '';
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function makeDrawerDom(doc: MockDocument): MockElement {
  const drawer = new MockElement('div', doc, { role: 'dialog', tabindex: '-1' });
  drawer.appendChild(new MockElement('select', doc, { 'aria-label': 'Select station' }));
  drawer.appendChild(new MockElement('button', doc, { 'aria-label': 'Close' }));
  doc.body.appendChild(drawer);
  return drawer;
}

// ---------------------------------------------------------------------------
// 1. Pure helper tests: buildStationHistoryCsv
// ---------------------------------------------------------------------------

describe('CounterDetails — buildStationHistoryCsv pure helper', () => {
  it('serializes RFC-4180 CSV with exact header order and CRLF line endings', () => {
    const rows: DailyHistoryRow[] = [
      { date: '09-01', fullDate: '2026-09-01', count: 4120 },
      { date: '09-02', fullDate: '2026-09-02', count: 0 },
    ];
    const csv = buildStationHistoryCsv(PRIMARY_STATION, rows);
    assert.ok(csv.endsWith('\r\n'));
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], 'station_id,short_label,corridor,commune,date,daily_count');
    assert.equal(
      lines[1],
      `${PRIMARY_STATION.id},"${PRIMARY_STATION.shortLabel}",${PRIMARY_STATION.corridor},${PRIMARY_STATION.commune},2026-09-01,4120`,
    );
    assert.equal(
      lines[2],
      `${PRIMARY_STATION.id},"${PRIMARY_STATION.shortLabel}",${PRIMARY_STATION.corridor},${PRIMARY_STATION.commune},2026-09-02,0`,
    );
  });

  it('returns header-only CSV when dailyData is empty', () => {
    const csv = buildStationHistoryCsv(PRIMARY_STATION, []);
    assert.equal(csv, 'station_id,short_label,corridor,commune,date,daily_count\r\n');
  });

  it('escapes commas, double quotes, and newlines inside station metadata', () => {
    const trickyStation: StationMetadata = {
      ...PRIMARY_STATION,
      id: 'CB"QUOTE',
      shortLabel: 'Line 1,\n"Quoted"',
      commune: 'Ixelles, BE',
    };
    const csv = buildStationHistoryCsv(trickyStation, [
      { date: '09-03', fullDate: '2026-09-03', count: 123 },
    ]);
    assert.ok(csv.includes('"CB""QUOTE"'));
    assert.ok(csv.includes('"Line 1,\n""Quoted"""'));
    assert.ok(csv.includes('"Ixelles, BE"'));
  });

  it('neutralizes spreadsheet formula-injection payloads across all trigger characters', () => {
    const payloads = [
      '=cmd|\' /C calc\'!A0',
      '+SUM(A1:A2)',
      '-1+2',
      '@IMPORT("evil")',
      '\t=1+1',
      '\r=1+1',
      '\u00a0=1+1',
      '\ufeff=1+1',
    ];
    for (const payload of payloads) {
      const station: StationMetadata = { ...PRIMARY_STATION, shortLabel: payload };
      const csv = buildStationHistoryCsv(station, [
        { date: '09-04', fullDate: payload, count: 10 },
      ]);
      const dataLine = csv.split('\r\n')[1];
      // Every formula trigger must be neutralized with a leading single quote
      assert.ok(
        dataLine.includes(`'${payload.replace(/"/g, '""')}`),
        `Expected formula neutralization for payload ${JSON.stringify(payload)}, got: ${dataLine}`,
      );
    }
  });

  it('handles non-finite counts (NaN, Infinity) safely without emitting NaN/Infinity', () => {
    const csv = buildStationHistoryCsv(PRIMARY_STATION, [
      { date: '09-05', fullDate: '2026-09-05', count: Number.NaN },
      { date: '09-06', fullDate: '2026-09-06', count: Number.POSITIVE_INFINITY },
    ]);
    assert.doesNotMatch(csv, /NaN|Infinity/);
    const lines = csv.trimEnd().split('\r\n');
    assert.ok(lines[1].endsWith(','));
    assert.ok(lines[2].endsWith(','));
  });
});

// ---------------------------------------------------------------------------
// 2. SSR rendering, fallbacks, a11y, i18n, theme & XSS hardening
// ---------------------------------------------------------------------------

describe('CounterDetails — SSR rendering, fallbacks, ARIA & XSS', () => {
  it('renders accessible dialog semantics linked by aria-labelledby and canonical station data', () => {
    const html = renderDrawer();
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.match(html, /aria-labelledby="counter-details-title"/);
    assert.match(html, /id="counter-details-title"[^>]*>CB1142</);
    assert.match(html, /tabindex="-1"/i);
    assert.match(html, new RegExp(`aria-label="${translate('en', 'counterSelectAria')}"`));
    assert.match(html, new RegExp(`aria-label="${translate('en', 'counterCloseAria')}"`));

    // All 18 stations appear in the selector dropdown
    const optionCount = (html.match(/<option\b/g) || []).length;
    assert.equal(optionCount, STATIONS.length);

    // Live readings override baseline peaks
    assert.match(html, /5,600/);
    assert.match(html, /640/);

    // Google Maps deep link has rel="noopener noreferrer"
    assert.match(
      html,
      new RegExp(
        `href="https://www\\.google\\.com/maps/search/\\?api=1&amp;query=${PRIMARY_STATION.coordinates.lat},${PRIMARY_STATION.coordinates.lng}"`,
      ),
    );
    assert.match(html, /target="_blank"[^>]*rel="noopener noreferrer"/);

    // Station photo includes descriptive alt text
    assert.match(
      html,
      new RegExp(`alt="${translate('en', 'counterStationPhoto')}: CB1142`),
    );

    // Loading state & disabled CSV button with station-specific ARIA label
    assert.match(html, new RegExp(translate('en', 'counterLoadingHistory')));
    assert.match(html, /aria-label="Download CSV for CB1142"[^>]*disabled=""|disabled=""[^>]*aria-label="Download CSV for CB1142"/);

    // Chart region landmark
    assert.match(html, /role="region"/);
    assert.match(
      html,
      new RegExp(`aria-label="${translate('en', 'counterBackfillTitle')} — CB1142"`),
    );
  });

  it('renders fallback station metadata for unknown counterId and peak fallbacks when liveCount is missing', () => {
    const html = renderDrawer({ counterId: 'CB9999', liveCount: undefined });
    assert.match(html, /CB9999 — Brussels Station/);
    assert.match(html, /Brussels-City \(1000\)/);
    assert.match(html, /18\.5 km\/h/);
    assert.match(html, /4,100/);
    assert.match(html, /450/);
    assert.match(html, /\/images\/counters\/CB9999\.webp/);
  });

  it('renders explicit zero liveCount values instead of falling back to baseline peaks', () => {
    const html = renderDrawer({
      liveCount: { day_cnt: 0, hour_cnt: 0, year_cnt: 0 },
    });
    assert.match(html, />0<\/h3>/);
    // Count h3 tags containing exact 0 (Today Total and Past Hour)
    const zeroHeadings = html.match(/<h3[^>]*>0<\/h3>/g) || [];
    assert.equal(zeroHeadings.length, 2);
  });

  it('renders preset range tablist with ARIA selection and roving tabIndex defaulting to 30d', () => {
    const html = renderDrawer();
    assert.match(html, /role="tablist"/);
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>.*?<\/button>/g) || [];
    assert.equal(tabs.length, 3);
    // 7d inactive, 30d active, 90d inactive
    assert.match(tabs[0], /aria-selected="false"/);
    assert.match(tabs[0], /tabindex="-1"/i);
    assert.match(tabs[1], /aria-selected="true"/);
    assert.match(tabs[1], /tabindex="0"/i);
    assert.match(tabs[2], /aria-selected="false"/);
    assert.match(tabs[2], /tabindex="-1"/i);
  });

  it('switches styling cleanly between dark and light themes', () => {
    const darkHtml = renderDrawer({ isDark: true });
    const lightHtml = renderDrawer({ isDark: false });
    assert.match(darkHtml, /bg-\[#0f172a\]/);
    assert.match(lightHtml, /bg-white border-slate-200 text-slate-900/);
  });

  it('renders localized strings cleanly in en, fr, and nl without raw key leaks', () => {
    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderDrawer({}, lang);
      assert.ok(html.includes(escapeHtml(translate(lang, 'counterCompareStation'))));
      assert.ok(html.includes(escapeHtml(translate(lang, 'counterBackfillTitle'))));
      assert.ok(html.includes(escapeHtml(translate(lang, 'counterRecordsPodium'))));
      assert.ok(html.includes(escapeHtml(translate(lang, 'counterLast30d'))));
      assert.doesNotMatch(html, /counterCompareStation|counterBackfillTitle|counterRecordsPodium/);
    }
  });

  it('escapes malicious XSS counterId safely in SSR output with zero script injection', () => {
    const xssId = '<script>alert("xss")</script>" onmouseover="alert(1)';
    const html = renderDrawer({ counterId: xssId });
    assert.doesNotMatch(html, /<script>alert/i);
    assert.doesNotMatch(html, /onmouseover="alert/i);
    assert.ok(html.includes('&lt;script&gt;'));
  });

  it('renders all CounterDetails buttons with accessible labels (visible text or aria-label)', () => {
    const html = renderDrawer();
    const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) || [];
    assert.ok(buttons.length >= 6);
    for (const btn of buttons) {
      const hasAriaLabel = /aria-label="[^"]+"/.test(btn);
      const visibleText = btn.replace(/<[^>]+>/g, '').trim();
      assert.ok(
        hasAriaLabel || visibleText.length > 0,
        `Button lacks accessible name: ${btn.slice(0, 100)}`,
      );
    }
  });

  it('omits inline StationDuelModal when onCompareStation prop is provided', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async () => ({ json: async () => ({ data: [] }) }),
      },
      async () => {
        const harnessWithout = createDrawerHarness();
        const treeWithout = harnessWithout.mount(makeProps({ onCompareStation: undefined }));
        const duelWithout = findElements(treeWithout, (el) => el.type === StationDuelModal);
        assert.equal(duelWithout.length, 1);
        assert.equal(duelWithout[0].props.isOpen, false);
        harnessWithout.unmount();

        const harnessWith = createDrawerHarness();
        const treeWith = harnessWith.mount(makeProps({ onCompareStation: () => {} }));
        const duelWith = findElements(treeWith, (el) => el.type === StationDuelModal);
        assert.equal(duelWith.length, 0);
        harnessWith.unmount();
        await flushMicrotasks();
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Interactive state, fetch resilience, keyboard nav, CSV export & focus trap
// ---------------------------------------------------------------------------

describe('CounterDetails — interactive states, fetch parsing, keyboard nav & analytics', () => {
  it('parses { data: [...] } history payload, aggregates duplicates, skips invalid items, and renders sr-only table', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    const fetchCalls: string[] = [];

    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async (url: string) => {
          fetchCalls.push(url);
          return {
            json: async () => ({
              data: [
                null,
                { count_date: '2026/09/01', count: 1000 },
                { date: '2026-09-01', cnt: 500 },
                { day: '2026-09-02', value: 2200 },
                { cnt_date: '2026-08-30', count: 900 },
                { count_date: '2026-09-03', count: 'not-a-number' },
                { count: 999 }, // missing date -> Unknown -> skipped
              ],
            }),
          };
        },
      },
      async () => {
        const harness = createDrawerHarness('en');
        const drawerEl = makeDrawerDom(mockDoc);
        const props = makeProps();

        harness.mount(props, drawerEl);
        assert.equal(fetchCalls.length, 1);
        assert.ok(fetchCalls[0].startsWith('/api/bike-history-query?featureID=CB1142&'));

        await flushMicrotasks();
        const tree = harness.mount(props, drawerEl);

        // sr-only accessible table rendered with 4 sorted dates
        const tables = findElements(tree, (el) => el.type === 'table');
        assert.equal(tables.length, 1);
        assert.equal(tables[0].props.className, 'sr-only');
        const captions = findElements(tables[0], (el) => el.type === 'caption');
        assert.equal(captions.length, 1);
        assert.match(extractText(captions[0]), /CB1142/);

        const ths = findElements(tables[0], (el) => el.type === 'th');
        assert.equal(ths.length, 2);
        assert.equal(ths[0].props.scope, 'col');
        assert.equal(ths[1].props.scope, 'col');

        const bodyRows = findElements(
          findElements(tables[0], (el) => el.type === 'tbody')[0],
          (el) => el.type === 'tr',
        );
        assert.equal(bodyRows.length, 4);
        assert.match(extractText(bodyRows[0]), /2026-08-30900/);
        assert.match(extractText(bodyRows[1]), /2026-09-011,500/);
        assert.match(extractText(bodyRows[2]), /2026-09-022,200/);
        assert.match(extractText(bodyRows[3]), /2026-09-030/);

        // Records podium reflects aggregated totals (best day 2,200, best month Sep 2026 = 3,700, total = 4,600)
        const text = extractText(tree);
        assert.ok(text.includes('2,200'));
        assert.ok(text.includes('2026-09-02'));
        assert.ok(text.includes('3,700'));
        assert.ok(text.includes('September 2026'));
        assert.ok(text.includes('4,600'));

        // CSV button is enabled after data loads
        const csvBtns = findElements(
          tree,
          (el) =>
            el.type === 'button' &&
            String(el.props['aria-label'] ?? '').includes('Download CSV'),
        );
        assert.equal(csvBtns.length, 1);
        assert.equal(csvBtns[0].props.disabled, false);

        harness.unmount();
      },
    );
  });

  it('supports { history: [...] }, raw array, and object-map API response shapes', async () => {
    const shapes: Array<{ label: string; payload: unknown; expectedRows: number }> = [
      { label: 'history wrapper', payload: { history: [{ date: '2026-09-10', count: 120 }] }, expectedRows: 1 },
      { label: 'raw array', payload: [{ date: '2026-09-11', count: 240 }], expectedRows: 1 },
      { label: 'object map', payload: { k1: { date: '2026-09-12', count: 360 } }, expectedRows: 1 },
    ];

    for (const shape of shapes) {
      const mockWin = new MockWindow();
      const mockDoc = new MockDocument();
      await withGlobalsAsync(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          fetch: async () => ({ json: async () => shape.payload }),
        },
        async () => {
          const harness = createDrawerHarness();
          const drawerEl = makeDrawerDom(mockDoc);
          const props = makeProps();
          harness.mount(props, drawerEl);
          await flushMicrotasks();
          const tree = harness.mount(props, drawerEl);
          const tbody = findElements(tree, (el) => el.type === 'tbody')[0];
          assert.ok(tbody, `Expected sr-only tbody for ${shape.label}`);
          const rows = findElements(tbody, (el) => el.type === 'tr');
          assert.equal(rows.length, shape.expectedRows, `Mismatch for ${shape.label}`);
          harness.unmount();
        },
      );
    }
  });

  it('handles null/empty/malformed payloads cleanly with peak baselines and disabled CSV button', async () => {
    const emptyPayloads: unknown[] = [null, {}, { data: null }, { data: [] }];
    for (const payload of emptyPayloads) {
      const mockWin = new MockWindow();
      const mockDoc = new MockDocument();
      await withGlobalsAsync(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          fetch: async () => ({ json: async () => payload }),
        },
        async () => {
          const harness = createDrawerHarness();
          const drawerEl = makeDrawerDom(mockDoc);
          const props = makeProps({ counterId: 'CB9999', liveCount: undefined });
          harness.mount(props, drawerEl);
          await flushMicrotasks();
          const tree = harness.mount(props, drawerEl);

          assert.equal(findElements(tree, (el) => el.type === 'table').length, 0);
          const csvBtns = findElements(
            tree,
            (el) =>
              el.type === 'button' &&
              String(el.props['aria-label'] ?? '').includes('Download CSV'),
          );
          assert.equal(csvBtns[0].props.disabled, true);

          const text = extractText(tree);
          assert.ok(text.includes(translate('en', 'counterPeakBaseline')));
          assert.ok(text.includes(translate('en', 'counterSelectedPeriod')));
          // fallback peakDayBikes (4,100) and peakDayBikes * 22 (90,200)
          assert.ok(text.includes('4,100'));
          assert.ok(text.includes('90,200'));
          harness.unmount();
        },
      );
    }
  });

  it('resets loading on fetch errors, ignores AbortError, and aborts in-flight requests on unmount', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    const logged: unknown[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => logged.push(args);

    try {
      await withGlobalsAsync(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          fetch: async () => {
            throw new Error('Network down');
          },
        },
        async () => {
          const harness = createDrawerHarness();
          const drawerEl = makeDrawerDom(mockDoc);
          const props = makeProps();
          harness.mount(props, drawerEl);
          await new Promise((r) => setTimeout(r, 300));
          await flushMicrotasks();
          const tree = harness.mount(props, drawerEl);
          assert.equal(logged.length, 1);
          assert.ok(!extractText(tree).includes(translate('en', 'counterLoadingHistory')));
          harness.unmount();
        },
      );

      // AbortError is silently ignored and unmount aborts controller
      logged.length = 0;
      let capturedSignal: AbortSignal | undefined;
      await withGlobalsAsync(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          fetch: async (_url: string, init?: { signal?: AbortSignal }) => {
            capturedSignal = init?.signal;
            const err = new Error('Aborted');
            err.name = 'AbortError';
            throw err;
          },
        },
        async () => {
          const harness = createDrawerHarness();
          const drawerEl = makeDrawerDom(mockDoc);
          harness.mount(makeProps(), drawerEl);
          await flushMicrotasks();
          assert.equal(logged.length, 0);
          assert.equal(capturedSignal?.aborted, false);
          harness.unmount();
          assert.equal(capturedSignal?.aborted, true);
        },
      );
    } finally {
      console.error = origError;
    }
  });

  it('URL-encodes special/XSS counterId in history API fetch URL', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    const urls: string[] = [];
    const weirdId = 'CB1142&extra=<script>';

    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async (url: string) => {
          urls.push(url);
          return { json: async () => ({ data: [] }) };
        },
      },
      async () => {
        const harness = createDrawerHarness();
        harness.mount(makeProps({ counterId: weirdId }), makeDrawerDom(mockDoc));
        await flushMicrotasks();
        assert.equal(urls.length, 1);
        assert.ok(urls[0].includes(`featureID=${encodeURIComponent(weirdId)}`));
        assert.ok(!urls[0].includes('<script>'));
        harness.unmount();
      },
    );
  });

  it('supports keyboard navigation (ArrowRight, ArrowLeft, Home, End) on range preset tablist and fires analytics', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    const fetchUrls: string[] = [];

    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async (url: string) => {
          fetchUrls.push(url);
          return { json: async () => ({ data: [] }) };
        },
      },
      async () => {
        const harness = createDrawerHarness();
        const drawerEl = makeDrawerDom(mockDoc);
        const props = makeProps();

        // Build mock tablist DOM nodes for .parentElement.querySelectorAll('[role="tab"]')
        const tablistEl = new MockElement('div', mockDoc, { role: 'tablist' });
        const tabEls = [
          new MockElement('button', mockDoc, { role: 'tab' }),
          new MockElement('button', mockDoc, { role: 'tab' }),
          new MockElement('button', mockDoc, { role: 'tab' }),
        ];
        tabEls.forEach((t) => tablistEl.appendChild(t));

        let tree = harness.mount(props, drawerEl);
        await flushMicrotasks();

        const getTabs = () => findElements(tree, (el) => el.props.role === 'tab');

        const dispatchTabKey = (idx: number, key: string) => {
          const tabs = getTabs();
          const onKeyDown = tabs[idx].props.onKeyDown as (e: {
            key: string;
            preventDefault: () => void;
            currentTarget: MockElement;
          }) => void;
          let prevented = false;
          onKeyDown({
            key,
            preventDefault: () => {
              prevented = true;
            },
            currentTarget: tabEls[idx],
          });
          tree = harness.mount(props, drawerEl);
          return prevented;
        };

        // Initial: 30d (index 1)
        assert.equal(getTabs()[1].props['aria-selected'], true);

        // Unrelated key does nothing
        assert.equal(dispatchTabKey(1, 'a'), false);
        assert.equal(getTabs()[1].props['aria-selected'], true);

        // ArrowRight from 30d -> 90d (index 2)
        assert.equal(dispatchTabKey(1, 'ArrowRight'), true);
        assert.equal(getTabs()[2].props['aria-selected'], true);
        assert.equal(tabEls[2].focusCount, 1);

        // ArrowRight wraps 90d -> 7d (index 0)
        assert.equal(dispatchTabKey(2, 'ArrowRight'), true);
        assert.equal(getTabs()[0].props['aria-selected'], true);
        assert.equal(tabEls[0].focusCount, 1);

        // ArrowLeft wraps 7d -> 90d (index 2)
        assert.equal(dispatchTabKey(0, 'ArrowLeft'), true);
        assert.equal(getTabs()[2].props['aria-selected'], true);
        assert.equal(tabEls[2].focusCount, 2);

        // Home -> 7d (index 0)
        assert.equal(dispatchTabKey(2, 'Home'), true);
        assert.equal(getTabs()[0].props['aria-selected'], true);

        // End -> 90d (index 2)
        assert.equal(dispatchTabKey(0, 'End'), true);
        assert.equal(getTabs()[2].props['aria-selected'], true);

        const rangeEvents = mockWin.trackedEvents.filter(
          (e) => e.name === 'station_history_range',
        );
        assert.deepEqual(
          rangeEvents.map((e) => e.params.date_range),
          ['90d', '7d', '90d', '7d', '90d'],
        );
        assert.ok(fetchUrls.length >= 2);
        harness.unmount();
      },
    );
  });

  it('downloads RFC-4180 CSV via Blob/anchor and tracks data_export event', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    const createdBlobs: Blob[] = [];
    const revokedUrls: string[] = [];
    const scheduledRevokes: Array<() => void> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    URL.createObjectURL = (blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-csv-url';
    };
    URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };

    try {
      await withGlobalsAsync(
        {
          window: mockWin,
          document: mockDoc,
          HTMLElement: MockElement,
          setTimeout: (fn: () => void) => {
            scheduledRevokes.push(fn);
            return scheduledRevokes.length;
          },
          fetch: async () => ({
            json: async () => ({
              data: [{ count_date: '2026-09-14', count: 3100 }],
            }),
          }),
        },
        async () => {
          const harness = createDrawerHarness();
          try {
            const drawerEl = makeDrawerDom(mockDoc);
            const props = makeProps();
            harness.mount(props, drawerEl);
            await flushMicrotasks();
            const tree = harness.mount(props, drawerEl);

            const csvBtn = findElements(
              tree,
              (el) =>
                el.type === 'button' &&
                String(el.props['aria-label'] ?? '').includes('Download CSV'),
            )[0];
            (csvBtn.props.onClick as () => void)();

            assert.equal(createdBlobs.length, 1);
            const csvText = await createdBlobs[0].text();
            assert.ok(csvText.includes('2026-09-14,3100'));
            assert.deepEqual(revokedUrls, [], 'object URL revoke must be deferred via setTimeout');
            assert.equal(scheduledRevokes.length, 1);
            scheduledRevokes[0]();
            assert.deepEqual(revokedUrls, ['blob:mock-csv-url']);

            const anchor = mockDoc.createdElements.find((el) => el.tagName === 'A');
            assert.ok(anchor);
            assert.equal(anchor.href, 'blob:mock-csv-url');
            assert.match(
              anchor.getAttribute('download') ?? '',
              /^brussels-bike-CB1142-\d{8}-\d{8}\.csv$/,
            );
            assert.equal(anchor.clickCount, 1);
            assert.ok(!mockDoc.body.children.includes(anchor));

            const exportEvents = mockWin.trackedEvents.filter((e) => e.name === 'data_export');
            assert.equal(exportEvents.length, 1);
            assert.equal(exportEvents[0].params.export_format, 'csv_station');
            assert.equal(exportEvents[0].params.station_id, 'cb1142');
          } finally {
            harness.unmount();
          }
        },
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('wires compare button, station select, maps CTA, backdrop click, and focus-trap Escape guard', async () => {
    const mockWin = new MockWindow();
    const mockDoc = new MockDocument();
    let closedCount = 0;
    const selectedIds: string[] = [];
    const comparedIds: string[] = [];

    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async () => ({ json: async () => ({ data: [] }) }),
      },
      async () => {
        // Case A: onCompareStation callback provided
        const harnessA = createDrawerHarness();
        const drawerA = makeDrawerDom(mockDoc);
        const treeA = harnessA.mount(
          makeProps({
            onClose: () => {
              closedCount += 1;
            },
            onSelectCounter: (id) => selectedIds.push(id),
            onCompareStation: (id) => comparedIds.push(id),
          }),
          drawerA,
        );

        assert.equal(getActiveFocusTrapDepth(), 1);

        // Escape closes drawer when duel modal is closed
        mockWin.dispatchKeyDown('Escape');
        assert.equal(closedCount, 1);

        // Backdrop click only closes when target === currentTarget
        const backdrop = findElements(
          treeA,
          (el) => String(el.props.className ?? '').includes('fixed inset-0'),
        )[0];
        const onBackdropClick = backdrop.props.onClick as (e: {
          target: unknown;
          currentTarget: unknown;
        }) => void;
        onBackdropClick({ target: 'inner', currentTarget: 'outer' });
        assert.equal(closedCount, 1);
        onBackdropClick({ target: 'outer', currentTarget: 'outer' });
        assert.equal(closedCount, 2);

        // Drawer click stops propagation
        const dialog = findElements(treeA, (el) => el.props.role === 'dialog')[0];
        let stopped = false;
        (dialog.props.onClick as (e: { stopPropagation: () => void }) => void)({
          stopPropagation: () => {
            stopped = true;
          },
        });
        assert.equal(stopped, true);

        // Select dropdown invokes onSelectCounter
        const select = findElements(treeA, (el) => el.type === 'select')[0];
        (select.props.onChange as (e: { target: { value: string } }) => void)({
          target: { value: 'CB1101' },
        });
        assert.deepEqual(selectedIds, ['CB1101']);

        // Compare button invokes onCompareStation + tracks station_duel
        const compareBtn = findElements(
          treeA,
          (el) =>
            el.type === 'button' &&
            extractText(el).includes(translate('en', 'counterCompareStation')),
        )[0];
        (compareBtn.props.onClick as () => void)();
        assert.deepEqual(comparedIds, ['CB1142']);

        // Google Maps link tracks cta_click
        const mapsLink = findElements(treeA, (el) => el.type === 'a')[0];
        (mapsLink.props.onClick as () => void)();
        assert.ok(
          mockWin.trackedEvents.some(
            (e) =>
              e.name === 'cta_click' &&
              e.params.cta_id === 'google_maps_station' &&
              e.params.station_id === 'cb1142',
          ),
        );

        harnessA.unmount();
        assert.equal(getActiveFocusTrapDepth(), 0);

        // Case B: inline StationDuelModal opens when onCompareStation is omitted and suppresses drawer Escape
        const harnessB = createDrawerHarness();
        const drawerB = makeDrawerDom(mockDoc);
        let closedB = 0;
        const propsB = makeProps({
          onCompareStation: undefined,
          onClose: () => {
            closedB += 1;
          },
        });
        let treeB = harnessB.mount(propsB, drawerB);
        const compareBtnB = findElements(
          treeB,
          (el) =>
            el.type === 'button' &&
            extractText(el).includes(translate('en', 'counterCompareStation')),
        )[0];
        (compareBtnB.props.onClick as () => void)();
        treeB = harnessB.mount(propsB, drawerB);

        const duelModal = findElements(treeB, (el) => el.type === StationDuelModal)[0];
        assert.equal(duelModal.props.isOpen, true);

        // Escape must NOT close the drawer while inline duel modal is open
        mockWin.dispatchKeyDown('Escape');
        assert.equal(closedB, 0);

        harnessB.unmount();
        assert.equal(getActiveFocusTrapDepth(), 0);
      },
    );
  });

  it('satisfies static security and accessibility invariants in CounterDetails.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'CounterDetails.tsx'),
      'utf8',
    );
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|eval\(|new Function/);
    assert.match(src, /useFocusTrap\(/);
    assert.match(src, /escapeCsvField/);
    assert.match(src, /AbortController/);
    assert.match(src, /rel="noopener noreferrer"/);
    assert.match(src, /className="sr-only"/);
  });
});
