import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Register minimal virtual stubs for Leaflet CSS/JS so MapTab can be imported
// under `node --import tsx --test` (zero external dependencies).
const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:i18n-query-a11y-react-leaflet';
const STUB_LEAFLET = 'virtual:i18n-query-a11y-leaflet';
const STUB_CSS = 'virtual:i18n-query-a11y-css';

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
      source: 'export default { divIcon(options) { return { ...options }; } };'
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        function makeStub(name) {
          return function Stub(props) { return null; };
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

import {
  DEFAULT_LANG,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  MONTH_LABELS,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  interpolate,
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
import {
  I18nProvider,
  resolveInitialLang,
  type I18nContextValue,
} from '../src/i18n/useI18n';
import {
  buildCompareShareUrl,
  parseCompareQueryParam,
} from '../src/components/StationDuelModal';
import { sanitizeDateRange } from '../src/services/historyStorage';
import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { CounterDetails } from '../src/components/CounterDetails';
import App from '../src/App';
import { STATIONS } from '../src/data/stations';
import type { LiveCounterMap } from '../src/types';

const { MapTab } = await import('../src/components/MapTab');

// ---------------------------------------------------------------------------
// Shared minimal helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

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
    localizeWeatherCondition: (condition) => localizeWeatherConditionForLang(lang, condition),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
  };
}

function makeLiveData(): LiveCounterMap {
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
  };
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

function createComponentHarness<TProps>(
  componentFn: (props: TProps) => unknown,
  initialLang: SupportedLang = DEFAULT_LANG,
) {
  const ctxValue = makeI18nValue(initialLang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const render = (props: TProps): React.ReactNode => {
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
      tree = componentFn(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    for (const rec of pendingEffects) {
      if (rec.cleanup) {
        rec.cleanup();
        rec.cleanup = undefined;
      }
      const res = rec.callback();
      if (typeof res === 'function') {
        rec.cleanup = res;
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

function makeRovingEvent(
  key: string,
  parentElement: { querySelectorAll: (selector: string) => Array<{ focus: () => void }> } | null,
) {
  let prevented = false;
  return {
    event: {
      key,
      preventDefault: () => {
        prevented = true;
      },
      currentTarget: { parentElement },
    },
    wasPrevented: () => prevented,
  };
}

// ---------------------------------------------------------------------------
// 1. i18n missing-key fallbacks & malformed locale edge cases
// ---------------------------------------------------------------------------

describe('i18n missing-key fallbacks and malformed locale edge cases', () => {
  it('falls back from missing key in FR/NL dictionary to DEFAULT_LANG (EN) while interpolating vars', () => {
    const frDict = TRANSLATIONS.fr as Record<string, string | undefined>;
    const nlDict = TRANSLATIONS.nl as Record<string, string | undefined>;
    const origFr = frDict.allCounters;
    const origNl = nlDict.navDashboard;

    try {
      delete frDict.allCounters;
      delete nlDict.navDashboard;

      assert.equal(
        translate('fr', 'allCounters', { count: 42 }),
        TRANSLATIONS.en.allCounters.replace('{count}', '42'),
      );
      assert.equal(
        translate('nl', 'navDashboard'),
        TRANSLATIONS.en.navDashboard,
      );
    } finally {
      frDict.allCounters = origFr;
      nlDict.navDashboard = origNl;
    }
  });

  it('returns the literal key when absent from both target and DEFAULT_LANG dictionaries', () => {
    assert.equal(
      translate('fr', 'missing.synthetic.key' as TranslationKey),
      'missing.synthetic.key',
    );
    assert.equal(
      translate('nl', 'missing_key_{count}' as TranslationKey, { count: 7 }),
      'missing_key_7',
    );
    assert.equal(
      translate('en', 'missing_key_{other}' as TranslationKey, { count: 7 }),
      'missing_key_{other}',
    );
  });

  it('falls back to DEFAULT_LANG when translate or localization helpers receive unknown runtime languages', () => {
    for (const badLang of ['de', 'es', '', '   ', null, undefined, 123]) {
      const lang = badLang as SupportedLang;
      assert.equal(translate(lang, 'navDashboard'), TRANSLATIONS.en.navDashboard);
      assert.equal(
        translate(lang, 'allCounters', { count: 18 }),
        TRANSLATIONS.en.allCounters.replace('{count}', '18'),
      );
      assert.equal(localizeCorridorForLang(lang, 'eu-quarter'), 'European Quarter');
      assert.equal(localizeCommuneForLang(lang, 'Brussels-City'), 'Brussels-City');
      assert.equal(localizeDayShortForLang(lang, 'Mon'), 'Mon');
      assert.equal(localizeMonthFullForLang(lang, 0), 'January');
      assert.equal(localizeWeatherConditionForLang(lang, 'Overcast'), 'Overcast');
      assert.equal(localizeMomentumForLang(lang, 'surge'), TRANSLATIONS.en.surgeBadge);
    }
  });

  it('handles out-of-range, negative, fractional, and NaN month indices cleanly', () => {
    for (const lang of SUPPORTED_LANGS) {
      for (const badIdx of [-1, 12, 999, 1.5, Number.NaN]) {
        assert.equal(localizeMonthFullForLang(lang, badIdx), '');
      }
    }
  });

  it('handles interpolate and localizeGearTipForLang boundary inputs', () => {
    assert.equal(interpolate('A {x} B {y} C {x}', { x: 0, y: '' }), 'A 0 B  C 0');
    assert.equal(interpolate('{missing}', {}), '{missing}');
    assert.equal(interpolate('{missing}', undefined), '{missing}');

    // Wind regex matches integer speeds case-insensitively and skips decimal speeds
    assert.match(
      localizeGearTipForLang('fr', 'canal crosswind advisory (gusts up to 0 km/h)'),
      /0 km\/h/,
    );
    assert.equal(
      localizeGearTipForLang('nl', 'Canal crosswind advisory (gusts up to 48.5 km/h)'),
      'Canal crosswind advisory (gusts up to 48.5 km/h)',
    );
    assert.equal(localizeGearTipForLang('fr', ''), '');
  });

  it('resolveInitialLang sanitizes duplicate, encoded, XSS, prototype, and underscore ?lang= params', () => {
    const cases: Array<{
      name: string;
      href: string;
      storageLang?: string;
      navigatorLang?: string;
      expected: SupportedLang;
    }> = [
      {
        name: 'duplicate ?lang= picks first valid param',
        href: 'https://fb.netdev.be/?lang=fr&lang=nl',
        expected: 'fr',
      },
      {
        name: 'encoded whitespace & uppercase BCP-47 tag',
        href: 'https://fb.netdev.be/?lang=%20NL-BE%20',
        expected: 'nl',
      },
      {
        name: 'XSS payload ignored, falls back to localStorage',
        href: 'https://fb.netdev.be/?lang=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
        storageLang: 'fr',
        expected: 'fr',
      },
      {
        name: 'prototype key ignored, falls back to navigator',
        href: 'https://fb.netdev.be/?lang=__proto__',
        navigatorLang: 'nl-BE',
        expected: 'nl',
      },
      {
        name: 'constructor key ignored, falls back to DEFAULT_LANG',
        href: 'https://fb.netdev.be/?lang=constructor',
        navigatorLang: 'de-DE',
        expected: 'en',
      },
      {
        name: 'underscore tag rejected in URL, falls back to storage',
        href: 'https://fb.netdev.be/?lang=fr_BE',
        storageLang: 'nl',
        expected: 'nl',
      },
      {
        name: 'empty ?lang= falls back to storage',
        href: 'https://fb.netdev.be/?lang=',
        storageLang: 'fr',
        expected: 'fr',
      },
    ];

    for (const tc of cases) {
      const url = new URL(tc.href);
      withGlobals(
        {
          window: {
            location: { search: url.search, href: url.toString() },
            localStorage: {
              getItem: (key: string) =>
                key === LANG_STORAGE_KEY && tc.storageLang ? tc.storageLang : null,
            },
          },
          navigator: tc.navigatorLang ? { language: tc.navigatorLang } : undefined,
        },
        () => {
          assert.equal(resolveInitialLang(), tc.expected, tc.name);
        },
      );
    }
  });

  it('propagates missing-key EN fallback through I18nProvider SSR render', () => {
    const nlDict = TRANSLATIONS.nl as Record<string, string | undefined>;
    const origNl = nlDict.navDashboard;
    try {
      delete nlDict.navDashboard;
      const html = withGlobals(
        {
          window: {
            location: { pathname: '/', search: '?lang=nl', href: 'https://fb.netdev.be/?lang=nl' },
            localStorage: { getItem: () => null, setItem: () => {} },
            addEventListener: () => {},
            removeEventListener: () => {},
          },
        },
        () => renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(App))),
      );
      assert.ok(html.includes(TRANSLATIONS.en.navDashboard));
    } finally {
      nlDict.navDashboard = origNl;
    }
  });
});

// ---------------------------------------------------------------------------
// 2. URL filter & query-param sanitization edge cases
// ---------------------------------------------------------------------------

describe('URL filter and query-param sanitization edge cases', () => {
  it('parseCompareQueryParam rejects XSS, traversal, prototype, partial, and null-byte payloads', () => {
    const invalidInputs = [
      '',
      '?',
      '?compare=',
      '?compare=CB1142',
      '?compare=CB1142,',
      '?compare=,CB1142',
      '?compare=CB1142,INVALID',
      '?compare=INVALID,CB1142',
      '?compare=<script>alert(1)</script>,../../etc/passwd',
      '?compare=__proto__,constructor',
      '?compare=toString,CB1142',
      '?compare=CB1142%00,CB1101',
      "?compare=' OR 1=1,CB1101",
      '?compare=INVALID,NOPE&compare=CB1142,CB1101', // first param is invalid
    ];

    for (const raw of invalidInputs) {
      assert.equal(parseCompareQueryParam(raw), null, `Expected null for ${JSON.stringify(raw)}`);
    }
  });

  it('parseCompareQueryParam accepts valid encoded, whitespace-padded, comma-heavy, and prefixless queries', () => {
    assert.deepEqual(parseCompareQueryParam('compare=cb1142,cb1101'), ['CB1142', 'CB1101']);
    assert.deepEqual(parseCompareQueryParam('?compare=CB1142%2CCB1101'), ['CB1142', 'CB1101']);
    assert.deepEqual(parseCompareQueryParam('?compare=%20cb1142%20,%20cb1101%20'), ['CB1142', 'CB1101']);
    assert.deepEqual(parseCompareQueryParam('?compare=,,,cb1142, ,cb1101,CJM90'), ['CB1142', 'CB1101']);
    assert.deepEqual(parseCompareQueryParam('?compare=CB1142,CB1101&compare=CJM90,CB1101'), ['CB1142', 'CB1101']);
  });

  it('buildCompareShareUrl preserves unrelated query/hash, neutralizes invalid/prototype IDs, and survives malformed hrefs', () => {
    const built = buildCompareShareUrl(
      'CB1142',
      'CB1101',
      'https://fb.netdev.be/map?tab=hotspots&lang=fr#map-station-list',
    );
    const parsed = new URL(built);
    assert.equal(parsed.searchParams.get('tab'), 'hotspots');
    assert.equal(parsed.searchParams.get('lang'), 'fr');
    assert.equal(parsed.searchParams.get('compare'), 'CB1142,CB1101');
    assert.equal(parsed.hash, '#map-station-list');

    const sanitized = buildCompareShareUrl(
      '__proto__',
      '<script>',
      'https://fb.netdev.be/hotspots?compare=OLD1,OLD2',
    );
    const sanitizedPair = parseCompareQueryParam(new URL(sanitized).search);
    assert.ok(sanitizedPair);
    assert.notEqual(sanitizedPair[0], sanitizedPair[1]);
    assert.ok(!sanitized.includes('__proto__'));
    assert.ok(!sanitized.includes('<script>'));

    const fallback = buildCompareShareUrl('INVALID', 'NOPE', 'not a valid :// url');
    assert.match(fallback, /^\?compare=CB1142%2CCB1101$/);
  });

  it('App.tsx sanitizes adversarial ?tab, ?station, ?compare, and ?lang params without reflecting payloads', () => {
    const renderWithUrl = (pathname: string, search: string) =>
      withGlobals(
        {
          window: {
            location: {
              pathname,
              search,
              href: `https://fb.netdev.be${pathname}${search}`,
              hash: '',
            },
            localStorage: { getItem: () => null, setItem: () => {} },
            history: { pushState: () => {}, replaceState: () => {} },
          },
          navigator: { onLine: true },
        },
        () =>
          renderToStaticMarkup(
            React.createElement(I18nProvider, null, React.createElement(App)),
          ),
      );

    const xssSearch =
      '?tab=%3Cscript%3Ealert(1)%3C%2Fscript%3E&station=__proto__&compare=constructor&lang=../../etc/passwd';
    const html = renderWithUrl('/', xssSearch);
    assert.doesNotMatch(html, /alert\(1\)|__proto__|constructor|\.\.\/\.\./);
    assert.doesNotMatch(html, /Comparing /i);
    assert.doesNotMatch(html, /Inspect Details/);

    // Unknown ?tab= falls back to pathname alias when pathname matches a tab
    const mapFallbackHtml = renderWithUrl('/map', '?tab=__proto__');
    const navMatch = mapFallbackHtml.match(/<nav\b[\s\S]*?<\/nav>/);
    assert.ok(navMatch);
    assert.match(navMatch[0], /href="\/map"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/map"/);

    // Valid station with invalid compare must NOT render compare banner
    const partialCompareHtml = renderWithUrl('/dashboard', '?station=cb1142&compare=NOPE');
    assert.doesNotMatch(partialCompareHtml, /Comparing /i);

    // Valid compare with invalid station drops invalid ?station= and compares against canonical default primary
    const invalidStationHtml = renderWithUrl('/dashboard', '?station=NOPE&compare=cb1101');
    assert.doesNotMatch(invalidStationHtml, /NOPE/);
    assert.match(invalidStationHtml, /Comparing CB1142 vs CB1101/i);
  });

  it('sanitizeDateRange neutralizes malformed, pre-2018, future, swapped, and oversized date query inputs', () => {
    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const cases: Array<{ start?: string; end?: string }> = [
      { start: '20260101; DROP TABLE', end: '../../etc/passwd' },
      { start: '2026-01-01', end: '2026-01-31' },
      { start: '2026010', end: '202601011' },
      { start: '20171231', end: '20990101' },
      { start: '20260601', end: '20260501' }, // swapped
      { start: '', end: '' },
      { start: undefined, end: undefined },
    ];

    for (const tc of cases) {
      const res = sanitizeDateRange(tc.start, tc.end);
      assert.match(res.startDate, /^\d{8}$/);
      assert.match(res.endDate, /^\d{8}$/);
      assert.ok(res.startDate <= res.endDate, `start must be <= end for ${JSON.stringify(tc)}`);
      assert.ok(res.endDate <= todayStr || tc.end === '20990101');
      if (tc.end === '20990101') {
        assert.equal(res.endDate, todayStr);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Chart/table keyboard navigation, ARIA labels & keyboard-trap edge cases
// ---------------------------------------------------------------------------

describe('Chart, tablist, and table keyboard navigation edge cases', () => {
  it('MapTab layer tablist supports full roving keyboard nav (ArrowRight/Left/Home/End) and ignores unrelated keys', () => {
    const harness = createComponentHarness(MapTab, 'en');
    const props = {
      isDark: true,
      cardBgClass: 'bg-slate-900 border-white/10 text-white',
      liveData: makeLiveData(),
    };

    withGlobals({ window: { location: { search: '' } } }, () => {
      let tree = harness.render(props);
      const getLayerTabs = (t: React.ReactNode) => {
        const list = findElements(
          t,
          (el) => el.props.role === 'tablist' && el.props['aria-label'] === translate('en', 'mapLayerAria'),
        )[0];
        assert.ok(list);
        return findElements(list, (el) => el.props.role === 'tab');
      };

      const makeStubs = () => [0, 1, 2].map(() => ({ focused: false, focus() { this.focused = true; } }));
      let tabs = getLayerTabs(tree);
      assert.equal(tabs.length, 3);
      assert.equal(tabs[0].props['aria-selected'], true);

      // ArrowLeft wraps 0 -> 2
      let stubs = makeStubs();
      const leftEvt = makeRovingEvent('ArrowLeft', { querySelectorAll: () => stubs });
      (tabs[0].props.onKeyDown as (e: unknown) => void)(leftEvt.event);
      assert.equal(leftEvt.wasPrevented(), true);
      assert.equal(stubs[2].focused, true);
      tree = harness.render(props);
      tabs = getLayerTabs(tree);
      assert.equal(tabs[2].props['aria-selected'], true);

      // ArrowRight wraps 2 -> 0
      stubs = makeStubs();
      const rightEvt = makeRovingEvent('ArrowRight', { querySelectorAll: () => stubs });
      (tabs[2].props.onKeyDown as (e: unknown) => void)(rightEvt.event);
      assert.equal(rightEvt.wasPrevented(), true);
      assert.equal(stubs[0].focused, true);
      tree = harness.render(props);
      tabs = getLayerTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);

      // End -> 2
      stubs = makeStubs();
      const endEvt = makeRovingEvent('End', { querySelectorAll: () => stubs });
      (tabs[0].props.onKeyDown as (e: unknown) => void)(endEvt.event);
      assert.equal(endEvt.wasPrevented(), true);
      assert.equal(stubs[2].focused, true);
      tree = harness.render(props);
      tabs = getLayerTabs(tree);
      assert.equal(tabs[2].props['aria-selected'], true);

      // Home -> 0
      stubs = makeStubs();
      const homeEvt = makeRovingEvent('Home', { querySelectorAll: () => stubs });
      (tabs[2].props.onKeyDown as (e: unknown) => void)(homeEvt.event);
      assert.equal(homeEvt.wasPrevented(), true);
      assert.equal(stubs[0].focused, true);
      tree = harness.render(props);
      tabs = getLayerTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);

      // Unrelated keys do NOT preventDefault or trap keyboard focus
      for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', 'Tab']) {
        const evt = makeRovingEvent(key, { querySelectorAll: () => makeStubs() });
        (tabs[0].props.onKeyDown as (e: unknown) => void)(evt.event);
        assert.equal(evt.wasPrevented(), false, `Key ${JSON.stringify(key)} should not be intercepted`);
      }

      // Null parentElement / empty querySelectorAll must not throw
      assert.doesNotThrow(() => {
        const detachedEvt = makeRovingEvent('ArrowRight', null);
        (tabs[0].props.onKeyDown as (e: unknown) => void)(detachedEvt.event);
        assert.equal(detachedEvt.wasPrevented(), true);
      });
      assert.doesNotThrow(() => {
        const emptyListEvt = makeRovingEvent('Home', { querySelectorAll: () => [] });
        (tabs[1].props.onKeyDown as (e: unknown) => void)(emptyListEvt.event);
      });
    });

    harness.unmount();
  });

  it('AnalyticsTab commuter signature tablist handles wraparound, detached parent, idempotent Home/End, and ignored keys', () => {
    const tracked: Array<{ name: string; params: Record<string, string> }> = [];
    const harness = createComponentHarness(AnalyticsTab, 'en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    withGlobals(
      {
        window: {
          location: { search: '' },
          ndTrack: (name: string, params: Record<string, string>) => tracked.push({ name, params }),
        },
      },
      () => {
        let tree = harness.render(props);
        const getTabs = (t: React.ReactNode) => {
          const list = findElements(t, (el) => el.props.role === 'tablist')[0];
          assert.ok(list);
          return findElements(list, (el) => el.props.role === 'tab');
        };

        const makeStubs = () => [0, 1].map(() => ({ focused: false, focus() { this.focused = true; } }));
        let tabs = getTabs(tree);
        assert.equal(tabs.length, 2);
        assert.equal(tabs[0].props['aria-selected'], true);

        // Home when already on index 0 does not emit duplicate analytics
        const homeNoop = makeRovingEvent('Home', { querySelectorAll: () => makeStubs() });
        (tabs[0].props.onKeyDown as (e: unknown) => void)(homeNoop.event);
        assert.equal(homeNoop.wasPrevented(), true);
        assert.equal(tracked.length, 0);

        // Unrelated keys are ignored
        for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', 'Tab']) {
          const evt = makeRovingEvent(key, { querySelectorAll: () => makeStubs() });
          (tabs[0].props.onKeyDown as (e: unknown) => void)(evt.event);
          assert.equal(evt.wasPrevented(), false, `Key ${JSON.stringify(key)} should not be trapped`);
        }

        // ArrowLeft wraps 0 -> 1
        const stubs = makeStubs();
        const leftEvt = makeRovingEvent('ArrowLeft', { querySelectorAll: () => stubs });
        (tabs[0].props.onKeyDown as (e: unknown) => void)(leftEvt.event);
        assert.equal(stubs[1].focused, true);
        tree = harness.render(props);
        tabs = getTabs(tree);
        assert.equal(tabs[1].props['aria-selected'], true);
        assert.equal(tracked.length, 1);

        // Detached parentElement on ArrowRight does not throw and wraps 1 -> 0
        assert.doesNotThrow(() => {
          const detachedEvt = makeRovingEvent('ArrowRight', null);
          (tabs[1].props.onKeyDown as (e: unknown) => void)(detachedEvt.event);
        });
        tree = harness.render(props);
        tabs = getTabs(tree);
        assert.equal(tabs[0].props['aria-selected'], true);
        assert.equal(tracked.length, 2);
      },
    );

    harness.unmount();
  });

  it('CounterDetails range tablist survives null parentElement, empty querySelectorAll, and ignores unrelated keys', () => {
    const harness = createComponentHarness(CounterDetails, 'en');
    const props = {
      counterId: STATIONS[0].id,
      liveCount: makeLiveData().CB1142,
      onClose: () => {},
      isDark: true,
    };

    withGlobals(
      {
        window: { location: { search: '' } },
        fetch: async () => ({ json: async () => ({ data: [] }) }),
      },
      () => {
      let tree = harness.render(props);
      const getTabs = (t: React.ReactNode) => {
        const list = findElements(t, (el) => el.props.role === 'tablist')[0];
        assert.ok(list);
        return findElements(list, (el) => el.props.role === 'tab');
      };

      const tabs = getTabs(tree);
      assert.equal(tabs.length, 3);

      for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', 'Tab']) {
        const evt = makeRovingEvent(key, null);
        (tabs[1].props.onKeyDown as (e: unknown) => void)(evt.event);
        assert.equal(evt.wasPrevented(), false);
      }

      assert.doesNotThrow(() => {
        const detachedEvt = makeRovingEvent('End', null);
        (tabs[0].props.onKeyDown as (e: unknown) => void)(detachedEvt.event);
        assert.equal(detachedEvt.wasPrevented(), true);
      });
      tree = harness.render(props);
      assert.equal(getTabs(tree)[2].props['aria-selected'], true);

      assert.doesNotThrow(() => {
        const emptyEvt = makeRovingEvent('Home', { querySelectorAll: () => [] });
        (getTabs(tree)[2].props.onKeyDown as (e: unknown) => void)(emptyEvt.event);
      });
    });

    harness.unmount();
  });
});

// ---------------------------------------------------------------------------
// 4. useFocusTrap extra keyboard-trap & out-of-order nesting edge cases
// ---------------------------------------------------------------------------

describe('useFocusTrap null-ref, hidden-input, and 3-level out-of-order nesting edge cases', () => {
  class MiniElement {
    readonly tagName: string;
    private readonly attrs = new Map<string, string>();
    readonly children: MiniElement[] = [];
    parentElement: MiniElement | null = null;
    style = { display: '', visibility: '' };
    isConnected = true;

    constructor(tagName: string, attrs: Record<string, string> = {}, private readonly doc: MiniDocument) {
      this.tagName = tagName.toUpperCase();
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
      if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)) return 0;
      return -1;
    }

    appendChild(child: MiniElement): MiniElement {
      child.parentElement = this;
      this.children.push(child);
      return child;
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

    contains(other: unknown): boolean {
      let cur = other as MiniElement | null;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    closest(selector: string): MiniElement | null {
      const parts = selector.split(',').map((s) => s.trim());
      let cur: MiniElement | null = this;
      while (cur) {
        for (const p of parts) {
          if (p === '[inert]' && cur.hasAttribute('inert')) return cur;
          if (p === '[aria-hidden="true"]' && cur.getAttribute('aria-hidden') === 'true') return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    getClientRects(): Array<{ width: number; height: number }> {
      if (this.tagName === 'INPUT' && this.getAttribute('type') === 'hidden') return [];
      return [{ width: 10, height: 10 }];
    }

    focus(): void {
      this.doc.activeElement = this;
    }

    querySelectorAll(selector: string): MiniElement[] {
      const parts = selector.split(',').map((s) => s.trim());
      const out: MiniElement[] = [];
      const matches = (el: MiniElement, sel: string): boolean => {
        let rest = sel;
        const tag = rest.match(/^[a-zA-Z]+/)?.[0];
        if (tag) {
          if (el.tagName !== tag.toUpperCase()) return false;
          rest = rest.slice(tag.length);
        }
        const notRe = /:not\(\[([a-zA-Z-]+)(?:="([^"]*)")?\]\)/g;
        let m: RegExpExecArray | null;
        while ((m = notRe.exec(rest)) !== null) {
          if (m[2] === undefined ? el.hasAttribute(m[1]) : el.getAttribute(m[1]) === m[2]) return false;
        }
        rest = rest.replace(notRe, '');
        const attrRe = /\[([a-zA-Z-]+)(?:="([^"]*)")?\]/g;
        while ((m = attrRe.exec(rest)) !== null) {
          if (m[2] === undefined ? !el.hasAttribute(m[1]) : el.getAttribute(m[1]) !== m[2]) return false;
        }
        return true;
      };
      const walk = (node: MiniElement) => {
        for (const c of node.children) {
          if (parts.some((p) => matches(c, p))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  class MiniDocument {
    body: MiniElement;
    activeElement: MiniElement | null;
    constructor() {
      this.body = new MiniElement('body', {}, this);
      this.activeElement = this.body;
    }
    createElement(tag: string, attrs: Record<string, string> = {}) {
      return new MiniElement(tag, attrs, this);
    }
  }

  class MiniWindow {
    private nextId = 1;
    private rafs = new Map<number, FrameRequestCallback>();
    private listeners: Array<{ fn: (e: KeyboardEvent) => void; capture: boolean }> = [];
    requestAnimationFrame(cb: FrameRequestCallback) {
      const id = this.nextId++;
      this.rafs.set(id, cb);
      return id;
    }
    cancelAnimationFrame(id: number) {
      this.rafs.delete(id);
    }
    flush() {
      const items = Array.from(this.rafs.values());
      this.rafs.clear();
      for (const cb of items) cb(0);
    }
    addEventListener(type: string, fn: (e: KeyboardEvent) => void, capture = false) {
      if (type === 'keydown') this.listeners.push({ fn, capture });
    }
    removeEventListener(type: string, fn: (e: KeyboardEvent) => void, capture = false) {
      if (type !== 'keydown') return;
      const idx = this.listeners.findIndex((l) => l.fn === fn && l.capture === capture);
      if (idx !== -1) this.listeners.splice(idx, 1);
    }
    getComputedStyle(el: MiniElement) {
      return { display: el.style.display || 'block', visibility: el.style.visibility || 'visible' };
    }
    dispatchKey(key: string, shiftKey = false) {
      const ev = {
        key,
        shiftKey,
        isComposing: false,
        defaultPrevented: false,
        preventDefault() {
          ev.defaultPrevented = true;
        },
        stopPropagation() {},
      };
      for (const l of [...this.listeners]) {
        l.fn(ev as unknown as KeyboardEvent);
      }
      return ev;
    }
  }

  function mountTrap(opts: UseFocusTrapOptions) {
    const internals = (
      React as unknown as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const refs: Array<{ current: unknown }> = [];
    const effects: EffectRecord[] = [];
    const prev = internals.H;
    let r = 0;
    let e = 0;
    const pending: EffectRecord[] = [];
    internals.H = {
      useRef: <T,>(v: T) => {
        if (r >= refs.length) refs.push({ current: v });
        return refs[r++];
      },
      useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
        const rec: EffectRecord = { deps, callback, cleanup: undefined };
        effects[e++] = rec;
        pending.push(rec);
      },
    };
    try {
      useFocusTrap(opts);
    } finally {
      internals.H = prev;
    }
    for (const rec of pending) {
      const c = rec.callback();
      if (typeof c === 'function') rec.cleanup = c;
    }
    return {
      unmount() {
        for (const rec of effects) {
          rec.cleanup?.();
          rec.cleanup = undefined;
        }
      },
    };
  }

  let doc: MiniDocument;
  let win: MiniWindow;

  beforeEach(() => {
    doc = new MiniDocument();
    win = new MiniWindow();
  });

  afterEach(() => {
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('handles null containerRef safely during rAF focus and keydown events', () => {
    withGlobals({ document: doc, window: win, HTMLElement: MiniElement }, () => {
      const trap = mountTrap({
        isOpen: true,
        containerRef: { current: null },
        onClose: () => {
          throw new Error('onClose must not run when containerRef is null');
        },
      });
      assert.doesNotThrow(() => win.flush());
      assert.doesNotThrow(() => win.dispatchKey('Tab'));
      assert.doesNotThrow(() => win.dispatchKey('Tab', true));
      assert.doesNotThrow(() => win.dispatchKey('Escape'));
      trap.unmount();
      win.flush();
    });
  });

  it('excludes input[type="hidden"] even with tabindex="0" and inert subtrees even with aria-hidden="false"', () => {
    withGlobals({ document: doc, window: win, HTMLElement: MiniElement }, () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const valid = container.appendChild(doc.createElement('button'));
      container.appendChild(doc.createElement('input', { type: 'hidden', tabindex: '0' }));
      const inertBox = container.appendChild(doc.createElement('div', { inert: '' }));
      inertBox.appendChild(doc.createElement('button', { 'aria-hidden': 'false' }));

      const focusables = getFocusableElements(container as unknown as HTMLElement);
      assert.deepEqual(focusables, [valid]);
    });
  });

  it('handles 3-level nested focus traps closing out of order without breaking Escape/Tab routing', () => {
    withGlobals({ document: doc, window: win, HTMLElement: MiniElement }, () => {
      const closed: string[] = [];
      const mkModal = () => {
        const el = doc.body.appendChild(doc.createElement('div'));
        const btn = el.appendChild(doc.createElement('button'));
        return { el, btn };
      };
      const outer = mkModal();
      const middle = mkModal();
      const inner = mkModal();

      const tOuter = mountTrap({
        isOpen: true,
        containerRef: { current: outer.el as unknown as HTMLElement },
        onClose: () => closed.push('outer'),
      });
      const tMiddle = mountTrap({
        isOpen: true,
        containerRef: { current: middle.el as unknown as HTMLElement },
        onClose: () => closed.push('middle'),
      });
      const tInner = mountTrap({
        isOpen: true,
        containerRef: { current: inner.el as unknown as HTMLElement },
        onClose: () => closed.push('inner'),
      });
      assert.equal(getActiveFocusTrapDepth(), 3);

      // Unmount middle while inner is still topmost
      tMiddle.unmount();
      assert.equal(getActiveFocusTrapDepth(), 2);

      // Inner must still intercept Escape exclusively
      win.dispatchKey('Escape');
      assert.deepEqual(closed, ['inner']);

      tInner.unmount();
      assert.equal(getActiveFocusTrapDepth(), 1);

      // Outer regains topmost control
      win.dispatchKey('Escape');
      assert.deepEqual(closed, ['inner', 'outer']);

      tOuter.unmount();
      win.flush();
    });
  });
});

// ---------------------------------------------------------------------------
// 5. Cross-component dialog, chart region, sr-only table & tabIndex audits
// ---------------------------------------------------------------------------

describe('Cross-component ARIA label, chart/table semantics & keyboard-trap invariants', () => {
  const repoRoot = process.cwd();
  const sourceFiles = [
    path.join(repoRoot, 'src', 'App.tsx'),
    ...fs
      .readdirSync(path.join(repoRoot, 'src', 'components'))
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => path.join(repoRoot, 'src', 'components', f)),
  ];

  it('ensures every role="dialog" and <dialog> sets aria-modal="true" and aria-labelledby pointing to a real id', () => {
    let dialogCount = 0;
    for (const file of sourceFiles) {
      const src = fs.readFileSync(file, 'utf8');
      const tags = src.match(/<(?:div|dialog|motion\.div)\b[^>]*aria-modal="true"[^>]*>/g) ?? [];
      for (const tag of tags) {
        dialogCount += 1;
        const labelledBy = /aria-labelledby="([^"]+)"/.exec(tag)?.[1];
        assert.ok(labelledBy, `${path.basename(file)} dialog missing aria-labelledby: ${tag}`);
        assert.ok(
          src.includes(`id="${labelledBy}"`),
          `${path.basename(file)} missing id="${labelledBy}" referenced by aria-labelledby`,
        );
      }
      const roleDialogs = src.match(/role="dialog"/g) ?? [];
      assert.equal(
        tags.length >= roleDialogs.length,
        true,
        `${path.basename(file)} has role="dialog" without aria-modal="true"`,
      );
    }
    assert.ok(dialogCount >= 5, `Expected at least 5 accessible dialogs, found ${dialogCount}`);
  });

  it('ensures zero positive tabIndex values exist in src/ (preserves natural keyboard tab order)', () => {
    for (const file of sourceFiles) {
      const src = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(
        src,
        /tabIndex=\{\s*[1-9]\d*\s*\}|tabindex=["'][1-9]/i,
        `${path.basename(file)} must not use positive tabIndex`,
      );
    }
  });

  it('ensures every role="region" chart container has an aria-label and paired sr-only tables use caption + th scope="col"', () => {
    let regionCount = 0;
    let srTableCount = 0;
    for (const file of sourceFiles) {
      const src = fs.readFileSync(file, 'utf8');
      const regions = src.match(/<div\b[^>]*role="region"[^>]*>/g) ?? [];
      for (const region of regions) {
        regionCount += 1;
        assert.match(
          region,
          /aria-label=/,
          `${path.basename(file)} role="region" missing aria-label: ${region}`,
        );
      }

      const srTables = src.match(/<table\b[^>]*className="sr-only"[\s\S]*?<\/table>/g) ?? [];
      for (const tbl of srTables) {
        srTableCount += 1;
        assert.match(tbl, /<caption>[\s\S]+?<\/caption>/, `${path.basename(file)} sr-only table missing <caption>`);
        assert.match(tbl, /<thead>/, `${path.basename(file)} sr-only table missing <thead>`);
        assert.match(tbl, /<th scope="col">/, `${path.basename(file)} sr-only table missing <th scope="col">`);
      }
    }
    assert.ok(regionCount >= 6, `Expected at least 6 labeled chart regions, found ${regionCount}`);
    assert.ok(srTableCount >= 3, `Expected at least 3 accessible sr-only data tables, found ${srTableCount}`);
  });
});
