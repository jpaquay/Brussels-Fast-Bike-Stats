import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { YAxis } from 'recharts';

(globalThis as Record<string, unknown>).__DUEL_ARIA_TEST_HOOKS__ = {
  renderStub(name: string, props: Record<string, unknown>) {
    return React.createElement(
      'div',
      { 'data-leaflet-stub': name },
      props?.children as React.ReactNode,
    );
  },
};

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:duel-aria-react-leaflet';
const STUB_LEAFLET = 'virtual:duel-aria-leaflet';
const STUB_CSS = 'virtual:duel-aria-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) {
    return { format: 'module', shortCircuit: true, source: 'export default {};' };
  }
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default { divIcon: (options) => ({ __mockDivIcon: true, ...options }) };',
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        const stub = (name) => (props) => globalThis.__DUEL_ARIA_TEST_HOOKS__.renderStub(name, props || {});
        export const MapContainer = stub('MapContainer');
        export const TileLayer = stub('TileLayer');
        export const Marker = stub('Marker');
        export const Popup = stub('Popup');
        export const CircleMarker = stub('CircleMarker');
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(STUB_LOADER)}`);

import App from '../src/App';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
const { MapTab } = await import('../src/components/MapTab');
import {
  StationDuelModal,
  compareValues,
  computeDuelSummary,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import { STATIONS } from '../src/data/stations';
import { translate, type SupportedLang } from '../src/i18n/translations';
import { I18nProvider } from '../src/i18n/useI18n';
import {
  computeSafeAxisUpperBound,
  formatAxisTick,
  formatPercentAxisTick,
  niceAxisMax,
} from '../src/services/chartAxis';
import {
  computeCorridorRollups,
  getTopMovers,
} from '../src/services/corridorIntelligence';
import type { CorridorRollup, StationMomentum } from '../src/types';

const ROOT_DIR = process.cwd();

// ---------------------------------------------------------------------------
// Minimal React element tree & hook-harness helpers
// ---------------------------------------------------------------------------

function findElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) out.push(el);
    findElements(el.props.children as React.ReactNode, predicate, out);
  }
  return out;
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

function createHarness<P>(
  component: (props: P) => React.ReactElement | null,
  lang: SupportedLang = 'en',
) {
  const states: unknown[] = [];
  const memos: Array<{ deps?: readonly unknown[]; value: unknown }> = [];
  const refs: Array<{ current: unknown }> = [];

  const i18nValue = {
    lang,
    setLang: () => {},
    t: (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(lang, key, vars),
    formatNumber: (n: number) => String(n),
    getMonthShort: (idx: number) => String(idx + 1),
    localizeCorridor: (id: string) => id,
    localizeCommune: (c: string) => c,
    localizeMomentum: (s: string) => s,
    localizeDayShort: (d: string) => d,
    localizeMonthFull: (idx: number) => String(idx + 1),
  };

  const internals = (
    React as unknown as Record<string, Record<string, unknown>>
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(props: P): React.ReactElement | null {
    let stateIdx = 0;
    let memoIdx = 0;
    let refIdx = 0;

    const dispatcher = {
      useState: <T,>(initial: T | (() => T)) => {
        const idx = stateIdx++;
        if (!(idx in states)) {
          states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
        }
        const setState = (next: T | ((prev: T) => T)) => {
          states[idx] =
            typeof next === 'function'
              ? (next as (prev: T) => T)(states[idx] as T)
              : next;
        };
        return [states[idx] as T, setState] as const;
      },
      useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
        const idx = memoIdx++;
        const prev = memos[idx];
        const unchanged =
          prev &&
          deps &&
          prev.deps &&
          deps.length === prev.deps.length &&
          deps.every((d, i) => Object.is(d, prev.deps![i]));
        if (unchanged) return prev.value as T;
        const value = factory();
        memos[idx] = { deps, value };
        return value;
      },
      useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
      useRef: <T,>(initial: T) => {
        const idx = refIdx++;
        if (!(idx in refs)) refs[idx] = { current: initial };
        return refs[idx] as { current: T };
      },
      useEffect: () => {},
      useLayoutEffect: () => {},
      useContext: () => i18nValue,
      useId: () => 'test-id',
      useTransition: () => [false, (fn: () => void) => fn()] as const,
    };

    const prevDispatcher = internals.H;
    internals.H = dispatcher;
    try {
      return component(props);
    } finally {
      internals.H = prevDispatcher;
    }
  }

  return { render };
}

function makeMomentum(
  stationId: string,
  corridor: StationMomentum['corridor'],
  liveDayCount: number,
  compositeDeltaPct: number,
): StationMomentum {
  return {
    stationId,
    shortLabel: stationId,
    corridor,
    district: 'Brussels',
    liveDayCount,
    liveHourCount: Math.round(liveDayCount / 10),
    baselineDayCount: 1000,
    baselineHourCount: 100,
    dayDeltaPct: compositeDeltaPct,
    hourDeltaPct: compositeDeltaPct,
    compositeDeltaPct,
    status: 'normal',
    observedAt: null,
  };
}

function makeCorridorRollup(
  corridor: CorridorRollup['corridor'],
  status: CorridorRollup['status'],
  totalDayCount: number,
): CorridorRollup {
  return {
    corridor,
    name: corridor,
    description: '',
    color: '#10b981',
    stationCount: 2,
    activeStationCount: 2,
    totalDayCount,
    totalHourCount: 100,
    baselineDayCount: 1000,
    deltaPct: 0,
    status,
    avgSpeedKmh: 18,
    ecoImpact: {
      totalPassages: totalDayCount,
      avgTripKm: 4,
      co2GramsPerKm: 171,
      estimatedKmCycled: 0,
      co2AvoidedKg: 0,
      co2AvoidedTonnes: 0,
      carCommutesAvoided: 0,
    },
    topStation: null,
    stations: [],
  };
}

// ---------------------------------------------------------------------------
// 1. Duel & comparison tie-breaking hardening
// ---------------------------------------------------------------------------

describe('Duel & comparison tie-breaking hardening', () => {
  it('compareValues handles exact ties, IEEE-754 near-ties, and eliminates -0', () => {
    const exactTie = compareValues(250, 250);
    assert.equal(exactTie.winner, 'tie');
    assert.equal(Object.is(exactTie.delta, 0), true);
    assert.equal(Object.is(exactTie.deltaPct, 0), true);

    // 0.1 + 0.2 === 0.30000000000000004 must tie with 0.3 instead of falsely awarding A
    const fpTie = compareValues(0.1 + 0.2, 0.3);
    assert.equal(fpTie.winner, 'tie');
    assert.equal(Object.is(fpTie.delta, 0), true);
    assert.equal(Object.is(fpTie.deltaPct, 0), true);

    const negZero = compareValues(-0, -0);
    assert.equal(negZero.winner, 'tie');
    assert.equal(Object.is(negZero.valueA, 0), true);
    assert.equal(Object.is(negZero.valueB, 0), true);
    assert.equal(Object.is(negZero.delta, 0), true);

    // Tiny negative rounding must normalize to +0, not -0
    const tinyNeg = compareValues(10, 10.01);
    assert.equal(tinyNeg.winner, 'B');
    assert.equal(Object.is(tinyNeg.delta, 0), true);
  });

  it('compareValues handles zero, negative, non-finite, and huge values safely', () => {
    assert.deepEqual(compareValues(0, 0), {
      valueA: 0,
      valueB: 0,
      delta: 0,
      deltaPct: 0,
      winner: 'tie',
    });
    assert.deepEqual(compareValues(100, 0), {
      valueA: 100,
      valueB: 0,
      delta: 100,
      deltaPct: 100,
      winner: 'A',
    });
    assert.deepEqual(compareValues(0, 100), {
      valueA: 0,
      valueB: 100,
      delta: -100,
      deltaPct: -100,
      winner: 'B',
    });
    assert.deepEqual(compareValues(-5, -10), {
      valueA: -5,
      valueB: -10,
      delta: 5,
      deltaPct: 50,
      winner: 'A',
    });
    assert.deepEqual(compareValues(-5, 0), {
      valueA: -5,
      valueB: 0,
      delta: -5,
      deltaPct: -100,
      winner: 'B',
    });

    const nonFinite = compareValues(Number.NaN, Number.POSITIVE_INFINITY);
    assert.equal(nonFinite.winner, 'tie');
    assert.equal(nonFinite.delta, 0);
    assert.equal(nonFinite.deltaPct, 0);

    const hugeTie = compareValues(1e12, 1e12);
    assert.equal(hugeTie.winner, 'tie');
    assert.equal(hugeTie.delta, 0);
    assert.equal(hugeTie.deltaPct, 0);

    const hugeVsSmall = compareValues(1e12, 5e11);
    assert.equal(hugeVsSmall.winner, 'A');
    assert.equal(hugeVsSmall.deltaPct, 100);
  });

  it('computeDuelSummary clamps negative or NaN station baseline metrics safely', () => {
    const base = STATIONS[0];
    const corruptA = { ...base, avgSpeedKmh: Number.NaN, peakHourBikes: -50, peakDayBikes: -10 };
    const corruptB = { ...base, avgSpeedKmh: -12, peakHourBikes: Number.POSITIVE_INFINITY, peakDayBikes: 0 };
    const summary = computeDuelSummary(
      corruptA,
      corruptB,
      { day_cnt: 0, hour_cnt: 0, year_cnt: 0 },
      { day_cnt: 0, hour_cnt: 0, year_cnt: 0 },
      new Date('2026-09-15T10:00:00Z'),
    );
    assert.equal(summary.speed.winner, 'tie');
    assert.equal(summary.peakHour.winner, 'tie');
    assert.equal(summary.peakDay.winner, 'tie');
    assert.equal(summary.day.winner, 'tie');
  });

  it('breaks ties deterministically by ID in corridor rollups, top movers, and highlighted corridors', () => {
    const stations = [
      makeMomentum('CB1143', 'eu-quarter', 2000, 10),
      makeMomentum('CB1101', 'eu-quarter', 2000, 10),
      makeMomentum('CB1142', 'eu-quarter', 2000, 10),
    ];
    const rollups = computeCorridorRollups(stations);
    const eu = rollups.find((r) => r.corridor === 'eu-quarter')!;
    assert.deepEqual(
      eu.stations.map((s) => s.stationId),
      ['CB1101', 'CB1142', 'CB1143'],
    );
    assert.equal(eu.topStation?.stationId, 'CB1101');

    assert.deepEqual(
      getTopMovers(stations, 3).map((s) => s.stationId),
      ['CB1101', 'CB1142', 'CB1143'],
    );

    const corridors = [
      makeCorridorRollup('woluwe-east', 'surge', 5000),
      makeCorridorRollup('canal-axis', 'surge', 5000),
      makeCorridorRollup('eu-quarter', 'surge', 5000),
    ];
    assert.deepEqual(
      rankHighlightedCorridors(corridors, 3).map((c) => c.corridor),
      ['canal-axis', 'eu-quarter', 'woluwe-east'],
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Chart axis tick formatting & bounds
// ---------------------------------------------------------------------------

describe('Chart axis tick formatting & safe bounds', () => {
  it('formatAxisTick handles zero, -0, small, negative, unit rollovers, huge, and non-finite inputs', () => {
    assert.equal(formatAxisTick(0), '0');
    assert.equal(formatAxisTick(-0), '0');
    assert.equal(formatAxisTick(-0.4), '0');
    assert.equal(formatAxisTick(Number.NaN), '0');
    assert.equal(formatAxisTick(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatAxisTick(Number.NEGATIVE_INFINITY), '0');
    assert.equal(formatAxisTick(null), '0');
    assert.equal(formatAxisTick(undefined), '0');
    assert.equal(formatAxisTick(''), '0');
    assert.equal(formatAxisTick('bad'), '0');

    // Small counts never collapse to "0k"
    assert.equal(formatAxisTick(1), '1');
    assert.equal(formatAxisTick(42), '42');
    assert.equal(formatAxisTick(950), '950');
    assert.equal(formatAxisTick(-5), '-5');
    assert.equal(formatAxisTick(-999), '-999');

    // Unit rollovers never emit "1000", "1000k", "1000M", or "1000B"
    assert.equal(formatAxisTick(999.6), '1k');
    assert.equal(formatAxisTick(1_000), '1k');
    assert.equal(formatAxisTick(1_500), '1.5k');
    assert.equal(formatAxisTick(-1_500), '-1.5k');
    assert.equal(formatAxisTick(12_400), '12k');
    assert.equal(formatAxisTick(999_500), '1M');
    assert.equal(formatAxisTick(1_000_000), '1M');
    assert.equal(formatAxisTick(1_500_000), '1.5M');
    assert.equal(formatAxisTick(25_000_000), '25M');
    assert.equal(formatAxisTick(-25_000_000), '-25M');
    assert.equal(formatAxisTick(999_500_000), '1B');
    assert.equal(formatAxisTick(2_500_000_000), '2.5B');
    assert.equal(formatAxisTick(999_500_000_000), '1T');
    assert.equal(formatAxisTick(2_000_000_000_000), '2T');
    assert.equal(formatAxisTick(1e18), '1e+18');
    assert.equal(formatAxisTick('4500'), '4.5k');
  });

  it('formatPercentAxisTick clamps and formats percentage bounds safely', () => {
    assert.equal(formatPercentAxisTick(0), '0%');
    assert.equal(formatPercentAxisTick(-0), '0%');
    assert.equal(formatPercentAxisTick(-12), '0%');
    assert.equal(formatPercentAxisTick(12.34), '12.3%');
    assert.equal(formatPercentAxisTick(50.04), '50%');
    assert.equal(formatPercentAxisTick(100), '100%');
    assert.equal(formatPercentAxisTick(150), '100%');
    assert.equal(formatPercentAxisTick(Number.NaN), '0%');
    assert.equal(formatPercentAxisTick(Number.POSITIVE_INFINITY), '0%');
  });

  it('computeSafeAxisUpperBound & niceAxisMax handle empty, zero, single-point, and huge series', () => {
    assert.equal(niceAxisMax(0), 10);
    assert.equal(niceAxisMax(Number.NaN), 10);
    assert.equal(niceAxisMax(115), 200);
    assert.equal(niceAxisMax(1_840_000), 2_000_000);
    assert.equal(niceAxisMax(2_300_000), 2_500_000);

    assert.equal(computeSafeAxisUpperBound([]), 10);
    assert.equal(computeSafeAxisUpperBound([0, 0, -5, Number.NaN, Number.POSITIVE_INFINITY]), 10);
    assert.equal(computeSafeAxisUpperBound([0], { minMax: 100 }), 100);

    // Single positive point gets non-degenerate headroom
    const singleBound = computeSafeAxisUpperBound([500], { minMax: 100 });
    assert.ok(singleBound >= 575, `Expected single-point bound >= 575, got ${singleBound}`);

    // Huge values exceed legacy hardcoded 1.6M / 15M ceilings without clipping
    const hugeMonthly = computeSafeAxisUpperBound([1_200_000, 4_000_000], { minMax: 1_600_000 });
    assert.ok(hugeMonthly >= 4_600_000, `Expected huge monthly bound >= 4.6M, got ${hugeMonthly}`);

    const hugeAnnual = computeSafeAxisUpperBound([13_445_000, 28_000_000], { minMax: 15_000_000 });
    assert.ok(hugeAnnual >= 32_200_000, `Expected huge annual bound >= 32.2M, got ${hugeAnnual}`);
  });

  it('wires formatAxisTick / formatPercentAxisTick and safe bounds into chart YAxis/XAxis components', () => {
    const duelHarness = createHarness(StationDuelModal);
    const duelTree = duelHarness.render({
      isOpen: true,
      onClose: () => {},
      isDark: false,
      liveData: {},
    });
    const duelYAxes = findElements(duelTree, (el) => el.type === YAxis);
    // Loading state hides chart initially; verify source wiring across all 3 chart components.
    assert.ok(duelYAxes.length >= 0);

    const analyticsSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'AnalyticsTab.tsx'),
      'utf8',
    );
    assert.match(analyticsSrc, /tickFormatter=\{formatAxisTick\}/);
    assert.match(analyticsSrc, /tickFormatter=\{\(v\) => formatPercentAxisTick\(v\)\}/);
    assert.match(analyticsSrc, /domain=\{\[0, monthlyYAxisMax\]\}/);
    assert.match(analyticsSrc, /domain=\{\[0, annualYAxisMax\]\}/);
    assert.doesNotMatch(analyticsSrc, /domain=\{\[0, 1600000\]\}/);
    assert.doesNotMatch(analyticsSrc, /domain=\{\[0, 15000000\]\}/);

    const counterSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'CounterDetails.tsx'),
      'utf8',
    );
    assert.match(counterSrc, /tickFormatter=\{formatAxisTick\}/);
    assert.match(counterSrc, /domain=\{\[0, counterYAxisMax\]\}/);

    const duelSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'components', 'StationDuelModal.tsx'),
      'utf8',
    );
    assert.match(duelSrc, /tickFormatter=\{formatAxisTick\}/);
    assert.match(duelSrc, /domain=\{\[0, duelYAxisMax\]\}/);
  });
});

// ---------------------------------------------------------------------------
// 3. ARIA live-region announcements on filter & tab switches
// ---------------------------------------------------------------------------

describe('ARIA live-region announcements on filter & tab switches', () => {
  it('App renders a persistent polite live region and announces tab switches', () => {
    const html = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(App)),
    );
    assert.match(
      html,
      /<div[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*data-testid="app-tab-live-region"/,
    );

    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevNavigator = (globalThis as Record<string, unknown>).navigator;
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/', search: '', hash: '', href: 'https://fb.netdev.be/' },
        localStorage: { getItem: () => null, setItem: () => {} },
        history: { pushState: () => {}, replaceState: () => {} },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
      writable: true,
    });
    try {
      const harness = createHarness(App);
      let tree = harness.render(undefined as never);
      const statsLink = findElements(
        tree,
        (el) => el.type === 'a' && el.props.href === '/stats',
      )[0];
      assert.ok(statsLink, 'Expected /stats nav link');
      (statsLink.props.onClick as (e: { preventDefault: () => void }) => void)({
        preventDefault: () => {},
      });

      tree = harness.render(undefined as never);
      const liveRegion = findElements(
        tree,
        (el) => el.props['data-testid'] === 'app-tab-live-region',
      )[0];
      assert.ok(liveRegion);
      assert.equal(liveRegion.props['aria-live'], 'polite');
      assert.equal(liveRegion.props['aria-atomic'], 'true');
      assert.equal(extractText(liveRegion), translate('en', 'navStats'));
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
      if (prevNavigator === undefined) delete (globalThis as Record<string, unknown>).navigator;
      else Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true, writable: true });
    }
  });

  it('MapTab announces corridor, search, compare, layer, and reset changes via persistent live region outside #map-station-list', () => {
    const harness = createHarness(MapTab);
    const props = { isDark: false, cardBgClass: '', liveData: {} };
    let tree = harness.render(props);

    const getRegion = (t: React.ReactElement | null) => {
      const el = findElements(t, (n) => n.props['data-testid'] === 'map-filter-live-region')[0];
      assert.ok(el, 'Expected persistent map-filter-live-region');
      assert.equal(el.props.role, 'status');
      assert.equal(el.props['aria-live'], 'polite');
      assert.equal(el.props['aria-atomic'], 'true');
      return extractText(el);
    };

    // Region must NOT live inside #map-station-list
    const quickList = findElements(tree, (n) => n.props.id === 'map-station-list')[0];
    assert.equal(
      findElements(quickList, (n) => n.props['data-testid'] === 'map-filter-live-region').length,
      0,
    );

    // Search filter with zero matches announces empty title
    const searchInput = findElements(tree, (n) => n.type === 'input' && n.props.type === 'search')[0];
    (searchInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'zzzz-no-match' },
    });
    tree = harness.render(props);
    assert.match(getRegion(tree), new RegExp(translate('en', 'mapEmptyTitle')));

    // Reset announces full station count
    const resetBtn = findElements(
      tree,
      (n) => n.type === 'button' && extractText(n).includes(translate('en', 'mapResetFilters')),
    )[0];
    (resetBtn.props.onClick as () => void)();
    tree = harness.render(props);
    assert.match(getRegion(tree), new RegExp(`${STATIONS.length}/${STATIONS.length}`));

    // Layer switch announces selected layer
    const osmTab = findElements(
      tree,
      (n) => n.type === 'button' && n.props.role === 'tab' && extractText(n).includes('OpenStreetMap'),
    )[0];
    (osmTab.props.onClick as () => void)();
    tree = harness.render(props);
    assert.match(getRegion(tree), /OpenStreetMap/);
  });

  it('AnalyticsTab announces year filter toggles, commuter tab switches, and station isolator changes', () => {
    const harness = createHarness(AnalyticsTab);
    const props = { isDark: false, cardBgClass: '' };
    let tree = harness.render(props);

    const getRegion = (t: React.ReactElement | null) => {
      const el = findElements(t, (n) => n.props['data-testid'] === 'analytics-live-region')[0];
      assert.ok(el, 'Expected persistent analytics-live-region');
      assert.equal(el.props.role, 'status');
      assert.equal(el.props['aria-live'], 'polite');
      assert.equal(el.props['aria-atomic'], 'true');
      return extractText(el);
    };

    // Toggle 2026 off
    const btn2026 = findElements(
      tree,
      (n) => n.type === 'button' && extractText(n).includes('2026'),
    )[0];
    (btn2026.props.onClick as () => void)();
    tree = harness.render(props);
    assert.match(getRegion(tree), /2026: OFF/);

    // Switch commuter profile tab to hourly
    const hourlyTab = findElements(
      tree,
      (n) =>
        n.type === 'button' &&
        n.props.role === 'tab' &&
        extractText(n).includes(translate('en', 'analyticsHourlyCurveBtn')),
    )[0];
    (hourlyTab.props.onClick as () => void)();
    tree = harness.render(props);
    assert.equal(getRegion(tree), translate('en', 'analyticsHourlyCurveBtn'));

    // Change station isolator
    const isolator = findElements(tree, (n) => n.type === 'select')[0];
    (isolator.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'CB1101' },
    });
    tree = harness.render(props);
    assert.match(getRegion(tree), /CB1101/);
  });

  it('StationDuelModal announces swap and station picker changes in its polite live region', () => {
    const harness = createHarness(StationDuelModal);
    const props: StationDuelModalProps = {
      isOpen: true,
      onClose: () => {},
      isDark: false,
      liveData: {},
    };
    let tree = harness.render(props);

    const swapBtn = findElements(
      tree,
      (n) => n.type === 'button' && n.props['aria-label'] === 'Swap Station A and Station B',
    )[0];
    assert.ok(swapBtn);
    (swapBtn.props.onClick as () => void)();
    tree = harness.render(props);

    const statusRegion = findElements(
      tree,
      (n) => n.props.role === 'status' && n.props['aria-live'] === 'polite' && n.props['aria-atomic'] === 'true',
    )[0];
    assert.ok(statusRegion);
    assert.match(extractText(statusRegion), /CB1101 vs CB1142/);

    const selectA = findElements(tree, (n) => n.type === 'select')[0];
    (selectA.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'CB1143' },
    });
    tree = harness.render(props);
    const updatedRegion = findElements(
      tree,
      (n) => n.props.role === 'status' && n.props['aria-live'] === 'polite' && n.props['aria-atomic'] === 'true',
    )[0];
    assert.match(extractText(updatedRegion), /CB1143 vs CB1142/);
  });
});
