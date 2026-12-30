import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { CounterDetails } from '../src/components/CounterDetails';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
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

(globalThis as Record<string, unknown>).__A11Y_LIFT_REACT__ = React;

const MAP_STUB_LOADER = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'leaflet/dist/leaflet.css') {
    return { url: 'stub:a11y-leaflet-css', shortCircuit: true };
  }
  if (specifier === 'leaflet') {
    return { url: 'stub:a11y-leaflet', shortCircuit: true };
  }
  if (specifier === 'react-leaflet') {
    return { url: 'stub:a11y-react-leaflet', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === 'stub:a11y-leaflet-css') {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (url === 'stub:a11y-leaflet') {
    return {
      format: 'module',
      source: 'export default { divIcon(opts) { return { options: opts }; } };',
      shortCircuit: true,
    };
  }
  if (url === 'stub:a11y-react-leaflet') {
    const names = ['MapContainer', 'TileLayer', 'Marker', 'Popup', 'CircleMarker'];
    const lines = [
      'const React = globalThis.__A11Y_LIFT_REACT__;',
      ...names.map((n) => \`export function \${n}(props) { return React.createElement('div', { 'data-leaflet-stub': '\${n}' }, props.children); }\`),
    ];
    return { format: 'module', source: lines.join('\\n'), shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(MAP_STUB_LOADER)}`);

const { MapTab } = await import('../src/components/MapTab');

// ---------------------------------------------------------------------------
// Shared deterministic hook runner & tree helpers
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

function createComponentHarness<P>(Component: (props: P) => unknown) {
  const states: unknown[] = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const refs: Array<{ current: unknown }> = [];
  const effects: Array<{ fn: () => unknown; deps: readonly unknown[] | undefined; cleanup?: () => void }> = [];
  const i18nVal = makeI18nValue();

  const internals = (React as unknown as Record<string, Record<string, unknown>>)
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(props: P) {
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
      tree = Component(props) as React.ReactElement;
    } finally {
      internals.H = prevDispatcher;
    }
    for (const run of pending) run();
    return tree;
  }

  function cleanup() {
    for (const eff of effects) {
      eff?.cleanup?.();
    }
  }

  return { render, cleanup };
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

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (React.isValidElement(node)) {
    return extractText((node.props as Record<string, unknown>).children);
  }
  return '';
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

async function flushAsync(ms = 20): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function makeJsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
  };
}

// ---------------------------------------------------------------------------
// CounterDetails a11y, keyboard & retry UX lift
// ---------------------------------------------------------------------------

describe('CounterDetails — a11y tabpanel linkage, live region & error retry UX', () => {
  it('wires preset range tabs to counter-history-panel tabpanel with aria-busy and live region', () => {
    const html = renderWithI18n(
      React.createElement(CounterDetails, {
        counterId: STATIONS[0].id,
        onClose: () => {},
        isDark: true,
      })
    );

    assert.match(html, /id="counter-preset-tab-7d"[^>]*aria-controls="counter-history-panel"/);
    assert.match(html, /id="counter-preset-tab-30d"[^>]*aria-selected="true"[^>]*aria-controls="counter-history-panel"/);
    assert.match(html, /id="counter-preset-tab-90d"[^>]*aria-controls="counter-history-panel"/);
    assert.match(
      html,
      /id="counter-history-panel"[^>]*role="tabpanel"[^>]*aria-labelledby="counter-preset-tab-30d"[^>]*aria-busy="true"/
    );
    assert.match(html, /role="status"[^>]*aria-live="polite"[^>]*data-testid="counter-details-live-region"/);
  });

  it('announces preset changes and retries failed history fetches cleanly from the alert button', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      if (calls <= 2) {
        return makeJsonResponse({ error: 'upstream down' }, false, 503);
      }
      return makeJsonResponse({
        data: [
          { count_date: '2026-09-01', count: 1200 },
          { count_date: '2026-09-02', count: 1450 },
        ],
      });
    };

    const harness = createComponentHarness(CounterDetails);
    const props = { counterId: 'CB1142', onClose: () => {}, isDark: false };

    await withGlobalsAsync({ fetch: mockFetch }, async () => {
      harness.render(props);
      await flushAsync(400);

      let tree = harness.render(props);
      const alerts = findElements(tree, (el) => el.props.role === 'alert');
      assert.equal(alerts.length, 1, 'Expected role="alert" when history fails');

      const retryButtons = findElements(
        alerts[0],
        (el) => el.type === 'button' && extractText(el).includes(translate('en', 'errorBoundaryRetry'))
      );
      assert.equal(retryButtons.length, 1, 'Expected Retry button inside history error alert');

      // Trigger retry -> should re-fetch and recover cleanly
      (retryButtons[0].props.onClick as () => void)();
      tree = harness.render(props);
      await flushAsync(50);

      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.props.role === 'alert').length,
        0,
        'Expected alert to clear after successful retry'
      );
      const panel = findElements(tree, (el) => el.props.id === 'counter-history-panel')[0];
      assert.equal(panel.props['aria-busy'], false);

      // Switch preset to 7d and confirm live region announcement updates
      const tab7d = findElements(tree, (el) => el.props.id === 'counter-preset-tab-7d')[0];
      (tab7d.props.onClick as () => void)();
      tree = harness.render(props);
      const liveRegion = findElements(
        tree,
        (el) => el.props['data-testid'] === 'counter-details-live-region'
      )[0];
      assert.ok(extractText(liveRegion).includes(translate('en', 'counterLast7d')));
      assert.ok(calls >= 3);
    });

    harness.cleanup();
  });
});

// ---------------------------------------------------------------------------
// AnalyticsTab a11y, tables, tabpanel linkage, slider & backfill error retry
// ---------------------------------------------------------------------------

describe('AnalyticsTab — semantic groups, sr-only tables, slider valuetext & backfill retry', () => {
  it('exposes year filter group, commuter tabpanel linkage, sr-only summary tables, and range aria-valuetext', () => {
    const html = renderWithI18n(
      React.createElement(AnalyticsTab, { isDark: false, cardBgClass: 'bg-white border-slate-200' })
    );

    assert.match(html, /role="group"[^>]*aria-label="Compare Years:"/);
    assert.match(html, /id="commuter-tab-daily"[^>]*aria-controls="commuter-signature-panel"/);
    assert.match(html, /id="commuter-tab-hourly"[^>]*aria-controls="commuter-signature-panel"/);
    assert.match(
      html,
      /id="commuter-signature-panel"[^>]*role="tabpanel"[^>]*aria-labelledby="commuter-tab-daily"/
    );

    // At least 4 sr-only summary tables in daily view: Panel 1, Panel 4, Panel 5 (daily), Panel 6
    const srTables = html.match(/<table class="sr-only">/g) ?? [];
    assert.ok(srTables.length >= 4, `Expected >= 4 sr-only tables, found ${srTables.length}`);
    assert.ok(html.includes(translate('en', 'a11yCorridorColumn')));
    assert.ok(html.includes(translate('en', 'a11yShareColumn')));

    // Temperature simulator slider ARIA value metadata
    assert.match(html, /aria-valuemin="-15"/);
    assert.match(html, /aria-valuemax="55"/);
    assert.match(html, /aria-valuenow="21"/);
    assert.match(html, /aria-valuetext="\+21°C, Shift: \+/);
  });

  it('switches commuter panel to hourly sr-only table and recovers Station Isolator backfill on retry', async () => {
    let historyCalls = 0;
    const mockFetch = async (url: string) => {
      if (url.includes('/api/bike-history-query')) {
        historyCalls += 1;
        if (historyCalls <= 2) {
          return makeJsonResponse({ error: 'temporary' }, false, 500);
        }
        return makeJsonResponse({
          data: [{ count_date: '2026-09-01', count: 3200 }],
        });
      }
      return makeJsonResponse({}, false, 404);
    };

    const harness = createComponentHarness(AnalyticsTab);
    const props = { isDark: true, cardBgClass: 'bg-slate-900 border-white/10' };

    await withGlobalsAsync({ fetch: mockFetch }, async () => {
      harness.render(props);
      await flushAsync(400);

      let tree = harness.render(props);
      const errorBox = findElements(
        tree,
        (el) => el.props['data-testid'] === 'station-isolator-error'
      );
      assert.equal(errorBox.length, 1, 'Expected station isolator error alert on failed backfill fetch');

      const retryBtn = findElements(errorBox[0], (el) => el.type === 'button')[0];
      (retryBtn.props.onClick as () => void)();
      tree = harness.render(props);
      await flushAsync(50);

      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.props['data-testid'] === 'station-isolator-error').length,
        0,
        'Expected station isolator error alert to clear after retry succeeds'
      );

      // Switch commuter tab to hourly and confirm tabpanel aria-labelledby + weekday/weekend table
      const hourlyTab = findElements(tree, (el) => el.props.id === 'commuter-tab-hourly')[0];
      (hourlyTab.props.onClick as () => void)();
      tree = harness.render(props);

      const tabPanel = findElements(tree, (el) => el.props.id === 'commuter-signature-panel')[0];
      assert.equal(tabPanel.props['aria-labelledby'], 'commuter-tab-hourly');

      const srTables = findElements(
        tree,
        (el) => el.type === 'table' && el.props.className === 'sr-only'
      );
      const hourlyTableText = srTables.map(extractText).join(' ');
      assert.ok(hourlyTableText.includes(translate('en', 'a11yWeekdayColumn')));
      assert.ok(hourlyTableText.includes(translate('en', 'a11yWeekendColumn')));
      assert.ok(hourlyTableText.includes('08:00'));
    });

    harness.cleanup();
  });
});

// ---------------------------------------------------------------------------
// MapTab keyboard Escape, aria-controls, live announcements & live-data retry
// ---------------------------------------------------------------------------

describe('MapTab — aria-controls, metric announcement, Escape clear, aria-pressed & live-data retry', () => {
  it('wires metric/layer tabs to interactive-map-region and marks selected quick-jump station aria-pressed', () => {
    const selectedId = STATIONS[0].id;
    const html = renderWithI18n(
      React.createElement(MapTab, {
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10',
        selectedCounterId: selectedId,
      })
    );

    assert.match(html, /id="interactive-map-region"[^>]*role="region"/);
    assert.match(html, /id="map-metric-tab-day"[^>]*aria-controls="interactive-map-region"/);
    assert.match(html, /id="map-layer-tab-google-streets"[^>]*aria-controls="interactive-map-region"/);

    // Quick-jump list marks selectedCounterId as pressed
    const pressedMatches = html.match(/aria-pressed="true"/g) ?? [];
    assert.ok(pressedMatches.length >= 2, 'Expected selected station chip to expose aria-pressed="true"');
  });

  it('announces the target metric on ArrowRight, clears search on Escape, and retries failed /api/bike-data', async () => {
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls += 1;
      if (fetchCalls <= 2) {
        return makeJsonResponse({ error: 'offline' }, false, 503);
      }
      return makeJsonResponse({
        data: { CB1142: { day_cnt: 5100, hour_cnt: 410, year_cnt: 980000 } },
      });
    };

    const harness = createComponentHarness(MapTab);
    const props = { isDark: false, cardBgClass: 'bg-white border-slate-200' };

    await withGlobalsAsync({ fetch: mockFetch }, async () => {
      harness.render(props);
      await flushAsync(400);

      let tree = harness.render(props);

      // 1) Live-data fallback notice appears with Retry button
      const liveErr = findElements(tree, (el) => el.props['data-testid'] === 'map-live-data-error');
      assert.equal(liveErr.length, 1, 'Expected map-live-data-error notice on failed /api/bike-data');

      const retryBtn = findElements(
        liveErr[0],
        (el) => el.type === 'button' && extractText(el).includes(translate('en', 'staleDataRetry'))
      )[0];
      assert.ok(retryBtn, 'Expected Retry Live Sync button inside map live-data notice');

      (retryBtn.props.onClick as () => void)();
      tree = harness.render(props);
      await flushAsync(50);
      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.props['data-testid'] === 'map-live-data-error').length,
        0,
        'Expected live-data error notice to clear after successful retry'
      );

      // 2) ArrowRight on Past Hour metric tab announces Today (not Past Hour)
      const hourTab = findElements(tree, (el) => el.props.id === 'map-metric-tab-hour')[0];
      let prevented = false;
      (hourTab.props.onKeyDown as (e: Record<string, unknown>) => void)({
        key: 'ArrowRight',
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        nativeEvent: { isComposing: false },
        preventDefault: () => {
          prevented = true;
        },
        currentTarget: {
          parentElement: {
            querySelectorAll: () => [{ focus() {} }, { focus() {} }, { focus() {} }],
          },
        },
      });
      assert.equal(prevented, true);
      tree = harness.render(props);
      const liveRegion = findElements(
        tree,
        (el) => el.props['data-testid'] === 'map-filter-live-region'
      )[0];
      assert.equal(
        extractText(liveRegion).trim(),
        `${translate('en', 'mapFlowMetricAria')}: ${translate('en', 'mapMetricToday')}`
      );

      // 3) Search input clears on Escape, ignores IME composing Escape
      const searchInput = findElements(
        tree,
        (el) => el.type === 'input' && el.props.type === 'search'
      )[0];
      (searchInput.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'nonexistent-station-xyz' },
      });
      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.props['data-testid'] === 'map-empty-state').length,
        1
      );

      // Composing Escape is ignored
      const composingInput = findElements(
        tree,
        (el) => el.type === 'input' && el.props.type === 'search'
      )[0];
      (composingInput.props.onKeyDown as (e: Record<string, unknown>) => void)({
        key: 'Escape',
        nativeEvent: { isComposing: true },
        preventDefault() {},
        stopPropagation() {},
      });
      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.type === 'input' && el.props.type === 'search')[0].props.value,
        'nonexistent-station-xyz'
      );

      // Regular Escape clears search and exits empty state
      let escPrevented = false;
      let escStopped = false;
      (findElements(tree, (el) => el.type === 'input' && el.props.type === 'search')[0].props
        .onKeyDown as (e: Record<string, unknown>) => void)({
        key: 'Escape',
        nativeEvent: { isComposing: false },
        preventDefault: () => {
          escPrevented = true;
        },
        stopPropagation: () => {
          escStopped = true;
        },
      });
      assert.equal(escPrevented, true);
      assert.equal(escStopped, true);
      tree = harness.render(props);
      assert.equal(
        findElements(tree, (el) => el.type === 'input' && el.props.type === 'search')[0].props.value,
        ''
      );
      assert.equal(
        findElements(tree, (el) => el.props['data-testid'] === 'map-empty-state').length,
        0
      );
    });

    harness.cleanup();
  });
});
