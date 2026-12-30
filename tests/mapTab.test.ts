import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { STATIONS, CORRIDORS, CORRIDOR_MAP } from '../src/data/stations';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import type { LiveCounterMap, StationMetadata, SurgeStatus } from '../src/types';
import {
  DEFAULT_LANG,
  LANG_LOCALES,
  MONTH_LABELS,
  SUPPORTED_LANGS,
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
// Register minimal ESM loader hook so Leaflet CSS, Leaflet, and react-leaflet
// work cleanly under `node --import tsx --test` (zero external dependencies).
// ---------------------------------------------------------------------------

interface CapturedDivIcon {
  html?: string;
  className?: string;
  iconSize?: [number, number];
  iconAnchor?: [number, number];
  popupAnchor?: [number, number];
}

interface CapturedStubCall {
  name: string;
  props: Record<string, unknown>;
}

const capturedDivIcons: CapturedDivIcon[] = [];
const capturedLeafletCalls: CapturedStubCall[] = [];

const mapTestHooks = {
  onDivIcon(options: CapturedDivIcon) {
    capturedDivIcons.push(options);
  },
  renderStub(name: string, props: Record<string, unknown>) {
    capturedLeafletCalls.push({ name, props });
    return React.createElement(
      'div',
      { 'data-leaflet-stub': name },
      props.children as React.ReactNode,
    );
  },
};

(globalThis as Record<string, unknown>).__MAP_TAB_TEST_HOOKS__ = mapTestHooks;

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:maptab-react-leaflet';
const STUB_LEAFLET = 'virtual:maptab-leaflet';
const STUB_CSS = 'virtual:maptab-css';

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
      source: \`
        const L = {
          divIcon(options) {
            globalThis.__MAP_TAB_TEST_HOOKS__?.onDivIcon?.(options);
            return { __mockDivIcon: true, ...options };
          }
        };
        export default L;
      \`
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        function makeStub(name) {
          return function Stub(props) {
            return globalThis.__MAP_TAB_TEST_HOOKS__?.renderStub?.(name, props) ?? null;
          };
        }
        export const MapContainer = makeStub('MapContainer');
        export const TileLayer = makeStub('TileLayer');
        export const Marker = makeStub('Marker');
        export const Popup = makeStub('Popup');
        export const CircleMarker = makeStub('CircleMarker');
      \`
    };
  }
  return nextLoad(url, context);
}
`;

register('data:text/javascript,' + encodeURIComponent(STUB_LOADER));

const {
  MapTab,
  formatCompactCount,
  getMetricValue,
  computeMarkerIntensity,
  filterStations,
} = await import('../src/components/MapTab');
type MapTabProps = Parameters<typeof MapTab>[0];
const { StationDuelModal } = await import('../src/components/StationDuelModal');
const { TileLayer, Marker } = await import('react-leaflet');

// ---------------------------------------------------------------------------
// Fixtures & minimal React 19 / DOM helpers
// ---------------------------------------------------------------------------

const PRIMARY_STATION: StationMetadata = STATIONS.find((s) => s.id === 'CB1142') ?? STATIONS[0];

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

function renderMapTab(
  overrides: Partial<MapTabProps> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const props: MapTabProps = {
    isDark: overrides.isDark ?? true,
    cardBgClass: overrides.cardBgClass ?? 'bg-slate-900 border-white/10 text-white',
    selectedCounterId: overrides.selectedCounterId,
    onSelectCounter: overrides.onSelectCounter,
    liveData: overrides.liveData ?? makeLiveData(),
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
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(MapTab, props),
        ),
      ),
  );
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

function createMapTabHarness(initialLang: SupportedLang = DEFAULT_LANG) {
  let ctxValue = makeI18nValue(initialLang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: unknown;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const render = (props: MapTabProps, lang?: SupportedLang): React.ReactNode => {
    if (lang) ctxValue = makeI18nValue(lang);
    cursor = 0;
    capturedDivIcons.length = 0;
    capturedLeafletCalls.length = 0;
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
        return [states[idx] as T, setState] as const;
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
          memos[idx] = { value: factory(), deps };
        }
        return memos[idx].value as T;
      },
      useCallback: <T extends Function>(fn: T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = callbacks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          callbacks[idx] = { fn, deps };
        }
        return callbacks[idx].fn as T;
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
      tree = MapTab(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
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

function makeTrackSpy() {
  const events: Array<{ name: string; params: Record<string, string> }> = [];
  const ndTrack = (name: string, params: Record<string, string>) => {
    events.push({ name, params });
  };
  return { events, ndTrack };
}

function makeRovingEvent(key: string, tabButtons: Array<{ focused: boolean; focus: () => void }>) {
  let prevented = false;
  return {
    event: {
      key,
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: {
        parentElement: {
          querySelectorAll: () => tabButtons,
        },
      },
    },
    wasPrevented: () => prevented,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('MapTab pure helpers', () => {
  beforeEach(() => {
    capturedDivIcons.length = 0;
    capturedLeafletCalls.length = 0;
  });

  it('formatCompactCount handles edge, sub-1k, k, and M thresholds', () => {
    assert.equal(formatCompactCount(0), '0');
    assert.equal(formatCompactCount(-50), '0');
    assert.equal(formatCompactCount(Number.NaN), '0');
    assert.equal(formatCompactCount(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatCompactCount(Number.NEGATIVE_INFINITY), '0');
    assert.equal(formatCompactCount(540), '540');
    assert.equal(formatCompactCount(540.6), '541');
    assert.equal(formatCompactCount(1_000), '1k');
    assert.equal(formatCompactCount(4_900), '4.9k');
    assert.equal(formatCompactCount(10_000), '10k');
    assert.equal(formatCompactCount(912_400), '912k');
    assert.equal(formatCompactCount(1_000_000), '1M');
    assert.equal(formatCompactCount(1_200_000), '1.2M');
    assert.equal(formatCompactCount(2_000_000), '2M');
  });

  it('getMetricValue selects hour/day/ytd from live reading or station baseline', () => {
    const reading = {
      day_cnt: 5600,
      hour_cnt: 640,
      year_cnt: 980000,
      cnt_time: '2026-09-15T08:30:00Z',
    };
    assert.equal(getMetricValue(PRIMARY_STATION, reading, 'hour'), 640);
    assert.equal(getMetricValue(PRIMARY_STATION, reading, 'day'), 5600);
    assert.equal(getMetricValue(PRIMARY_STATION, reading, 'ytd'), 980000);

    // Falls back cleanly when reading is null/undefined
    assert.ok(getMetricValue(PRIMARY_STATION, null, 'hour') >= 0);
    assert.ok(getMetricValue(PRIMARY_STATION, undefined, 'day') > 0);
    assert.ok(getMetricValue(PRIMARY_STATION, undefined, 'ytd') > 0);
  });

  it('computeMarkerIntensity clamps ratio, scales size, and styles all surge statuses', () => {
    const min = computeMarkerIntensity(0, 1000, 'normal');
    assert.equal(min.ratio, 0);
    assert.equal(min.iconSize, 34);
    assert.equal(min.haloRadius, 16);
    assert.equal(min.haloColor, '#10b981');
    assert.equal(min.hasSurgeHalo, false);

    const max = computeMarkerIntensity(1000, 1000, 'normal');
    assert.equal(max.ratio, 1);
    assert.equal(max.iconSize, 56);
    assert.equal(max.haloRadius, 40);

    const clamped = computeMarkerIntensity(5000, 1000, 'normal');
    assert.equal(clamped.ratio, 1);
    assert.equal(clamped.iconSize, 56);

    const badInputs = computeMarkerIntensity(Number.NaN, 0, 'normal');
    assert.equal(badInputs.ratio, 0);
    assert.equal(badInputs.iconSize, 34);

    const statuses: Array<{ status: SurgeStatus; color: string; surgeHalo: boolean; extraRadius: number }> = [
      { status: 'surge', color: '#f43f5e', surgeHalo: true, extraRadius: 6 },
      { status: 'elevated', color: '#f59e0b', surgeHalo: true, extraRadius: 6 },
      { status: 'quiet', color: '#38bdf8', surgeHalo: false, extraRadius: 0 },
      { status: 'normal', color: '#10b981', surgeHalo: false, extraRadius: 0 },
    ];
    for (const s of statuses) {
      const res = computeMarkerIntensity(500, 1000, s.status);
      assert.equal(res.haloColor, s.color);
      assert.equal(res.hasSurgeHalo, s.surgeHalo);
      assert.equal(res.haloRadius, 28 + s.extraRadius);
    }
  });

  it('filterStations filters by corridor, commune, query, and combinations', () => {
    const all = filterStations(STATIONS, { corridor: 'all', commune: 'all', query: '   ' });
    assert.equal(all.length, STATIONS.length);

    const firstCorridor = CORRIDORS[0].id;
    const byCorridor = filterStations(STATIONS, { corridor: firstCorridor, commune: 'all', query: '' });
    assert.ok(byCorridor.length > 0);
    assert.ok(byCorridor.every((s) => s.corridor === firstCorridor));

    const byCommune = filterStations(STATIONS, { corridor: 'all', commune: PRIMARY_STATION.commune, query: '' });
    assert.ok(byCommune.length > 0);
    assert.ok(byCommune.every((s) => s.commune === PRIMARY_STATION.commune));

    const byId = filterStations(STATIONS, { corridor: 'all', commune: 'all', query: `  ${PRIMARY_STATION.id.toLowerCase()}  ` });
    assert.equal(byId.length, 1);
    assert.equal(byId[0].id, PRIMARY_STATION.id);

    const byCorridorName = filterStations(STATIONS, {
      corridor: 'all',
      commune: 'all',
      query: CORRIDOR_MAP[firstCorridor].name.slice(0, 6).toUpperCase(),
    });
    assert.ok(byCorridorName.length > 0);

    const empty = filterStations(STATIONS, {
      corridor: 'all',
      commune: 'all',
      query: 'nonexistent-station-xyz-999',
    });
    assert.deepEqual(empty, []);

    const combinedMismatch = filterStations(STATIONS, {
      corridor: firstCorridor,
      commune: 'nonexistent-commune',
      query: PRIMARY_STATION.id,
    });
    assert.deepEqual(combinedMismatch, []);
  });
});

describe('MapTab SSR rendering, theme, and i18n', () => {
  afterEach(() => {
    capturedDivIcons.length = 0;
    capturedLeafletCalls.length = 0;
  });

  it('renders heading, count badge, ARIA groups, skip link, legend, and station quick-jump list', () => {
    const html = renderMapTab({ isDark: true, selectedCounterId: PRIMARY_STATION.id });

    assert.match(html, /<h1[^>]*>/);
    assert.ok(html.includes(escapeHtml(translate('en', 'mapTitle'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'mapStationsCount', { visible: STATIONS.length, total: STATIONS.length }))));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapFlowMetricAria'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapLayerAria'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapSearchAria'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapFilterCorridorAria'))}"`));
    assert.ok(html.includes(`href="#map-station-list"`));
    assert.ok(html.includes(`id="map-station-list"`));
    assert.ok(html.includes(`tabindex="-1"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'mapAccessibleStationsAria'))}"`));
    assert.ok(html.includes('leaflet-dark'));
    assert.ok(html.includes('map-dark-tiles'));
    assert.ok(html.includes('bg-emerald-700 text-white border-emerald-700'));
    assert.equal(
      capturedLeafletCalls.filter((c) => c.name === 'Marker').length,
      STATIONS.length,
    );
    assert.equal(
      capturedLeafletCalls.filter((c) => c.name === 'CircleMarker').length,
      STATIONS.length,
    );
  });

  it('omits dark tile classes in light mode', () => {
    const html = renderMapTab({
      isDark: false,
      cardBgClass: 'bg-white border-slate-200 text-slate-900',
    });
    assert.ok(!html.includes('leaflet-dark'));
    assert.ok(!html.includes('map-dark-tiles'));
  });

  it('renders localized strings across EN, FR, and NL', () => {
    for (const lang of SUPPORTED_LANGS) {
      const html = renderMapTab({}, lang);
      assert.ok(html.includes(escapeHtml(translate(lang, 'mapTitle'))), `Missing mapTitle for ${lang}`);
      assert.ok(html.includes(escapeHtml(translate(lang, 'mapStationDuel'))), `Missing mapStationDuel for ${lang}`);
      assert.ok(html.includes(escapeHtml(translate(lang, 'mapSkipToStations'))), `Missing mapSkipToStations for ${lang}`);
    }
  });
});

describe('MapTab interactive controls, keyboard nav, and edge states', () => {
  it('switches flow intensity metrics via click and roving keyboard navigation', () => {
    const spy = makeTrackSpy();
    const harness = createMapTabHarness('en');
    const props: MapTabProps = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
    };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);
      const getMetricTabs = (t: React.ReactNode) => {
        const tablist = findElements(
          t,
          (el) => el.props.role === 'tablist' && el.props['aria-label'] === translate('en', 'mapFlowMetricAria'),
        )[0];
        assert.ok(tablist);
        return findElements(tablist, (el) => el.props.role === 'tab');
      };

      let tabs = getMetricTabs(tree);
      assert.equal(tabs.length, 3);
      assert.equal(tabs[1].props['aria-selected'], true); // default 'day'
      assert.equal(tabs[1].props.tabIndex, 0);
      assert.equal(tabs[0].props.tabIndex, -1);

      // Click 'hour'
      (tabs[0].props.onClick as () => void)();
      tree = harness.render(props);
      tabs = getMetricTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_filter_change',
        params: { filter_type: 'metric', filter_value: 'hour' },
      });

      // Verify badge uses hour count (640 for CB1142)
      const cb1142Icon = capturedDivIcons.find((icon) => icon.html?.includes('CB1142'));
      assert.ok(cb1142Icon?.html?.includes('640'));

      // Roving keyboard: ArrowLeft from index 0 wraps to index 2 ('ytd')
      const tabStubs = [0, 1, 2].map(() => ({ focused: false, focus() { this.focused = true; } }));
      const leftEvt = makeRovingEvent('ArrowLeft', tabStubs);
      (tabs[0].props.onKeyDown as (e: unknown) => void)(leftEvt.event);
      assert.equal(leftEvt.wasPrevented(), true);
      assert.equal(tabStubs[2].focused, true);

      tree = harness.render(props);
      tabs = getMetricTabs(tree);
      assert.equal(tabs[2].props['aria-selected'], true);
      const cb1142Ytd = capturedDivIcons.find((icon) => icon.html?.includes('CB1142'));
      assert.ok(cb1142Ytd?.html?.includes('980k'));

      // Roving keyboard: Home -> 0, End -> 2, ArrowRight -> 0, Enter -> no-op
      const homeEvt = makeRovingEvent('Home', tabStubs);
      (tabs[2].props.onKeyDown as (e: unknown) => void)(homeEvt.event);
      assert.equal(homeEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getMetricTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);

      const endEvt = makeRovingEvent('End', tabStubs);
      (tabs[0].props.onKeyDown as (e: unknown) => void)(endEvt.event);
      assert.equal(endEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getMetricTabs(tree);
      assert.equal(tabs[2].props['aria-selected'], true);

      const rightEvt = makeRovingEvent('ArrowRight', tabStubs);
      (tabs[2].props.onKeyDown as (e: unknown) => void)(rightEvt.event);
      assert.equal(rightEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getMetricTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);

      const enterEvt = makeRovingEvent('Enter', tabStubs);
      (tabs[0].props.onKeyDown as (e: unknown) => void)(enterEvt.event);
      assert.equal(enterEvt.wasPrevented(), false);
    });

    harness.unmount();
  });

  it('toggles Compare Months mode, updates badges to % deltas, and keeps metric tablist focusable', () => {
    const spy = makeTrackSpy();
    const harness = createMapTabHarness('en');
    const props: MapTabProps = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
    };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);
      const getCompareBtn = (t: React.ReactNode) =>
        findElements(
          t,
          (el) => el.type === 'button' && extractText(el).includes(translate('en', 'mapCompareMonths')),
        )[0];

      assert.equal(getCompareBtn(tree).props['aria-pressed'], false);
      (getCompareBtn(tree).props.onClick as () => void)();
      tree = harness.render(props);

      assert.equal(getCompareBtn(tree).props['aria-pressed'], true);
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_filter_change',
        params: { filter_type: 'compare_months', filter_value: 'active' },
      });

      // Metric tablist: none selected, first tab remains keyboard reachable (tabIndex=0)
      const metricTablist = findElements(
        tree,
        (el) => el.props.role === 'tablist' && el.props['aria-label'] === translate('en', 'mapFlowMetricAria'),
      )[0];
      const metricTabs = findElements(metricTablist, (el) => el.props.role === 'tab');
      assert.ok(metricTabs.every((tab) => tab.props['aria-selected'] === false));
      assert.equal(metricTabs[0].props.tabIndex, 0);
      assert.equal(metricTabs[1].props.tabIndex, -1);

      // Month selects are rendered with aria-labels and respond to changes
      const primarySelect = findElements(
        tree,
        (el) => el.type === 'select' && el.props['aria-label'] === translate('en', 'mapPrimaryMonthAria'),
      )[0];
      const compareSelect = findElements(
        tree,
        (el) => el.type === 'select' && el.props['aria-label'] === translate('en', 'mapCompareMonthAria'),
      )[0];
      assert.ok(primarySelect);
      assert.ok(compareSelect);
      (primarySelect.props.onChange as (e: unknown) => void)({ target: { value: '2026-08' } });
      (compareSelect.props.onChange as (e: unknown) => void)({ target: { value: '2024-08' } });
      tree = harness.render(props);

      // Badges display % delta
      assert.ok(capturedDivIcons.every((icon) => /%/.test(icon.html ?? '')));
    });

    harness.unmount();
  });

  it('switches map layers and auto-falls back on 3 tile errors with dismissible status notice', () => {
    const spy = makeTrackSpy();
    const harness = createMapTabHarness('en');
    const props: MapTabProps = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
    };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);

      const getTileLayer = () =>
        findElements(tree, (el) => el.type === TileLayer)[0]?.props ?? {};

      const getTileNotices = () =>
        findElements(
          tree,
          (el) => el.props.role === 'status' && el.props['data-testid'] !== 'map-filter-live-region',
        );

      // Initial layer is google-streets with subdomains
      assert.match(String(getTileLayer().url), /mt\{s\}\.google\.com\/vt\/lyrs=m/);
      assert.deepEqual(getTileLayer().subdomains, ['0', '1', '2', '3']);

      // Trigger 2 tile errors -> no fallback yet
      const triggerError = () => {
        const handlers = getTileLayer().eventHandlers as { tileerror: () => void };
        handlers.tileerror();
      };
      triggerError();
      triggerError();
      tree = harness.render(props);
      assert.match(String(getTileLayer().url), /google\.com/);
      assert.equal(getTileNotices().length, 0);

      // 3rd tile error -> auto-switch to osm and display status notice
      triggerError();
      tree = harness.render(props);
      assert.match(String(getTileLayer().url), /tile\.openstreetmap\.org/);
      assert.equal(getTileLayer().subdomains, undefined);
      assert.equal(getTileNotices().length, 1);
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_layer_change',
        params: { map_layer: 'osm-fallback', ui_theme: 'dark', ui_lang: 'en' },
      });

      // Subsequent tile errors do NOT auto-switch a second time
      triggerError();
      triggerError();
      triggerError();
      tree = harness.render(props);
      assert.match(String(getTileLayer().url), /tile\.openstreetmap\.org/);

      // Dismiss notice button clears status alert
      const dismissBtn = findElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes(translate('en', 'mapDismissNotice')),
      )[0];
      assert.ok(dismissBtn);
      (dismissBtn.props.onClick as () => void)();
      tree = harness.render(props);
      assert.equal(getTileNotices().length, 0);

      // Switching to satellite removes map-dark-tiles class
      const layerTablist = findElements(
        tree,
        (el) => el.props.role === 'tablist' && el.props['aria-label'] === translate('en', 'mapLayerAria'),
      )[0];
      const layerTabs = findElements(layerTablist, (el) => el.props.role === 'tab');
      (layerTabs[1].props.onClick as () => void)();
      tree = harness.render(props);
      assert.match(String(getTileLayer().url), /lyrs=s,h/);
      const darkTileContainers = findElements(
        tree,
        (el) => typeof el.props.className === 'string' && el.props.className.includes('map-dark-tiles'),
      );
      assert.equal(darkTileContainers.length, 0);
    });

    harness.unmount();
  });

  it('filters by search, corridor, and commune, handles empty state, and resets cleanly', () => {
    const spy = makeTrackSpy();
    const harness = createMapTabHarness('en');
    const props: MapTabProps = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
    };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);

      // Search with no match -> empty state (0 markers, 0 quick-jump buttons)
      const getSearchInput = (t: React.ReactNode) =>
        findElements(t, (el) => el.type === 'input' && el.props.type === 'search')[0];

      (getSearchInput(tree).props.onChange as (e: unknown) => void)({ target: { value: 'zzzz-no-match' } });
      tree = harness.render(props);
      assert.equal(findElements(tree, (el) => el.type === Marker).length, 0);
      assert.ok(
        extractText(tree).includes(
          translate('en', 'mapStationsCount', { visible: 0, total: STATIONS.length }),
        ),
      );
      // Privacy invariant: raw search text is never logged to analytics
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_filter_change',
        params: { filter_type: 'search', filter_value: 'active' },
      });

      // Clear search button appears, restores all stations, and returns focus to search input
      let searchFocused = 0;
      const searchInputEl = getSearchInput(tree);
      const searchRef = searchInputEl.props.ref as { current: unknown } | undefined;
      if (searchRef && typeof searchRef === 'object') {
        searchRef.current = { focus: () => { searchFocused += 1; } };
      }
      const clearBtn = findElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-label'] === translate('en', 'mapClearSearchAria'),
      )[0];
      assert.ok(clearBtn);
      (clearBtn.props.onClick as () => void)();
      assert.equal(searchFocused, 1);
      tree = harness.render(props);
      assert.equal(findElements(tree, (el) => el.type === Marker).length, STATIONS.length);
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_filter_change',
        params: { filter_type: 'search', filter_value: 'cleared' },
      });

      // Corridor chip toggles on and filters
      const targetCorridor = CORRIDORS[0];
      const corridorGroup = findElements(
        tree,
        (el) => el.props.role === 'group' && el.props['aria-label'] === translate('en', 'mapFilterCorridorAria'),
      )[0];
      const corridorBtns = findElements(corridorGroup, (el) => el.type === 'button');
      (corridorBtns[1].props.onClick as () => void)();
      tree = harness.render(props);
      const expectedCount = STATIONS.filter((s) => s.corridor === targetCorridor.id).length;
      assert.equal(findElements(tree, (el) => el.type === Marker).length, expectedCount);

      // Expand commune chips drawer and select a commune
      const communeToggle = findElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-expanded'] !== undefined,
      )[0];
      assert.equal(communeToggle.props['aria-expanded'], false);
      (communeToggle.props.onClick as () => void)();
      tree = harness.render(props);
      const communeToggleAfter = findElements(
        tree,
        (el) => el.type === 'button' && el.props['aria-expanded'] !== undefined,
      )[0];
      assert.equal(communeToggleAfter.props['aria-expanded'], true);

      const communeGroup = findElements(
        tree,
        (el) => el.props.role === 'group' && el.props['aria-label'] === translate('en', 'mapFilterCommuneAria'),
      )[0];
      assert.ok(communeGroup);
      const communeBtns = findElements(communeGroup, (el) => el.type === 'button');
      (communeBtns[1].props.onClick as () => void)();
      tree = harness.render(props);

      // Reset Filters button restores all stations
      const resetBtn = findElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes(translate('en', 'mapResetFilters')),
      )[0];
      assert.ok(resetBtn);
      (resetBtn.props.onClick as () => void)();
      tree = harness.render(props);
      assert.equal(findElements(tree, (el) => el.type === Marker).length, STATIONS.length);
      assert.deepEqual(spy.events.at(-1), {
        name: 'map_filter_change',
        params: { filter_type: 'reset', filter_value: 'cleared' },
      });
    });

    harness.unmount();
  });

  it('wires quick-jump list, popup Inspect/Duel actions, and ?compare= auto-open', () => {
    const spy = makeTrackSpy();
    const selected: Array<{ id: string; meta: unknown }> = [];
    const harness = createMapTabHarness('en');
    const props: MapTabProps = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
      onSelectCounter: (id, meta) => {
        selected.push({ id, meta });
      },
    };

    withGlobals({ window: { location: { search: '?compare=CB1142,CB1101' }, ndTrack: spy.ndTrack } }, () => {
      harness.render(props);
      // Re-render to reflect state set by mount useEffect reading ?compare=
      let tree = harness.render(props);

      // ?compare= auto-opens StationDuelModal
      let duelModal = findElements(tree, (el) => el.type === StationDuelModal)[0];
      assert.ok(duelModal);
      assert.equal(duelModal.props.isOpen, true);
      assert.equal(duelModal.props.initialStationA, 'CB1142');
      assert.equal(duelModal.props.initialStationB, 'CB1101');

      // Selecting station from duel closes modal and calls onSelectCounter
      (duelModal.props.onSelectStation as (id: string) => void)('CB1101');
      tree = harness.render(props);
      duelModal = findElements(tree, (el) => el.type === StationDuelModal)[0];
      assert.equal(duelModal.props.isOpen, false);
      assert.equal(selected.at(-1)?.id, 'CB1101');

      // Quick-jump station button calls onSelectCounter and tracks station_open
      const quickSection = findElements(tree, (el) => el.props.id === 'map-station-list')[0];
      const quickButtons = findElements(quickSection, (el) => el.type === 'button');
      assert.equal(quickButtons.length, STATIONS.length);
      (quickButtons[0].props.onClick as () => void)();
      assert.equal(selected.at(-1)?.id, STATIONS[0].id);
      assert.deepEqual(spy.events.at(-1), {
        name: 'station_open',
        params: {
          station_id: STATIONS[0].id.toLowerCase(),
          corridor_id: STATIONS[0].corridor.toLowerCase(),
          source_surface: 'map_quick_list',
        },
      });

      // Popup Inspect & Duel buttons
      const popupInspectBtn = findElements(
        tree,
        (el) => el.type === 'button' && extractText(el).includes(translate('en', 'mapPopupInspect')),
      )[0];
      assert.ok(popupInspectBtn);
      (popupInspectBtn.props.onClick as () => void)();
      assert.deepEqual(spy.events.at(-1), {
        name: 'station_open',
        params: {
          station_id: STATIONS[0].id.toLowerCase(),
          corridor_id: STATIONS[0].corridor.toLowerCase(),
          source_surface: 'map_popup',
        },
      });

      const popupDuelBtn = findElements(
        tree,
        (el) => el.type === 'button' && extractText(el).trim() === translate('en', 'mapPopupDuel'),
      )[0];
      assert.ok(popupDuelBtn);
      (popupDuelBtn.props.onClick as () => void)();
      tree = harness.render(props);
      duelModal = findElements(tree, (el) => el.type === StationDuelModal)[0];
      assert.equal(duelModal.props.isOpen, true);
      assert.equal(spy.events.at(-1)?.name, 'station_duel');
      assert.equal(spy.events.at(-1)?.params.action, 'open_map_popup');
    });

    harness.unmount();
  });

  it('fetches /api/bike-data only when liveData prop is omitted and aborts on unmount', async () => {
    let fetchCalls = 0;
    let aborted = false;
    const mockFetch = (_url: string, init?: { signal?: AbortSignal }) => {
      fetchCalls += 1;
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ data: makeLiveData() }),
      });
    };

    const harnessWithProp = createMapTabHarness('en');
    await withGlobalsAsync({ window: { location: { search: '' } }, fetch: mockFetch }, async () => {
      harnessWithProp.render({
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10 text-white',
        liveData: makeLiveData(),
      });
      await Promise.resolve();
      assert.equal(fetchCalls, 0);
    });
    harnessWithProp.unmount();

    const harnessNoProp = createMapTabHarness('en');
    await withGlobalsAsync({ window: { location: { search: '' } }, fetch: mockFetch }, async () => {
      harnessNoProp.render({
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10 text-white',
      });
      assert.equal(fetchCalls, 1);
      harnessNoProp.unmount();
      assert.equal(aborted, true);
    });
  });

  it('generates safe divIcon HTML with station alt text and surge ring when applicable', () => {
    const harness = createMapTabHarness('en');
    withGlobals({ window: { location: { search: '' } } }, () => {
      harness.render({
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10 text-white',
        liveData: {
          CB1142: { day_cnt: 12000, hour_cnt: 1500, year_cnt: 1_500_000, cnt_time: '2026-09-15T08:30:00Z' },
        },
      });
    });

    assert.equal(capturedDivIcons.length, STATIONS.length);
    for (const icon of capturedDivIcons) {
      assert.ok(icon.html?.includes('alt="'));
      assert.ok(!icon.html?.includes('<script'));
      assert.equal(icon.className, 'custom-bike-counter-marker');
      assert.ok(Array.isArray(icon.iconSize) && icon.iconSize.length === 2);
    }
    const surgeIcon = capturedDivIcons.find((i) => i.html?.includes('CB1142'));
    assert.ok(surgeIcon?.html?.includes('animate-ping'));
    harness.unmount();
  });

  it('renders accessible empty-state fallback across EN/FR/NL and restores focus on reset', () => {
    for (const lang of SUPPORTED_LANGS) {
      const spy = makeTrackSpy();
      const harness = createMapTabHarness(lang);
      const props: MapTabProps = {
        isDark: lang === 'en',
        cardBgClass: 'bg-slate-900 border-white/10 text-white',
        liveData: makeLiveData(),
      };

      withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
        let tree = harness.render(props, lang);
        const searchInput = findElements(
          tree,
          (el) => el.type === 'input' && el.props.type === 'search',
        )[0];
        let focusCalls = 0;
        const searchRef = searchInput.props.ref as { current: unknown } | undefined;
        if (searchRef && typeof searchRef === 'object') {
          searchRef.current = { focus: () => { focusCalls += 1; } };
        }

        // Trigger zero-result search
        (searchInput.props.onChange as (e: unknown) => void)({ target: { value: 'no-match-zzz' } });
        tree = harness.render(props, lang);

        // Decorative map overlay is hidden from screen readers so status announcement is not duplicated
        const overlays = findElements(tree, (el) => el.props['data-testid'] === 'map-empty-overlay');
        assert.equal(overlays.length, 1);
        assert.equal(overlays[0].props['aria-hidden'], 'true');

        // Accessible status fallback inside #map-station-list announces empty state and exposes reset action
        const quickSection = findElements(tree, (el) => el.props.id === 'map-station-list')[0];
        const statusRegions = findElements(quickSection, (el) => el.props.role === 'status');
        assert.equal(statusRegions.length, 1);
        assert.equal(statusRegions[0].props['aria-live'], 'polite');
        const statusText = extractText(statusRegions[0]);
        assert.ok(statusText.includes(translate(lang, 'mapEmptyTitle')), `Missing mapEmptyTitle for ${lang}`);
        assert.ok(statusText.includes(translate(lang, 'mapEmptyDesc')), `Missing mapEmptyDesc for ${lang}`);

        // Reset button inside empty state clears filters and returns keyboard focus to search input
        const emptyResetBtn = findElements(statusRegions[0], (el) => el.type === 'button')[0];
        assert.ok(emptyResetBtn);
        (emptyResetBtn.props.onClick as () => void)();
        assert.equal(focusCalls, 1);

        tree = harness.render(props, lang);
        assert.equal(findElements(tree, (el) => el.type === Marker).length, STATIONS.length);
        assert.equal(findElements(tree, (el) => el.props['data-testid'] === 'map-empty-overlay').length, 0);
      });

      harness.unmount();
    }
  });
});

describe('MapTab source-level accessibility and safety invariants', () => {
  const srcPath = path.join(process.cwd(), 'src', 'components', 'MapTab.tsx');
  const src = fs.readFileSync(srcPath, 'utf8');

  it('avoids dangerouslySetInnerHTML and links skip-past-map to #map-station-list', () => {
    assert.ok(!src.includes('dangerouslySetInnerHTML'));
    assert.ok(src.includes('href="#map-station-list"'));
    assert.ok(src.includes('id="map-station-list"'));
  });

  it('escapes HTML inside custom Leaflet marker template', () => {
    assert.match(src, /function escapeHtml\(/);
    assert.match(src, /escapeHtml\(station\.id\)/);
    assert.match(src, /escapeHtml\(badgeText\)/);
    assert.match(src, /escapeHtml\(station\.photo\)/);
  });
});
