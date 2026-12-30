import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import App, {
  parseFilterStateFromUrl,
  parseTabFromUrl,
  parseUrlFilterParams,
  sanitizeStationParam,
} from '../src/App';
import {
  buildHistoricalSeriesCsv,
  computeCommuterSignatureMetrics,
  computeTemperatureVolumeImpact,
  sanitizeAggregatedStats,
  toFiniteNumber,
  toNonNegativeFinite,
} from '../src/components/AnalyticsTab';
import { parseCompareQueryParam } from '../src/components/StationDuelModal';
import { I18nProvider, resolveInitialLang } from '../src/i18n/useI18n';
import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
  type UseFocusTrapOptions,
} from '../src/hooks/useFocusTrap';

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
        Object.defineProperty(globalObj, key, { value: undefined, configurable: true, writable: true });
      }
    } else {
      Object.defineProperty(globalObj, key, { value, configurable: true, writable: true });
    }
  }
  try {
    return fn();
  } finally {
    for (const [key, { had, descriptor }] of saved.entries()) {
      if (!had) {
        delete globalObj[key];
      } else if (descriptor) {
        Object.defineProperty(globalObj, key, descriptor);
      }
    }
  }
}

function renderAppWithUrl(pathname: string, search: string, hash = ''): string {
  const mockWindow = {
    location: {
      pathname,
      search,
      hash,
      href: `https://fb.netdev.be${pathname}${search}${hash}`,
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    history: {
      pushState: () => {},
      replaceState: () => {},
    },
  };
  return withGlobals({ window: mockWindow, navigator: { onLine: true } }, () =>
    renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(App))),
  );
}

function extractActiveNavHref(html: string): string | null {
  const navMatch = html.match(/<nav\b[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'Expected <nav> landmark in App markup');
  const links = [...navMatch[0].matchAll(/<a\b([^>]*)>/g)];
  const active = links.find(([, attrs]) => /aria-current="page"/.test(attrs));
  if (!active) return null;
  const href = active[1].match(/href="([^"]+)"/);
  return href ? href[1] : null;
}

describe('URL & hash filter state parsing hardening', () => {
  it('merges hash query parameters and lets search params override hash params', () => {
    const merged = parseUrlFilterParams('?tab=map&station=CB1142', '#?tab=stats&station=CB1101&compare=CJM90');
    assert.equal(merged.get('tab'), 'map');
    assert.equal(merged.get('station'), 'CB1142');
    assert.equal(merged.get('compare'), 'CJM90');

    const inlineHash = parseUrlFilterParams('?station=cb1142#?compare=cb1101&lang=fr');
    assert.equal(inlineHash.get('station'), 'cb1142');
    assert.equal(inlineHash.get('compare'), 'cb1101');
    assert.equal(inlineHash.get('lang'), 'fr');
  });

  it('enforces exact pathname segment boundaries and case-insensitive matching', () => {
    assert.equal(parseTabFromUrl('/MAP', ''), 'hotspots');
    assert.equal(parseTabFromUrl('/stats/', ''), 'analytics');
    assert.equal(parseTabFromUrl('/docs/v1', ''), 'docs');
    assert.equal(parseTabFromUrl('/mapping', ''), 'dashboard');
    assert.equal(parseTabFromUrl('/helper', ''), 'dashboard');
    assert.equal(parseTabFromUrl('/docs-old', ''), 'dashboard');
    assert.equal(parseTabFromUrl('/statistics', ''), 'dashboard');
  });

  it('resolves hash routes and hash query tabs when search and pathname omit them', () => {
    assert.equal(parseTabFromUrl('/', '', '#stats'), 'analytics');
    assert.equal(parseTabFromUrl('/', '', '#/hotspots/panel'), 'hotspots');
    assert.equal(parseTabFromUrl('/', '', '#api-docs'), 'docs');
    assert.equal(parseTabFromUrl('/', '', '#?tab=help'), 'help');
    assert.equal(parseTabFromUrl('/', '', '#/analytics?station=cb1142'), 'analytics');
    assert.equal(parseTabFromUrl('/map', '', '#stats'), 'hotspots');
    assert.equal(parseTabFromUrl('/map', '?tab=docs', '#stats'), 'docs');
  });

  it('sanitizes station/compare params and drops self-comparisons', () => {
    assert.equal(sanitizeStationParam('  cb1142 '), 'CB1142');
    assert.equal(sanitizeStationParam('__proto__'), '');
    assert.equal(sanitizeStationParam(null), '');
    assert.equal(sanitizeStationParam(undefined), '');

    assert.deepEqual(
      parseFilterStateFromUrl('/', '', '#/stats?station=cb1142&compare=cb1101'),
      { tab: 'analytics', station: 'CB1142', compare: 'CB1101' },
    );
    assert.deepEqual(
      parseFilterStateFromUrl('/dashboard', '?station=cb1142&compare=CB1142'),
      { tab: 'dashboard', station: 'CB1142', compare: '' },
    );
    assert.deepEqual(
      parseFilterStateFromUrl('/', '?station=%3Cscript%3E&compare=constructor', '#unknown'),
      { tab: 'dashboard', station: '', compare: '' },
    );
  });

  it('parseCompareQueryParam handles trailing hash fragments and hash-embedded queries', () => {
    assert.deepEqual(parseCompareQueryParam('?compare=CB1142,CB1101#section'), ['CB1142', 'CB1101']);
    assert.deepEqual(parseCompareQueryParam('#?compare=cb1142,cjm90'), ['CB1142', 'CJM90']);
    assert.deepEqual(parseCompareQueryParam('#/map?compare=CB1142,CB1101'), ['CB1142', 'CB1101']);
    assert.equal(parseCompareQueryParam('#no-query-here'), null);
  });

  it('resolveInitialLang reads allowlisted ?lang= from hash query when search omits it', () => {
    const langFromHash = withGlobals(
      {
        window: {
          location: { pathname: '/', search: '', hash: '#/stats?lang=fr', href: 'https://fb.netdev.be/#/stats?lang=fr' },
          localStorage: { getItem: () => null },
        },
        navigator: { language: 'en-US' },
      },
      () => resolveInitialLang(),
    );
    assert.equal(langFromHash, 'fr');

    const badHashLang = withGlobals(
      {
        window: {
          location: { pathname: '/', search: '', hash: '#?lang=../../etc/passwd', href: 'https://fb.netdev.be/#?lang=../../etc/passwd' },
          localStorage: { getItem: () => null },
        },
        navigator: { language: 'nl-BE' },
      },
      () => resolveInitialLang(),
    );
    assert.equal(badHashLang, 'nl');
  });

  it('App SSR honors hash route tabs and ignores partial-segment pathnames', () => {
    assert.equal(extractActiveNavHref(renderAppWithUrl('/', '', '#stats')), '/stats');
    assert.equal(extractActiveNavHref(renderAppWithUrl('/', '', '#/help')), '/help');
    assert.equal(extractActiveNavHref(renderAppWithUrl('/mapping', '')), '/dashboard');
  });
});

describe('AnalyticsTab empty & NaN/Infinity guards', () => {
  it('toFiniteNumber and toNonNegativeFinite neutralize NaN, Infinity, blanks, and negatives', () => {
    assert.equal(toFiniteNumber(42, -1), 42);
    assert.equal(toFiniteNumber(' 12.5 ', -1), 12.5);
    assert.equal(toFiniteNumber(Number.NaN, 7), 7);
    assert.equal(toFiniteNumber(Number.POSITIVE_INFINITY, 7), 7);
    assert.equal(toFiniteNumber('', 7), 7);
    assert.equal(toFiniteNumber(null, 7), 7);
    assert.equal(toFiniteNumber(false, 7), 7);

    assert.equal(toNonNegativeFinite(-5, 10), 10);
    assert.equal(toNonNegativeFinite(0, 10), 0);
    assert.equal(toNonNegativeFinite(Number.NEGATIVE_INFINITY, 10), 10);
  });

  it('sanitizeAggregatedStats guards corrupt rows, non-finite values, and empty arrays', () => {
    const fallback = {
      schemaVersion: 'v2-verified-2026',
      dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 750000 }],
      perYearTotals: [{ year: '2026', total: 9000000, remainingProjected: 4510000 }],
      dayOfWeekAverage: [{ day: 'Tue', count: 45210, fill: '#3b82f6' }],
      topRecordDays: [{ date: '2025-05-20', count: 74520 }],
      weekdayAvg: 41848,
      weekendAvg: 23445,
      ytdTotal: 9000000,
      projectedFullYear: 13510000,
      currentMonthFullPace: 1410000,
      currentMonthIdx: 8,
      currentDay: 15,
    };

    const sanitized = sanitizeAggregatedStats(
      {
        dottedScatterData: [null, 'bad', { month: 'Feb', monthIdx: 99, '2025': Number.NaN, '2026': 800000 }],
        perYearTotals: [null, { year: '2026', total: Number.POSITIVE_INFINITY }],
        dayOfWeekAverage: [],
        topRecordDays: [{ date: '2026-06-01', count: Number.NaN }],
        weekdayAvg: Number.NaN,
        weekendAvg: -100,
        ytdTotal: Number.POSITIVE_INFINITY,
        projectedFullYear: -5,
        currentMonthFullPace: Number.NaN,
        currentMonthIdx: 42,
        currentDay: 0,
      },
      fallback,
    );

    assert.equal(sanitized.dottedScatterData.length, 1);
    assert.equal(sanitized.dottedScatterData[0]['2025'], null);
    assert.equal(sanitized.dottedScatterData[0]['2026'], 800000);
    assert.equal(sanitized.dottedScatterData[0].monthIdx, 1);
    assert.equal(sanitized.perYearTotals[0].total, 0);
    assert.equal(sanitized.perYearTotals[0].remainingProjected, 13510000);
    assert.deepEqual(sanitized.dayOfWeekAverage, fallback.dayOfWeekAverage);
    assert.equal(sanitized.topRecordDays[0].count, 0);
    assert.equal(sanitized.weekdayAvg, fallback.weekdayAvg);
    assert.equal(sanitized.weekendAvg, fallback.weekendAvg);
    assert.equal(sanitized.ytdTotal, fallback.ytdTotal);
    assert.equal(sanitized.projectedFullYear, 13510000);
    assert.equal(sanitized.currentMonthFullPace, fallback.currentMonthFullPace);
    assert.equal(sanitized.currentMonthIdx, fallback.currentMonthIdx);
    assert.equal(sanitized.currentDay, fallback.currentDay);
  });

  it('computeCommuterSignatureMetrics ignores NaN/Infinity/negative day entries', () => {
    const metrics = computeCommuterSignatureMetrics(
      [
        { day: 'Mon', count: Number.NaN },
        { day: 'Tue', count: Number.POSITIVE_INFINITY },
        { day: 'Wed', count: -250 },
        { day: 'Thu', count: 44120 },
      ],
      Number.NaN,
      Number.POSITIVE_INFINITY,
    );
    assert.deepEqual(metrics.peakDay, { day: 'Thu', count: 44120 });
    assert.ok(Number.isFinite(metrics.commuterRatio));
    assert.ok(Number.isFinite(metrics.weekdaySharePct));
    assert.ok(Number.isFinite(metrics.weekendSharePct));

    const allInvalid = computeCommuterSignatureMetrics(
      [{ day: 'Mon', count: Number.NaN }],
      0,
      -5,
    );
    assert.deepEqual(allInvalid.peakDay, { day: 'Tue', count: 45210 });
  });

  it('buildHistoricalSeriesCsv strips NaN/Infinity cells and totals cleanly', () => {
    const csv = buildHistoricalSeriesCsv(
      [
        { month: 'Jan', '2024': Number.NaN, '2025': Number.POSITIVE_INFINITY, '2026': 750000 },
        null as unknown as Record<string, any>,
      ],
      [{ year: '2025', total: Number.POSITIVE_INFINITY }],
    );
    assert.doesNotMatch(csv, /NaN|Infinity/);
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^Jan,,,,,,.*750000$/);
    assert.equal(lines[2], 'Annual Total,0,0,0,0,0,0,0,750000');
  });

  it('computeTemperatureVolumeImpact never emits NaN for non-finite inputs', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const impact = computeTemperatureVolumeImpact(bad);
      assert.doesNotMatch(impact.pct, /NaN|Infinity/);
      assert.equal(impact.pct, '+27%');
    }
  });

  it('AnalyticsTab source guards empty chart arrays with role="status" fallbacks', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');
    assert.match(src, /localizedScatterData\.length === 0/);
    assert.match(src, /aggStats\.perYearTotals\.length === 0/);
    assert.match(src, /corridorShareData\.corridors\.length === 0/);
    assert.match(src, /localizedDayOfWeekData\.length === 0/);
    assert.match(src, /aggStats\.topRecordDays\.length === 0/);
    assert.match(src, /sanitizeAggregatedStats\(data, prev\)/);
  });
});

// ---------------------------------------------------------------------------
// Minimal DOM mock for keyboard & nested focus-trap hardening tests
// ---------------------------------------------------------------------------

class HardeningEl {
  tagName: string;
  attrs = new Map<string, string>();
  children: HardeningEl[] = [];
  parentElement: HardeningEl | null = null;
  doc: HardeningDoc;
  hiddenByStyle = false;
  fieldsetDisabled = false;
  focusCount = 0;

  constructor(tagName: string, doc: HardeningDoc, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toUpperCase();
    this.doc = doc;
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }

  get isConnected(): boolean {
    let cur: HardeningEl | null = this;
    while (cur) {
      if (cur === this.doc.body) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get tabIndex(): number {
    const raw = this.attrs.get('tabindex');
    if (raw !== undefined) {
      const n = Number.parseInt(raw, 10);
      return Number.isNaN(n) ? 0 : n;
    }
    return ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName) ? 0 : -1;
  }

  appendChild(child: HardeningEl): HardeningEl {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  matches(selector: string): boolean {
    if (selector === ':disabled') {
      return this.attrs.has('disabled') || this.fieldsetDisabled;
    }
    return false;
  }

  contains(other: unknown): boolean {
    let cur = other as HardeningEl | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector: string): HardeningEl | null {
    const wanted = selector.split(',').map((s) => s.trim());
    let cur: HardeningEl | null = this;
    while (cur) {
      for (const sel of wanted) {
        if (sel === '[inert]' && cur.attrs.has('inert')) return cur;
        if (sel === '[aria-hidden="true"]' && cur.attrs.get('aria-hidden') === 'true') return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  getClientRects() {
    return this.hiddenByStyle ? [] : [{ width: 10, height: 10 }];
  }

  focus(): void {
    this.focusCount += 1;
    this.doc.activeElement = this;
  }

  querySelectorAll(selector: string): HardeningEl[] {
    const wanted = selector.split(',').map((s) => s.trim());
    const out: HardeningEl[] = [];
    const walk = (node: HardeningEl) => {
      for (const child of node.children) {
        if (
          wanted.some((sel) => {
            if (sel.startsWith('button')) return child.tagName === 'BUTTON' && !child.hasAttribute('disabled');
            if (sel.startsWith('input')) {
              return (
                child.tagName === 'INPUT' &&
                !child.hasAttribute('disabled') &&
                child.getAttribute('type') !== 'hidden'
              );
            }
            if (sel.startsWith('a[href]')) return child.tagName === 'A' && child.hasAttribute('href');
            return false;
          })
        ) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class HardeningDoc {
  body: HardeningEl;
  activeElement: HardeningEl;

  constructor() {
    this.body = new HardeningEl('body', this);
    this.activeElement = this.body;
  }

  createElement(tag: string, attrs: Record<string, string> = {}): HardeningEl {
    return new HardeningEl(tag, this, attrs);
  }
}

class HardeningWin {
  listeners: Array<(e: any) => void> = [];
  nextId = 1;
  frames = new Map<number, () => void>();

  addEventListener(type: string, fn: (e: any) => void): void {
    if (type === 'keydown') this.listeners.push(fn);
  }

  removeEventListener(type: string, fn: (e: any) => void): void {
    if (type === 'keydown') this.listeners = this.listeners.filter((l) => l !== fn);
  }

  requestAnimationFrame(cb: () => void): number {
    const id = this.nextId++;
    this.frames.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    this.frames.delete(id);
  }

  getComputedStyle(el: HardeningEl) {
    return el.hiddenByStyle
      ? { display: 'none', visibility: 'hidden' }
      : { display: 'block', visibility: 'visible' };
  }

  flush(): void {
    const entries = [...this.frames.entries()];
    this.frames.clear();
    for (const [, cb] of entries) cb();
  }

  dispatchKey(
    key: string,
    opts: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean } = {},
  ) {
    const ev = {
      key,
      shiftKey: Boolean(opts.shiftKey),
      ctrlKey: Boolean(opts.ctrlKey),
      altKey: Boolean(opts.altKey),
      metaKey: Boolean(opts.metaKey),
      defaultPrevented: false,
      isComposing: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    for (const fn of [...this.listeners]) fn(ev);
    return ev;
  }
}

function mountFocusTrap(opts: UseFocusTrapOptions) {
  let cleanups: Array<() => void> = [];
  let refs: Array<{ current: any }> = [];
  let refIdx = 0;

  const prev = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?.H;
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const dispatcher = {
    useRef: (init: any) => {
      const i = refIdx++;
      if (!refs[i]) refs[i] = { current: init };
      return refs[i];
    },
    useEffect: (cb: () => void | (() => void)) => {
      const c = cb();
      if (typeof c === 'function') cleanups.push(c);
    },
  };

  internals.H = dispatcher;
  try {
    useFocusTrap(opts);
  } finally {
    internals.H = prev;
  }

  return {
    unmount: () => {
      const toRun = cleanups;
      cleanups = [];
      for (const fn of toRun) fn();
    },
  };
}

describe('useFocusTrap hardening regression tests', () => {
  let doc: HardeningDoc;
  let win: HardeningWin;

  beforeEach(() => {
    doc = new HardeningDoc();
    win = new HardeningWin();
  });

  afterEach(() => {
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('excludes elements matching :disabled (e.g., inside disabled fieldset)', () => {
    withGlobals({ document: doc, window: win, HTMLElement: HardeningEl }, () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      const enabledBtn = container.appendChild(doc.createElement('button'));
      const fieldsetInput = container.appendChild(doc.createElement('input'));
      fieldsetInput.fieldsetDisabled = true;

      const focusables = getFocusableElements(container as unknown as HTMLElement);
      assert.deepEqual(focusables, [enabledBtn]);
    });
  });

  it('does not hijack Ctrl+Tab, Alt+Tab, or Meta+Tab browser shortcuts', () => {
    withGlobals({ document: doc, window: win, HTMLElement: HardeningEl }, () => {
      const container = doc.body.appendChild(doc.createElement('div'));
      container.appendChild(doc.createElement('button'));
      const trap = mountFocusTrap({ isOpen: true, containerRef: { current: container as unknown as HTMLElement } });
      win.flush();

      assert.equal(win.dispatchKey('Tab', { ctrlKey: true }).defaultPrevented, false);
      assert.equal(win.dispatchKey('Tab', { altKey: true }).defaultPrevented, false);
      assert.equal(win.dispatchKey('Tab', { metaKey: true }).defaultPrevented, false);
      assert.equal(win.dispatchKey('Tab').defaultPrevented, true);

      trap.unmount();
      win.flush();
    });
  });

  it('does not steal focus from the topmost trap when a middle nested trap unmounts out of order', () => {
    withGlobals({ document: doc, window: win, HTMLElement: HardeningEl }, () => {
      const outer = doc.body.appendChild(doc.createElement('div'));
      const outerTrigger = outer.appendChild(doc.createElement('button'));
      outerTrigger.focus();

      const middle = doc.body.appendChild(doc.createElement('div'));
      const middleBtn = middle.appendChild(doc.createElement('button'));

      const inner = doc.body.appendChild(doc.createElement('div'));
      const innerBtn = inner.appendChild(doc.createElement('button'));

      const tOuter = mountFocusTrap({ isOpen: true, containerRef: { current: outer as unknown as HTMLElement } });
      const tMiddle = mountFocusTrap({ isOpen: true, containerRef: { current: middle as unknown as HTMLElement } });
      win.flush();
      assert.equal(doc.activeElement, middleBtn);

      const tInner = mountFocusTrap({ isOpen: true, containerRef: { current: inner as unknown as HTMLElement } });
      win.flush();
      assert.equal(doc.activeElement, innerBtn);

      const outerTriggerFocusBefore = outerTrigger.focusCount;
      tMiddle.unmount();
      win.flush();

      assert.equal(outerTrigger.focusCount, outerTriggerFocusBefore, 'middle trap must not steal focus from inner trap');
      assert.equal(doc.activeElement, innerBtn);

      tInner.unmount();
      tOuter.unmount();
      win.flush();
    });
  });

  it('does not steal focus if a newer trap opens before a closed trap restore rAF executes', () => {
    withGlobals({ document: doc, window: win, HTMLElement: HardeningEl }, () => {
      const pageTrigger = doc.body.appendChild(doc.createElement('button'));
      pageTrigger.focus();

      const first = doc.body.appendChild(doc.createElement('div'));
      first.appendChild(doc.createElement('button'));
      const second = doc.body.appendChild(doc.createElement('div'));
      const secondBtn = second.appendChild(doc.createElement('button'));

      const tFirst = mountFocusTrap({ isOpen: true, containerRef: { current: first as unknown as HTMLElement } });
      win.flush();
      tFirst.unmount();

      // Open second modal before first modal's restore rAF fires
      const pageTriggerFocusBefore = pageTrigger.focusCount;
      const tSecond = mountFocusTrap({ isOpen: true, containerRef: { current: second as unknown as HTMLElement } });
      win.flush();

      assert.equal(pageTrigger.focusCount, pageTriggerFocusBefore);
      assert.equal(doc.activeElement, secondBtn);

      tSecond.unmount();
      win.flush();
    });
  });

  it('skips focus restoration when the original trigger became disabled or hidden', () => {
    withGlobals({ document: doc, window: win, HTMLElement: HardeningEl }, () => {
      const trigger = doc.body.appendChild(doc.createElement('button'));
      trigger.focus();

      const modal = doc.body.appendChild(doc.createElement('div'));
      const modalBtn = modal.appendChild(doc.createElement('button'));

      const trap = mountFocusTrap({ isOpen: true, containerRef: { current: modal as unknown as HTMLElement } });
      win.flush();
      assert.equal(doc.activeElement, modalBtn);

      trigger.hiddenByStyle = true;
      const focusBefore = trigger.focusCount;
      trap.unmount();
      win.flush();
      assert.equal(trigger.focusCount, focusBefore);
    });
  });

  it('wires native onCancel and onClose handlers on the App privacy <dialog>', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /onCancel=\{\(e\) => \{\s*e\.preventDefault\(\);\s*closePrivacyDialog\(\);\s*\}\}/);
    assert.match(appSrc, /onClose=\{\(\) => setIsPrivacyOpen\(false\)\}/);
  });
});
