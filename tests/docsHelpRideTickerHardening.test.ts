import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DocsTab,
  patchSwaggerAccessibility,
} from '../src/components/DocsTab';
import {
  HELP_ENDPOINTS,
  HelpTab,
  toSafeHelpHref,
} from '../src/components/HelpTab';
import {
  RideabilityCard,
  SPARKLINE_HEIGHT,
  SPARKLINE_WIDTH,
  computeSparklineMetrics,
  sanitizeImpactPct,
} from '../src/components/RideabilityCard';
import {
  EcoImpactTicker,
  rankHighlightedCorridors,
  toSafeCssColor,
} from '../src/components/EcoImpactTicker';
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
import type { BrusselsWeatherReport, HourlyForecastPoint } from '../src/services/weatherEngine';
import type { CorridorIntelligenceReport, CorridorRollup } from '../src/types';

function makeI18nValue(lang: SupportedLang): I18nContextValue {
  const locale = LANG_LOCALES[lang];
  return {
    lang,
    locale,
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (num, options) => (Number.isFinite(num) ? num.toLocaleString(locale, options) : '—'),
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

function renderWithLang(element: React.ReactElement, lang: SupportedLang = DEFAULT_LANG): string {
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
    },
    () => renderToStaticMarkup(React.createElement(I18nProvider, null, element)),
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

class MockDomNode {
  tagName: string;
  id = '';
  rel = '';
  href = '';
  src = '';
  className = '';
  attrs = new Map<string, string>();
  children: MockDomNode[] = [];
  parentNode: MockDomNode | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, Set<() => void>>();

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') this.className = v;
      else if (k === 'id') this.id = v;
      else this.attrs.set(k.toLowerCase(), v);
    }
  }

  get firstChild(): MockDomNode | null {
    return this.children[0] ?? null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  addEventListener(event: string, fn: () => void): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }

  removeEventListener(event: string, fn: () => void): void {
    this.listeners.get(event)?.delete(fn);
  }

  dispatch(event: string): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) fn();
  }

  appendChild<T extends MockDomNode>(child: T): T {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  replaceWith(replacement: MockDomNode): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) {
      replacement.parentNode = this.parentNode;
      this.parentNode.children[idx] = replacement;
      this.parentNode = null;
    }
  }

  querySelectorAll(selector: string): MockDomNode[] {
    const out: MockDomNode[] = [];
    const visit = (node: MockDomNode, ancestors: MockDomNode[]) => {
      for (const child of node.children) {
        const nextAnc = [...ancestors, node];
        if (selector === 'select' && child.tagName === 'SELECT') out.push(child);
        if (
          selector === 'button.opblock-summary-control a.nostyle' &&
          child.tagName === 'A' &&
          child.className.split(/\s+/).includes('nostyle') &&
          nextAnc.some(
            (a) =>
              a.tagName === 'BUTTON' &&
              a.className.split(/\s+/).includes('opblock-summary-control'),
          )
        ) {
          out.push(child);
        }
        if (
          selector === 'button svg' &&
          child.tagName === 'SVG' &&
          nextAnc.some((a) => a.tagName === 'BUTTON')
        ) {
          out.push(child);
        }
        visit(child, nextAnc);
      }
    };
    visit(this, []);
    return out;
  }
}

class MockDocument {
  head = new MockDomNode('head');
  getElementById(id: string): MockDomNode | null {
    return this.head.children.find((c) => c.id === id) ?? null;
  }
  createElement(tag: string): MockDomNode {
    return new MockDomNode(tag);
  }
}

interface EffectRec {
  deps: readonly unknown[] | undefined;
  callback: () => void | (() => void);
  cleanup?: () => void;
}

function createDocsStateHarness(lang: SupportedLang = 'en') {
  const ctxValue = makeI18nValue(lang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const effects: EffectRec[] = [];
  let cursor = 0;

  const render = (props: { isDark: boolean; cardBgClass: string }): React.ReactNode => {
    cursor = 0;
    const pending: EffectRec[] = [];
    const prev = internals.H;
    internals.H = {
      useContext: () => ctxValue,
      useState: <T,>(initial: T | (() => T)) => {
        const idx = cursor++;
        if (!(idx in states)) {
          states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
        }
        const setState = (next: T | ((p: T) => T)) => {
          states[idx] =
            typeof next === 'function' ? (next as (p: T) => T)(states[idx] as T) : next;
        };
        return [states[idx] as T, setState] as const;
      },
      useRef: <T,>(initial: T) => {
        const idx = cursor++;
        if (!(idx in refs)) refs[idx] = { current: initial };
        return refs[idx] as { current: T };
      },
      useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        const existing = effects[idx];
        const changed =
          !existing ||
          !existing.deps ||
          !deps ||
          existing.deps.length !== deps.length ||
          existing.deps.some((v, i) => !Object.is(v, deps[i]));
        if (changed) {
          const rec: EffectRec = { deps, callback, cleanup: existing?.cleanup };
          effects[idx] = rec;
          pending.push(rec);
        }
      },
    };
    let tree: React.ReactNode;
    try {
      tree = DocsTab(props);
    } finally {
      internals.H = prev;
    }
    for (const rec of pending) {
      rec.cleanup?.();
      const cleanup = rec.callback();
      rec.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
    }
    return tree;
  };

  const unmount = () => {
    for (const rec of effects) {
      rec?.cleanup?.();
      if (rec) rec.cleanup = undefined;
    }
  };

  return { render, unmount };
}

// ---------------------------------------------------------------------------
// 1. DocsTab hardening
// ---------------------------------------------------------------------------

describe('DocsTab hardening — patchSwaggerAccessibility, script errors & landmarks', () => {
  it('patches whitespace-only select labels, ignores aria-labelledby SVGs, and guards missing parentNode/document', () => {
    const doc = new MockDocument();
    const container = new MockDomNode('div');
    const blankSelect = container.appendChild(new MockDomNode('select', { 'aria-label': '   ' }));
    const labelledSelect = container.appendChild(
      new MockDomNode('select', { 'aria-labelledby': 'srv-heading' }),
    );
    const btn = container.appendChild(
      new MockDomNode('button', { class: 'opblock-summary-control' }),
    );
    const svgWithLabelledBy = btn.appendChild(
      new MockDomNode('svg', { 'aria-labelledby': 'icon-title' }),
    );
    const orphanAnchor = new MockDomNode('a', { class: 'nostyle' });

    assert.doesNotThrow(() => patchSwaggerAccessibility(null, '   '));
    withGlobals({ document: doc }, () => {
      patchSwaggerAccessibility(container as unknown as HTMLElement, '   ');
      assert.equal(blankSelect.getAttribute('aria-label'), 'Select API server');
      assert.equal(labelledSelect.getAttribute('aria-label'), null);
      assert.equal(svgWithLabelledBy.getAttribute('aria-hidden'), null);
    });

    // Detached anchor & absent document never throw
    const detachedContainer = {
      querySelectorAll: (sel: string) =>
        sel === 'button.opblock-summary-control a.nostyle' ? [orphanAnchor] : [],
    };
    withGlobals({ document: undefined }, () => {
      assert.doesNotThrow(() =>
        patchSwaggerAccessibility(detachedContainer as unknown as HTMLElement, 'Server'),
      );
    });
  });

  it('renders accessible section/region landmarks, focus rings, and tolerates undefined cardBgClass', () => {
    const html = renderWithLang(
      React.createElement(DocsTab, {
        isDark: true,
        cardBgClass: undefined as unknown as string,
      }),
      'en',
    );
    assert.match(html, /<section[^>]*aria-label="Brussels Mobility Open Data/);
    assert.match(html, /role="region"[^>]*aria-label="/);
    assert.match(html, /focus-visible:ring-2/);
    assert.doesNotMatch(html, /\bundefined\b/);
  });

  it('transitions to role="alert" on bundle script onerror, init throw, or preset onerror', () => {
    for (const mode of ['bundle-error', 'preset-error', 'init-throw'] as const) {
      const doc = new MockDocument();
      const win: Record<string, unknown> = {};
      withGlobals({ document: doc, window: win }, () => {
        const harness = createDocsStateHarness('fr');
        harness.render({ isDark: false, cardBgClass: 'bg-white' });
        const bundle = doc.getElementById('swagger-ui-bundle-js');
        assert.ok(bundle);

        if (mode === 'bundle-error') {
          bundle.onerror?.();
        } else if (mode === 'preset-error') {
          bundle.onload?.();
          const preset = doc.getElementById('swagger-ui-standalone-preset-js');
          assert.ok(preset);
          preset.onerror?.();
        } else {
          win.SwaggerUIBundle = Object.assign(
            () => {
              throw new Error('Swagger init boom');
            },
            { presets: { apis: {} } },
          );
          win.SwaggerUIStandalonePreset = {};
          bundle.onload?.();
        }

        const rerendered = harness.render({ isDark: false, cardBgClass: 'bg-white' });
        const alerts = findElements(rerendered, (el) => el.props.role === 'alert');
        assert.equal(alerts.length, 1);
        assert.equal(alerts[0].props['aria-live'], 'assertive');
        const fallbackLinks = findElements(alerts[0], (el) => el.type === 'a');
        assert.equal(fallbackLinks.length, 1);
        assert.equal(fallbackLinks[0].props.href, '/api-docs/openapi.json');
        assert.equal(fallbackLinks[0].props.rel, 'noopener noreferrer');
        harness.unmount();
      });
    }
  });

  it('attaches and cleans up listeners when bundle script already exists without global ready, and ignores callbacks after unmount', () => {
    const doc = new MockDocument();
    const existingBundle = doc.head.appendChild(new MockDomNode('script', { id: 'swagger-ui-bundle-js' }));
    let initCount = 0;
    const win: Record<string, unknown> = {};

    withGlobals({ document: doc, window: win }, () => {
      const harness = createDocsStateHarness('en');
      harness.render({ isDark: true, cardBgClass: 'bg-slate-900' });
      assert.equal(existingBundle.listeners.get('load')?.size, 1);
      assert.equal(existingBundle.listeners.get('error')?.size, 1);

      win.SwaggerUIBundle = Object.assign(
        () => {
          initCount += 1;
        },
        { presets: { apis: {} } },
      );
      win.SwaggerUIStandalonePreset = {};

      harness.unmount();
      assert.equal(existingBundle.listeners.get('load')?.size, 0);
      assert.equal(existingBundle.listeners.get('error')?.size, 0);

      existingBundle.dispatch('load');
      assert.equal(initCount, 0);
    });
  });

  it('handles missing SwaggerUIBundle.presets.apis safely without throwing', () => {
    const doc = new MockDocument();
    const win: Record<string, unknown> = {
      SwaggerUIBundle: () => {},
      SwaggerUIStandalonePreset: {},
    };
    withGlobals({ document: doc, window: win }, () => {
      const harness = createDocsStateHarness('en');
      assert.doesNotThrow(() => {
        harness.render({ isDark: true, cardBgClass: 'bg-slate-900' });
        doc.getElementById('swagger-ui-bundle-js')?.onload?.();
      });
      harness.unmount();
    });
  });
});

// ---------------------------------------------------------------------------
// 2. HelpTab hardening
// ---------------------------------------------------------------------------

describe('HelpTab hardening — safe links, nav landmark, new-tab hint & focus rings', () => {
  it('validates endpoint URLs with toSafeHelpHref and rejects unsafe schemes or malformed inputs', () => {
    const insecureScheme = ['ht', 'tp://example.com'].join('');
    assert.equal(toSafeHelpHref('/api/weather'), '/api/weather');
    assert.equal(toSafeHelpHref(' https://bike.brussels/ '), 'https://bike.brussels/');
    assert.equal(toSafeHelpHref(insecureScheme), '#');
    assert.equal(toSafeHelpHref('//evil.example/steal'), '#');
    assert.equal(toSafeHelpHref('javascript:alert(1)'), '#');
    assert.equal(toSafeHelpHref('data:text/html,<script>alert(1)</script>'), '#');
    assert.equal(toSafeHelpHref('vbscript:msgbox(1)'), '#');
    assert.equal(toSafeHelpHref('/api/export\n.csv'), '#');
    assert.equal(toSafeHelpHref('   '), '#');
    assert.equal(toSafeHelpHref(null), '#');
    assert.equal(toSafeHelpHref(42), '#');

    const keys = new Set(HELP_ENDPOINTS.map((e) => e.labelKey));
    assert.equal(keys.size, HELP_ENDPOINTS.length);
    for (const ep of HELP_ENDPOINTS) {
      assert.notEqual(toSafeHelpHref(ep.href), '#');
    }
  });

  it('renders semantic section/nav landmarks, focus rings, undefined cardBgClass fallback, and localized new-tab hints', () => {
    const expectations: Record<SupportedLang, string> = {
      en: 'Opens in a new tab',
      fr: 'Ouvre dans un nouvel onglet',
      nl: 'Opent in een nieuw tabblad',
    };
    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderWithLang(
        React.createElement(HelpTab, {
          isDark: true,
          cardBgClass: undefined as unknown as string,
        }),
        lang,
      );
      assert.match(html, /<section[^>]*aria-label="/);
      assert.match(html, /<nav[^>]*aria-labelledby="help-endpoints-heading"/);
      assert.match(html, /<h2 id="help-endpoints-heading"/);
      assert.ok(html.includes(expectations[lang]));
      assert.equal((html.match(/aria-describedby="help-new-tab-hint"/g) ?? []).length, 7);
      assert.equal((html.match(/focus-visible:ring-2/g) ?? []).length, 8);
      assert.doesNotMatch(html, /\bundefined\b/);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. RideabilityCard hardening
// ---------------------------------------------------------------------------

describe('RideabilityCard hardening — sanitization, sparkline bounds & live regions', () => {
  it('sanitizes impactPct and guards computeSparklineMetrics against non-finite dimensions and -0', () => {
    assert.equal(sanitizeImpactPct('+12%'), '+12%');
    assert.equal(sanitizeImpactPct(' -8% '), '-8%');
    assert.equal(sanitizeImpactPct('NaN%'), '—');
    assert.equal(sanitizeImpactPct('Infinity%'), '—');
    assert.equal(sanitizeImpactPct('   '), '—');
    assert.equal(sanitizeImpactPct(null), '—');
    assert.equal(sanitizeImpactPct(12), '—');

    const metrics = computeSparklineMetrics(
      [
        {
          time: '2026-09-15T08:00',
          temperature: 15,
          precipitationProbability: -0,
          precipitation: 0,
          windSpeed: 0,
          windGusts: -0,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 80,
          rideabilityTier: 'Good',
        },
        null as unknown as HourlyForecastPoint,
      ],
      Number.NaN,
      -20,
    );
    assert.equal(metrics.points.length, 2);
    assert.ok(Object.is(metrics.maxRainPct, 0));
    assert.ok(Object.is(metrics.maxGusts, 0));
    assert.doesNotMatch(metrics.windLinePoints, /NaN|Infinity|-0\.0/);
    assert.ok(metrics.windLinePoints.includes(`${SPARKLINE_WIDTH.toFixed(1)},${(SPARKLINE_HEIGHT - 4).toFixed(1)}`));
  });

  it('handles malformed weather fields, clamps highlight rect inside viewBox, and rounds sparkline maxima in aria-label', () => {
    const corrupted: BrusselsWeatherReport = {
      city: 'Brussels',
      temperature: -0,
      apparentTemperature: 0,
      humidity: -0,
      windSpeed: -0,
      windGusts: -0,
      rain: 0,
      precipitation: 0,
      cloudCover: 0,
      weatherCode: 1,
      isDay: true,
      condition: null as unknown as string,
      impactPct: 'NaN%',
      rideabilityScore: -0,
      rideabilityTier: 'Good',
      bestRideWindow: {
        startTime: '2026-09-15T10:00',
        endTime: '2026-09-15T12:00',
        startLabel: '   ',
        endLabel: undefined as unknown as string,
        score: Number.NaN,
        tier: 'Good',
        avgTemperature: -0,
        maxPrecipitationProbability: Number.POSITIVE_INFINITY,
        maxWindGusts: -5,
        summary: '',
      },
      gearTips: [null as unknown as string, '   ', 'Bring lights'],
      hourly: [
        {
          time: 12345 as unknown as string,
          temperature: 12,
          precipitationProbability: 33.7,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 28.4,
          weatherCode: 2,
          isDay: true,
          rideabilityScore: 70,
          rideabilityTier: 'Good',
        },
        {
          time: '2026-09-15T10:00',
          temperature: 13,
          precipitationProbability: 12.2,
          precipitation: 0,
          windSpeed: 8,
          windGusts: 15,
          weatherCode: 2,
          isDay: true,
          rideabilityScore: 75,
          rideabilityTier: 'Good',
        },
      ],
      updatedAt: '   ',
      source: 'live',
      stale: false,
    };

    const html = renderWithLang(
      React.createElement(RideabilityCard, {
        weather: corrupted,
        isLoading: true,
        onRefresh: undefined as unknown as () => void,
        isDark: true,
      }),
      'en',
    );
    assert.doesNotMatch(html, /NaN|Infinity|-0°C|-0%|undefined/);
    assert.match(html, /<section[^>]*aria-label="Brussels Smart Rideability"[^>]*aria-busy="true"/);
    assert.match(html, /focus-visible:ring-2/);
    assert.match(html, /34% max rain, 28 km\/h max gusts/);
    assert.match(html, /—–—/);

    // Best-window highlight rect starts at x=260 (last point) -> width clamped to 0 (no overflow past viewBox)
    const sparkSvg = html.match(/<svg[^>]*viewBox="0 0 260 52"[\s\S]*?<\/svg>/)?.[0] ?? '';
    const highlightRect = sparkSvg.match(/<rect\b[^>]*>/)?.[0] ?? '';
    assert.match(highlightRect, /x="260"[^>]*width="0"/);
  });

  it('exposes polite live regions for loading and unavailable weather states', () => {
    const loadingHtml = renderWithLang(
      React.createElement(RideabilityCard, {
        weather: null,
        isLoading: true,
        onRefresh: () => {},
        isDark: false,
      }),
    );
    assert.match(loadingHtml, /aria-busy="true"/);
    assert.match(loadingHtml, /role="status"[^>]*aria-live="polite"/);

    const unavailableHtml = renderWithLang(
      React.createElement(RideabilityCard, {
        weather: null,
        isLoading: false,
        onRefresh: () => {},
        isDark: false,
      }),
    );
    assert.match(unavailableHtml, /aria-live="polite"/);
    assert.match(unavailableHtml, /focus-visible:ring-2/);
  });
});

// ---------------------------------------------------------------------------
// 4. EcoImpactTicker hardening
// ---------------------------------------------------------------------------

describe('EcoImpactTicker hardening — KPI bounds, safe colors & live regions', () => {
  it('validates CSS colors with toSafeCssColor and rejects injection payloads', () => {
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor('rgb(16, 185, 129)'), 'rgb(16, 185, 129)');
    assert.equal(toSafeCssColor('emerald'), 'emerald');
    assert.equal(toSafeCssColor('red; background-image: url(x)'), '#10b981');
    assert.equal(toSafeCssColor('url(javascript:alert(1))'), '#10b981');
    assert.equal(toSafeCssColor(''), '#10b981');
    assert.equal(toSafeCssColor(null), '#10b981');
  });

  it('guards rankHighlightedCorridors against null, non-array, and malformed corridor entries', () => {
    assert.deepEqual(rankHighlightedCorridors(null), []);
    assert.deepEqual(rankHighlightedCorridors(undefined), []);
    assert.deepEqual(
      rankHighlightedCorridors(
        [
          null as unknown as CorridorRollup,
          { corridor: 123 } as unknown as CorridorRollup,
          {
            corridor: 'eu-quarter',
            status: 'surge',
            totalDayCount: -50,
            deltaPct: -0,
          } as CorridorRollup,
        ],
        Number.NaN,
      ).map((c) => c.corridor),
      ['eu-quarter'],
    );
  });

  it('sanitizes malformed report KPIs, falls back CO2 tonnes from kg, trims observedAt, and sets live regions', () => {
    const malformedReport = {
      generatedAt: '',
      seasonalFactor: 1,
      networkTotals: {
        dayCount: Number.NaN,
        hourCount: 0,
        baselineDayCount: 0,
        deltaPct: 0,
        status: 'normal',
        activeStations: Number.NaN,
        totalStations: -3,
      },
      ecoImpact: {
        totalPassages: 0,
        avgTripKm: 4.2,
        co2GramsPerKm: 171,
        estimatedKmCycled: -100,
        co2AvoidedKg: 2500,
        co2AvoidedTonnes: Number.NaN,
        carCommutesAvoided: Number.POSITIVE_INFINITY,
      },
      corridors: [
        {
          corridor: 'eu-quarter',
          name: 'EU',
          description: '',
          color: 'red;position:fixed',
          stationCount: 1,
          activeStationCount: 1,
          totalDayCount: -20,
          totalHourCount: 0,
          baselineDayCount: 0,
          deltaPct: -0,
          status: 'normal',
          avgSpeedKmh: 0,
          ecoImpact: null,
          topStation: { stationId: '   ' },
          stations: [],
        },
      ],
      stations: [],
      topMovers: [],
    } as unknown as CorridorIntelligenceReport;

    const html = renderWithLang(
      React.createElement(EcoImpactTicker, {
        report: malformedReport,
        isDark: true,
        observedAt: '   ',
        onOpenShare: () => {},
        onSelectStation: () => {},
      }),
      'en',
    );
    assert.doesNotMatch(html, /NaN|Infinity|-0%|position:fixed/);
    assert.match(html, /0\/0 active totems/);
    assert.match(html, /2\.5 t/);
    assert.match(html, /background-color:#10b981/);
    assert.match(html, /As of —/);
    assert.match(html, /focus-visible:ring-2/);
    assert.match(html, /<button[^>]*disabled=""/);

    const loadingHtml = renderWithLang(
      React.createElement(EcoImpactTicker, {
        report: undefined as unknown as CorridorIntelligenceReport,
        isDark: false,
        hasLiveData: false,
        isLoading: true,
      }),
    );
    assert.match(loadingHtml, /aria-busy="true"/);
    assert.match(loadingHtml, /role="status"[^>]*aria-live="polite"/);
  });
});
