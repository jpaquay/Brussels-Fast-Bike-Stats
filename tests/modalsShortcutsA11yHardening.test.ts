import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  useAppKeyboardShortcuts,
  type AppShortcutAction,
} from '../src/hooks/useKeyboardShortcuts';
import {
  useFocusTrap,
  getActiveFocusTrapDepth,
} from '../src/hooks/useFocusTrap';
import {
  StationDuelModal,
  computeDuelSummary,
  pickDefaultRivalStation,
  resolveLiveReading,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import {
  ShareSnapshotModal,
  type ShareSnapshotModalProps,
} from '../src/components/ShareSnapshotModal';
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
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';
import type {
  CorridorIntelligenceReport,
  EcologicalImpact,
  LiveCounterMap,
  StationMetadata,
} from '../src/types';

// ---------------------------------------------------------------------------
// Minimal React / DOM helpers (zero external dependencies, node:test runner)
// ---------------------------------------------------------------------------

function makeI18nValue(lang: SupportedLang = DEFAULT_LANG): I18nContextValue {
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

class MockElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: MockElement[] = [];
  parentElement: MockElement | null = null;
  style: Record<string, string> = { display: '', visibility: '' };
  isConnected = true;
  value = '';
  href = '';
  download = '';
  selected = false;
  clickCount = 0;
  private doc: MockDocument;

  constructor(tagName: string, doc: MockDocument, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    this.doc = doc;
    for (const [k, v] of Object.entries(attrs)) {
      this.attrs.set(k.toLowerCase(), v);
    }
  }

  get parentNode(): MockElement | null {
    return this.parentElement;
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
    if (this.doc.throwOnAppendChild) {
      throw new Error('DOM appendChild blocked');
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild<T extends MockElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    child.parentElement = null;
    child.isConnected = false;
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

  select(): void {
    this.selected = true;
  }

  click(): void {
    this.clickCount += 1;
  }

  querySelectorAll(): MockElement[] {
    const out: MockElement[] = [];
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        const isFocusable =
          (['BUTTON', 'SELECT', 'INPUT'].includes(child.tagName) && !child.hasAttribute('disabled')) ||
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
  createdElements: MockElement[] = [];
  execCommands: string[] = [];
  execCopyResult = false;
  throwOnExecCommand = false;
  throwOnAppendChild = false;

  constructor() {
    this.body = new MockElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tag: string): MockElement {
    const el = new MockElement(tag, this);
    this.createdElements.push(el);
    return el;
  }

  execCommand(cmd: string): boolean {
    this.execCommands.push(cmd);
    if (this.throwOnExecCommand) {
      throw new Error('execCommand failed');
    }
    return this.execCopyResult;
  }
}

type KeyListener = (event: KeyboardEvent) => void;

class MockWindow {
  location = { href: 'https://fb.netdev.be/hotspots?lang=en', search: '?lang=en' };
  history = {
    replaceState: (_state: unknown, _title: string, url: string) => {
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
    opts: {
      shiftKey?: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
      altKey?: boolean;
      isComposing?: boolean;
      keyCode?: number;
      defaultPrevented?: boolean;
      target?: EventTarget | null;
      composedPath?: () => EventTarget[];
    } = {},
  ) {
    const event = {
      key,
      keyCode: opts.keyCode,
      shiftKey: opts.shiftKey ?? false,
      ctrlKey: opts.ctrlKey ?? false,
      metaKey: opts.metaKey ?? false,
      altKey: opts.altKey ?? false,
      isComposing: opts.isComposing ?? false,
      defaultPrevented: opts.defaultPrevented ?? false,
      target: opts.target ?? null,
      composedPath: opts.composedPath,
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

function createComponentHarness<P, R>(fn: (props: P) => R, lang: SupportedLang = DEFAULT_LANG) {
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

  const mount = (props: P): R => {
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

    let result: R;
    try {
      result = fn(props);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const rec of pendingEffects) {
      if (rec.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
      const cleanup = rec.callback();
      if (typeof cleanup === 'function') {
        rec.cleanup = cleanup;
      }
    }

    return result;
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
      const entries = Array.from(scheduled.values());
      scheduled.clear();
      for (const entry of entries) entry.fn();
    },
  };
}

function makeEcoImpact(overrides: Partial<EcologicalImpact> = {}): EcologicalImpact {
  return {
    totalPassages: 1000,
    avgTripKm: 4.2,
    co2GramsPerKm: 171,
    estimatedKmCycled: 4200,
    co2AvoidedKg: 718.2,
    co2AvoidedTonnes: 0.72,
    carCommutesAvoided: 450,
    ...overrides,
  };
}

function makeCorridorReport(
  overrides: Partial<CorridorIntelligenceReport> = {},
): CorridorIntelligenceReport {
  return {
    ...computeCorridorIntelligence({}),
    generatedAt: '2026-09-15T08:30:00Z',
    ecoImpact: makeEcoImpact(),
    corridors: [],
    stations: [],
    topMovers: [],
    ...overrides,
  };
}

function createShareHarness(lang: SupportedLang = DEFAULT_LANG) {
  return createComponentHarness(
    (props: ShareSnapshotModalProps) => ShareSnapshotModal(props) as React.ReactNode,
    lang,
  );
}

function makeShareProps(overrides: Partial<ShareSnapshotModalProps> = {}): ShareSnapshotModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    ytdTotal: 1200000,
    todayTotal: 34500,
    hourTotal: 3100,
    weather: null,
    corridorReport: makeCorridorReport(),
    ...overrides,
  };
}

function makeLiveData(overrides: LiveCounterMap = {}): LiveCounterMap {
  return {
    CB1142: { day_cnt: 5000, hour_cnt: 500, year_cnt: 900000 },
    CB1101: { day_cnt: 4000, hour_cnt: 400, year_cnt: 720000 },
    ...overrides,
  };
}

function makeDuelProps(overrides: Partial<StationDuelModalProps> = {}): StationDuelModalProps {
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

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('useKeyboardShortcuts hardening', () => {
  it('guards spinbutton roles, Text node parentElement traversal, cyclic parents, and throwing closest()', () => {
    assert.equal(
      isEditableTarget({
        tagName: 'DIV',
        getAttribute: (k: string) => (k === 'role' ? 'spinbutton' : null),
      } as unknown as EventTarget),
      true,
    );

    // Non-Element Text node without closest() inside an INPUT/contenteditable parent
    const editableParent = {
      tagName: 'DIV',
      isContentEditable: true,
      parentElement: null,
    };
    const textNode = { parentElement: editableParent };
    assert.equal(isEditableTarget(textNode as unknown as EventTarget), true);

    // Cyclic parentElement references must terminate cleanly
    const nodeA: { parentElement?: unknown } = {};
    const nodeB: { parentElement?: unknown } = { parentElement: nodeA };
    nodeA.parentElement = nodeB;
    assert.equal(isEditableTarget(nodeA as unknown as EventTarget), false);

    // Throwing closest() is swallowed safely
    assert.equal(
      isEditableTarget({
        tagName: 'SPAN',
        closest: () => {
          throw new Error('bad selector');
        },
      } as unknown as EventTarget),
      false,
    );
  });

  it('guards null events, legacy IME keyCode 229, and Shadow DOM composedPath() targets', () => {
    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent(undefined), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', keyCode: 229 }), true);

    // Shadow DOM host looks like a DIV, but composedPath()[0] is an INPUT
    const shadowInput = { tagName: 'INPUT' };
    const shadowHost = { tagName: 'DIV' };
    assert.equal(
      shouldIgnoreShortcutEvent({
        key: 'g',
        target: shadowHost as unknown as EventTarget,
        composedPath: () => [shadowInput as unknown as EventTarget, shadowHost as unknown as EventTarget],
      }),
      true,
    );

    // Throwing composedPath() does not crash shortcut evaluation
    assert.equal(
      shouldIgnoreShortcutEvent({
        key: 's',
        target: shadowHost as unknown as EventTarget,
        composedPath: () => {
          throw new Error('restricted');
        },
      }),
      false,
    );
  });

  it('suppresses global app shortcuts whenever an active focus trap is open', () => {
    const mockDoc = new MockDocument();
    const mockWin = new MockWindow();
    const dialog = new MockElement('div', mockDoc, { tabindex: '-1' });
    dialog.appendChild(new MockElement('button', mockDoc));
    mockDoc.body.appendChild(dialog);

    const actions: AppShortcutAction[] = [];
    const kbdHarness = createComponentHarness((enabled: boolean) => {
      useAppKeyboardShortcuts({
        enabled,
        onAction: (action) => actions.push(action),
      });
    });
    const trapHarness = createComponentHarness((isOpen: boolean) => {
      useFocusTrap({
        isOpen,
        containerRef: { current: dialog as unknown as HTMLElement },
      });
    });

    withGlobals(
      { window: mockWin, document: mockDoc, HTMLElement: MockElement },
      () => {
        try {
          kbdHarness.mount(true);
          assert.equal(getActiveFocusTrapDepth(), 0);

          const beforeTrap = mockWin.dispatchKeyDown('t');
          assert.equal(beforeTrap.defaultPrevented, true);
          assert.equal(actions.length, 1);
          assert.deepEqual(actions[0], { type: 'toggle-theme', key: 't' });

          // Open a modal focus trap while shortcut hook stays enabled
          trapHarness.mount(true);
          assert.equal(getActiveFocusTrapDepth(), 1);

          const whileTrapped = mockWin.dispatchKeyDown('s');
          assert.equal(whileTrapped.defaultPrevented, false);
          assert.equal(actions.length, 1);

          // Escape is never hijacked by global shortcuts
          const esc = mockWin.dispatchKeyDown('Escape');
          assert.equal(esc.defaultPrevented, false);
          assert.equal(actions.length, 1);

          // Closing focus trap restores global shortcuts
          trapHarness.mount(false);
          assert.equal(getActiveFocusTrapDepth(), 0);

          const afterTrap = mockWin.dispatchKeyDown('2');
          assert.equal(afterTrap.defaultPrevented, true);
          assert.deepEqual(actions[1], { type: 'tab', tab: 'hotspots', key: '2' });
        } finally {
          trapHarness.unmount();
          kbdHarness.unmount();
        }
      },
    );
  });
});

describe('StationDuelModal hardening', () => {
  it('handles null, undefined, lowercase, whitespace, and non-finite station data safely', () => {
    assert.equal(pickDefaultRivalStation(' cb1101 '), 'CB1142');
    assert.equal(pickDefaultRivalStation(' cb1142 '), 'CB1101');
    assert.equal(pickDefaultRivalStation(null as unknown as string), 'CB1101');

    const corruptStation = {
      ...STATIONS[0],
      avgSpeedKmh: Number.NaN,
      peakHourBikes: Number.NEGATIVE_INFINITY,
      peakDayBikes: -200,
    } as StationMetadata;

    const resolved = resolveLiveReading(corruptStation, {
      cnt_time: 12345 as unknown as string,
    });
    assert.equal(resolved.day_cnt, 0);
    assert.equal(resolved.hour_cnt, 0);
    assert.equal(resolved.year_cnt, 0);
    assert.equal(resolved.cnt_time, undefined);

    const nullResolved = resolveLiveReading(null, null);
    assert.deepEqual(nullResolved, {
      day_cnt: 0,
      hour_cnt: 0,
      year_cnt: 0,
      cnt_time: undefined,
    });

    const summary = computeDuelSummary(
      corruptStation,
      undefined as unknown as StationMetadata,
      null,
      null,
      new Date('2026-09-15T08:30:00Z'),
    );
    assert.equal(Number.isFinite(summary.speed.valueA), true);
    assert.equal(Number.isFinite(summary.peakHour.valueA), true);
    assert.equal(Number.isFinite(summary.peakDay.valueA), true);
    assert.equal(Number.isFinite(summary.day.valueB), true);
  });

  it('normalizes lowercase/whitespace initial station IDs and rejects invalid select values', () => {
    const html = withGlobals(
      {
        window: {
          location: { search: '?lang=en', href: 'https://fb.netdev.be/hotspots?lang=en' },
          localStorage: { getItem: () => null, setItem: () => {} },
          history: { replaceState: () => {} },
        },
      },
      () =>
        renderToStaticMarkup(
          React.createElement(
            I18nProvider,
            null,
            React.createElement(
              StationDuelModal,
              makeDuelProps({
                initialStationA: '  cb1143 ',
                initialStationB: 'cb1599',
              }),
            ),
          ),
        ),
    );
    assert.match(html, /CB1143 vs CB1599/);

    const harness = createComponentHarness(StationDuelModal);
    withGlobals(
      {
        window: new MockWindow(),
        document: new MockDocument(),
        HTMLElement: MockElement,
        fetch: async () => ({ ok: false, json: async () => null }),
      },
      () => {
        try {
          const props = makeDuelProps({ initialStationA: 'cb1143', initialStationB: 'cb1599' });
          let tree = harness.mount(props);
          const selectA = findElements(tree, (el) => el.type === 'select')[0];
          assert.equal(selectA.props.value, 'CB1143');

          // Invalid ID is ignored instead of corrupting state
          (selectA.props.onChange as (e: { target: { value: string } }) => void)({
            target: { value: 'NOPE_INVALID' },
          });
          tree = harness.mount(props);
          assert.equal(findElements(tree, (el) => el.type === 'select')[0].props.value, 'CB1143');
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('recovers from clipboard rejection with execCommand fallback, shows fallback URL when both fail, and ignores stale resolves', async () => {
    const timers = createFakeTimers();
    const mockDoc = new MockDocument();
    mockDoc.execCopyResult = true;
    const harness = createComponentHarness(StationDuelModal);

    // 1) Clipboard API rejects -> execCommand('copy') fallback succeeds
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        fetch: async () => ({ ok: false, json: async () => null }),
        navigator: {
          clipboard: {
            writeText: async () => {
              throw new Error('Blocked');
            },
          },
        },
      },
      async () => {
        const props = makeDuelProps();
        let tree = harness.mount(props);
        const shareBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
        )[0];
        await (shareBtn.props.onClick as () => Promise<void>)();

        assert.deepEqual(mockDoc.execCommands, ['copy']);
        assert.equal(mockDoc.body.children.length, 0, 'temp textarea must be removed');
        tree = harness.mount(props);
        assert.ok(
          findElements(tree, (el) => el.type === 'button' && extractText(el).includes('Copied ?compare link!'))
            .length === 1,
        );
        timers.flushAll();
      },
    );

    // 2) Both Clipboard API and execCommand fail -> fallback URL shown & announced
    mockDoc.execCopyResult = false;
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        fetch: async () => ({ ok: false, json: async () => null }),
        navigator: undefined,
      },
      async () => {
        const props = makeDuelProps();
        let tree = harness.mount(props);
        const shareBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
        )[0];
        await (shareBtn.props.onClick as () => Promise<void>)();
        tree = harness.mount(props);

        const fallbackEl = findElements(
          tree,
          (el) => el.props['data-testid'] === 'duel-copy-fallback',
        )[0];
        assert.ok(fallbackEl);
        assert.match(extractText(fallbackEl), /compare=CB1142(%2C|,)CB1101/);

        // Closing clears fallback UI and timer
        harness.mount(makeDuelProps({ isOpen: false }));
        assert.equal(timers.scheduled.size, 0);
      },
    );

    // 3) Stale clipboard resolve after modal closes must not schedule timer
    const deferred = createDeferred<void>();
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        fetch: async () => ({ ok: false, json: async () => null }),
        navigator: { clipboard: { writeText: () => deferred.promise } },
      },
      async () => {
        try {
          const tree = harness.mount(makeDuelProps({ isOpen: true }));
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          const pending = (shareBtn.props.onClick as () => Promise<void>)();

          harness.mount(makeDuelProps({ isOpen: false }));
          deferred.resolve();
          await pending;
          assert.equal(timers.scheduled.size, 0, 'closed modal must not schedule copy reset timer');
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('preserves valid history for station A when station B returns HTTP error, and falls back to 30-day series on malformed JSON', async () => {
    const harness = createComponentHarness(StationDuelModal);
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: new MockDocument(),
        HTMLElement: MockElement,
        fetch: async (url: string) => {
          if (url.includes('featureID=CB1142')) {
            return {
              ok: true,
              json: async () => ({
                data: [
                  { count_date: '2026-09-10', count: 4321 },
                  { count_date: '2026-09-11', count: 4100 },
                ],
              }),
            };
          }
          return {
            ok: false,
            status: 500,
            json: async () => null,
          };
        },
      },
      async () => {
        try {
          const props = makeDuelProps({ isOpen: true });
          harness.mount(props);
          await new Promise((r) => setTimeout(r, 320));
          for (let i = 0; i < 6; i++) await Promise.resolve();

          const tree = harness.mount(props);
          const table = findElements(tree, (el) => el.type === 'table')[0];
          assert.ok(table);
          const rows = findElements(table, (el) => el.type === 'tr');
          // 1 header row + 2 real rows from CB1142
          assert.equal(rows.length, 3);
          assert.match(extractText(table), /2026-09-10/);
          assert.match(extractText(table), /4,321|4\.321|4 321/);
        } finally {
          harness.unmount();
        }
      },
    );

    const fallbackHarness = createComponentHarness(StationDuelModal);
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: new MockDocument(),
        HTMLElement: MockElement,
        fetch: async (url: string) => {
          if (url.includes('featureID=CB1142')) {
            return {
              ok: true,
              json: async () => ({
                data: [{ count_date: '2026-09-10', count: 4321 }],
              }),
            };
          }
          return {
            ok: true,
            json: async () => {
              throw new SyntaxError('Unexpected token');
            },
          };
        },
      },
      async () => {
        try {
          const props = makeDuelProps({ isOpen: true });
          fallbackHarness.mount(props);
          await new Promise((r) => setTimeout(r, 40));
          for (let i = 0; i < 6; i++) await Promise.resolve();

          const tree = fallbackHarness.mount(props);
          const tbody = findElements(tree, (el) => el.type === 'tbody')[0];
          assert.ok(tbody);
          assert.equal(findElements(tbody, (el) => el.type === 'tr').length, 30);
        } finally {
          fallbackHarness.unmount();
        }
      },
    );
  });
});

describe('ShareSnapshotModal hardening', () => {
  it('ignores null/missing entries inside corridorReport.corridors', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          ShareSnapshotModal,
          makeShareProps({
            corridorReport: makeCorridorReport({
              corridors: [undefined as unknown as CorridorIntelligenceReport['corridors'][number], null as unknown as CorridorIntelligenceReport['corridors'][number]],
            }),
          }),
        ),
      ),
    );
    assert.match(html, /LEADING CORRIDOR: —/);
  });

  it('recovers from clipboard failures via execCommand fallback, shows fallback URL when both fail, and ignores stale resolves', async () => {
    const timers = createFakeTimers();
    const mockDoc = new MockDocument();
    mockDoc.execCopyResult = true;
    const harness = createShareHarness();

    // 1) Clipboard rejects -> execCommand fallback succeeds
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: {
          clipboard: {
            writeText: async () => {
              throw new Error('NotAllowedError');
            },
          },
        },
      },
      async () => {
        const props = makeShareProps();
        let tree = harness.mount(props);
        const copyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        await (copyBtn.props.onClick as () => Promise<void>)();

        assert.deepEqual(mockDoc.execCommands, ['copy']);
        assert.equal(mockDoc.body.children.length, 0);
        tree = harness.mount(props);
        assert.ok(
          findElements(tree, (el) => el.type === 'button' && extractText(el).includes('Copied!'))
            .length === 1,
        );
        timers.flushAll();
      },
    );

    // 2) Both fail -> visible fallback URL + live region announcement, button keeps original label
    mockDoc.execCopyResult = false;
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: undefined,
      },
      async () => {
        const props = makeShareProps();
        let tree = harness.mount(props);
        const copyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        await (copyBtn.props.onClick as () => Promise<void>)();
        tree = harness.mount(props);

        const fallbackEl = findElements(
          tree,
          (el) => el.props['data-testid'] === 'share-copy-fallback',
        )[0];
        assert.ok(fallbackEl);
        assert.equal(extractText(fallbackEl), 'https://fb.netdev.be/hotspots?lang=en');
        assert.ok(
          findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
          ).length === 1,
        );
        const statusSpan = findElements(
          tree,
          (el) => el.type === 'span' && el.props.role === 'status',
        )[0];
        assert.equal(extractText(statusSpan), 'https://fb.netdev.be/hotspots?lang=en');

        harness.mount(makeShareProps({ isOpen: false }));
        assert.equal(timers.scheduled.size, 0);
      },
    );

    // 3) Stale clipboard resolve after unmount must not schedule timer
    const deferred = createDeferred<void>();
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: { clipboard: { writeText: () => deferred.promise } },
      },
      async () => {
        const tree = harness.mount(makeShareProps({ isOpen: true }));
        const copyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        const pending = (copyBtn.props.onClick as () => Promise<void>)();

        harness.unmount();
        deferred.resolve();
        await pending;
        assert.equal(timers.scheduled.size, 0);
      },
    );
  });

  it('falls back to clipboard copy on non-abort navigator.share failure but stays silent on AbortError', async () => {
    const timers = createFakeTimers();
    let copied = '';
    const harness = createShareHarness();

    // Non-abort error -> recovers by copying summary
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: new MockDocument(),
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: {
          share: async () => {
            throw new TypeError('Share target unavailable');
          },
          clipboard: {
            writeText: async (text: string) => {
              copied = text;
            },
          },
        },
      },
      async () => {
        const props = makeShareProps();
        let tree = harness.mount(props);
        const shareBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).trim() === 'Share',
        )[0];
        await (shareBtn.props.onClick as () => Promise<void>)();

        assert.match(copied, /https:\/\/fb\.netdev\.be\/hotspots\?lang=en/);
        tree = harness.mount(props);
        assert.ok(
          findElements(tree, (el) => el.type === 'button' && extractText(el).includes('Copied!'))
            .length === 1,
        );
        timers.flushAll();
      },
    );

    // AbortError DOMException-like object -> no fallback copy
    let copyCalls = 0;
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: new MockDocument(),
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: {
          share: async () => {
            const err = new Error('User cancelled');
            err.name = 'AbortError';
            throw err;
          },
          clipboard: {
            writeText: async () => {
              copyCalls += 1;
            },
          },
        },
      },
      async () => {
        try {
          const tree = harness.mount(makeShareProps());
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).trim() === 'Share',
          )[0];
          await (shareBtn.props.onClick as () => Promise<void>)();
          assert.equal(copyCalls, 0);
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('handles export failures and revokes blob URLs even when appendChild throws', () => {
    const mockDoc = new MockDocument();
    const timers = createFakeTimers();
    const revoked: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;

    URL.createObjectURL = () => 'blob:mock/fail-test';
    URL.revokeObjectURL = (u: string) => {
      revoked.push(u);
    };

    const harness = createShareHarness();
    try {
      mockDoc.throwOnAppendChild = true;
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
            const tree = harness.mount(makeShareProps());
            const csvBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Download CSV'),
            )[0];
            const jsonBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Download JSON'),
            )[0];

            assert.doesNotThrow(() => (csvBtn.props.onClick as () => void)());
            assert.doesNotThrow(() => (jsonBtn.props.onClick as () => void)());

            timers.flushAll();
            assert.deepEqual(revoked, ['blob:mock/fail-test', 'blob:mock/fail-test']);
          } finally {
            harness.unmount();
          }
        },
      );
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
