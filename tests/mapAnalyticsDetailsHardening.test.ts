import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CounterDetails,
  sanitizeNonNegativeCount,
} from '../src/components/CounterDetails';
import {
  AnalyticsTab,
  computeCommuterSignatureMetrics,
  filterVisibleYears,
  sanitizeAggregatedStats,
} from '../src/components/AnalyticsTab';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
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
} from '../src/i18n/translations';
import { STATIONS } from '../src/data/stations';
import type { LiveCounterReading, StationMetadata } from '../src/types';

(globalThis as Record<string, unknown>).__HARDEN_TEST_REACT__ = React;

// Register minimal loader stubs so MapTab (Leaflet CSS + react-leaflet) imports cleanly under node:test.
const MAP_STUB_LOADER = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'leaflet/dist/leaflet.css') {
    return { url: 'stub:leaflet-css', shortCircuit: true };
  }
  if (specifier === 'leaflet') {
    return { url: 'stub:leaflet', shortCircuit: true };
  }
  if (specifier === 'react-leaflet') {
    return { url: 'stub:react-leaflet', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === 'stub:leaflet-css') {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (url === 'stub:leaflet') {
    return {
      format: 'module',
      source: 'export default { divIcon(opts) { return { options: opts }; } };',
      shortCircuit: true,
    };
  }
  if (url === 'stub:react-leaflet') {
    const names = ['MapContainer', 'TileLayer', 'Marker', 'Popup', 'CircleMarker'];
    const lines = [
      'const React = globalThis.__HARDEN_TEST_REACT__;',
      ...names.map((n) => \`export function \${n}(props) { return React.createElement('div', { 'data-leaflet-stub': '\${n}' }, props.children); }\`),
    ];
    return { format: 'module', source: lines.join('\\n'), shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(MAP_STUB_LOADER)}`);

const {
  MapTab,
  computeMarkerIntensity,
  filterStations,
  formatCompactCount,
  getMetricValue,
} = await import('../src/components/MapTab');

// ---------------------------------------------------------------------------
// Minimal hook runner & i18n helper for isolated component verification
// ---------------------------------------------------------------------------

function makeI18nValue(): I18nContextValue {
  const lang = 'en' as const;
  const nf = new Intl.NumberFormat(LANG_LOCALES[lang]);
  return {
    lang,
    locale: LANG_LOCALES[lang],
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (n) => nf.format(n),
    getMonthShort: (idx) => MONTH_LABELS[lang][idx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (name) => localizeCommuneForLang(lang, name),
    localizeDayShort: (day) => localizeDayShortForLang(lang, day),
    localizeMonthFull: (idx) => localizeMonthFullForLang(lang, idx),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
    localizeWeatherCondition: (cond) => localizeWeatherConditionForLang(lang, cond),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
  };
}

function renderWithI18n(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, node));
}

function withGlobalsAsync<T>(
  overrides: Record<string, unknown>,
  fn: () => Promise<T>
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; descriptor: PropertyDescriptor | undefined }>();
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, {
      had: Object.prototype.hasOwnProperty.call(g, key),
      descriptor: Object.getOwnPropertyDescriptor(g, key),
    });
    Object.defineProperty(g, key, { value, configurable: true, writable: true });
  }
  return fn().finally(() => {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (had && descriptor) {
        Object.defineProperty(g, key, descriptor);
      } else {
        delete g[key];
      }
    }
  });
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (React.isValidElement(node)) {
    return extractText((node.props as Record<string, unknown>).children);
  }
  return '';
}

function findElements(
  node: unknown,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = []
): React.ReactElement<Record<string, unknown>>[] {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) out.push(el);
    findElements(el.props.children, predicate, out);
  }
  return out;
}

function createCounterDetailsHarness() {
  const states: unknown[] = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const refs: Array<{ current: unknown }> = [];
  const effects: Array<{ fn: () => unknown; deps: readonly unknown[] | undefined; cleanup?: () => void }> = [];
  const i18nVal = makeI18nValue();

  const internals = (React as unknown as Record<string, Record<string, unknown>>)
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(props: React.ComponentProps<typeof CounterDetails>) {
    let sIdx = 0;
    let mIdx = 0;
    let rIdx = 0;
    let eIdx = 0;
    const pending: Array<() => void> = [];

    const dispatcher = {
      useState(init: unknown) {
        const idx = sIdx++;
        if (idx >= states.length) {
          states[idx] = typeof init === 'function' ? (init as () => unknown)() : init;
        }
        const setState = (next: unknown) => {
          states[idx] =
            typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[idx]) : next;
        };
        return [states[idx], setState];
      },
      useMemo(fn: () => unknown, deps?: readonly unknown[]) {
        const idx = mIdx++;
        const prev = memos[idx];
        const unchanged =
          prev &&
          deps &&
          prev.deps &&
          deps.length === prev.deps.length &&
          deps.every((d, i) => Object.is(d, prev.deps![i]));
        if (unchanged) return prev.value;
        const value = fn();
        memos[idx] = { value, deps };
        return value;
      },
      useCallback<T extends (...args: never[]) => unknown>(fn: T) {
        return fn;
      },
      useRef(init: unknown) {
        const idx = rIdx++;
        if (idx >= refs.length) refs[idx] = { current: init };
        return refs[idx];
      },
      useEffect(fn: () => unknown, deps?: readonly unknown[]) {
        const idx = eIdx++;
        const prev = effects[idx];
        const unchanged =
          prev &&
          deps &&
          prev.deps &&
          deps.length === prev.deps.length &&
          deps.every((d, i) => Object.is(d, prev.deps![i]));
        if (!unchanged) {
          pending.push(() => {
            prev?.cleanup?.();
            const res = fn();
            effects[idx] = {
              fn,
              deps,
              cleanup: typeof res === 'function' ? (res as () => void) : undefined,
            };
          });
        }
      },
      useContext() {
        return i18nVal;
      },
    };

    const prevDispatcher = internals.H;
    internals.H = dispatcher;
    let tree: React.ReactElement;
    try {
      tree = CounterDetails(props) as React.ReactElement;
    } finally {
      internals.H = prevDispatcher;
    }
    for (const run of pending) run();
    return tree;
  }

  function unmount() {
    for (const eff of effects) eff.cleanup?.();
    effects.length = 0;
  }

  return { render, unmount };
}

// ---------------------------------------------------------------------------
// 1. CounterDetails bounds, null safety, error states & a11y
// ---------------------------------------------------------------------------

describe('CounterDetails bounds, error states & a11y hardening', () => {
  it('sanitizeNonNegativeCount accepts finite non-negative numbers and rejects NaN/Inf/negatives', () => {
    assert.equal(sanitizeNonNegativeCount(0, 42), 0);
    assert.equal(sanitizeNonNegativeCount(1234, 42), 1234);
    assert.equal(sanitizeNonNegativeCount(Number.NaN, 42), 42);
    assert.equal(sanitizeNonNegativeCount(Number.POSITIVE_INFINITY, 42), 42);
    assert.equal(sanitizeNonNegativeCount(Number.NEGATIVE_INFINITY, 42), 42);
    assert.equal(sanitizeNonNegativeCount(-10, 42), 42);
    assert.equal(sanitizeNonNegativeCount(null, 42), 42);
    assert.equal(sanitizeNonNegativeCount(undefined, 42), 42);
    assert.equal(sanitizeNonNegativeCount('999', 42), 42);
  });

  it('SSR falls back cleanly when liveCount contains NaN, Infinity, or negative numbers', () => {
    const html = renderWithI18n(
      React.createElement(CounterDetails, {
        counterId: 'CB1101',
        liveCount: {
          day_cnt: Number.NaN,
          hour_cnt: Number.POSITIVE_INFINITY,
          year_cnt: -500,
        } as LiveCounterReading,
        onClose: () => {},
        isDark: true,
      })
    );
    assert.doesNotMatch(html, /\bNaN\b|\bInfinity\b|∞/);
    assert.ok(html.includes('4,890'));
    assert.ok(html.includes('540'));
    assert.match(html, /aria-label="Open in Google Maps — CB1101"/);
  });

  it('SSR handles nullish/empty counterId without throwing', () => {
    const html = renderWithI18n(
      React.createElement(CounterDetails, {
        counterId: '' as string,
        onClose: () => {},
        isDark: false,
      })
    );
    assert.ok(html.includes('UNKNOWN'));
    assert.match(html, /role="dialog"/);
  });

  it('sanitizes NaN/Infinity/negative history counts and skips corrupt non-object items', async () => {
    const harness = createCounterDetailsHarness();
    const props = { counterId: 'CB1101', onClose: () => {}, isDark: true };

    await withGlobalsAsync(
      {
        fetch: async () => ({
          ok: true,
          json: async () => ({
            data: [
              null,
              'bad-row',
              ['array-row'],
              { count_date: { nested: true }, count: 999 },
              { count_date: '2026-09-01', count: Number.NaN },
              { count_date: '2026-09-02', count: Number.POSITIVE_INFINITY },
              { count_date: '2026-09-03', count: -250 },
              { count_date: '2026-09-04', count: 1200 },
            ],
          }),
        }),
      },
      async () => {
        harness.render(props);
        await flushMicrotasks();
        const tree = harness.render(props);
        const text = extractText(tree);
        assert.doesNotMatch(text, /\bNaN\b|\bInfinity\b|∞|-250/);
        assert.ok(text.includes('1,200'));
        assert.ok(text.includes('2026-09-04'));
        harness.unmount();
      }
    );
  });

  it('clears stale data and shows role="alert" fallback on non-OK HTTP history response', async () => {
    const harness = createCounterDetailsHarness();
    let callCount = 0;

    await withGlobalsAsync(
      {
        fetch: async () => {
          callCount += 1;
          if (callCount === 1) {
            return {
              ok: true,
              json: async () => ({
                data: [{ count_date: '2026-09-01', count: 7777 }],
              }),
            };
          }
          return { ok: false, status: 500, json: async () => ({}) };
        },
      },
      async () => {
        harness.render({ counterId: 'CB1101', onClose: () => {}, isDark: true });
        await flushMicrotasks();
        const firstTree = harness.render({ counterId: 'CB1101', onClose: () => {}, isDark: true });
        assert.ok(extractText(firstTree).includes('7,777'));

        // Switch station while backend returns 500 (fetchWithRetry retries 500 once)
        harness.render({ counterId: 'CB1142', onClose: () => {}, isDark: true });
        await new Promise((r) => setTimeout(r, 400));
        await flushMicrotasks();
        const errTree = harness.render({ counterId: 'CB1142', onClose: () => {}, isDark: true });

        assert.ok(!extractText(errTree).includes('7,777'));
        const alerts = findElements(errTree, (el) => el.props.role === 'alert');
        assert.equal(alerts.length, 1);
        harness.unmount();
      }
    );
  });
});

// ---------------------------------------------------------------------------
// 2. MapTab bounds, null safety & a11y
// ---------------------------------------------------------------------------

describe('MapTab bounds, null safety & a11y hardening', () => {
  it('filterStations returns [] for non-array stations and skips corrupt entries', () => {
    assert.deepEqual(
      filterStations(null as unknown as StationMetadata[], { corridor: 'all', commune: 'all', query: '' }),
      []
    );
    assert.deepEqual(
      filterStations(undefined as unknown as StationMetadata[], { corridor: 'all', commune: 'all', query: 'loi' }),
      []
    );
    const mixed = [null, undefined, 'bad', STATIONS[0]] as unknown as StationMetadata[];
    assert.equal(
      filterStations(mixed, null as unknown as { corridor: 'all'; commune: 'all'; query: '' }).length,
      1
    );
    assert.equal(
      filterStations(mixed, { corridor: 'all', commune: 'all', query: 'arts' }).length,
      1
    );
  });

  it('formatCompactCount, getMetricValue, and computeMarkerIntensity guard NaN/Infinity/negatives', () => {
    assert.equal(formatCompactCount(Number.NaN), '0');
    assert.equal(formatCompactCount(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatCompactCount(-42), '0');

    const badReading = {
      day_cnt: Number.NaN,
      hour_cnt: Number.POSITIVE_INFINITY,
      year_cnt: -100,
    } as LiveCounterReading;
    assert.equal(getMetricValue(STATIONS[0], badReading, 'day'), STATIONS[0].peakDayBikes);
    assert.equal(getMetricValue(STATIONS[0], badReading, 'hour'), STATIONS[0].peakHourBikes);
    assert.equal(getMetricValue(STATIONS[0], badReading, 'ytd'), 0);

    const visual = computeMarkerIntensity(Number.POSITIVE_INFINITY, Number.NaN, 'surge');
    assert.equal(Number.isFinite(visual.ratio), true);
    assert.equal(Number.isFinite(visual.iconSize), true);
    assert.equal(Number.isFinite(visual.haloRadius), true);
  });

  it('renders map container with accessible region landmark and escapes icons safely', () => {
    const html = renderWithI18n(
      React.createElement(MapTab, {
        isDark: false,
        cardBgClass: 'bg-white border-slate-200 text-slate-900',
        liveData: {},
      })
    );
    assert.match(html, /role="region"[^>]*aria-label="[^"]*Map[^"]*"/i);
    assert.ok(html.includes('id="map-station-list"'));
  });

  it('enforces photo URL validation, finite iconSize, and plain-object payload guards in MapTab.tsx', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'MapTab.tsx'), 'utf8');
    assert.match(src, /function isSafePhotoUrl\(/);
    assert.match(src, /Number\.isFinite\(rawSize\) && rawSize > 0/);
    assert.match(src, /corridorMeta\?\.color \?\? '#10b981'/);
    assert.match(src, /!Array\.isArray\(inner\)/);
  });
});

// ---------------------------------------------------------------------------
// 3. AnalyticsTab bounds, null safety & a11y
// ---------------------------------------------------------------------------

describe('AnalyticsTab bounds, null safety & a11y hardening', () => {
  it('sanitizeAggregatedStats returns fallback for null, undefined, array, and primitive incoming payloads', () => {
    const fallback = {
      schemaVersion: 'v2-verified-2026',
      asOfDate: '2026-09-08',
      dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 100 }],
      perYearTotals: [{ year: '2026', total: 100, remainingProjected: 0 }],
      dayOfWeekAverage: [{ day: 'Mon', count: 1000 }],
      topRecordDays: [{ date: '2026-09-01', count: 2000 }],
      weekdayAvg: 41848,
      weekendAvg: 23445,
      ytdTotal: 100,
      projectedFullYear: 13510000,
      currentMonthFullPace: 1410000,
      currentMonthIdx: 8,
      currentDay: 8,
    };

    for (const bad of [null, undefined, [], 'invalid', 123]) {
      const result = sanitizeAggregatedStats(bad as unknown as Record<string, unknown>, fallback);
      assert.deepEqual(result, fallback);
    }

    const withCorruptMeta = sanitizeAggregatedStats(
      {
        schemaVersion: '',
        asOfDate: null,
        dayOfWeekAverage: [{ day: '   ', count: 500 }, { day: 'Tue', count: 45000 }],
        topRecordDays: [{ date: '  ', count: 900 }, { date: '2026-09-02', count: 60000 }],
      },
      fallback
    );
    assert.equal(withCorruptMeta.schemaVersion, 'v2-verified-2026');
    assert.equal(withCorruptMeta.asOfDate, '2026-09-08');
    assert.equal(withCorruptMeta.dayOfWeekAverage.length, 1);
    assert.equal(withCorruptMeta.dayOfWeekAverage[0].day, 'Tue');
    assert.equal(withCorruptMeta.topRecordDays.length, 1);
    assert.equal(withCorruptMeta.topRecordDays[0].date, '2026-09-02');
  });

  it('computeCommuterSignatureMetrics and filterVisibleYears handle nullish/extreme inputs safely', () => {
    const metrics = computeCommuterSignatureMetrics(
      null as unknown as ReadonlyArray<{ day: string; count: number }>,
      1e308,
      1e-308
    );
    assert.equal(Number.isFinite(metrics.commuterRatio), true);
    assert.equal(Number.isFinite(metrics.weekdaySharePct), true);
    assert.equal(Number.isFinite(metrics.weekendSharePct), true);
    assert.equal(metrics.peakDay.day, 'Tue');

    assert.deepEqual(filterVisibleYears(null as unknown as string[], ['2026']), []);
    assert.deepEqual(filterVisibleYears(['2025', '2026'], null as unknown as string[]), ['2025', '2026']);
    assert.deepEqual(filterVisibleYears(['2025', '2026'], []), ['2025', '2026']);
  });

  it('SSR renders descriptive Station Isolator image alt text and zero NaN/Infinity', () => {
    const html = renderWithI18n(
      React.createElement(AnalyticsTab, {
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10 text-white',
      })
    );
    assert.doesNotMatch(html, /\bNaN\b|\bInfinity\b|∞/);
    assert.match(html, /alt="[^"]*CB1142 — Rue de la Loi, 1000"/);
  });

  it('guards liveStationMap array payloads and resets stale station backfill stats on failure', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');
    assert.match(src, /!Array\.isArray\(json\.data\)/);
    assert.match(src, /resetBackfillToBaseline\(\)/);
    assert.match(src, /raw\?\.data \?\? raw/);
  });
});
