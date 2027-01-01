import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  DocsTab,
  patchSwaggerAccessibility,
} from '../src/components/DocsTab';
import {
  HelpTab,
  HELP_ENDPOINTS,
  toSafeHelpHref,
} from '../src/components/HelpTab';
import { STATIONS, isValidCoordinate } from '../src/data/stations';
import { I18nProvider } from '../src/i18n/useI18n';
import type { LiveCounterMap } from '../src/types';

// ---------------------------------------------------------------------------
// Minimal ESM loader stub so MapTab imports cleanly without a browser DOM
// (zero server.ts imports).
// ---------------------------------------------------------------------------

interface CapturedDivIcon {
  html?: string;
  className?: string;
}

interface CapturedLeafletCall {
  name: string;
  props: Record<string, unknown>;
}

const capturedDivIcons: CapturedDivIcon[] = [];
const capturedLeafletCalls: CapturedLeafletCall[] = [];

(globalThis as Record<string, unknown>).__MAP_TAB_R50_HOOKS__ = {
  onDivIcon(opts: CapturedDivIcon) {
    capturedDivIcons.push(opts);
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

const STUB_LOADER = `
const STUB_RL = 'virtual:r50-react-leaflet';
const STUB_L = 'virtual:r50-leaflet';
const STUB_CSS = 'virtual:r50-css';
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_RL, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_L, shortCircuit: true };
  if (specifier === 'leaflet/dist/leaflet.css') return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', source: 'export default {};', shortCircuit: true };
  if (url === STUB_L) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export default {
          divIcon(opts) {
            globalThis.__MAP_TAB_R50_HOOKS__.onDivIcon(opts);
            return opts;
          },
        };
      \`,
    };
  }
  if (url === STUB_RL) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        const s = (name) => {
          const fn = (props) => globalThis.__MAP_TAB_R50_HOOKS__.renderStub(name, props || {});
          fn.displayName = name;
          return fn;
        };
        export const MapContainer = s('MapContainer');
        export const TileLayer = s('TileLayer');
        export const Marker = s('Marker');
        export const Popup = s('Popup');
        export const CircleMarker = s('CircleMarker');
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(STUB_LOADER).toString('base64')}`);

const { MapTab, computeMarkerIntensity, formatCompactCount } = await import(
  '../src/components/MapTab'
);

// ---------------------------------------------------------------------------
// Minimal React hook & DOM harness
// ---------------------------------------------------------------------------

interface EffectSlot {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function isElementLike(node: unknown): node is React.ReactElement<Record<string, unknown>> {
  return Boolean(node && typeof node === 'object' && 'type' in node && 'props' in node);
}

function findElements(
  root: unknown,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
  const out: Array<React.ReactElement<Record<string, unknown>>> = [];
  const visit = (node: unknown) => {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!isElementLike(node)) return;
    if (predicate(node)) out.push(node);
    visit(node.props?.children);
  };
  visit(root);
  return out;
}

function withGlobals<T>(overrides: Record<string, unknown>, fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, { had: boolean; desc: PropertyDescriptor | undefined }>();
  for (const [k, v] of Object.entries(overrides)) {
    const had = Object.prototype.hasOwnProperty.call(g, k);
    saved.set(k, { had, desc: Object.getOwnPropertyDescriptor(g, k) });
    Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  }
  try {
    return fn();
  } finally {
    for (const [k, { had, desc }] of saved.entries()) {
      if (had && desc) Object.defineProperty(g, k, desc);
      else delete g[k];
    }
  }
}

class MockDomNode {
  tagName: string;
  attrs = new Map<string, string>();
  children: MockDomNode[] = [];
  listeners = new Map<string, Set<() => void>>();
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  id = '';
  src = '';
  rel = '';
  href = '';

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName;
    for (const [k, v] of Object.entries(attrs)) {
      this.setAttribute(k, v);
      if (k === 'id') this.id = v;
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? (this.attrs.get(name) as string) : null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'id') this.id = value;
  }

  appendChild(child: MockDomNode): MockDomNode {
    this.children.push(child);
    return child;
  }

  addEventListener(event: string, fn: () => void): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
  }

  removeEventListener(event: string, fn: () => void): void {
    this.listeners.get(event)?.delete(fn);
  }
}

class MockDocument {
  head = new MockDomNode('head');

  createElement(tag: string): MockDomNode {
    return new MockDomNode(tag);
  }

  getElementById(id: string): MockDomNode | null {
    return this.head.children.find((c) => c.id === id) ?? null;
  }
}

function createHookHarness<P>(
  Component: (props: P) => React.ReactElement,
  lang: 'en' | 'fr' | 'nl' = 'en',
) {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: EffectSlot[] = [];
  const pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = [];

  const createDispatcher = () => {
    let sIdx = 0;
    let rIdx = 0;
    let mIdx = 0;
    let eIdx = 0;
    return {
      useState<T>(init: T | (() => T)) {
        const i = sIdx++;
        if (i >= states.length) {
          states[i] = typeof init === 'function' ? (init as () => T)() : init;
        }
        const setState = (next: T | ((prev: T) => T)) => {
          states[i] =
            typeof next === 'function'
              ? (next as (prev: T) => T)(states[i] as T)
              : next;
        };
        return [states[i] as T, setState] as const;
      },
      useRef<T>(init: T) {
        const i = rIdx++;
        if (i >= refs.length) refs[i] = { current: init };
        return refs[i] as { current: T };
      },
      useMemo<T>(factory: () => T, deps?: readonly unknown[]) {
        const i = mIdx++;
        const prev = memos[i];
        if (!prev || depsChanged(prev.deps, deps)) {
          memos[i] = { value: factory(), deps };
        }
        return memos[i].value as T;
      },
      useCallback<T extends (...args: never[]) => unknown>(
        fn: T,
        deps?: readonly unknown[],
      ) {
        return this.useMemo(() => fn, deps);
      },
      useEffect(fn: () => void | (() => void), deps?: readonly unknown[]) {
        const i = eIdx++;
        const prev = effects[i];
        if (!prev || depsChanged(prev.deps, deps)) {
          effects[i] = { deps, cleanup: prev?.cleanup };
          pendingEffects.push({ idx: i, fn });
        }
      },
      useContext() {
        return {
          lang,
          setLang: () => {},
          t: (key: string) => key,
          formatNumber: (n: number) => String(n),
          getMonthShort: (m: number) => String(m + 1).padStart(2, '0'),
          localizeCorridor: (id: string) => id,
          localizeCommune: (c: string) => c,
          localizeMomentum: (s: string) => s,
        };
      },
    };
  };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(props: P): React.ReactElement {
    const prev = internals?.H;
    pendingEffects.length = 0;
    if (internals) internals.H = createDispatcher();
    let tree: React.ReactElement;
    try {
      tree = Component(props);
    } finally {
      if (internals) internals.H = prev;
    }
    for (const eff of pendingEffects.splice(0)) {
      const old = effects[eff.idx]?.cleanup;
      if (typeof old === 'function') old();
      effects[eff.idx].cleanup = eff.fn();
    }
    return tree;
  }

  function unmount(): void {
    for (const slot of effects) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = undefined;
    }
  }

  return { render, unmount };
}

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

// ---------------------------------------------------------------------------
// 1. DocsTab R50 hardening
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R50] DocsTab edge/a11y/cleanup hardening', () => {
  it('patchSwaggerAccessibility enforces rel="noopener noreferrer" on a[target="_blank"] links', () => {
    const noRel = new MockDomNode('a', { target: '_blank', href: 'https://example.com' });
    const partialRel = new MockDomNode('a', {
      target: '_blank',
      rel: 'external NOOPENER',
    });
    const fullRel = new MockDomNode('a', {
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    let fullRelSetCount = 0;
    const origSetAttr = fullRel.setAttribute.bind(fullRel);
    fullRel.setAttribute = (name: string, value: string) => {
      fullRelSetCount += 1;
      origSetAttr(name, value);
    };

    const container = {
      querySelectorAll: (sel: string) => {
        if (sel === 'a[target="_blank"]') return [noRel, partialRel, fullRel];
        return [];
      },
    } as unknown as HTMLElement;

    patchSwaggerAccessibility(container, 'API Server');

    assert.equal(noRel.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(partialRel.getAttribute('rel'), 'external noopener noreferrer');
    assert.equal(fullRel.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(fullRelSetCount, 0, 'compliant link must not be redundantly mutated');
  });

  it('DocsTab clears script onload/onerror handlers on unmount for both bundle and preset scripts', () => {
    const doc = new MockDocument();
    const win: Record<string, unknown> = {};

    withGlobals({ document: doc, window: win }, () => {
      const harness = createHookHarness(DocsTab, 'en');
      harness.render({ isDark: true, cardBgClass: 'bg-slate-900' });

      const bundle = doc.getElementById('swagger-ui-bundle-js');
      assert.ok(bundle);
      assert.equal(typeof bundle.onload, 'function');
      assert.equal(typeof bundle.onerror, 'function');

      // Trigger bundle load so preset script is also created
      bundle.onload?.();
      const preset = doc.getElementById('swagger-ui-standalone-preset-js');
      assert.ok(preset);
      assert.equal(typeof preset.onload, 'function');
      assert.equal(typeof preset.onerror, 'function');

      harness.unmount();
      assert.equal(bundle.onload, null);
      assert.equal(bundle.onerror, null);
      assert.equal(preset.onload, null);
      assert.equal(preset.onerror, null);
    });
  });

  it('DocsTab renders #docs-new-tab-hint and links aria-describedby on target="_blank" links', () => {
    for (const lang of ['en', 'fr', 'nl'] as const) {
      const html = withGlobals(
        {
          window: {
            location: { search: `?lang=${lang}`, href: `https://fb.netdev.be/docs?lang=${lang}` },
            localStorage: { getItem: () => null, setItem: () => {} },
          },
        },
        () =>
          renderToStaticMarkup(
            React.createElement(
              I18nProvider,
              null,
              React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' }),
            ),
          ),
      );
      assert.match(html, /id="docs-new-tab-hint"[^>]*class="sr-only"/);
      assert.match(html, /href="\/api-docs\/openapi\.json"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*aria-describedby="docs-new-tab-hint"/);
    }
  });

  it('DocsTab uses own-property checks for language lookup maps', () => {
    const src = readSrc('src/components/DocsTab.tsx');
    assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(SWAGGER_LOAD_ERROR_FALLBACK,\s*lang\)/);
    assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(NEW_TAB_HINT_LABELS,\s*lang\)/);
  });
});

// ---------------------------------------------------------------------------
// 2. HelpTab R50 hardening
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R50] HelpTab edge/a11y hardening', () => {
  it('toSafeHelpHref rejects backslash protocol-relative bypasses while allowing valid relative and HTTPS URLs', () => {
    assert.equal(toSafeHelpHref('/\\evil.example/path'), '#');
    assert.equal(toSafeHelpHref('/\\\\evil.example/path'), '#');
    assert.equal(toSafeHelpHref('//evil.example/path'), '#');
    assert.equal(toSafeHelpHref('  /\\evil.example  '), '#');
    assert.equal(toSafeHelpHref('/api/export.csv'), '/api/export.csv');
    assert.equal(toSafeHelpHref('https://bike.brussels/'), 'https://bike.brussels/');
  });

  it('HelpTab gates target="_blank"/rel/aria-describedby on safeHref !== "#" and keeps own-property lang lookup', () => {
    const src = readSrc('src/components/HelpTab.tsx');
    assert.match(src, /const isExternal = endpoint\.external && safeHref !== '#';/);
    assert.match(src, /Object\.prototype\.hasOwnProperty\.call\(NEW_TAB_HINT_LABELS,\s*lang\)/);

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-slate-900' }),
      ),
    );
    const externalCount = HELP_ENDPOINTS.filter((e) => e.external).length;
    assert.equal((html.match(/rel="noopener noreferrer"/g) ?? []).length, externalCount);
    assert.equal((html.match(/aria-describedby="help-new-tab-hint"/g) ?? []).length, externalCount);
  });
});

// ---------------------------------------------------------------------------
// 3. MapTab R50 hardening
// ---------------------------------------------------------------------------

describe('[BFBS-HARDEN-R50] MapTab edge/a11y/cleanup hardening', () => {
  beforeEach(() => {
    capturedDivIcons.length = 0;
    capturedLeafletCalls.length = 0;
  });

  it('guards NaN/Infinity/negative coordinates, counts, and marker intensity', () => {
    assert.equal(isValidCoordinate({ lat: Number.NaN, lng: 4.35 }), false);
    assert.equal(isValidCoordinate({ lat: 50.84, lng: Number.POSITIVE_INFINITY }), false);
    assert.equal(isValidCoordinate({ lat: -91, lng: 4.35 }), false);
    assert.equal(isValidCoordinate({ lat: 50.84, lng: 181 }), false);
    assert.equal(formatCompactCount(Number.NaN), '0');
    assert.equal(formatCompactCount(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatCompactCount(-10), '0');

    const bad = computeMarkerIntensity(Number.NaN, Number.POSITIVE_INFINITY, 'normal');
    assert.ok(Number.isFinite(bad.ratio));
    assert.ok(Number.isFinite(bad.iconSize));
    assert.ok(Number.isFinite(bad.haloRadius));
    assert.ok(Number.isFinite(bad.haloOpacity));
  });

  it('ignores NaN and Infinity readings when computing maxMetric across stations', () => {
    const first = STATIONS[0];
    const second = STATIONS[1];
    const liveData: LiveCounterMap = {
      [first.id]: { day_cnt: Number.NaN, hour_cnt: Number.POSITIVE_INFINITY, year_cnt: 1000 },
      [second.id]: { day_cnt: Number.POSITIVE_INFINITY, hour_cnt: 100, year_cnt: 2000 },
    };

    const harness = createHookHarness(MapTab, 'en');
    harness.render({ isDark: true, cardBgClass: 'bg-slate-900', liveData });

    // Every rendered divIcon must still have valid finite pixel dimensions (no NaN style)
    assert.ok(capturedDivIcons.length > 0);
    for (const icon of capturedDivIcons) {
      assert.doesNotMatch(icon.html ?? '', /width:NaNpx|height:NaNpx|Infinity/);
    }
    harness.unmount();
  });

  it('renders accessible Marker title/alt, OSM attribution rel="noopener noreferrer", h2 popup heading, and guarded cardBgClass', () => {
    const harness = createHookHarness(MapTab, 'en');
    const tree = harness.render({
      isDark: false,
      cardBgClass: undefined as unknown as string,
      liveData: { [STATIONS[0].id]: { day_cnt: 1200, hour_cnt: 90, year_cnt: 180000 } },
    });

    // cardBgClass undefined must not leak into DOM className
    assert.doesNotMatch(
      String((tree.props as Record<string, unknown>).className ?? ''),
      /\bundefined\b/,
    );

    // Every Marker receives title & alt matching station id and street
    const markers = findElements(
      tree,
      (el) =>
        typeof el.type === 'function' &&
        (el.type as { displayName?: string }).displayName === 'Marker',
    );
    assert.ok(markers.length > 0);
    for (const m of markers) {
      assert.equal(typeof m.props.title, 'string');
      assert.ok((m.props.title as string).length > 0);
      assert.equal(m.props.alt, m.props.title);
    }

    // Popups use h2 instead of skipped h4
    const h2s = findElements(tree, (el) => el.type === 'h2');
    const h4s = findElements(tree, (el) => el.type === 'h4');
    assert.ok(h2s.length > 0, 'popup headings must use h2');
    assert.equal(h4s.length, 0, 'must not skip from h1 to h4 in popups');

    // Commune toggle has aria-controls matching drawer id
    const communeToggles = findElements(
      tree,
      (el) => el.type === 'button' && el.props['aria-controls'] === 'map-commune-chips',
    );
    assert.equal(communeToggles.length, 1);

    // Skip-link target section has visible focus ring class
    const stationList = findElements(tree, (el) => el.props.id === 'map-station-list');
    assert.equal(stationList.length, 1);
    assert.match(String(stationList[0].props.className ?? ''), /focus-visible:ring-2/);

    // OSM attribution link includes target="_blank" rel="noopener noreferrer"
    const src = readSrc('src/components/MapTab.tsx');
    assert.match(
      src,
      /href="https:\/\/www\.openstreetmap\.org\/copyright"\s+target="_blank"\s+rel="noopener noreferrer"/,
    );

    harness.unmount();
  });

  it('produces 6 unique consecutive months on the 31st of a month (no setMonth rollover bug)', () => {
    const src = readSrc('src/components/MapTab.tsx');
    const matches = src.match(/Date\.UTC\(now\.getUTCFullYear\(\),\s*now\.getUTCMonth\(\)\s*-\s*offset,\s*1\)/g) ?? [];
    assert.equal(matches.length, 2, 'both primary and compare month dropdowns must use UTC day 1');

    // Verify math on March 31, 2026
    const march31 = new Date('2026-03-31T12:00:00.000Z');
    const months = [0, 1, 2, 3, 4, 5].map((offset) =>
      new Date(Date.UTC(march31.getUTCFullYear(), march31.getUTCMonth() - offset, 1))
        .toISOString()
        .slice(0, 7),
    );
    assert.deepEqual(months, ['2026-03', '2026-02', '2026-01', '2025-12', '2025-11', '2025-10']);
  });

  it('guards isSafePhotoUrl against backslash bypass, omits empty img src, and guards window.removeEventListener', () => {
    const src = readSrc('src/components/MapTab.tsx');
    assert.match(src, /safePhoto \? `<img src="\$\{safePhoto\}"/);
    assert.match(src, /return \/\^\(\\\/\(\?!\[\\\/\\\\\]\)\|https\?:\\\/\\\/\)\/i\.test\(trimmed\);/);
    assert.match(src, /typeof window\.removeEventListener === 'function'/);
  });

  it('does not import server.ts', () => {
    const selfSrc = readSrc('tests/edgesR50.test.ts');
    assert.doesNotMatch(selfSrc, /from\s+['"]\.\.\/server['"]/);
  });
});
