import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { HelpTab } from '../src/components/HelpTab';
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
  type TranslationKey,
} from '../src/i18n/translations';

// ---------------------------------------------------------------------------
// Fixtures & minimal React 19 helpers (zero external test dependencies)
// ---------------------------------------------------------------------------

interface ExpectedEndpoint {
  href: string;
  labelKey: TranslationKey;
  external: boolean;
  download?: string;
  eventName: 'cta_click' | 'data_export';
  expectedParams: Record<string, string>;
}

const EXPECTED_ENDPOINTS: readonly ExpectedEndpoint[] = [
  {
    href: 'https://bike.brussels/',
    labelKey: 'helpEpBikeBrussels',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_bike_brussels', tab_name: 'help' },
  },
  {
    href: 'https://data.mobility.brussels/en/info/rt_counting/',
    labelKey: 'helpEpMobility',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_mobility_opendata', tab_name: 'help' },
  },
  {
    href: '/api/export.csv',
    labelKey: 'helpEpLiveCsv',
    external: false,
    download: 'brussels-bike-counters-live.csv',
    eventName: 'data_export',
    expectedParams: { export_format: 'csv_live', tab_name: 'help' },
  },
  {
    href: '/api/healthz',
    labelKey: 'helpEpHealthz',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_api_healthz', tab_name: 'help' },
  },
  {
    href: '/api/corridors',
    labelKey: 'helpEpCorridors',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_api_corridors', tab_name: 'help' },
  },
  {
    href: '/api/weather',
    labelKey: 'helpEpWeather',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_api_weather', tab_name: 'help' },
  },
  {
    href: 'https://johndoe.be/lab/bbc/',
    labelKey: 'helpEpLab',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_ben_baudart', tab_name: 'help' },
  },
  {
    href: '/docs',
    labelKey: 'helpEpSwagger',
    external: true,
    eventName: 'cta_click',
    expectedParams: { cta_id: 'help_swagger_docs', tab_name: 'help' },
  },
];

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function renderHelpTab(
  props: Partial<{ isDark: boolean; cardBgClass: string }> = {},
  lang: SupportedLang = DEFAULT_LANG,
): string {
  const finalProps = {
    isDark: props.isDark ?? true,
    cardBgClass: props.cardBgClass ?? 'bg-slate-900 border-white/10 text-white',
  };
  return withGlobals(
    {
      window: {
        location: {
          search: `?lang=${lang}`,
          href: `https://fb.netdev.be/help?lang=${lang}`,
        },
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      },
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(HelpTab, finalProps),
        ),
      ),
  );
}

function invokeHelpTab(
  props: { isDark: boolean; cardBgClass: string },
  lang: SupportedLang = DEFAULT_LANG,
): React.ReactNode {
  const ctxValue = makeI18nValue(lang);
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: unknown;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const prevDispatcher = internals.H;
  internals.H = {
    useContext: () => ctxValue,
  };
  try {
    return HelpTab(props) as React.ReactNode;
  } finally {
    internals.H = prevDispatcher;
  }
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

// ---------------------------------------------------------------------------
// 1. Structure, headings, content & theme/fallback rendering
// ---------------------------------------------------------------------------

describe('HelpTab — structure, content, theme & i18n', () => {
  it('renders valid heading hierarchy (single h1, five h2s, zero skipped levels)', () => {
    const html = renderHelpTab();
    const h1s = html.match(/<h1\b[^>]*>.*?<\/h1>/g) || [];
    const h2s = html.match(/<h2\b[^>]*>.*?<\/h2>/g) || [];
    assert.equal(h1s.length, 1);
    assert.equal(h2s.length, 5);
    assert.doesNotMatch(html, /<h[3-6]\b/);

    assert.ok(html.includes(escapeHtml(translate('en', 'helpTitle'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpSubtitle'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpJ1Title'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpJ2Title'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpJ3Title'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpJ4Title'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'helpEndpointsTitle'))));
  });

  it('renders four journey lists with three bullets each (12 items total)', () => {
    const html = renderHelpTab();
    const uls = html.match(/<ul\b[\s\S]*?<\/ul>/g) || [];
    assert.equal(uls.length, 4);
    let totalItems = 0;
    for (const ul of uls) {
      const lis = ul.match(/<li\b/g) || [];
      assert.equal(lis.length, 3);
      totalItems += lis.length;
    }
    assert.equal(totalItems, 12);
  });

  it('renders cleanly in dark mode, light mode, and with empty cardBgClass fallback', () => {
    const darkHtml = renderHelpTab({ isDark: true, cardBgClass: 'bg-slate-900' });
    const lightHtml = renderHelpTab({ isDark: false, cardBgClass: 'bg-white' });
    const emptyClassHtml = renderHelpTab({ isDark: false, cardBgClass: '' });

    assert.match(darkHtml, /bg-slate-900/);
    assert.match(darkHtml, /text-slate-300/);
    assert.match(lightHtml, /bg-white/);
    assert.match(lightHtml, /text-slate-700 font-medium/);
    assert.ok(emptyClassHtml.includes(translate('en', 'helpTitle')));
  });

  it('localizes all headings, bullets, and endpoint labels across en, fr, and nl with no raw key leaks', () => {
    const keys: TranslationKey[] = [
      'helpTitle',
      'helpSubtitle',
      'helpJ1Title',
      'helpJ1B1Title',
      'helpJ2Title',
      'helpJ3Title',
      'helpJ4Title',
      'helpEndpointsTitle',
      ...EXPECTED_ENDPOINTS.map((ep) => ep.labelKey),
    ];

    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderHelpTab({}, lang);
      for (const key of keys) {
        const expected = escapeHtml(translate(lang, key));
        assert.ok(html.includes(expected), `Missing ${lang} translation for ${key}`);
        assert.ok(!html.includes(key), `Raw translation key leaked in ${lang}: ${key}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Accessibility & keyboard focusability
// ---------------------------------------------------------------------------

describe('HelpTab — WCAG 2.1 AA accessibility & keyboard navigation', () => {
  it('marks every decorative SVG icon as aria-hidden="true"', () => {
    const html = renderHelpTab();
    const svgs = html.match(/<svg\b[^>]*>/g) || [];
    assert.ok(svgs.length >= 20, `Expected at least 20 Lucide icons, found ${svgs.length}`);
    for (const svg of svgs) {
      assert.match(svg, /aria-hidden="true"/, `Decorative SVG missing aria-hidden: ${svg}`);
    }
  });

  it('renders all 8 endpoint links with accessible text, 44px touch targets, and noopener/noreferrer on _blank', () => {
    const html = renderHelpTab();
    const anchors = html.match(/<a\b[\s\S]*?<\/a>/g) || [];
    assert.equal(anchors.length, EXPECTED_ENDPOINTS.length);

    for (const anchor of anchors) {
      assert.match(anchor, /min-h-\[44px\]/, `Link missing 44px min touch target: ${anchor}`);
      const visibleText = anchor.replace(/<[^>]+>/g, '').trim();
      assert.ok(visibleText.length > 0, `Link has empty accessible text: ${anchor}`);
      if (anchor.includes('target="_blank"')) {
        assert.match(
          anchor,
          /rel="noopener noreferrer"/,
          `target="_blank" link missing rel="noopener noreferrer": ${anchor}`,
        );
      }
    }
  });

  it('keeps all links natively keyboard-focusable with zero positive tabIndex or clickable divs', () => {
    const tree = invokeHelpTab({ isDark: true, cardBgClass: 'bg-slate-900' });
    const anchors = findElements(tree, (el) => el.type === 'a');
    assert.equal(anchors.length, EXPECTED_ENDPOINTS.length);

    for (const anchor of anchors) {
      assert.equal(typeof anchor.props.href, 'string');
      assert.ok((anchor.props.href as string).length > 0);
      assert.equal(anchor.props.tabIndex, undefined);
      assert.equal(anchor.props.role, undefined);
    }

    const interactiveDivs = findElements(
      tree,
      (el) =>
        (el.type === 'div' || el.type === 'span') &&
        (el.props.onClick !== undefined || el.props.tabIndex !== undefined),
    );
    assert.equal(interactiveDivs.length, 0);
  });

  it('matches exact href, target, download, and visible labels for all 8 endpoints', () => {
    const tree = invokeHelpTab({ isDark: false, cardBgClass: 'bg-white' }, 'en');
    const anchors = findElements(tree, (el) => el.type === 'a');
    assert.equal(anchors.length, EXPECTED_ENDPOINTS.length);

    for (let i = 0; i < EXPECTED_ENDPOINTS.length; i++) {
      const exp = EXPECTED_ENDPOINTS[i];
      const anchor = anchors[i];
      assert.equal(anchor.props.href, exp.href);
      assert.equal(extractText(anchor).trim(), translate('en', exp.labelKey));
      if (exp.external) {
        assert.equal(anchor.props.target, '_blank');
        assert.equal(anchor.props.rel, 'noopener noreferrer');
      } else {
        assert.equal(anchor.props.target, undefined);
        assert.equal(anchor.props.download, exp.download);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Analytics click tracking & resilience
// ---------------------------------------------------------------------------

describe('HelpTab — endpoint analytics tracking & error resilience', () => {
  it('fires exact sanitized GA4 events on every endpoint link click', () => {
    const tracked: Array<{ name: string; params: Record<string, string> }> = [];
    withGlobals(
      {
        window: {
          ndTrack: (name: string, params: Record<string, string>) => {
            tracked.push({ name, params });
          },
        },
      },
      () => {
        const tree = invokeHelpTab({ isDark: true, cardBgClass: 'bg-slate-900' });
        const anchors = findElements(tree, (el) => el.type === 'a');
        assert.equal(anchors.length, EXPECTED_ENDPOINTS.length);

        anchors.forEach((anchor) => {
          (anchor.props.onClick as () => void)();
        });
      },
    );

    assert.equal(tracked.length, EXPECTED_ENDPOINTS.length);
    for (let i = 0; i < EXPECTED_ENDPOINTS.length; i++) {
      assert.equal(tracked[i].name, EXPECTED_ENDPOINTS[i].eventName);
      assert.deepEqual(tracked[i].params, EXPECTED_ENDPOINTS[i].expectedParams);
    }
  });

  it('never throws when window.ndTrack throws or is unavailable', () => {
    withGlobals(
      {
        window: {
          ndTrack: () => {
            throw new Error('Analytics blocked');
          },
        },
      },
      () => {
        const tree = invokeHelpTab({ isDark: true, cardBgClass: 'bg-slate-900' });
        const anchors = findElements(tree, (el) => el.type === 'a');
        for (const anchor of anchors) {
          assert.doesNotThrow(() => (anchor.props.onClick as () => void)());
        }
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 4. XSS & static security invariants
// ---------------------------------------------------------------------------

describe('HelpTab — zero XSS & static security invariants', () => {
  it('escapes untrusted cardBgClass values and rejects unsafe URL schemes', () => {
    const malicious = '" onclick="alert(1)"><script>alert(2)</script>';
    const html = renderHelpTab({ isDark: true, cardBgClass: malicious });
    assert.doesNotMatch(html, /<script>alert/i);
    assert.doesNotMatch(html, /onclick="alert/i);
    assert.ok(html.includes('&lt;script&gt;'));

    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(hrefs.length, EXPECTED_ENDPOINTS.length);
    for (const href of hrefs) {
      assert.doesNotMatch(href, /^(?:javascript|data|vbscript):/i);
      assert.ok(href.startsWith('https://') || href.startsWith('/'));
    }
  });

  it('contains zero dangerous DOM sinks, eval calls, or hardcoded secrets/PII in HelpTab.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'HelpTab.tsx'),
      'utf8',
    );
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|eval\(|new Function/);
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/);
    assert.doesNotMatch(src, /http:\/\//);
  });
});
