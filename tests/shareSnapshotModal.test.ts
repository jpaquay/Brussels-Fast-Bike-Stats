import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  ShareSnapshotModal,
  type ShareSnapshotModalProps,
} from '../src/components/ShareSnapshotModal';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import type { BrusselsWeatherReport } from '../src/services/weatherEngine';
import type {
  CorridorId,
  CorridorIntelligenceReport,
  CorridorRollup,
  EcologicalImpact,
  StationMomentum,
} from '../src/types';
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

function makeEcoImpact(overrides: Partial<EcologicalImpact> = {}): EcologicalImpact {
  return {
    totalPassages: 12500,
    avgTripKm: 4.2,
    co2GramsPerKm: 171,
    estimatedKmCycled: 52500,
    co2AvoidedKg: 8977.5,
    co2AvoidedTonnes: 8.98,
    carCommutesAvoided: 6250,
    ...overrides,
  };
}

function makeTopStation(
  stationId: string,
  corridor: CorridorId,
): StationMomentum {
  return {
    stationId,
    shortLabel: stationId,
    corridor,
    district: 'Brussels',
    liveDayCount: 2400,
    liveHourCount: 260,
    baselineDayCount: 2000,
    baselineHourCount: 220,
    dayDeltaPct: 20,
    hourDeltaPct: 18.2,
    compositeDeltaPct: 19.1,
    status: 'elevated',
    observedAt: '2026-09-15T08:30:00Z',
  };
}

function makeCorridor(
  overrides: Partial<CorridorRollup> & { corridor: CorridorId },
): CorridorRollup {
  const { corridor, ...rest } = overrides;
  const topStation = makeTopStation('CB1142', corridor);
  return {
    corridor,
    name: corridor,
    description: `${corridor} corridor`,
    color: '#2563eb',
    stationCount: 3,
    activeStationCount: 3,
    totalDayCount: 8400,
    totalHourCount: 920,
    baselineDayCount: 7200,
    deltaPct: 16.7,
    status: 'elevated',
    avgSpeedKmh: 18.5,
    ecoImpact: makeEcoImpact({ totalPassages: 8400 }),
    topStation,
    stations: [topStation],
    ...rest,
  };
}

function makeCorridorReport(
  overrides: Partial<CorridorIntelligenceReport> = {},
): CorridorIntelligenceReport {
  const corridors = overrides.corridors ?? [
    makeCorridor({ corridor: 'canal-axis', totalDayCount: 9850, color: '#0891b2' }),
    makeCorridor({ corridor: 'eu-quarter', totalDayCount: 8400, color: '#2563eb' }),
  ];
  return {
    generatedAt: '2026-09-15T08:30:00.000Z',
    seasonalFactor: 1.16,
    networkTotals: {
      dayCount: 18250,
      hourCount: 1980,
      baselineDayCount: 15600,
      deltaPct: 17,
      status: 'elevated',
      activeStations: 18,
      totalStations: 18,
    },
    ecoImpact: makeEcoImpact(),
    corridors,
    stations: [],
    topMovers: [],
    ...overrides,
  };
}

function makeWeatherReport(
  overrides: Partial<BrusselsWeatherReport> = {},
): BrusselsWeatherReport {
  return {
    city: 'Brussels',
    temperature: 19,
    apparentTemperature: 18.5,
    humidity: 55,
    windSpeed: 12,
    windGusts: 20,
    rain: 0,
    precipitation: 0,
    cloudCover: 20,
    weatherCode: 1,
    isDay: true,
    condition: 'Sunny & Clear',
    impactPct: '+14%',
    rideabilityScore: 91,
    rideabilityTier: 'Optimal',
    bestRideWindow: null,
    gearTips: [],
    hourly: [],
    updatedAt: '2026-09-15T08:30:00.000Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

function makeProps(
  overrides: Partial<ShareSnapshotModalProps> = {},
): ShareSnapshotModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    ytdTotal: 3200450,
    todayTotal: 18250,
    hourTotal: 1980,
    weather: makeWeatherReport(),
    corridorReport: makeCorridorReport(),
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
  overrides: Partial<ShareSnapshotModalProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
  extraGlobals: Record<string, unknown> = {},
): string {
  const props = makeProps(overrides);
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
      ...extraGlobals,
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(ShareSnapshotModal, props),
        ),
      ),
  );
}

// ---------------------------------------------------------------------------
// Minimal DOM & React 19 hook harness for interactive/focus-trap testing
// ---------------------------------------------------------------------------

class MockElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: MockElement[] = [];
  parentElement: MockElement | null = null;
  style = { display: '', visibility: '' };
  isConnected = true;
  href = '';
  download = '';
  clickCount = 0;
  focusCount = 0;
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

  removeAttribute(name: string): void {
    this.attrs.delete(name.toLowerCase());
  }

  appendChild<T extends MockElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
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

  querySelectorAll(): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        const isButton = child.tagName === 'BUTTON' && !child.hasAttribute('disabled');
        const isAnchor = child.tagName === 'A' && child.hasAttribute('href');
        const isTabbable =
          child.hasAttribute('tabindex') && child.getAttribute('tabindex') !== '-1';
        if (isButton || isAnchor || isTabbable) {
          out.push(child);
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
  canvasFactory: (() => unknown) | null = null;

  constructor() {
    this.body = new MockElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tag: string): MockElement | Record<string, unknown> {
    if (tag.toLowerCase() === 'canvas' && this.canvasFactory) {
      return this.canvasFactory() as Record<string, unknown>;
    }
    if (tag.toLowerCase() === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => null,
        toDataURL: () => {
          throw new Error('canvas unavailable');
        },
      };
    }
    const el = new MockElement(tag, this);
    this.createdElements.push(el);
    return el;
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  location = { href: 'https://fb.netdev.be/?tab=dashboard', search: '?tab=dashboard' };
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
    for (const [, cb] of pending) {
      cb(0);
    }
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
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const mount = (props: ShareSnapshotModalProps, dialogEl?: MockElement | null): React.ReactNode => {
    cursor = 0;
    const pendingEffects: Array<{ idx: number; rec: EffectRecord }> = [];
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
      useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = effects[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          const rec: EffectRecord = { deps, callback, cleanup: prev?.cleanup };
          effects[idx] = rec;
          pendingEffects.push({ idx, rec });
        }
      },
    };

    let tree: React.ReactNode;
    try {
      tree = ShareSnapshotModal(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    // Attach dialog ref before effects run so useFocusTrap sees containerRef.current.
    if (dialogEl !== undefined) {
      for (const r of refs) {
        if (r && (r.current === null || r.current instanceof MockElement)) {
          r.current = dialogEl;
          break;
        }
      }
    }

    for (const { rec } of pendingEffects) {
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
    flushAll() {
      const entries = Array.from(scheduled.entries());
      scheduled.clear();
      for (const [, entry] of entries) entry.fn();
    },
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('ShareSnapshotModal unit & accessibility tests', () => {
  describe('open/close state, ARIA dialog semantics & theming', () => {
    it('renders nothing when isOpen is false', () => {
      const html = renderModal({ isOpen: false });
      assert.equal(html, '');
    });

    it('renders accessible dialog semantics, labelled heading, SVG img role, and dark theme', () => {
      const html = renderModal({ isOpen: true, isDark: true });

      assert.match(html, /role="dialog"/);
      assert.match(html, /aria-modal="true"/);
      assert.match(html, /aria-labelledby="share-snapshot-title"/);
      assert.match(
        html,
        /<h3[^>]*id="share-snapshot-title"[^>]*>.*Brussels Bike Pulse Snapshot<\/h3>/,
      );
      assert.match(html, /tabindex="-1"/i);
      assert.match(html, /bg-\[#0f172a\]/);
      assert.match(
        html,
        /<svg[^>]*role="img"[^>]*aria-label="Brussels Bike Pulse Snapshot"/,
      );
      assert.match(
        html,
        /<button[^>]*type="button"[^>]*aria-label="Close"/,
      );
      assert.match(html, /href="\/api\/export\.csv"/);
      assert.match(html, /download="brussels-live-counters-\d{4}-\d{2}-\d{2}\.csv"/);
      assert.doesNotMatch(html, />Share<\/button>/);
    });

    it('renders light theme styling and localized FR/NL copy', () => {
      const lightHtml = renderModal({ isOpen: true, isDark: false }, 'en');
      assert.match(lightHtml, /bg-white border-slate-200 text-slate-900/);

      const frHtml = renderModal({ isOpen: true }, 'fr');
      assert.match(frHtml, /Carte Pulse Vélo Bruxelles/);
      assert.match(frHtml, /aria-label="Fermer"/);
      assert.match(frHtml, /Télécharger PNG/);
      assert.match(frHtml, /Télécharger CSV \(RFC-4180\)/);
      assert.match(frHtml, /CORRIDOR EN TÊTE/);

      const nlHtml = renderModal({ isOpen: true }, 'nl');
      assert.match(nlHtml, /Brussel Fiets Pulse Kaart/);
      assert.match(nlHtml, /aria-label="Sluiten"/);
      assert.match(nlHtml, /Download PNG-kaart/);
      assert.match(nlHtml, /DRUKSTE CORRIDOR/);
    });

    it('shows the native share button only when navigator.share is a function', () => {
      const withoutShare = renderModal({ isOpen: true }, 'en', {
        navigator: { clipboard: { writeText: async () => {} } },
      });
      assert.doesNotMatch(withoutShare, /> Share<\/button>/);
      assert.doesNotMatch(withoutShare, /bg-blue-600/);

      const withShare = renderModal({ isOpen: true }, 'en', {
        navigator: { share: async () => {} },
      });
      assert.match(withShare, /bg-blue-600/);
      assert.match(withShare, /Share<\/button>/);
    });
  });

  describe('empty, null, NaN, and boundary KPI/weather/corridor data', () => {
    it('renders em-dash for null weather and clamps out-of-range rideability scores', () => {
      const nullWeatherHtml = renderModal({ weather: null });
      assert.match(nullWeatherHtml, />—<\/text>/);

      const highScoreHtml = renderModal({
        weather: makeWeatherReport({ rideabilityScore: 145, temperature: 22 }),
      });
      assert.match(highScoreHtml, /100\/100 · 22°C/);

      const lowScoreHtml = renderModal({
        weather: makeWeatherReport({ rideabilityScore: -18, temperature: 2 }),
      });
      assert.match(lowScoreHtml, /0\/100 · 2°C/);

      const nanScoreHtml = renderModal({
        weather: makeWeatherReport({ rideabilityScore: Number.NaN, temperature: 12 }),
      });
      assert.match(nanScoreHtml, />—<\/text>/);

      const nanTempHtml = renderModal({
        weather: makeWeatherReport({ rideabilityScore: 80, temperature: Number.NaN }),
      });
      assert.match(nanTempHtml, /80\/100 · —/);
    });

    it('switches CO2 unit between rounded kg (<1000) and tonnes (>=1000)', () => {
      const kgHtml = renderModal({
        corridorReport: makeCorridorReport({
          ecoImpact: makeEcoImpact({ co2AvoidedKg: 718.6, co2AvoidedTonnes: 0.72 }),
        }),
      });
      assert.match(kgHtml, /719 kg/);

      const tonneHtml = renderModal({
        corridorReport: makeCorridorReport({
          ecoImpact: makeEcoImpact({ co2AvoidedKg: 2450, co2AvoidedTonnes: 2.456 }),
        }),
      });
      assert.match(tonneHtml, /2\.46 t/);
    });

    it('falls back safely when corridors array is empty and KPIs are NaN/Infinity', () => {
      const html = renderModal({
        ytdTotal: Number.NaN,
        todayTotal: Number.POSITIVE_INFINITY,
        hourTotal: Number.NaN,
        corridorReport: makeCorridorReport({
          corridors: [],
          ecoImpact: makeEcoImpact({
            co2AvoidedKg: Number.NaN,
            co2AvoidedTonnes: Number.NaN,
            estimatedKmCycled: Number.POSITIVE_INFINITY,
            carCommutesAvoided: Number.NaN,
          }),
        }),
      });

      assert.doesNotMatch(html, /NaN/);
      assert.doesNotMatch(html, /Infinity/);
      assert.match(html, /LEADING CORRIDOR: European Quarter/);
      assert.match(html, /0 kg/);
      assert.match(html, /0 km/);
      assert.match(html, /\+0<\/text>/);
    });
  });

  describe('Escape key, focus trap, backdrop & close button interactions', () => {
    it('wires useFocusTrap for Escape dismissal, IME/defaultPrevented guards, Tab wrap, and focus restore', () => {
      const mockDoc = new MockDocument();
      const mockWin = new MockWindow();
      const trigger = new MockElement('button', mockDoc);
      mockDoc.body.appendChild(trigger);
      trigger.focus();

      const dialog = new MockElement('div', mockDoc, { tabindex: '-1' });
      const closeBtn = new MockElement('button', mockDoc, { 'aria-label': 'Close' });
      const downloadBtn = new MockElement('button', mockDoc);
      const exportLink = new MockElement('a', mockDoc, { href: '/api/export.csv' });
      dialog.appendChild(closeBtn);
      dialog.appendChild(downloadBtn);
      dialog.appendChild(exportLink);
      mockDoc.body.appendChild(dialog);

      let closeCalls = 0;
      const harness = createModalHarness('en');

      withGlobals(
        { window: mockWin, document: mockDoc, HTMLElement: MockElement },
        () => {
          assert.equal(getActiveFocusTrapDepth(), 0);
          harness.mount(
            makeProps({ isOpen: true, onClose: () => { closeCalls += 1; } }),
            dialog,
          );
          assert.equal(getActiveFocusTrapDepth(), 1);
          assert.equal(mockWin.keydownListenerCount, 1);

          // Initial focus moves to first focusable inside dialog.
          mockWin.flushRaf();
          assert.equal(mockDoc.activeElement, closeBtn);

          // Tab wraps forward from last element to first.
          exportLink.focus();
          const tabFwd = mockWin.dispatchKeyDown('Tab');
          assert.equal(tabFwd.defaultPrevented, true);
          assert.equal(mockDoc.activeElement, closeBtn);

          // Shift+Tab wraps backward from first element to last.
          const tabBack = mockWin.dispatchKeyDown('Tab', { shiftKey: true });
          assert.equal(tabBack.defaultPrevented, true);
          assert.equal(mockDoc.activeElement, exportLink);

          // Composing or already-prevented Escape events are ignored.
          mockWin.dispatchKeyDown('Escape', { isComposing: true });
          mockWin.dispatchKeyDown('Escape', { defaultPrevented: true });
          assert.equal(closeCalls, 0);

          // Normal Escape closes modal and stops propagation.
          const esc = mockWin.dispatchKeyDown('Escape');
          assert.equal(esc.defaultPrevented, true);
          assert.equal(esc.propagationStopped, true);
          assert.equal(closeCalls, 1);

          // Closing removes listener and restores focus to trigger.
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

    it('closes on backdrop click and header/footer close buttons, while inner card stops propagation', () => {
      let closeCalls = 0;
      const harness = createModalHarness('en');

      withGlobals(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          navigator: {},
        },
        () => {
          try {
            const tree = harness.mount(
              makeProps({ isOpen: true, onClose: () => { closeCalls += 1; } }),
            );

            const dialog = findElements(tree, (el) => el.props.role === 'dialog')[0];
            assert.ok(dialog);
            (dialog.props.onClick as () => void)();
            assert.equal(closeCalls, 1);

            const innerCard = dialog.props.children as React.ReactElement<Record<string, unknown>>;
            let stopped = false;
            (innerCard.props.onClick as (e: { stopPropagation: () => void }) => void)({
              stopPropagation: () => {
                stopped = true;
              },
            });
            assert.equal(stopped, true);
            assert.equal(closeCalls, 1);

            const closeButtons = findElements(
              tree,
              (el) =>
                el.type === 'button' &&
                (el.props['aria-label'] === 'Close' || extractText(el).trim() === 'Close'),
            );
            assert.equal(closeButtons.length, 2);
            for (const btn of closeButtons) {
              (btn.props.onClick as () => void)();
            }
            assert.equal(closeCalls, 3);
          } finally {
            harness.unmount();
          }
        },
      );
    });
  });

  describe('share & open-data export fallback handling', () => {
    it('copies summary text (including selectedStationId), toggles copied state, and cleans up timer on close', async () => {
      const timers = createFakeTimers();
      let copiedText = '';
      const harness = createModalHarness('en');

      await withGlobalsAsync(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          setTimeout: timers.setTimeout,
          clearTimeout: timers.clearTimeout,
          navigator: {
            clipboard: {
              writeText: async (text: string) => {
                copiedText = text;
              },
            },
          },
        },
        async () => {
          try {
            const props = makeProps({ isOpen: true, selectedStationId: 'CB1142' });
            let tree = harness.mount(props);
            const copyBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
            )[0];
            assert.ok(copyBtn);

            await (copyBtn.props.onClick as () => Promise<void>)();
            assert.match(copiedText, /Station: CB1142/);
            assert.match(copiedText, /https:\/\/fb\.netdev\.be\/\?tab=dashboard/);
            assert.equal(timers.scheduled.size, 1);

            tree = harness.mount(props);
            assert.ok(
              findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Copied!'),
              ).length === 1,
            );

            // Closing while timer is active cancels it and resets copied state.
            harness.mount(makeProps({ isOpen: false }));
            assert.equal(timers.cleared.length, 1);
            assert.equal(timers.scheduled.size, 0);

            tree = harness.mount(props);
            assert.ok(
              findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
              ).length === 1,
            );
          } finally {
            harness.unmount();
          }
        },
      );
    });

    it('handles missing navigator, missing clipboard, and rejecting clipboard.writeText safely', async () => {
      const harness = createModalHarness('en');

      // Case 1: navigator is completely undefined.
      await withGlobalsAsync(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          navigator: undefined,
        },
        async () => {
          const tree = harness.mount(makeProps({ isOpen: true }));
          const copyBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
          )[0];
          await assert.doesNotReject(() => (copyBtn.props.onClick as () => Promise<void>)());
        },
      );

      // Case 2: navigator.clipboard.writeText rejects.
      await withGlobalsAsync(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          navigator: {
            clipboard: {
              writeText: async () => {
                throw new Error('Permission denied');
              },
            },
          },
        },
        async () => {
          try {
            let tree = harness.mount(makeProps({ isOpen: true }));
            const copyBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
            )[0];
            await assert.doesNotReject(() => (copyBtn.props.onClick as () => Promise<void>)());

            tree = harness.mount(makeProps({ isOpen: true }));
            assert.ok(
              findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
              ).length === 1,
            );
          } finally {
            harness.unmount();
          }
        },
      );
    });

    it('invokes navigator.share when supported and swallows user cancellation', async () => {
      let sharedPayload: Record<string, unknown> | null = null;
      const harness = createModalHarness('en');

      await withGlobalsAsync(
        {
          window: new MockWindow(),
          document: new MockDocument(),
          HTMLElement: MockElement,
          navigator: {
            share: async (data: Record<string, unknown>) => {
              sharedPayload = data;
              throw new Error('AbortError: Share canceled');
            },
          },
        },
        async () => {
          try {
            const tree = harness.mount(makeProps({ isOpen: true }));
            const shareBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).trim() === 'Share',
            )[0];
            assert.ok(shareBtn);
            await assert.doesNotReject(() => (shareBtn.props.onClick as () => Promise<void>)());
            assert.ok(sharedPayload);
            assert.equal(
              (sharedPayload as Record<string, unknown>).title,
              translate('en', 'appTitle'),
            );
            assert.match(String((sharedPayload as Record<string, unknown>).text), /LEADING CORRIDOR/);
            assert.equal(
              (sharedPayload as Record<string, unknown>).url,
              'https://fb.netdev.be/?tab=dashboard',
            );
          } finally {
            harness.unmount();
          }
        },
      );
    });

    it('triggers CSV and JSON blob downloads with deferred revokeObjectURL and handles PNG fallback', () => {
      const mockDoc = new MockDocument();
      const timers = createFakeTimers();
      const createdUrls: string[] = [];
      const revokedUrls: string[] = [];
      const origCreateObjectURL = URL.createObjectURL;
      const origRevokeObjectURL = URL.revokeObjectURL;

      URL.createObjectURL = () => {
        const u = `blob:mock/${createdUrls.length + 1}`;
        createdUrls.push(u);
        return u;
      };
      URL.revokeObjectURL = (url: string) => {
        revokedUrls.push(url);
      };

      const harness = createModalHarness('en');
      try {
        withGlobals(
          {
            window: new MockWindow(),
            document: mockDoc,
            HTMLElement: MockElement,
            setTimeout: timers.setTimeout,
            clearTimeout: timers.clearTimeout,
            navigator: {},
          },
          () => {
            try {
              const tree = harness.mount(makeProps({ isOpen: true }));

              const csvBtn = findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Download CSV'),
              )[0];
              const jsonBtn = findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Download JSON'),
              )[0];
              const pngBtn = findElements(
                tree,
                (el) => el.type === 'button' && extractText(el).includes('Download PNG'),
              )[0];

              (csvBtn.props.onClick as () => void)();
              (jsonBtn.props.onClick as () => void)();

              const downloads = mockDoc.createdElements.filter((el) => el.tagName === 'A');
              assert.equal(downloads.length, 2);
              assert.match(downloads[0].download, /^brussels-bike-corridors-\d{4}-\d{2}-\d{2}\.csv$/);
              assert.equal(downloads[0].clickCount, 1);
              assert.match(downloads[1].download, /^brussels-bike-corridors-\d{4}-\d{2}-\d{2}\.json$/);
              assert.equal(downloads[1].clickCount, 1);
              assert.equal(mockDoc.body.children.length, 0);

              // URL revocation is deferred (not synchronous).
              assert.equal(revokedUrls.length, 0);
              timers.flushAll();
              assert.deepEqual(revokedUrls, createdUrls);

              // PNG export swallows canvas errors safely when unavailable.
              assert.doesNotThrow(() => (pngBtn.props.onClick as () => void)());

              // PNG export succeeds with a minimal canvas 2D mock.
              mockDoc.canvasFactory = () => ({
                width: 0,
                height: 0,
                getContext: () => ({
                  createLinearGradient: () => ({ addColorStop: () => {} }),
                  fillStyle: '',
                  strokeStyle: '',
                  lineWidth: 0,
                  font: '',
                  fillRect: () => {},
                  strokeRect: () => {},
                  beginPath: () => {},
                  arc: () => {},
                  fill: () => {},
                  fillText: () => {},
                }),
                toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
              });
              (pngBtn.props.onClick as () => void)();
              const pngAnchor = mockDoc.createdElements.find((el) =>
                el.download.endsWith('.png'),
              );
              assert.ok(pngAnchor);
              assert.match(pngAnchor.download, /^brussels-bike-pulse-\d{4}-\d{2}-\d{2}\.png$/);
              assert.equal(pngAnchor.href, 'data:image/png;base64,iVBORw0KGgo=');
              assert.equal(pngAnchor.clickCount, 1);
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
  });
});
