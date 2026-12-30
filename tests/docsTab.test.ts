import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DocsTab,
  PLATFORM_ENDPOINT_HIGHLIGHTS,
  type PlatformEndpointDoc,
} from '../src/components/DocsTab';
import { openApiSpec } from '../src/data/swaggerDocs';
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function renderDocsTab(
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
          href: `https://fb.netdev.be/docs?lang=${lang}`,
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
          React.createElement(DocsTab, finalProps),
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

function createDocsHarness(initialLang: SupportedLang = DEFAULT_LANG) {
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
  const effects: EffectRecord[] = [];
  let cursor = 0;

  const mount = (
    props: { isDark: boolean; cardBgClass: string },
    swaggerContainer?: unknown,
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
      tree = DocsTab(props) as React.ReactNode;
    } finally {
      internals.H = prevDispatcher;
    }

    if (swaggerContainer !== undefined && refs[0]) {
      refs[0].current = swaggerContainer;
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

  return { mount, unmount };
}

class FakeNode {
  tagName: string;
  id = '';
  rel = '';
  href = '';
  src = '';
  className = '';
  attrs = new Map<string, string>();
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  onload: (() => void) | null = null;

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') this.className = v;
      else if (k === 'id') this.id = v;
      else this.attrs.set(k.toLowerCase(), v);
    }
  }

  get firstChild(): FakeNode | null {
    return this.children[0] ?? null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name.toLowerCase(), value);
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx !== -1) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  replaceWith(replacement: FakeNode): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) {
      replacement.parentNode = this.parentNode;
      this.parentNode.children[idx] = replacement;
      this.parentNode = null;
    }
  }

  querySelectorAll(selector: string): FakeNode[] {
    const results: FakeNode[] = [];
    const hasClass = (node: FakeNode, cls: string) =>
      node.className.split(/\s+/).includes(cls);

    const walk = (node: FakeNode, ancestors: FakeNode[]) => {
      for (const child of node.children) {
        let match = false;
        if (selector === 'select') {
          match = child.tagName === 'SELECT';
        } else if (selector === 'button.opblock-summary-control a.nostyle') {
          match =
            child.tagName === 'A' &&
            hasClass(child, 'nostyle') &&
            ancestors.some(
              (a) => a.tagName === 'BUTTON' && hasClass(a, 'opblock-summary-control'),
            );
        } else if (selector === 'button svg') {
          match =
            child.tagName === 'SVG' &&
            ancestors.some((a) => a.tagName === 'BUTTON');
        }
        if (match) results.push(child);
        walk(child, [...ancestors, child]);
      }
    };
    walk(this, []);
    return results;
  }
}

class FakeDocument {
  head = new FakeNode('head');

  createElement(tag: string): FakeNode {
    return new FakeNode(tag);
  }

  getElementById(id: string): FakeNode | null {
    return this.head.children.find((child) => child.id === id) ?? null;
  }
}

class FakeMutationObserver {
  static instances: FakeMutationObserver[] = [];
  callback: () => void;
  observedTarget: unknown = null;
  observedOptions: unknown = null;
  disconnected = false;

  constructor(callback: () => void) {
    this.callback = callback;
    FakeMutationObserver.instances.push(this);
  }

  observe(target: unknown, options: unknown): void {
    this.observedTarget = target;
    this.observedOptions = options;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  trigger(): void {
    if (!this.disconnected) this.callback();
  }
}

// ---------------------------------------------------------------------------
// 1. Structure, headings, endpoint highlights, theme & i18n
// ---------------------------------------------------------------------------

describe('DocsTab — structure, endpoint highlights, theme & i18n', () => {
  it('renders a single h1, subtitle, Swagger container, and zero skipped heading levels', () => {
    const html = renderDocsTab();
    const h1s = html.match(/<h1\b[^>]*>.*?<\/h1>/g) || [];
    assert.equal(h1s.length, 1);
    assert.doesNotMatch(html, /<h[2-6]\b/);
    assert.ok(html.includes(escapeHtml(translate('en', 'docsTitle'))));
    assert.ok(html.includes(escapeHtml(translate('en', 'docsSubtitle'))));
    assert.ok(html.includes('id="swagger-ui-spa-container"'));
  });

  it('exposes 6 unique platform endpoint highlights including GET and WS with proper badges', () => {
    assert.equal(PLATFORM_ENDPOINT_HIGHLIGHTS.length, 6);
    const keys = new Set<string>();
    for (const ep of PLATFORM_ENDPOINT_HIGHLIGHTS) {
      keys.add(`${ep.method}:${ep.path}`);
      assert.ok(['GET', 'POST', 'WS'].includes(ep.method));
      assert.ok(ep.path.startsWith('/'));
    }
    assert.equal(keys.size, 6);
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'WS' && e.path === '/live'));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'GET' && e.path === '/api/weather'));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'GET' && e.path === '/api/corridors'));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'GET' && e.path === '/api/export.csv'));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'GET' && e.path === '/api/healthz'));
    assert.ok(PLATFORM_ENDPOINT_HIGHLIGHTS.some((e: PlatformEndpointDoc) => e.method === 'GET' && e.path === '/api/aggregated-stats'));

    const html = renderDocsTab();
    for (const ep of PLATFORM_ENDPOINT_HIGHLIGHTS) {
      assert.ok(html.includes(escapeHtml(ep.path)));
      assert.ok(html.includes(escapeHtml(translate('en', ep.summaryKey))));
      assert.ok(html.includes(escapeHtml(translate('en', ep.badgeKey))));
    }
    // WS badge uses purple, GET badge uses blue
    assert.match(html, /bg-purple-100[^>]*>WS</);
    assert.match(html, /bg-blue-100[^>]*>GET</);
  });

  it('applies dark and light theme classes and handles empty cardBgClass gracefully', () => {
    const darkHtml = renderDocsTab({ isDark: true, cardBgClass: 'bg-slate-900' });
    const lightHtml = renderDocsTab({ isDark: false, cardBgClass: 'bg-white' });
    const emptyClassHtml = renderDocsTab({ isDark: false, cardBgClass: '' });

    assert.match(darkHtml, /swagger-theme-dark/);
    assert.match(darkHtml, /bg-white\/5 border-white\/10/);
    assert.match(darkHtml, /id="swagger-ui-spa-container"[^>]*bg-slate-900/);

    assert.match(lightHtml, /swagger-theme-light/);
    assert.match(lightHtml, /bg-slate-50 border-slate-200/);
    assert.match(lightHtml, /id="swagger-ui-spa-container"[^>]*bg-white/);

    assert.ok(emptyClassHtml.includes(escapeHtml(translate('en', 'docsTitle'))));
  });

  it('localizes all headings, buttons, badges, and endpoint summaries across en, fr, and nl with no raw key leaks', () => {
    const keys: TranslationKey[] = [
      'docsTitle',
      'docsSubtitle',
      'docsLiveCsvBtn',
      'docsOpenApiBtn',
      ...PLATFORM_ENDPOINT_HIGHLIGHTS.flatMap((ep) => [ep.summaryKey, ep.badgeKey]),
    ];

    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = renderDocsTab({}, lang);
      for (const key of keys) {
        assert.ok(
          html.includes(escapeHtml(translate(lang, key))),
          `Missing ${lang} translation for ${key}`,
        );
        assert.ok(!html.includes(key), `Raw translation key leaked in ${lang}: ${key}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Accessibility, keyboard focusability & analytics tracking
// ---------------------------------------------------------------------------

describe('DocsTab — accessibility, keyboard navigation & analytics', () => {
  it('renders both action links with accessible labels, safe external rel, download attr, and native keyboard focusability', () => {
    withGlobals(
      { document: new FakeDocument(), window: {} },
      () => {
        const harness = createDocsHarness('en');
        const tree = harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, null);
        harness.unmount();

        const anchors = findElements(tree, (el) => el.type === 'a');
        assert.equal(anchors.length, 2);

        const [csvLink, openApiLink] = anchors;
        assert.equal(csvLink.props.href, '/api/export.csv');
        assert.equal(csvLink.props.download, 'brussels-bike-counters-live.csv');
        assert.equal(csvLink.props.target, undefined);
        assert.equal(csvLink.props.tabIndex, undefined);
        assert.equal(extractText(csvLink).trim(), translate('en', 'docsLiveCsvBtn'));
        assert.match(String(csvLink.props.className), /min-h-\[32px\]/);

        assert.equal(openApiLink.props.href, '/api-docs/openapi.json');
        assert.equal(openApiLink.props.target, '_blank');
        assert.equal(openApiLink.props.rel, 'noopener noreferrer');
        assert.equal(openApiLink.props.tabIndex, undefined);
        assert.ok(extractText(openApiLink).includes(translate('en', 'docsOpenApiBtn')));
        assert.match(String(openApiLink.props.className), /min-h-\[32px\]/);

        const clickableNonInteractive = findElements(
          tree,
          (el) =>
            (el.type === 'div' || el.type === 'span') &&
            (el.props.onClick !== undefined || el.props.tabIndex !== undefined),
        );
        assert.equal(clickableNonInteractive.length, 0);
      },
    );
  });

  it('fires sanitized GA4 analytics events on CSV export and OpenAPI JSON clicks and survives tracker errors', () => {
    const tracked: Array<{ name: string; params: Record<string, string> }> = [];
    withGlobals(
      {
        document: new FakeDocument(),
        window: {
          ndTrack: (name: string, params: Record<string, string>) => {
            tracked.push({ name, params });
          },
        },
      },
      () => {
        const harness = createDocsHarness('en');
        const tree = harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, null);
        const anchors = findElements(tree, (el) => el.type === 'a');
        anchors.forEach((a) => (a.props.onClick as () => void)());
        harness.unmount();
      },
    );

    assert.deepEqual(tracked, [
      { name: 'data_export', params: { export_format: 'csv_live', tab_name: 'docs' } },
      { name: 'cta_click', params: { cta_id: 'docs_openapi_json', tab_name: 'docs' } },
    ]);

    withGlobals(
      {
        document: new FakeDocument(),
        window: {
          ndTrack: () => {
            throw new Error('Analytics blocked');
          },
        },
      },
      () => {
        const harness = createDocsHarness('en');
        const tree = harness.mount({ isDark: false, cardBgClass: 'bg-white' }, null);
        const anchors = findElements(tree, (el) => el.type === 'a');
        for (const a of anchors) {
          assert.doesNotThrow(() => (a.props.onClick as () => void)());
        }
        harness.unmount();
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Swagger UI local asset loading, MutationObserver & a11y patching
// ---------------------------------------------------------------------------

describe('DocsTab — local Swagger UI loading & DOM accessibility patching', () => {
  it('loads vendored local Swagger CSS/JS sequentially, initializes with openApiSpec, and avoids duplicates', () => {
    FakeMutationObserver.instances = [];
    const doc = new FakeDocument();
    const container = new FakeNode('div', { id: 'swagger-ui-spa-container' });
    const initCalls: Array<Record<string, unknown>> = [];
    const mockPreset = { name: 'StandalonePreset' };
    const mockApisPreset = { name: 'ApisPreset' };
    const swaggerBundle = Object.assign(
      (cfg: Record<string, unknown>) => {
        initCalls.push(cfg);
      },
      { presets: { apis: mockApisPreset } },
    );
    const win: Record<string, unknown> = {};

    withGlobals(
      {
        document: doc,
        window: win,
        MutationObserver: FakeMutationObserver,
      },
      () => {
        const harness = createDocsHarness('en');
        harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, container);

        // First mount injects CSS + bundle JS (strictly local /vendor/swagger-ui/*)
        const cssLink = doc.getElementById('swagger-ui-css');
        const bundleScript = doc.getElementById('swagger-ui-bundle-js');
        assert.ok(cssLink);
        assert.equal(cssLink.rel, 'stylesheet');
        assert.equal(cssLink.href, '/vendor/swagger-ui/swagger-ui.css');
        assert.ok(bundleScript);
        assert.equal(bundleScript.src, '/vendor/swagger-ui/swagger-ui-bundle.js');
        assert.equal(doc.getElementById('swagger-ui-standalone-preset-js'), null);
        assert.equal(initCalls.length, 0);

        // Simulate bundle onload -> injects standalone preset script
        bundleScript.onload?.();
        const presetScript = doc.getElementById('swagger-ui-standalone-preset-js');
        assert.ok(presetScript);
        assert.equal(presetScript.src, '/vendor/swagger-ui/swagger-ui-standalone-preset.js');

        // Simulate preset onload with globals ready -> initializes SwaggerUIBundle
        win.SwaggerUIBundle = swaggerBundle;
        win.SwaggerUIStandalonePreset = mockPreset;
        presetScript.onload?.();

        assert.equal(initCalls.length, 1);
        assert.equal(initCalls[0].spec, openApiSpec);
        assert.equal(initCalls[0].dom_id, '#swagger-ui-spa-container');
        assert.equal(initCalls[0].deepLinking, true);
        assert.equal(initCalls[0].validatorUrl, null);
        assert.equal(initCalls[0].layout, 'StandaloneLayout');
        assert.deepEqual(initCalls[0].presets, [mockApisPreset, mockPreset]);
        assert.equal(typeof initCalls[0].onComplete, 'function');

        // Observer attached and watching subtree
        assert.equal(FakeMutationObserver.instances.length, 1);
        assert.equal(FakeMutationObserver.instances[0].observedTarget, container);
        assert.deepEqual(FakeMutationObserver.instances[0].observedOptions, {
          childList: true,
          subtree: true,
        });

        // Remount when tags already exist -> zero duplicate tags, immediate initSwagger()
        const harness2 = createDocsHarness('fr');
        harness2.mount({ isDark: false, cardBgClass: 'bg-white' }, container);
        assert.equal(doc.head.children.length, 3);
        assert.equal(initCalls.length, 2);

        // Unmount disconnects observers cleanly
        harness.unmount();
        harness2.unmount();
        assert.equal(FakeMutationObserver.instances[0].disconnected, true);
        assert.equal(FakeMutationObserver.instances[1].disconnected, true);
      },
    );
  });

  it('patches Swagger DOM a11y defects via MutationObserver, onComplete, and language updates without clobbering existing labels', () => {
    FakeMutationObserver.instances = [];
    const doc = new FakeDocument();
    const container = new FakeNode('div', { id: 'swagger-ui-spa-container' });

    // 1. Unlabeled <select> and labeled <select>s
    const unlabeledSelect = container.appendChild(new FakeNode('select'));
    const labeledSelect = container.appendChild(
      new FakeNode('select', { 'aria-label': 'Custom label' }),
    );
    const labelledBySelect = container.appendChild(
      new FakeNode('select', { 'aria-labelledby': 'server-heading' }),
    );

    // 2. Nested interactive <a class="nostyle"> inside <button class="opblock-summary-control">
    const summaryBtn = container.appendChild(
      new FakeNode('button', { class: 'opblock-summary-control' }),
    );
    const nestedAnchor = summaryBtn.appendChild(
      new FakeNode('a', { class: 'nostyle', href: '#op' }),
    );
    const pathSpan = nestedAnchor.appendChild(new FakeNode('span', { class: 'path' }));

    // 3. SVGs inside buttons
    const unlabeledSvg = summaryBtn.appendChild(new FakeNode('svg'));
    const labeledSvg = summaryBtn.appendChild(
      new FakeNode('svg', { 'aria-label': 'Expand operation' }),
    );
    const alreadyHiddenSvg = summaryBtn.appendChild(
      new FakeNode('svg', { 'aria-hidden': 'true' }),
    );

    // Pre-mark assets present so initSwagger triggers directly
    const existingCss = doc.createElement('link');
    existingCss.id = 'swagger-ui-css';
    doc.head.appendChild(existingCss);
    const existingScript = doc.createElement('script');
    existingScript.id = 'swagger-ui-bundle-js';
    doc.head.appendChild(existingScript);

    let capturedOnComplete: (() => void) | undefined;
    const win: Record<string, unknown> = {
      SwaggerUIBundle: Object.assign(
        (cfg: Record<string, unknown>) => {
          capturedOnComplete = cfg.onComplete as () => void;
        },
        { presets: { apis: {} } },
      ),
      SwaggerUIStandalonePreset: {},
    };

    withGlobals(
      {
        document: doc,
        window: win,
        MutationObserver: FakeMutationObserver,
      },
      () => {
        const harness = createDocsHarness('fr');
        harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, container, 'fr');

        assert.equal(unlabeledSelect.getAttribute('aria-label'), translate('fr', 'docsServerSelectAria'));
        assert.equal(labeledSelect.getAttribute('aria-label'), 'Custom label');
        assert.equal(labelledBySelect.getAttribute('aria-label'), null);
        assert.equal(labelledBySelect.getAttribute('aria-labelledby'), 'server-heading');

        // Nested <a class="nostyle"> replaced by <span class="nostyle"> preserving child node
        assert.equal(container.querySelectorAll('button.opblock-summary-control a.nostyle').length, 0);
        assert.equal(summaryBtn.children[0].tagName, 'SPAN');
        assert.equal(summaryBtn.children[0].className, 'nostyle');
        assert.equal(summaryBtn.children[0].children[0], pathSpan);

        // Decorative SVG marked aria-hidden; labeled/existing untouched
        assert.equal(unlabeledSvg.getAttribute('aria-hidden'), 'true');
        assert.equal(labeledSvg.getAttribute('aria-hidden'), null);
        assert.equal(alreadyHiddenSvg.getAttribute('aria-hidden'), 'true');

        // Dynamically added unlabeled select gets patched via MutationObserver
        const dynamicSelect = container.appendChild(new FakeNode('select'));
        FakeMutationObserver.instances[0].trigger();
        assert.equal(dynamicSelect.getAttribute('aria-label'), translate('fr', 'docsServerSelectAria'));

        // Language switch updates ref used by onComplete
        harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, container, 'nl');
        const lateSelect = container.appendChild(new FakeNode('select'));
        capturedOnComplete?.();
        assert.equal(lateSelect.getAttribute('aria-label'), translate('nl', 'docsServerSelectAria'));

        harness.unmount();
      },
    );
  });

  it('handles missing Swagger globals and null container ref safely without throwing', () => {
    const doc = new FakeDocument();
    withGlobals(
      {
        document: doc,
        window: {},
        MutationObserver: undefined,
      },
      () => {
        const harness = createDocsHarness('en');
        assert.doesNotThrow(() => {
          harness.mount({ isDark: true, cardBgClass: 'bg-slate-900' }, null);
          const bundleScript = doc.getElementById('swagger-ui-bundle-js');
          bundleScript?.onload?.();
          const presetScript = doc.getElementById('swagger-ui-standalone-preset-js');
          presetScript?.onload?.();
          harness.unmount();
        });
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 4. XSS & static security invariants
// ---------------------------------------------------------------------------

describe('DocsTab — zero XSS, zero external CDNs & static security invariants', () => {
  it('escapes malicious cardBgClass strings safely in SSR output', () => {
    const html = renderDocsTab({
      cardBgClass: '" onmouseover="alert(1)"><script>alert(2)</script>',
    });
    assert.doesNotMatch(html, /<script>alert/i);
    assert.doesNotMatch(html, /onmouseover="alert/i);
    assert.ok(html.includes('&lt;script&gt;'));
  });

  it('contains zero external CDN URLs, dangerous DOM sinks, eval calls, or hardcoded secrets in DocsTab.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'DocsTab.tsx'),
      'utf8',
    );
    assert.doesNotMatch(src, /https?:\/\//);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|eval\(|new Function/);
    assert.doesNotMatch(src, /AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}/);
    assert.match(src, /\/vendor\/swagger-ui\/swagger-ui\.css/);
    assert.match(src, /\/vendor\/swagger-ui\/swagger-ui-bundle\.js/);
    assert.match(src, /\/vendor\/swagger-ui\/swagger-ui-standalone-preset\.js/);
  });
});
