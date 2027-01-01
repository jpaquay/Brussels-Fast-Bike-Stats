import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CounterDetails,
  buildStationHistoryCsv,
  sanitizeNonNegativeCount,
  type CounterDetailsProps,
} from '../src/components/CounterDetails';
import {
  ShareSnapshotModal,
  type ShareSnapshotModalProps,
} from '../src/components/ShareSnapshotModal';
import {
  StationDuelModal,
  buildCompareShareUrl,
  computeDuelSummary,
  mergeDualHistorySeries,
  parseCompareQueryParam,
  resolveLiveReading,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import {
  EcoImpactTicker,
  rankHighlightedCorridors,
  toSafeCssColor,
} from '../src/components/EcoImpactTicker';
import {
  RideabilityCard,
  SPARKLINE_HEIGHT,
  SPARKLINE_WIDTH,
  computeSparklineMetrics,
  sanitizeImpactPct,
} from '../src/components/RideabilityCard';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
  LANG_LOCALES,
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
import { STATIONS } from '../src/data/stations';
import type { BrusselsWeatherReport } from '../src/services/weatherEngine';
import type { CorridorIntelligenceReport, CorridorRollup } from '../src/types';

function makeI18nValue(lang: SupportedLang = 'en'): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, params) => translate(lang, key, params),
    formatNumber: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    getMonthShort: (idx) => `M${idx + 1}`,
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (name) => localizeCommuneForLang(lang, name),
    localizeMonthFull: (idx) => localizeMonthFullForLang(lang, idx),
    localizeDayShort: (idx) => localizeDayShortForLang(lang, idx),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
    localizeWeatherCondition: (condition) => localizeWeatherConditionForLang(lang, condition),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
  };
}

function makeReport(overrides: Partial<CorridorIntelligenceReport> = {}): CorridorIntelligenceReport {
  const ecoImpact = {
    totalPassages: 12000,
    avgTripKm: 4.5,
    co2GramsPerKm: 180,
    estimatedKmCycled: 54000,
    co2AvoidedKg: 2450,
    co2AvoidedTonnes: 2.45,
    carCommutesAvoided: 4200,
  };
  const topStation = {
    stationId: STATIONS[0].id,
    shortLabel: STATIONS[0].shortLabel,
    corridor: STATIONS[0].corridor,
    district: STATIONS[0].district,
    liveDayCount: 2500,
    liveHourCount: 200,
    baselineDayCount: 2200,
    baselineHourCount: 180,
    dayDeltaPct: 13.6,
    hourDeltaPct: 11.1,
    compositeDeltaPct: 12.1,
    status: 'elevated' as const,
    observedAt: '2026-07-01T12:00:00.000Z',
  };
  return {
    generatedAt: '2026-07-01T12:00:00.000Z',
    seasonalFactor: 1.0,
    networkTotals: {
      dayCount: 12000,
      hourCount: 950,
      baselineDayCount: 11000,
      deltaPct: 9.1,
      status: 'normal',
      activeStations: 14,
      totalStations: 18,
    },
    ecoImpact,
    corridors: [
      {
        corridor: 'eu-quarter',
        name: 'EU Quarter',
        description: 'EU institutional corridor',
        color: '#2563eb',
        stationCount: 4,
        activeStationCount: 4,
        totalDayCount: 5000,
        totalHourCount: 400,
        baselineDayCount: 4500,
        deltaPct: 11.1,
        status: 'elevated',
        avgSpeedKmh: 18,
        ecoImpact,
        topStation,
        stations: [topStation],
      },
    ],
    stations: [topStation],
    topMovers: [topStation],
    ...overrides,
  };
}

function makeWeather(overrides: Partial<BrusselsWeatherReport> = {}): BrusselsWeatherReport {
  return {
    city: 'Brussels',
    temperature: 19,
    apparentTemperature: 19,
    humidity: 55,
    windSpeed: 12,
    windGusts: 18,
    rain: 0,
    precipitation: 0,
    cloudCover: 20,
    weatherCode: 1,
    condition: 'Mainly clear',
    isDay: true,
    rideabilityScore: 84,
    rideabilityTier: 'Optimal',
    impactPct: '+12%',
    gearTips: ['Sunglasses recommended'],
    hourly: [
      {
        time: '2026-07-01T10:00',
        temperature: 18,
        precipitationProbability: 5,
        precipitation: 0,
        windSpeed: 10,
        windGusts: 16,
        weatherCode: 1,
        isDay: true,
        rideabilityScore: 85,
        rideabilityTier: 'Optimal',
      },
      {
        time: '2026-07-01T12:00',
        temperature: 20,
        precipitationProbability: 10,
        precipitation: 0,
        windSpeed: 12,
        windGusts: 20,
        weatherCode: 2,
        isDay: true,
        rideabilityScore: 80,
        rideabilityTier: 'Optimal',
      },
    ],
    bestRideWindow: {
      startTime: '2026-07-01T10:00',
      endTime: '2026-07-01T12:00',
      startLabel: '10:00',
      endLabel: '12:00',
      score: 85,
      tier: 'Optimal',
      avgTemperature: 19,
      maxPrecipitationProbability: 10,
      maxWindGusts: 20,
      summary: 'Calm & dry',
    },
    source: 'live',
    stale: false,
    updatedAt: '2026-07-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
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
  if (!React.isValidElement(node)) return out;
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children) findElements(el.props.children as React.ReactNode, predicate, out);
  return out;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement(node)) {
    return extractText((node.props as Record<string, unknown>).children as React.ReactNode);
  }
  return '';
}

function createComponentHarness<P>(
  Component: React.ComponentType<P>,
  lang: SupportedLang = 'en',
) {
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

  const mount = (props: P): React.ReactNode => {
    cursor = 0;
    const pendingEffects: Array<{ rec: EffectRecord }> = [];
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
          pendingEffects.push({ rec });
        }
      },
    };

    let tree: React.ReactNode;
    try {
      tree = (Component as (p: P) => React.ReactNode)(props);
    } finally {
      internals.H = prevDispatcher;
    }

    for (const { rec } of pendingEffects) {
      if (rec.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
      const cleanup = rec.callback();
      if (typeof cleanup === 'function') {
        rec.cleanup = cleanup;
      }
    }

    return tree;
  };

  const unmount = () => {
    for (let i = effects.length - 1; i >= 0; i--) {
      const rec = effects[i];
      if (rec?.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
    }
  };

  return { mount, unmount, states };
}

async function withMockGlobals<T>(
  overrides: Record<string, unknown>,
  fn: () => Promise<T> | T,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; value: unknown }>();
  for (const [k, v] of Object.entries(overrides)) {
    const desc = Object.getOwnPropertyDescriptor(g, k);
    saved.set(k, { had: Boolean(desc), value: desc?.value });
    Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  }
  try {
    return await fn();
  } finally {
    for (const [k, entry] of saved.entries()) {
      if (entry.had) {
        Object.defineProperty(g, k, { value: entry.value, configurable: true, writable: true });
      } else {
        delete g[k];
      }
    }
  }
}

function makeMockWindow() {
  return {
    location: { href: 'https://fb.netdev.be/?tab=dashboard', search: '?tab=dashboard' },
    history: { replaceState: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
  };
}

function makeMockDocument(createElementImpl?: (tag: string) => unknown) {
  const created: Array<{ tag: string; href: string; download: string; clickCount: number; removed: boolean }> = [];
  const doc = {
    activeElement: null,
    body: {
      appendChild: () => {},
      removeChild: (node: { removed?: boolean }) => {
        if (node) node.removed = true;
      },
    },
    documentElement: {},
    createElement: (tag: string) => {
      if (createElementImpl) return createElementImpl(tag);
      const el = {
        tag,
        href: '',
        download: '',
        clickCount: 0,
        removed: false,
        parentNode: doc.body,
        setAttribute: () => {},
        click() {
          el.clickCount += 1;
        },
      };
      created.push(el);
      return el;
    },
  };
  return { doc, created };
}

describe('Round 59 hardening — CounterDetails', () => {
  it('sanitizeNonNegativeCount normalizes invalid, negative, and -0 values', () => {
    assert.equal(sanitizeNonNegativeCount(42), 42);
    assert.equal(Object.is(sanitizeNonNegativeCount(-0), 0), true);
    assert.equal(sanitizeNonNegativeCount(-5, 9), 9);
    assert.equal(sanitizeNonNegativeCount(Number.NaN, 7), 7);
    assert.equal(sanitizeNonNegativeCount(Number.POSITIVE_INFINITY, 3), 3);
    assert.equal(sanitizeNonNegativeCount('100', 0), 0);
    assert.equal(sanitizeNonNegativeCount(null, 5), 5);
  });

  it('buildStationHistoryCsv neutralizes formula injection and skips malformed rows', () => {
    const csv = buildStationHistoryCsv(STATIONS[0], [
      null as unknown as { date: string; fullDate: string; count: number },
      { date: '07-01', fullDate: '=CMD()', count: 120 },
    ]);
    assert.match(csv, /'=CMD\(\)/);
    assert.match(csv, /\r\n$/);
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 2);
  });

  it('sanitizes unknown counterId with path traversal or query chars in fallback photo URL', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(CounterDetails, {
          counterId: '../../etc/passwd?x=1',
          onClose: () => {},
          isDark: false,
        }),
      ),
    );
    assert.doesNotMatch(html, /\/images\/counters\/\.\./);
    assert.doesNotMatch(html, /\/images\/counters\/[^"]*\?x=1/);
    assert.match(html, /src="\/images\/counters\/______etc_passwd_x_1\.webp"/);
  });

  it('does not leak a blob URL if createElement throws during CSV download', async () => {
    let createObjectUrlCalls = 0;
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = () => {
      createObjectUrlCalls += 1;
      return 'blob:leak-check';
    };

    try {
      const { doc } = makeMockDocument(() => {
        throw new Error('DOM createElement blocked');
      });
      await withMockGlobals(
        {
          window: makeMockWindow(),
          document: doc,
          HTMLElement: class {},
          fetch: async () => ({
            ok: true,
            json: async () => ({ data: [{ count_date: '2026-07-01', count: 100 }] }),
          }),
        },
        async () => {
          const harness = createComponentHarness<CounterDetailsProps>(CounterDetails);
          try {
            harness.mount({ counterId: STATIONS[0].id, onClose: () => {}, isDark: true });
            await flushMicrotasks(10);
            const tree = harness.mount({ counterId: STATIONS[0].id, onClose: () => {}, isDark: true });
            const csvBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('CSV'),
            )[0];
            assert.ok(csvBtn);
            assert.doesNotThrow(() => (csvBtn.props.onClick as () => void)());
            assert.equal(createObjectUrlCalls, 0);
          } finally {
            harness.unmount();
          }
        },
      );
    } finally {
      URL.createObjectURL = origCreate;
    }
  });

  it('handles undefined fetch response without unhandled error and suppresses console.error when aborted', async () => {
    const errors: unknown[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    const deferred = makeDeferred<unknown>();

    try {
      await withMockGlobals(
        {
          window: makeMockWindow(),
          document: makeMockDocument().doc,
          HTMLElement: class {},
          fetch: () => deferred.promise,
        },
        async () => {
          const harness = createComponentHarness<CounterDetailsProps>(CounterDetails);
          harness.mount({ counterId: STATIONS[0].id, onClose: () => {}, isDark: true });
          // Unmount aborts controller BEFORE non-AbortError rejection arrives
          harness.unmount();
          deferred.reject(new Error('network reset after abort'));
          await flushMicrotasks(8);
          assert.equal(errors.length, 0);
        },
      );
    } finally {
      console.error = origError;
    }

    // Undefined response case should land on error UI without throwing
    const origErr2 = console.error;
    console.error = () => {};
    try {
      await withMockGlobals(
        {
          window: makeMockWindow(),
          document: makeMockDocument().doc,
          HTMLElement: class {},
          fetch: async () => undefined,
        },
        async () => {
          const harness = createComponentHarness<CounterDetailsProps>(CounterDetails);
          try {
            harness.mount({ counterId: STATIONS[0].id, onClose: () => {}, isDark: true });
            await new Promise((resolve) => setTimeout(resolve, 350));
            await flushMicrotasks(8);
            const tree = harness.mount({ counterId: STATIONS[0].id, onClose: () => {}, isDark: true });
            const alerts = findElements(tree, (el) => el.props.role === 'alert');
            assert.equal(alerts.length, 1);
          } finally {
            harness.unmount();
          }
        },
      );
    } finally {
      console.error = origErr2;
    }
  });
});

describe('Round 59 hardening — ShareSnapshotModal', () => {
  const baseShareProps: ShareSnapshotModalProps = {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    ytdTotal: 1500000,
    todayTotal: 12000,
    hourTotal: 950,
    weather: makeWeather(),
    corridorReport: makeReport(),
  };

  it('does not leak a blob URL when document.createElement throws during CSV or JSON export', async () => {
    let createObjectUrlCalls = 0;
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = () => {
      createObjectUrlCalls += 1;
      return 'blob:should-not-exist';
    };

    try {
      const { doc } = makeMockDocument(() => {
        throw new Error('blocked');
      });
      await withMockGlobals(
        { window: makeMockWindow(), document: doc, HTMLElement: class {} },
        () => {
          const harness = createComponentHarness<ShareSnapshotModalProps>(ShareSnapshotModal);
          try {
            const tree = harness.mount(baseShareProps);
            const csvBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('CSV'),
            )[0];
            const jsonBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('JSON'),
            )[0];
            assert.ok(csvBtn && jsonBtn);
            (csvBtn.props.onClick as () => void)();
            (jsonBtn.props.onClick as () => void)();
            assert.equal(createObjectUrlCalls, 0);
          } finally {
            harness.unmount();
          }
        },
      );
    } finally {
      URL.createObjectURL = origCreate;
    }
  });

  it('skips PNG download when canvas context is null or toDataURL returns invalid data URL', async () => {
    for (const canvasImpl of [
      () => ({
        width: 0,
        height: 0,
        getContext: () => null,
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
      }),
      () => ({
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
        toDataURL: () => 'data:,',
      }),
    ]) {
      const { doc, created } = makeMockDocument((tag) => {
        if (tag === 'canvas') return canvasImpl();
        const el = {
          tag,
          href: '',
          download: '',
          clickCount: 0,
          parentNode: null as unknown,
          click() {
            el.clickCount += 1;
          },
        };
        created.push(el as never);
        return el;
      });
      await withMockGlobals(
        { window: makeMockWindow(), document: doc, HTMLElement: class {} },
        () => {
          const harness = createComponentHarness<ShareSnapshotModalProps>(ShareSnapshotModal);
          try {
            const tree = harness.mount(baseShareProps);
            const pngBtn = findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('PNG'),
            )[0];
            assert.ok(pngBtn);
            (pngBtn.props.onClick as () => void)();
            assert.equal(created.filter((el) => el.download.endsWith('.png')).length, 0);
          } finally {
            harness.unmount();
          }
        },
      );
    }
  });

  it('ignores stale clipboard resolution after close and quick reopen', async () => {
    const clipboardDeferred = makeDeferred<void>();
    await withMockGlobals(
      {
        window: makeMockWindow(),
        document: makeMockDocument().doc,
        HTMLElement: class {},
        navigator: {
          clipboard: {
            writeText: () => clipboardDeferred.promise,
          },
        },
      },
      async () => {
        const harness = createComponentHarness<ShareSnapshotModalProps>(ShareSnapshotModal);
        try {
          let tree = harness.mount(baseShareProps);
          const copyBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Copy'),
          )[0];
          const copyPromise = (copyBtn.props.onClick as () => Promise<void>)();

          // Close and immediately reopen before clipboard write resolves
          harness.mount({ ...baseShareProps, isOpen: false });
          harness.mount({ ...baseShareProps, isOpen: true });

          clipboardDeferred.resolve();
          await copyPromise;
          await flushMicrotasks();

          tree = harness.mount({ ...baseShareProps, isOpen: true });
          const afterCopyBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Copied'),
          );
          assert.equal(afterCopyBtn.length, 0);
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('ignores stale native share rejection after close and quick reopen', async () => {
    const shareDeferred = makeDeferred<void>();
    let clipboardCalls = 0;
    await withMockGlobals(
      {
        window: makeMockWindow(),
        document: makeMockDocument().doc,
        HTMLElement: class {},
        navigator: {
          share: () => shareDeferred.promise,
          clipboard: {
            writeText: async () => {
              clipboardCalls += 1;
            },
          },
        },
      },
      async () => {
        const harness = createComponentHarness<ShareSnapshotModalProps>(ShareSnapshotModal);
        try {
          const tree = harness.mount(baseShareProps);
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Share'),
          )[0];
          assert.ok(shareBtn);
          const sharePromise = (shareBtn.props.onClick as () => Promise<void>)();

          harness.mount({ ...baseShareProps, isOpen: false });
          harness.mount({ ...baseShareProps, isOpen: true });

          shareDeferred.reject(new Error('Share target failed'));
          await sharePromise;
          await flushMicrotasks();

          assert.equal(clipboardCalls, 0);
        } finally {
          harness.unmount();
        }
      },
    );
  });
});

describe('Round 59 hardening — StationDuelModal', () => {
  it('ignores stale clipboard resolution after close/reopen and after switching station pair', async () => {
    const firstCopy = makeDeferred<void>();
    const secondCopy = makeDeferred<void>();
    let writeCount = 0;

    await withMockGlobals(
      {
        window: makeMockWindow(),
        document: makeMockDocument().doc,
        HTMLElement: class {},
        fetch: async () => undefined,
        navigator: {
          clipboard: {
            writeText: () => {
              writeCount += 1;
              return writeCount === 1 ? firstCopy.promise : secondCopy.promise;
            },
          },
        },
      },
      async () => {
        const baseProps: StationDuelModalProps = {
          isOpen: true,
          onClose: () => {},
          isDark: true,
          initialStationA: STATIONS[0].id,
          initialStationB: STATIONS[1].id,
          liveData: {
            [STATIONS[0].id]: { day_cnt: 3000, hour_cnt: 250, year_cnt: 400000 },
            [STATIONS[1].id]: { day_cnt: 2500, hour_cnt: 200, year_cnt: 350000 },
          },
        };
        const harness = createComponentHarness<StationDuelModalProps>(StationDuelModal);
        try {
          // Case 1: close & reopen race
          let tree = harness.mount(baseProps);
          let shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Share'),
          )[0];
          const p1 = (shareBtn.props.onClick as () => Promise<void>)();

          harness.mount({ ...baseProps, isOpen: false });
          harness.mount({ ...baseProps, isOpen: true });

          firstCopy.resolve();
          await p1;
          await flushMicrotasks();

          tree = harness.mount({ ...baseProps, isOpen: true });
          assert.equal(
            findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Copied ?compare link!'),
            ).length,
            0,
          );

          // Case 2: station-pair switch race (swap button)
          shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Share'),
          )[0];
          const p2 = (shareBtn.props.onClick as () => Promise<void>)();

          const swapBtn = findElements(
            tree,
            (el) => el.type === 'button' && el.props['aria-label'] === 'Swap Station A and Station B',
          )[0];
          assert.ok(swapBtn);
          (swapBtn.props.onClick as () => void)();
          harness.mount(baseProps);

          secondCopy.resolve();
          await p2;
          await flushMicrotasks();

          tree = harness.mount(baseProps);
          assert.equal(
            findElements(
              tree,
              (el) => el.type === 'button' && extractText(el).includes('Copied ?compare link!'),
            ).length,
            0,
          );
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('skips array entries and corrupt values in mergeDualHistorySeries and handles edge helpers', () => {
    const merged = mergeDualHistorySeries(
      {
        data: [
          ['2026-07-01', 999],
          null,
          { count_date: '2026-07-02', count: 3200 },
          { count_date: '2026-07-02', count: 800 },
        ],
      },
      {
        data: [{ count_date: '2026-07-02', count: 2500 }],
      },
    );
    assert.deepEqual(merged, [
      { date: '07-02', fullDate: '2026-07-02', countA: 4000, countB: 2500, delta: 1500 },
    ]);

    const reading = resolveLiveReading(STATIONS[0], {
      day_cnt: -0,
      hour_cnt: Number.NaN,
      year_cnt: Number.POSITIVE_INFINITY,
    });
    assert.equal(Object.is(reading.day_cnt, 0), true);
    assert.equal(reading.hour_cnt, STATIONS[0].peakHourBikes);

    const summary = computeDuelSummary(STATIONS[0], STATIONS[1], null, null);
    assert.ok(Number.isFinite(summary.day.deltaPct));
    assert.equal(parseCompareQueryParam(''), null);
    assert.match(buildCompareShareUrl('bad', 'worse', 'not-a-url'), /^\?compare=/);
  });
});

describe('Round 59 hardening — EcoImpactTicker', () => {
  it('derives co2AvoidedTonnes from co2AvoidedKg when tonnes is 0, NaN, or negative (parity with ShareSnapshotModal)', () => {
    for (const badTonnes of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, {
            report: makeReport({
              ecoImpact: {
                totalPassages: 12000,
                avgTripKm: 4.5,
                co2GramsPerKm: 180,
                estimatedKmCycled: 54000,
                co2AvoidedKg: 2450,
                co2AvoidedTonnes: badTonnes,
                carCommutesAvoided: 4200,
              },
            }),
            isDark: true,
          }),
        ),
      );
      assert.doesNotMatch(html, /NaN|Infinity/);
      assert.match(html, /2\.45 t/);
    }
  });

  it('keeps 0 kg when both co2AvoidedKg and co2AvoidedTonnes are zero', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report: makeReport({
            ecoImpact: {
              totalPassages: 0,
              avgTripKm: 4.5,
              co2GramsPerKm: 180,
              estimatedKmCycled: 0,
              co2AvoidedKg: 0,
              co2AvoidedTonnes: 0,
              carCommutesAvoided: 0,
            },
          }),
          isDark: false,
        }),
      ),
    );
    assert.match(html, />0 kg<\/p>/);
  });

  it('rankHighlightedCorridors resists prototype keys and non-finite limits without mutating source', () => {
    const base = makeReport().corridors[0];
    const source: CorridorRollup[] = [
      { ...base, corridor: 'pentagon' as CorridorRollup['corridor'], status: 'toString' as CorridorRollup['status'], totalDayCount: 100 },
      { ...base, corridor: 'eu-quarter', status: 'surge', totalDayCount: 500 },
      { ...base, corridor: 'canal-axis', status: '__proto__' as CorridorRollup['status'], totalDayCount: 900 },
    ];
    const before = source.map((c) => c.corridor);
    const ranked = rankHighlightedCorridors(source, 2);
    assert.deepEqual(source.map((c) => c.corridor), before);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].corridor, 'eu-quarter');
    assert.deepEqual(rankHighlightedCorridors(source, 0), []);
    assert.deepEqual(rankHighlightedCorridors(null, 5), []);
    assert.equal(toSafeCssColor('red; background:url(x)'), '#10b981');
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
  });
});

describe('Round 59 hardening — RideabilityCard', () => {
  it('sanitizeImpactPct rejects NaN, Infinity, null, undefined, and non-strings', () => {
    assert.equal(sanitizeImpactPct('NaN%'), '—');
    assert.equal(sanitizeImpactPct('-Infinity%'), '—');
    assert.equal(sanitizeImpactPct('null'), '—');
    assert.equal(sanitizeImpactPct('null%'), '—');
    assert.equal(sanitizeImpactPct('undefined'), '—');
    assert.equal(sanitizeImpactPct('undefined%'), '—');
    assert.equal(sanitizeImpactPct('   '), '—');
    assert.equal(sanitizeImpactPct(42), '—');
    assert.equal(sanitizeImpactPct('+12%'), '+12%');
    assert.equal(sanitizeImpactPct('-5%'), '-5%');
  });

  it('replaces leaked null/undefined tokens in rendered impactPct and bestRideWindow labels', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: makeWeather({
            impactPct: 'null%',
            bestRideWindow: {
              ...makeWeather().bestRideWindow!,
              startLabel: 'undefined',
              endLabel: 'NaN',
            },
          }),
          isLoading: false,
          onRefresh: () => {},
          isDark: true,
        }),
      ),
    );
    assert.doesNotMatch(html, /null%|undefined|NaN/);
    assert.match(html, /—–—/);
  });

  it('computeSparklineMetrics clamps non-finite values and handles invalid dimensions', () => {
    const metrics = computeSparklineMetrics(
      [
        {
          time: '2026-07-01T10:00',
          temperature: 18,
          precipitationProbability: 150,
          precipitation: 0,
          windSpeed: 10,
          windGusts: Number.NaN,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: 'Optimal',
        },
        {
          time: '2026-07-01T11:00',
          temperature: 19,
          precipitationProbability: -10,
          precipitation: 0,
          windSpeed: 10,
          windGusts: -5,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: 'Optimal',
        },
      ],
      Number.NaN,
      -10,
    );
    assert.equal(metrics.maxRainPct, 100);
    assert.equal(metrics.maxGusts, 0);
    assert.equal(metrics.hasLine, true);
    assert.doesNotMatch(metrics.windLinePoints, /NaN|Infinity/);
    assert.equal(metrics.points.length, 2);
    assert.ok(metrics.windLinePoints.startsWith('0.0,'));
    assert.ok(metrics.windLinePoints.includes(`${SPARKLINE_WIDTH.toFixed(1)},`));
    assert.ok(metrics.windLinePoints.endsWith(`${(SPARKLINE_HEIGHT - 4).toFixed(1)}`));
  });
});
