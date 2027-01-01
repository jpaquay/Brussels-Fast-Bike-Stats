import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  ShareSnapshotModal,
  type ShareSnapshotModalProps,
} from '../src/components/ShareSnapshotModal';
import {
  StationDuelModal,
  mergeDualHistorySeries,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import {
  CounterDetails,
  sanitizeNonNegativeCount,
  type CounterDetailsProps,
} from '../src/components/CounterDetails';
import { STATIONS } from '../src/data/stations';
import { I18nProvider } from '../src/i18n/useI18n';
import { translate } from '../src/i18n/translations';
import type { CorridorIntelligenceReport } from '../src/types';

// ---------------------------------------------------------------------------
// Minimal React renderer harness & DOM/window shim (no external dependencies,
// no server.ts imports)
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

interface MockNode {
  tagName?: string;
  props: Record<string, unknown>;
  children: MockNode[];
  type: unknown;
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

function isElementLike(node: unknown): node is React.ReactElement<Record<string, unknown>> {
  return Boolean(node && typeof node === 'object' && 'type' in node && 'props' in node);
}

function findElements(
  root: unknown,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
  const out: Array<React.ReactElement<Record<string, unknown>>> = [];
  const visit = (node: unknown) => {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!isElementLike(node)) return;
    if (predicate(node)) out.push(node);
    visit(node.props?.children);
  };
  visit(root);
  return out;
}

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (isElementLike(node)) return extractText(node.props?.children);
  return '';
}

function createComponentHarness<TProps>(
  Component: React.ComponentType<TProps>,
  locale: 'en' | 'fr' | 'nl' = 'en',
) {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: Array<{ value: unknown }> = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }> = [];
  const effects: EffectSlot[] = [];
  let pendingEffects: Array<{
    slot: EffectSlot;
    create: () => (() => void) | void;
    deps: readonly unknown[] | undefined;
  }> = [];

  const i18nValue = {
    locale,
    setLocale: () => {},
    t: (key: string, params?: Record<string, string | number>) =>
      translate(locale, key as Parameters<typeof translate>[1], params),
    formatNumber: (n: number, opts?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat('en-US', opts).format(n),
    localizeCorridor: (id: string) => id,
    localizeCommune: (name: string) => name,
    localizeMonthFull: (idx: number) =>
      ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][idx] ?? '',
    localizeMomentum: (s: string) => s,
  };

  const render = (props: TProps): React.ReactNode => {
    let stateIdx = 0;
    let refIdx = 0;
    let memoIdx = 0;
    let effectIdx = 0;
    pendingEffects = [];

    const prevDispatcher = internals.H;
    internals.H = {
      useState<T>(initial: T | (() => T)) {
        const idx = stateIdx++;
        if (idx >= states.length) {
          states.push({
            value: typeof initial === 'function' ? (initial as () => T)() : initial,
          });
        }
        const slot = states[idx]!;
        const setState = (next: T | ((prev: T) => T)) => {
          slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value as T) : next;
        };
        return [slot.value as T, setState] as const;
      },
      useRef<T>(initial: T) {
        const idx = refIdx++;
        if (idx >= refs.length) refs.push({ current: initial });
        return refs[idx]!;
      },
      useMemo<T>(factory: () => T, deps?: readonly unknown[]) {
        const idx = memoIdx++;
        if (idx >= memos.length || depsChanged(memos[idx]!.deps, deps)) {
          memos[idx] = { deps, value: factory() };
        }
        return memos[idx]!.value as T;
      },
      useCallback<T>(fn: T) {
        return fn;
      },
      useContext() {
        return i18nValue;
      },
      useEffect(create: () => (() => void) | void, deps?: readonly unknown[]) {
        if (effectIdx >= effects.length) {
          const slot: EffectSlot = { deps: undefined, cleanup: undefined };
          effects.push(slot);
          pendingEffects.push({ slot, create, deps });
        } else {
          const slot = effects[effectIdx]!;
          if (depsChanged(slot.deps, deps)) {
            pendingEffects.push({ slot, create, deps });
          }
        }
        effectIdx++;
      },
      useLayoutEffect() {},
      useId() {
        return 'r48-id';
      },
    };

    try {
      return (Component as (p: TProps) => React.ReactNode)(props);
    } finally {
      internals.H = prevDispatcher;
    }
  };

  const flushEffects = () => {
    const batch = pendingEffects.splice(0, pendingEffects.length);
    for (const item of batch) {
      if (typeof item.slot.cleanup === 'function') {
        item.slot.cleanup();
      }
      item.slot.deps = item.deps;
      item.slot.cleanup = item.create();
    }
  };

  const mount = (props: TProps) => {
    const tree = render(props);
    flushEffects();
    return tree;
  };

  const rerender = (props: TProps) => {
    const tree = render(props);
    flushEffects();
    return tree;
  };

  const unmount = () => {
    for (let i = effects.length - 1; i >= 0; i--) {
      const cleanup = effects[i]!.cleanup;
      effects[i]!.cleanup = undefined;
      if (typeof cleanup === 'function') cleanup();
    }
  };

  return { mount, rerender, renderOnly: render, unmount, states };
}

class MockElement {
  tagName: string;
  attributes = new Map<string, string>();
  children: MockElement[] = [];
  parentNode: MockElement | null = null;
  style: Record<string, string> = {};
  href = '';
  download = '';
  clickCount = 0;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    if (name === 'download') this.download = value;
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  appendChild(child: MockElement) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child: MockElement) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  click() {
    this.clickCount += 1;
  }
  querySelectorAll() {
    return [];
  }
  focus() {}
  getClientRects() {
    return [{ width: 10, height: 10 }];
  }
  contains() {
    return false;
  }
  closest() {
    return null;
  }
}

async function withGlobalsAsync<T>(
  overrides: Record<string, unknown>,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  try {
    return await fn();
  } finally {
    for (const [key, desc] of prev.entries()) {
      if (desc === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        Object.defineProperty(globalThis, key, desc);
      }
    }
  }
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

function makeReport(overrides: Partial<CorridorIntelligenceReport> = {}): CorridorIntelligenceReport {
  return {
    generatedAt: '2026-09-15T09:00:00Z',
    seasonalFactor: 1,
    networkTotals: {
      dayCount: 0,
      hourCount: 0,
      baselineDayCount: 0,
      deltaPct: 0,
      status: 'normal',
      activeStations: 0,
      totalStations: 0,
    },
    corridors: [],
    stations: [],
    topMovers: [],
    ecoImpact: {
      totalPassages: 0,
      avgTripKm: 4.5,
      co2GramsPerKm: 180,
      estimatedKmCycled: 0,
      co2AvoidedKg: 0,
      co2AvoidedTonnes: 0,
      carCommutesAvoided: 0,
    },
    ...overrides,
  };
}

function makeShareProps(overrides: Partial<ShareSnapshotModalProps> = {}): ShareSnapshotModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    ytdTotal: 1_000_000,
    todayTotal: 12_345,
    hourTotal: 900,
    weather: null,
    corridorReport: makeReport(),
    ...overrides,
  };
}

function makeDuelProps(overrides: Partial<StationDuelModalProps> = {}): StationDuelModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    initialStationA: STATIONS[0]!.id,
    initialStationB: STATIONS[1]!.id,
    ...overrides,
  };
}

function makeCounterProps(overrides: Partial<CounterDetailsProps> = {}): CounterDetailsProps {
  return {
    counterId: STATIONS[0]!.id,
    onClose: () => {},
    isDark: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. ShareSnapshotModal R48 hardening tests
// ---------------------------------------------------------------------------

describe('R48 — ShareSnapshotModal edge, a11y & cleanup hardening', () => {
  it('clamps negative KPI and eco metrics (and -0) to 0 without emitting +- signs', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          ShareSnapshotModal,
          makeShareProps({
            ytdTotal: -500,
            todayTotal: -120,
            hourTotal: -0,
            corridorReport: makeReport({
              ecoImpact: {
                totalPassages: -10,
                avgTripKm: 4.5,
                co2GramsPerKm: 180,
                estimatedKmCycled: -999,
                co2AvoidedKg: -250,
                co2AvoidedTonnes: -0.25,
                carCommutesAvoided: -42,
              },
            }),
          }),
        ),
      ),
    );

    assert.doesNotMatch(html, /\+-/);
    assert.doesNotMatch(html, /-\d+\s*(kg|km)/);
    assert.match(html, /0 kg/);
    assert.match(html, /0 km/);
    assert.match(html, /\+0<\/text>/);
  });

  it('derives co2AvoidedTonnes from co2AvoidedKg when tonnes is NaN, Infinity, or 0', () => {
    for (const badTonnes of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5]) {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(
            ShareSnapshotModal,
            makeShareProps({
              corridorReport: makeReport({
                ecoImpact: {
                  totalPassages: 1000,
                  avgTripKm: 4.5,
                  co2GramsPerKm: 180,
                  estimatedKmCycled: 5000,
                  co2AvoidedKg: 2450,
                  co2AvoidedTonnes: badTonnes,
                  carCommutesAvoided: 100,
                },
              }),
            }),
          ),
        ),
      );
      assert.doesNotMatch(html, /NaN|Infinity/);
      assert.match(html, /2\.45 t/);
    }
  });

  it('ignores malformed non-string corridor entries without throwing', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          ShareSnapshotModal,
          makeShareProps({
            corridorReport: makeReport({
              corridors: [
                { corridor: 12345 as unknown as CorridorIntelligenceReport['corridors'][number]['corridor'], totalDayCount: 999 } as CorridorIntelligenceReport['corridors'][number],
                { corridor: '   ' as CorridorIntelligenceReport['corridors'][number]['corridor'], totalDayCount: 888 } as CorridorIntelligenceReport['corridors'][number],
                {
                  corridor: 'eu-quarter',
                  totalDayCount: -50,
                } as CorridorIntelligenceReport['corridors'][number],
              ],
            }),
          }),
        ),
      ),
    );
    assert.match(html, /European Quarter \(0\)/);
    assert.doesNotMatch(html, /\(-50\)/);
  });

  it('guards missing URL.revokeObjectURL during CSV export and removes anchor safely', async () => {
    const body = new MockElement('body');
    const created: MockElement[] = [];
    const scheduledTimers: Array<() => void> = [];
    const origSetTimeout = globalThis.setTimeout;
    const mockDoc = {
      body,
      activeElement: null,
      createElement: (tag: string) => {
        const el = new MockElement(tag);
        // Simulate click detaching anchor early
        if (tag.toLowerCase() === 'a') {
          const origClick = el.click.bind(el);
          el.click = () => {
            origClick();
            if (el.parentNode) el.parentNode.removeChild(el);
          };
        }
        created.push(el);
        return el;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const mockUrl = {
      createObjectURL: () => 'blob:mock-r48',
      revokeObjectURL: undefined,
    };

    await withGlobalsAsync(
      {
        window: {
          location: { href: 'https://fb.netdev.be/' },
          addEventListener: () => {},
          removeEventListener: () => {},
          requestAnimationFrame: (cb: () => void) => {
            cb();
            return 1;
          },
          cancelAnimationFrame: () => {},
        },
        document: mockDoc,
        URL: mockUrl,
        HTMLElement: MockElement,
        setTimeout: (cb: () => void) => {
          scheduledTimers.push(cb);
          return 1;
        },
      },
      async () => {
        const harness = createComponentHarness(ShareSnapshotModal);
        const tree = harness.mount(makeShareProps());
        const csvBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('CSV'),
        )[0];
        assert.ok(csvBtn);
        assert.doesNotThrow(() => (csvBtn.props.onClick as () => void)());
        // Deferred revoke timer must not throw when revokeObjectURL is missing
        for (const fn of scheduledTimers) {
          assert.doesNotThrow(fn);
        }
        assert.equal(created[0]?.clickCount, 1);
        harness.unmount();
      },
    );
    assert.equal(globalThis.setTimeout, origSetTimeout);
  });
});

// ---------------------------------------------------------------------------
// 2. StationDuelModal R48 hardening tests
// ---------------------------------------------------------------------------

describe('R48 — StationDuelModal edge, overflow & abort cleanup hardening', () => {
  it('mergeDualHistorySeries prevents Infinity/NaN overflow on duplicate huge counts and blocks prototype keys', () => {
    const merged = mergeDualHistorySeries(
      {
        data: [
          { count_date: '2026-09-10', count: 1e308 },
          { count_date: '2026-09-10', count: 1e308 },
          { count_date: 'toString', count: 50 },
          { count_date: 'constructor', count: 50 },
          { count_date: '__proto__', count: 50 },
        ],
      },
      {
        data: [
          { count_date: '2026-09-10', count: 1e308 },
          { count_date: '2026-09-10', count: 1e308 },
          { count_date: '2026-09-10', count: Number.NaN },
          { count_date: '2026-09-10', count: Number.POSITIVE_INFINITY },
        ],
      },
    );

    assert.equal(merged.length, 1);
    assert.equal(merged[0]!.fullDate, '2026-09-10');
    assert.equal(Number.isFinite(merged[0]!.countA), true);
    assert.equal(Number.isFinite(merged[0]!.countB), true);
    assert.equal(Number.isFinite(merged[0]!.delta), true);
    assert.equal(merged[0]!.delta, 0);
  });

  it('keeps proportional split bar at 50/50 when day counts overflow daySum to Infinity', () => {
    const idA = STATIONS[0]!.id;
    const idB = STATIONS[1]!.id;
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(
          StationDuelModal,
          makeDuelProps({
            liveData: {
              [idA]: { day_cnt: 1e308, hour_cnt: Number.NaN, year_cnt: Number.POSITIVE_INFINITY },
              [idB]: { day_cnt: 1e308, hour_cnt: Number.NEGATIVE_INFINITY, year_cnt: -100 },
            },
          }),
        ),
      ),
    );
    assert.doesNotMatch(html, /NaN|Infinity/);
    assert.match(html, /width:50%/);
  });

  it('ignores non-abort history fetch rejections after unmount/abort without writing stale fallback data', async () => {
    const rejectors: Array<(err: unknown) => void> = [];
    const signals: AbortSignal[] = [];

    await withGlobalsAsync(
      {
        window: {
          location: { href: 'https://fb.netdev.be/hotspots' },
          history: { replaceState: () => {} },
          addEventListener: () => {},
          removeEventListener: () => {},
          requestAnimationFrame: (cb: () => void) => {
            cb();
            return 1;
          },
          cancelAnimationFrame: () => {},
        },
        document: {
          activeElement: null,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        HTMLElement: MockElement,
        fetch: (_url: string, init?: { signal?: AbortSignal }) => {
          if (init?.signal) signals.push(init.signal);
          return new Promise((_resolve, reject) => {
            rejectors.push(reject);
          });
        },
      },
      async () => {
        const harness = createComponentHarness(StationDuelModal);
        harness.mount(
          makeDuelProps({
            liveData: { [STATIONS[0]!.id]: { day_cnt: 1000, hour_cnt: 100, year_cnt: 50000 } },
          }),
        );
        // historySeries state index: 0=A, 1=B, 2=fetchedLiveData, 3=historySeries
        const initialHistory = harness.states[3]!.value as unknown[];
        assert.equal(initialHistory.length, 0);

        harness.unmount();
        assert.ok(signals.length >= 2);
        assert.ok(signals.every((s) => s.aborted));

        // Reject with a non-abort network error AFTER unmount
        for (const reject of rejectors) {
          reject(new Error('Late network failure'));
        }
        await flushMicrotasks(12);

        const afterHistory = harness.states[3]!.value as unknown[];
        assert.equal(afterHistory.length, 0, 'aborted fetch must not overwrite historySeries with stale fallback');
      },
    );
  });

  it('tolerates null response object from /api/bike-data fetch without throwing', async () => {
    await withGlobalsAsync(
      {
        window: {
          location: { href: 'https://fb.netdev.be/hotspots' },
          history: { replaceState: () => {} },
          addEventListener: () => {},
          removeEventListener: () => {},
          requestAnimationFrame: (cb: () => void) => {
            cb();
            return 1;
          },
          cancelAnimationFrame: () => {},
        },
        document: {
          activeElement: null,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        HTMLElement: MockElement,
        fetch: async () => null,
      },
      async () => {
        const harness = createComponentHarness(StationDuelModal);
        assert.doesNotThrow(() => harness.mount(makeDuelProps({ liveData: undefined })));
        await flushMicrotasks(10);
        harness.unmount();
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. CounterDetails R48 hardening tests
// ---------------------------------------------------------------------------

describe('R48 — CounterDetails edge, a11y & cleanup hardening', () => {
  it('sanitizeNonNegativeCount normalizes -0 to +0 and rejects non-finite or negative values', () => {
    assert.equal(Object.is(sanitizeNonNegativeCount(-0, 99), 0), true);
    assert.equal(Object.is(sanitizeNonNegativeCount(0, 99), 0), true);
    assert.equal(sanitizeNonNegativeCount(42, 0), 42);
    assert.equal(sanitizeNonNegativeCount(-1, 7), 7);
    assert.equal(sanitizeNonNegativeCount(Number.NaN, 7), 7);
    assert.equal(sanitizeNonNegativeCount(Number.POSITIVE_INFINITY, 7), 7);
    assert.equal(sanitizeNonNegativeCount('42', 7), 7);
    assert.equal(sanitizeNonNegativeCount(null, 7), 7);
  });

  it('renders close button with aria-keyshortcuts="Escape" and matching aria-label', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(CounterDetails, makeCounterProps()),
      ),
    );
    assert.match(html, /aria-label="Close station details"[^>]*aria-keyshortcuts="Escape"/);
  });

  it('filters prototype keys and malformed non-ISO dates from history response safely', async () => {
    await withGlobalsAsync(
      {
        window: {
          addEventListener: () => {},
          removeEventListener: () => {},
          requestAnimationFrame: (cb: () => void) => {
            cb();
            return 1;
          },
          cancelAnimationFrame: () => {},
        },
        document: {
          activeElement: null,
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        HTMLElement: MockElement,
        fetch: async () => ({
          ok: true,
          json: async () => ({
            data: [
              { count_date: 'toString', count: 123 },
              { count_date: 'constructor', count: 456 },
              { count_date: '__proto__', count: 789 },
              { count_date: '2026-ab-cd', count: 111 },
              { count_date: 'Unknown', count: 222 },
              { count_date: '2026-09-14', count: 500 },
              { count_date: '2026/09/14', count: 250 },
            ],
          }),
        }),
      },
      async () => {
        const harness = createComponentHarness(CounterDetails);
        harness.mount(makeCounterProps());
        await flushMicrotasks(10);

        const dailyData = harness.states[0]!.value as Array<{ fullDate: string; count: number }>;
        assert.deepEqual(dailyData, [
          { date: '09-14', fullDate: '2026-09-14', count: 750 },
        ]);
        const records = harness.states[6]!.value as {
          bestDay: { date: string | null; count: number };
          bestMonth: { monthKey: string | null; count: number };
          totalPeriod: number;
        };
        assert.equal(records.bestDay.date, '2026-09-14');
        assert.equal(records.bestDay.count, 750);
        assert.equal(records.bestMonth.monthKey, '2026-09');
        assert.equal(records.bestMonth.count, 750);
        assert.equal(records.totalPeriod, 750);
        harness.unmount();
      },
    );
  });

  it('guards backdrop onClick against missing event and keeps drag-out safe', () => {
    let closeCalls = 0;
    const harness = createComponentHarness(CounterDetails);
    const tree = harness.renderOnly(
      makeCounterProps({
        onClose: () => {
          closeCalls += 1;
        },
      }),
    );

    const backdrop = findElements(
      tree,
      (el) => typeof el.props.className === 'string' && el.props.className.includes('fixed inset-0'),
    )[0];
    assert.ok(backdrop);

    // Drag-out click must not close
    (backdrop.props.onClick as (e?: { target: unknown; currentTarget: unknown }) => void)({
      target: 'inner',
      currentTarget: 'backdrop',
    });
    assert.equal(closeCalls, 0);

    // Direct backdrop click closes
    (backdrop.props.onClick as (e?: { target: unknown; currentTarget: unknown }) => void)({
      target: 'backdrop',
      currentTarget: 'backdrop',
    });
    assert.equal(closeCalls, 1);

    // Missing event object closes safely without throwing
    assert.doesNotThrow(() => (backdrop.props.onClick as () => void)());
    assert.equal(closeCalls, 2);
  });

  it('handleDownloadCsv returns cleanly when URL.createObjectURL is unavailable', async () => {
    await withGlobalsAsync(
      {
        window: {
          addEventListener: () => {},
          removeEventListener: () => {},
          requestAnimationFrame: (cb: () => void) => {
            cb();
            return 1;
          },
          cancelAnimationFrame: () => {},
        },
        document: {
          activeElement: null,
          body: new MockElement('body'),
          createElement: (tag: string) => new MockElement(tag),
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        URL: { createObjectURL: undefined, revokeObjectURL: undefined },
        HTMLElement: MockElement,
        fetch: async () => ({
          ok: true,
          json: async () => ({ data: [{ count_date: '2026-09-14', count: 500 }] }),
        }),
      },
      async () => {
        const harness = createComponentHarness(CounterDetails);
        harness.mount(makeCounterProps());
        await flushMicrotasks(10);
        const tree = harness.rerender(makeCounterProps());
        const csvBtn = findElements(
          tree,
          (el) => el.type === 'button' && String(el.props['aria-label'] ?? '').includes('CSV'),
        )[0];
        assert.ok(csvBtn);
        assert.doesNotThrow(() => (csvBtn.props.onClick as () => void)());
        harness.unmount();
      },
    );
  });
});
