import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  AnalyticsTab,
  HISTORICAL_EXPORT_YEARS,
  buildCommuterHourlySignature,
  buildHistoricalSeriesCsv,
  computeCommuterSignatureMetrics,
} from '../src/components/AnalyticsTab';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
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
// Fixtures & minimal React 19 / DOM helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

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

function renderAnalyticsTab(
  overrides: Partial<{ isDark: boolean; cardBgClass: string }> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const props = {
    isDark: overrides.isDark ?? true,
    cardBgClass: overrides.cardBgClass ?? 'bg-slate-900 border-white/10 text-white',
  };
  return withGlobals(
    {
      window: {
        location: {
          search: `?lang=${lang}`,
          href: `https://fb.netdev.be/analytics?lang=${lang}`,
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
          React.createElement(AnalyticsTab, props),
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

function createAnalyticsHarness(initialLang: SupportedLang = DEFAULT_LANG) {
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
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const render = (
    props: { isDark: boolean; cardBgClass: string },
    lang?: SupportedLang,
  ): React.ReactNode => {
    if (lang) ctxValue = makeI18nValue(lang);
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
      tree = AnalyticsTab(props) as React.ReactNode;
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

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AnalyticsTab pure helpers', () => {
  it('HISTORICAL_EXPORT_YEARS covers 2019 through 2026 in order', () => {
    assert.deepEqual(
      [...HISTORICAL_EXPORT_YEARS],
      ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026'],
    );
  });

  it('buildCommuterHourlySignature returns 24 scaled hours with peak commuter hours and safe fallbacks', () => {
    const profile = buildCommuterHourlySignature(50000, 20000);
    assert.equal(profile.length, 24);
    assert.equal(profile[0].hour, '00:00');
    assert.equal(profile[23].hour, '23:00');

    const weekdaySum = profile.reduce((s, p) => s + p.weekday, 0);
    const weekendSum = profile.reduce((s, p) => s + p.weekend, 0);
    assert.ok(Math.abs(weekdaySum - 50000) < 50, `Expected weekday sum near 50000, got ${weekdaySum}`);
    assert.ok(Math.abs(weekendSum - 20000) < 50, `Expected weekend sum near 20000, got ${weekendSum}`);

    // Morning peak at 08:00 exceeds midday 12:00 for weekday commuters
    assert.ok(profile[8].weekday > profile[12].weekday);
    // Weekend leisure peaks around midday (12:00) over early morning (07:00)
    assert.ok(profile[12].weekend > profile[7].weekend);

    // Invalid inputs fall back cleanly to defaults (41848 / 23445)
    const fallbackZero = buildCommuterHourlySignature(0, -100);
    const fallbackNaN = buildCommuterHourlySignature(Number.NaN, Number.POSITIVE_INFINITY);
    assert.deepEqual(fallbackZero, fallbackNaN);
    assert.ok(fallbackZero[8].weekday > 0);
    assert.ok(fallbackZero[12].weekend > 0);
  });

  it('computeCommuterSignatureMetrics computes ratio, shares, peakDay, and handles empty/invalid inputs', () => {
    const days = [
      { day: 'Mon', count: 40000 },
      { day: 'Tue', count: 48000 },
      { day: 'Wed', count: 42000 },
      { day: 'Sat', count: 24000 },
      { day: 'Sun', count: 20000 },
    ];
    const metrics = computeCommuterSignatureMetrics(days, 40000, 20000);
    assert.equal(metrics.commuterRatio, 2);
    assert.equal(metrics.weekdaySharePct, 83.3);
    assert.equal(metrics.weekendSharePct, 16.7);
    assert.deepEqual(metrics.peakDay, { day: 'Tue', count: 48000 });

    const fallback = computeCommuterSignatureMetrics([], Number.NaN, 0);
    assert.ok(Number.isFinite(fallback.commuterRatio) && fallback.commuterRatio > 0);
    assert.equal(
      Math.round((fallback.weekdaySharePct + fallback.weekendSharePct) * 10) / 10,
      100,
    );
    assert.deepEqual(fallback.peakDay, { day: 'Tue', count: 45210 });
  });

  it('buildHistoricalSeriesCsv emits RFC-4180 CRLF CSV, neutralizes formulas, and appends totals', () => {
    const rows = [
      { month: 'Jan', '2019': 100, '2020': 200, '2026': 500 },
      { month: '=SUM(1+1)', '2019': 50, '2020': null, '2026': undefined },
    ];
    const csvWithComputedTotals = buildHistoricalSeriesCsv(rows);
    assert.ok(csvWithComputedTotals.endsWith('\r\n'));
    const lines = csvWithComputedTotals.trimEnd().split('\r\n');
    assert.equal(lines.length, 4);
    assert.equal(lines[0], 'month,2019,2020,2021,2022,2023,2024,2025,2026');
    assert.equal(lines[1], 'Jan,100,200,,,,,,500');
    // Formula neutralization prefixes '=' with a single quote
    assert.ok(lines[2].startsWith("'=SUM(1+1),50,,"));
    assert.equal(lines[3], 'Annual Total,150,200,0,0,0,0,0,500');

    // Explicit perYearTotals override computed sums
    const csvWithOverrides = buildHistoricalSeriesCsv(rows, [
      { year: '2019', total: 999 },
      { year: '2026', total: 12345 },
    ]);
    const overrideLines = csvWithOverrides.trimEnd().split('\r\n');
    // Years absent from perYearTotals (e.g. 2020 = 200) fall back to summed row values
    assert.equal(overrideLines[3], 'Annual Total,999,200,0,0,0,0,0,12345');

    // Empty rows still produce header + Annual Total
    const emptyCsv = buildHistoricalSeriesCsv([]);
    const emptyLines = emptyCsv.trimEnd().split('\r\n');
    assert.equal(emptyLines.length, 2);
    assert.equal(emptyLines[1], 'Annual Total,0,0,0,0,0,0,0,0');
  });
});

describe('AnalyticsTab SSR rendering, theme, a11y landmarks, and i18n', () => {
  it('renders heading, KPI cards, year chips, CSV actions, 6 chart regions, and sr-only data table', () => {
    const html = renderAnalyticsTab({ isDark: true });

    assert.match(html, /<h1[^>]*>/);
    assert.ok(html.includes(escapeHtml(translate('en', 'analyticsMainTitle'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'analyticsExportCsv'))));
    assert.ok(html.includes('href="/api/export.csv"'));
    assert.ok(html.includes('download="brussels-bike-counters-live.csv"'));

    // 8 year chips with aria-pressed
    for (const yr of HISTORICAL_EXPORT_YEARS) {
      assert.ok(html.includes(`>${yr}`), `Missing year chip ${yr}`);
    }
    const pressedCount = (html.match(/aria-pressed="true"/g) ?? []).length;
    assert.equal(pressedCount, 5); // 2022..2026 initially active

    // All 6 chart regions have role="region" and matching aria-label
    const regionCount = (html.match(/role="region"/g) ?? []).length;
    assert.equal(regionCount, 6);
    for (const key of [
      'analyticsPanel1Title',
      'analyticsPanel2Title',
      'analyticsPanel3Title',
      'analyticsPanel4Title',
      'analyticsPanel5Title',
      'analyticsPanel6Title',
    ] as const) {
      assert.ok(
        html.includes(`aria-label="${escapeHtml(translate('en', key))}"`),
        `Missing region aria-label for ${key}`,
      );
    }

    // Accessible sr-only summary table for Diagram 1
    assert.ok(html.includes('<table class="sr-only">'));
    assert.ok(html.includes('<caption>'));
    assert.ok(html.includes('<th scope="col">2024</th>'));
    assert.ok(html.includes('<th scope="col">2025</th>'));
    assert.ok(html.includes('<th scope="col">2026</th>'));

    // Accessible select & range input
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'counterSelectAria'))}"`));
    assert.ok(html.includes(`aria-label="${escapeHtml(translate('en', 'analyticsTempSimTitle'))}"`));
    assert.ok(html.includes('min="-15"'));
    assert.ok(html.includes('max="55"'));
  });

  it('switches dark vs light styling classes cleanly', () => {
    const darkHtml = renderAnalyticsTab({ isDark: true });
    const lightHtml = renderAnalyticsTab({
      isDark: false,
      cardBgClass: 'bg-white border-slate-200 text-slate-900',
    });
    assert.ok(darkHtml.includes('bg-slate-950/80'));
    assert.ok(lightHtml.includes('bg-slate-50 border-slate-200'));
    assert.ok(!lightHtml.includes('bg-slate-950/80'));
  });

  it('renders localized strings across EN, FR, and NL', () => {
    for (const lang of SUPPORTED_LANGS) {
      const html = renderAnalyticsTab({}, lang);
      assert.ok(
        html.includes(escapeHtml(translate(lang, 'analyticsMainTitle'))),
        `Missing analyticsMainTitle for ${lang}`,
      );
      assert.ok(
        html.includes(escapeHtml(translate(lang, 'analyticsExportCsv'))),
        `Missing analyticsExportCsv for ${lang}`,
      );
      assert.ok(
        html.includes(escapeHtml(translate(lang, 'analyticsTempSimTitle'))),
        `Missing analyticsTempSimTitle for ${lang}`,
      );
    }
  });
});

describe('AnalyticsTab interactive controls, keyboard nav, and edge states', () => {
  it('toggles year selector chips including empty-selection edge case', () => {
    const spy = makeTrackSpy();
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);
      const getYearBtn = (t: React.ReactNode, yr: string) =>
        findElements(
          t,
          (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined && extractText(el).includes(yr),
        )[0];

      // Toggle 2019 on
      assert.equal(getYearBtn(tree, '2019').props['aria-pressed'], false);
      (getYearBtn(tree, '2019').props.onClick as () => void)();
      tree = harness.render(props);
      assert.equal(getYearBtn(tree, '2019').props['aria-pressed'], true);
      assert.deepEqual(spy.events.at(-1), {
        name: 'analytics_interact',
        params: { action: 'year_toggle', filter_value: '2019_on' },
      });

      // Toggle all active years off -> still renders without crashing (empty filter shows all series)
      for (const yr of ['2026', '2025', '2024', '2023', '2022', '2019']) {
        (getYearBtn(tree, yr).props.onClick as () => void)();
        tree = harness.render(props);
        assert.equal(getYearBtn(tree, yr).props['aria-pressed'], false);
      }
      assert.equal(spy.events.at(-1)?.params.filter_value, '2019_off');
      assert.equal(findElements(tree, (el) => el.props.role === 'region').length, 6);
    });

    harness.unmount();
  });

  it('exports historical CSV via Blob/anchor click, shows confirmation, and tracks live CSV link', () => {
    const spy = makeTrackSpy();
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    const createdLinks: Array<{ href: string; download: string; clicked: boolean }> = [];
    let revokedUrl: string | null = null;
    const scheduledCbs: Array<{ fn: () => void; ms: number }> = [];
    const origSetTimeout = globalThis.setTimeout;

    const mockDocument = {
      createElement: () => {
        const el = { href: '', download: '', clicked: false, click() { this.clicked = true; } };
        createdLinks.push(el);
        return el;
      },
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
    };
    const mockUrl = {
      createObjectURL: () => 'blob:mock-analytics-csv',
      revokeObjectURL: (u: string) => {
        revokedUrl = u;
      },
    };

    withGlobals(
      {
        window: { location: { search: '' }, ndTrack: spy.ndTrack },
        document: mockDocument,
        URL: mockUrl,
        setTimeout: (fn: () => void, ms = 0) => {
          scheduledCbs.push({ fn, ms });
          return scheduledCbs.length;
        },
        clearTimeout: () => {},
      },
      () => {
        let tree = harness.render(props);
        const exportBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes(translate('en', 'analyticsExportCsv')),
        )[0];
        assert.ok(exportBtn);
        (exportBtn.props.onClick as () => void)();

        assert.equal(createdLinks.length, 1);
        assert.equal(createdLinks[0].clicked, true);
        assert.equal(createdLinks[0].href, 'blob:mock-analytics-csv');
        assert.match(createdLinks[0].download, /^brussels-cycling-2019-2026-series-\d{4}-\d{2}-\d{2}\.csv$/);
        assert.equal(revokedUrl, null, 'object URL must not be revoked synchronously before download starts');
        const revokeTimer = scheduledCbs.find((t) => t.ms === 1000);
        const labelTimer = scheduledCbs.find((t) => t.ms === 2500);
        assert.ok(revokeTimer);
        assert.ok(labelTimer);
        revokeTimer.fn();
        assert.equal(revokedUrl, 'blob:mock-analytics-csv');
        assert.deepEqual(spy.events.at(-1), {
          name: 'data_export',
          params: { export_format: 'csv_history', tab_name: 'analytics' },
        });

        tree = harness.render(props);
        assert.ok(extractText(tree).includes(translate('en', 'analyticsExportedCsv')));

        // Clearing timeout reverts label
        labelTimer.fn();
        tree = harness.render(props);
        assert.ok(extractText(tree).includes(translate('en', 'analyticsExportCsv')));

        // Live CSV link tracks export_format: csv_live
        const liveCsvLink = findElements(
          tree,
          (el) => el.type === 'a' && el.props.href === '/api/export.csv',
        )[0];
        assert.ok(liveCsvLink);
        (liveCsvLink.props.onClick as () => void)();
        assert.deepEqual(spy.events.at(-1), {
          name: 'data_export',
          params: { export_format: 'csv_live', tab_name: 'analytics' },
        });
      },
    );

    globalThis.setTimeout = origSetTimeout;
    harness.unmount();
  });

  it('switches commuter signature tabs via click and roving keyboard navigation', () => {
    const spy = makeTrackSpy();
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);
      const getTabs = (t: React.ReactNode) => {
        const list = findElements(
          t,
          (el) => el.props.role === 'tablist' && el.props['aria-label'] === translate('en', 'analyticsPanel5Title'),
        )[0];
        assert.ok(list);
        return findElements(list, (el) => el.props.role === 'tab');
      };

      let tabs = getTabs(tree);
      assert.equal(tabs.length, 2);
      assert.equal(tabs[0].props['aria-selected'], true);
      assert.equal(tabs[0].props.tabIndex, 0);
      assert.equal(tabs[1].props.tabIndex, -1);

      // Clicking already-selected daily tab does not emit duplicate analytics event
      (tabs[0].props.onClick as () => void)();
      assert.equal(spy.events.length, 0);

      // ArrowRight switches to hourly and focuses target tab
      const tabStubs = [0, 1].map(() => ({ focused: false, focus() { this.focused = true; } }));
      const rightEvt = makeRovingEvent('ArrowRight', tabStubs);
      (tabs[0].props.onKeyDown as (e: unknown) => void)(rightEvt.event);
      assert.equal(rightEvt.wasPrevented(), true);
      assert.equal(tabStubs[1].focused, true);

      tree = harness.render(props);
      tabs = getTabs(tree);
      assert.equal(tabs[1].props['aria-selected'], true);
      assert.ok(extractText(tree).includes(translate('en', 'analyticsPanel5SubHourly')));
      assert.deepEqual(spy.events.at(-1), {
        name: 'analytics_interact',
        params: { action: 'commuter_view', filter_value: 'hourly' },
      });

      // Home jumps back to daily; End jumps to hourly; ArrowLeft wraps to daily
      const homeEvt = makeRovingEvent('Home', tabStubs);
      (tabs[1].props.onKeyDown as (e: unknown) => void)(homeEvt.event);
      assert.equal(homeEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);

      const endEvt = makeRovingEvent('End', tabStubs);
      (tabs[0].props.onKeyDown as (e: unknown) => void)(endEvt.event);
      assert.equal(endEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getTabs(tree);
      assert.equal(tabs[1].props['aria-selected'], true);

      const leftEvt = makeRovingEvent('ArrowLeft', tabStubs);
      (tabs[1].props.onKeyDown as (e: unknown) => void)(leftEvt.event);
      assert.equal(leftEvt.wasPrevented(), true);
      tree = harness.render(props);
      tabs = getTabs(tree);
      assert.equal(tabs[0].props['aria-selected'], true);
      assert.ok(extractText(tree).includes(translate('en', 'analyticsPanel5SubDaily')));
    });

    harness.unmount();
  });

  it('exercises all 8 temperature simulator brackets and deduplicates analytics tracking', () => {
    const spy = makeTrackSpy();
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    const brackets: Array<{ temp: number; expectedPct: string }> = [
      { temp: -20, expectedPct: '-50%' }, // Freezing capped at -50%
      { temp: 5, expectedPct: '-8%' },    // Cold
      { temp: 15, expectedPct: '+20%' },  // Mild
      { temp: 21, expectedPct: '+27%' },  // Optimal
      { temp: 30, expectedPct: '+30%' },  // Summer
      { temp: 36, expectedPct: '+16%' },  // Hot
      { temp: 40, expectedPct: '-20%' },  // Heatwave
      { temp: 65, expectedPct: '-75%' },  // Extreme heat capped at -75%
    ];

    withGlobals({ window: { location: { search: '' }, ndTrack: spy.ndTrack } }, () => {
      let tree = harness.render(props);
      const getSlider = (t: React.ReactNode) =>
        findElements(t, (el) => el.type === 'input' && el.props.type === 'range')[0];

      for (const b of brackets) {
        (getSlider(tree).props.onChange as (e: unknown) => void)({ target: { value: String(b.temp) } });
        tree = harness.render(props);
        const text = extractText(tree);
        assert.ok(
          text.includes(b.expectedPct),
          `Expected ${b.expectedPct} at ${b.temp}C`,
        );
      }

      // Commit analytics deduplicates across pointerUp / keyUp / blur for same temp
      const slider = getSlider(tree);
      (slider.props.onPointerUp as (e: unknown) => void)({ target: { value: '35' } });
      (slider.props.onKeyUp as (e: unknown) => void)({ target: { value: '35' } });
      (slider.props.onBlur as (e: unknown) => void)({ target: { value: '35' } });
      assert.equal(spy.events.length, 1);
      assert.deepEqual(spy.events[0], {
        name: 'analytics_interact',
        params: { action: 'temp_sim', filter_value: '35c' },
      });
    });

    harness.unmount();
  });

  it('switches isolated station via select and re-fetches 30-day backfill stats', async () => {
    const spy = makeTrackSpy();
    const fetchedUrls: string[] = [];
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    const mockFetch = (url: string) => {
      fetchedUrls.push(url);
      if (url.includes('/api/bike-history-query')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              data: [
                { count: 2000, count_date: '2026-09-01' },
                { count: 4000, count_date: '2026-09-02' },
                { count: 0, count_date: '2026-09-03' }, // ignored
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({}),
      });
    };

    await withGlobalsAsync(
      { window: { location: { search: '' }, ndTrack: spy.ndTrack }, fetch: mockFetch },
      async () => {
        let tree = harness.render(props);
        await flushMicrotasks();
        tree = harness.render(props);
        assert.ok(fetchedUrls.some((u) => u.includes('featureID=CB1142')));
        assert.ok(extractText(tree).includes('3,000'));
        assert.ok(extractText(tree).includes('4,000'));

        const select = findElements(
          tree,
          (el) => el.type === 'select' && el.props['aria-label'] === translate('en', 'counterSelectAria'),
        )[0];
        assert.ok(select);
        const options = findElements(select, (el) => el.type === 'option');
        assert.equal(options.length, 18);

        (select.props.onChange as (e: unknown) => void)({ target: { value: 'CB1101' } });
        tree = harness.render(props);
        await flushMicrotasks();
        assert.ok(fetchedUrls.some((u) => u.includes('featureID=CB1101')));
        assert.deepEqual(spy.events.at(-1), {
          name: 'analytics_interact',
          params: { action: 'station_isolator', filter_value: 'cb1101' },
        });
      },
    );

    harness.unmount();
  });
});

describe('AnalyticsTab async fetch guards and fallback resilience', () => {
  it('accepts v2-verified-2026 aggregated stats and rejects legacy schema or non-JSON responses', async () => {
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    // Legacy schemaVersion should be ignored
    const legacyHarness = createAnalyticsHarness('en');
    await withGlobalsAsync(
      {
        window: { location: { search: '' } },
        fetch: (url: string) => {
          if (url === '/api/aggregated-stats') {
            return Promise.resolve({
              ok: true,
              headers: { get: () => 'application/json' },
              json: () =>
                Promise.resolve({
                  schemaVersion: 'v1-legacy',
                  ytdTotal: 111,
                  dottedScatterData: [],
                }),
            });
          }
          return Promise.resolve({ ok: false, headers: { get: () => 'text/plain' } });
        },
      },
      async () => {
        legacyHarness.render(props);
        await flushMicrotasks();
        const tree = legacyHarness.render(props);
        assert.ok(!extractText(tree).includes('111 bikes'));
      },
    );
    legacyHarness.unmount();

    // Valid v2-verified-2026 payload + corridors + bike-data + object-map backfill
    const validHarness = createAnalyticsHarness('en');
    await withGlobalsAsync(
      {
        window: { location: { search: '' } },
        fetch: (url: string) => {
          if (url === '/api/aggregated-stats') {
            return Promise.resolve({
              ok: true,
              headers: { get: () => 'application/json; charset=utf-8' },
              json: () =>
                Promise.resolve({
                  schemaVersion: 'v2-verified-2026',
                  asOfDate: '2026-09-15',
                  ytdTotal: 9999000,
                  projectedFullYear: 14000000,
                  dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2024': 10, '2025': 20, '2026': 30 }],
                  perYearTotals: [{ year: '2026', total: 9999000 }],
                  dayOfWeekAverage: [{ day: 'Tue', count: 50000, fill: '#3b82f6' }],
                  weekdayAvg: 50000,
                  weekendAvg: 25000,
                }),
            });
          }
          if (url === '/api/bike-data') {
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ data: { CB1142: { day_cnt: 7777, hour_cnt: 888, year_cnt: 900000 } } }),
            });
          }
          if (url === '/api/corridors') {
            return Promise.resolve({
              ok: true,
              headers: { get: () => 'application/json' },
              json: () =>
                Promise.resolve({
                  source: 'api-live',
                  regionalTotals: { dayCount: 55000 },
                  corridors: [
                    {
                      id: 'eu-quarter',
                      name: 'EU Quarter',
                      description: 'Central spine',
                      activeStations: 3,
                      totalStations: 3,
                      totalDayCount: 55000,
                      totalHourCount: 4200,
                      shareOfRegionPct: 100,
                    },
                  ],
                }),
            });
          }
          if (url.includes('/api/bike-history-query')) {
            return Promise.resolve({
              ok: true,
              json: () =>
                Promise.resolve({
                  '2026-09-10': { count: 5100, date: '2026-09-10' },
                }),
            });
          }
          return Promise.reject(new Error('unexpected url'));
        },
      },
      async () => {
        validHarness.render(props);
        await flushMicrotasks();
        const tree = validHarness.render(props);
        const text = extractText(tree);
        assert.ok(text.includes('9,999,000'));
        assert.ok(text.includes('api-live'));
        assert.ok(text.includes('7,777'));
        assert.ok(text.includes('888'));
        assert.ok(text.includes('5,100'));
      },
    );
    validHarness.unmount();
  });

  it('survives rejected fetches cleanly without throwing', async () => {
    const harness = createAnalyticsHarness('en');
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10 text-white' };

    await withGlobalsAsync(
      {
        window: { location: { search: '' } },
        fetch: () => Promise.reject(new Error('network offline')),
      },
      async () => {
        harness.render(props);
        await flushMicrotasks();
        const tree = harness.render(props);
        assert.equal(findElements(tree, (el) => el.props.role === 'region').length, 6);
        assert.ok(extractText(tree).includes('baseline'));
      },
    );

    harness.unmount();
  });
});

describe('AnalyticsTab source-level accessibility and safety invariants', () => {
  const srcPath = path.join(process.cwd(), 'src', 'components', 'AnalyticsTab.tsx');
  const src = fs.readFileSync(srcPath, 'utf8');

  it('avoids dangerouslySetInnerHTML and labels every chart region', () => {
    assert.ok(!src.includes('dangerouslySetInnerHTML'));
    const regionMatches = src.match(/role="region"/g) ?? [];
    assert.ok(regionMatches.length >= 6);
  });

  it('gives explicit aria-labels to interactive range and select controls', () => {
    assert.match(src, /<select[\s\S]*?aria-label=/);
    assert.match(src, /<input[\s\S]*?type="range"[\s\S]*?aria-label=/);
  });
});
