import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  StationDuelModal,
  type StationDuelModalProps,
} from '../src/components/StationDuelModal';
import {
  ShareSnapshotModal,
  type ShareSnapshotModalProps,
} from '../src/components/ShareSnapshotModal';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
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
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';

function makeI18nValue(lang: SupportedLang = DEFAULT_LANG): I18nContextValue {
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

class MockElement {
  tagName: string;
  doc: MockDocument;
  attrs: Map<string, string>;
  style: Record<string, string> = {};
  children: MockElement[] = [];
  parentNode: MockElement | null = null;
  value = '';
  tabIndex: number;
  isConnected = true;
  selectionRange: [number, number] | null = null;
  selectCalls = 0;
  focusCalls = 0;

  constructor(tag: string, doc: MockDocument, attrs: Record<string, string> = {}) {
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = new Map(Object.entries(attrs));
    const lower = tag.toLowerCase();
    this.tabIndex =
      attrs.tabindex !== undefined
        ? Number(attrs.tabindex)
        : lower === 'button' || lower === 'select' || lower === 'textarea'
          ? 0
          : -1;
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, String(val));
    if (name.toLowerCase() === 'tabindex') this.tabIndex = Number(val);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    child.parentNode = null;
    child.isConnected = false;
    return child;
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  focus(): void {
    this.focusCalls += 1;
    this.doc.activeElement = this;
  }

  select(): void {
    this.selectCalls += 1;
    // Simulate real browser focus steal when selecting a textarea
    this.doc.activeElement = this;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionRange = [start, end];
  }

  closest(): null {
    return null;
  }

  getClientRects(): Array<{ width: number; height: number }> {
    return [{ width: 100, height: 32 }];
  }

  querySelectorAll(): MockElement[] {
    return this.children;
  }
}

function createMockElement(tag: string, doc: MockDocument, attrs: Record<string, string> = {}): MockElement {
  return new MockElement(tag, doc, attrs);
}

class MockDocument {
  body: MockElement;
  activeElement: MockElement | null;
  execCopyResult = true;
  execCommands: string[] = [];
  createdTextareas: MockElement[] = [];

  constructor() {
    this.body = createMockElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tag: string): MockElement {
    const el = createMockElement(tag, this);
    if (tag.toLowerCase() === 'textarea') {
      this.createdTextareas.push(el);
    }
    return el;
  }

  execCommand(cmd: string): boolean {
    this.execCommands.push(cmd);
    return this.execCopyResult;
  }
}

class MockWindow {
  location = { href: 'https://fb.netdev.be/hotspots?lang=en' };
  history = {
    replaceState: () => {},
  };
  private listeners = new Map<string, Array<(e: unknown) => void>>();
  private rafQueue = new Map<number, () => void>();
  private nextRafId = 1;

  get keydownListenerCount(): number {
    return this.listeners.get('keydown')?.length ?? 0;
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((item) => item !== fn),
    );
  }

  requestAnimationFrame(cb: () => void): number {
    const id = this.nextRafId++;
    this.rafQueue.set(id, cb);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    this.rafQueue.delete(id);
  }

  flushRaf(): void {
    const entries = Array.from(this.rafQueue.entries());
    this.rafQueue.clear();
    for (const [, cb] of entries) cb();
  }

  getComputedStyle() {
    return { display: 'block', visibility: 'visible' };
  }

  dispatchKeyDown(key: string, opts: { shiftKey?: boolean; isComposing?: boolean; defaultPrevented?: boolean } = {}) {
    const event = {
      key,
      shiftKey: Boolean(opts.shiftKey),
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: Boolean(opts.isComposing),
      defaultPrevented: Boolean(opts.defaultPrevented),
      propagationStopped: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {
        event.propagationStopped = true;
      },
    };
    for (const fn of [...(this.listeners.get('keydown') ?? [])]) {
      fn(event);
    }
    return event;
  }
}

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();
  const cleared: number[] = [];
  return {
    scheduled,
    cleared,
    setTimeout: ((fn: () => void, ms = 0) => {
      const id = nextId++;
      scheduled.set(id, { fn, ms });
      return id;
    }) as unknown as typeof setTimeout,
    clearTimeout: ((id: number) => {
      cleared.push(id);
      scheduled.delete(id);
    }) as unknown as typeof clearTimeout,
    flushAll() {
      const entries = Array.from(scheduled.entries());
      scheduled.clear();
      for (const [, item] of entries) item.fn();
    },
  };
}

function findElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, predicate, out);
    return out;
  }
  if (!React.isValidElement(node)) return out;
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props && 'children' in el.props) {
    findElements(el.props.children as React.ReactNode, predicate, out);
  }
  return out;
}

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement(node)) {
    return extractText((node.props as Record<string, unknown>).children as React.ReactNode);
  }
  return '';
}

function createHarness<P extends object>(
  Component: (props: P) => React.ReactNode | Promise<React.ReactNode>,
  lang: SupportedLang = 'en',
) {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ value: unknown; deps?: unknown[] }> = [];
  const effects: Array<{ fn: () => void | (() => void); deps?: unknown[]; cleanup?: () => void }> = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((v, i) => !Object.is(v, prev[i]));
  };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (!internals) throw new Error('React internals unavailable');

  const i18nVal = makeI18nValue(lang);
  const dispatcher = {
    useState(init: unknown) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? (init as () => unknown)() : init;
      }
      const setState = (next: unknown) => {
        states[idx] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[idx]) : next;
      };
      return [states[idx], setState];
    },
    useRef(init: unknown) {
      const idx = refIdx++;
      if (!refs[idx]) refs[idx] = { current: init };
      return refs[idx];
    },
    useMemo(factory: () => unknown, deps?: unknown[]) {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memos[idx] = { value: factory(), deps };
      }
      return memos[idx].value;
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = effectIdx++;
      effects[idx] = { ...effects[idx], fn, deps };
    },
    useContext() {
      return i18nVal;
    },
    useCallback<T extends Function>(fn: T) {
      return fn;
    },
  };

  return {
    mount(props: P, refTarget?: unknown): React.ReactNode {
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      effectIdx = 0;
      const prevH = internals.H;
      const prevDeps = effects.map((e) => e?.deps);
      internals.H = dispatcher;
      let tree: React.ReactNode;
      try {
        tree = Component(props) as React.ReactNode;
      } finally {
        internals.H = prevH;
      }
      if (refTarget !== undefined && refs[0]) {
        refs[0].current = refTarget;
      }
      for (let i = 0; i < effects.length; i++) {
        const eff = effects[i];
        if (!eff) continue;
        if (!prevDeps[i] || depsChanged(prevDeps[i], eff.deps)) {
          eff.cleanup?.();
          const res = eff.fn();
          eff.cleanup = typeof res === 'function' ? res : undefined;
        }
      }
      return tree;
    },
    unmount() {
      for (const eff of effects) {
        eff?.cleanup?.();
      }
    },
  };
}

function makeDuelProps(overrides: Partial<StationDuelModalProps> = {}): StationDuelModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    initialStationA: 'CB1142',
    initialStationB: 'CB1101',
    liveData: {
      CB1142: { day_cnt: 3200, hour_cnt: 280, year_cnt: 650000 },
      CB1101: { day_cnt: 2400, hour_cnt: 190, year_cnt: 480000 },
    },
    ...overrides,
  };
}

function makeShareProps(overrides: Partial<ShareSnapshotModalProps> = {}): ShareSnapshotModalProps {
  return {
    isOpen: true,
    onClose: () => {},
    isDark: true,
    ytdTotal: 1234567,
    todayTotal: 4567,
    hourTotal: 321,
    weather: null,
    corridorReport: computeCorridorIntelligence({}),
    ...overrides,
  };
}

describe('StationDuelModal & ShareSnapshotModal dialog UX lift', () => {
  it('StationDuelModal wires aria-describedby, aria-keyshortcuts, and localized close hint footer', () => {
    const enHtml = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(StationDuelModal, makeDuelProps())),
    );
    assert.match(enHtml, /aria-describedby="station-duel-subtitle"/);
    assert.match(enHtml, /<p[^>]*id="station-duel-subtitle"/);
    assert.match(enHtml, /aria-keyshortcuts="Escape"/);
    assert.match(enHtml, /Press Esc or click outside to close/);
    assert.match(enHtml, />Close<\/button>/);

    const harness = createHarness(StationDuelModal, 'fr');
    const frTree = harness.mount(makeDuelProps());
    const closeBtns = findElements(
      frTree,
      (el) => el.type === 'button' && el.props['aria-keyshortcuts'] === 'Escape',
    );
    assert.equal(closeBtns.length, 2, 'header and footer close buttons declare Escape shortcut');
    assert.match(extractText(frTree), /Appuyez sur Échap ou cliquez en dehors pour fermer/);
    harness.unmount();
  });

  it('StationDuelModal fallbackExecCopy preserves keyboard focus, hides transient textarea, and sets selection range', async () => {
    const mockDoc = new MockDocument();
    const mockWin = new MockWindow();
    const shareTriggerBtn = createMockElement('button', mockDoc);
    mockDoc.body.appendChild(shareTriggerBtn);
    shareTriggerBtn.focus();

    const harness = createHarness(StationDuelModal, 'en');
    await withGlobalsAsync(
      {
        window: mockWin,
        document: mockDoc,
        HTMLElement: MockElement,
        fetch: async () => ({ ok: false, json: async () => null }),
        navigator: {
          clipboard: {
            writeText: async () => {
              throw new Error('NotAllowedError');
            },
          },
        },
      },
      async () => {
        try {
          const props = makeDuelProps();
          const tree = harness.mount(props);
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          assert.ok(shareBtn);
          await (shareBtn.props.onClick as () => Promise<void>)();

          assert.equal(mockDoc.createdTextareas.length, 1);
          const ta = mockDoc.createdTextareas[0];
          assert.equal(ta.getAttribute('aria-hidden'), 'true');
          assert.equal(ta.tabIndex, -1);
          assert.equal(ta.selectCalls, 1);
          assert.deepEqual(ta.selectionRange, [0, ta.value.length]);
          assert.equal(mockDoc.body.children.includes(ta), false);
          assert.equal(mockDoc.activeElement, shareTriggerBtn, 'focus must stay on share button');
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('StationDuelModal keeps copy fallback persistent, keyboard-focusable, aria-described, and clears on pair change', async () => {
    const timers = createFakeTimers();
    const mockDoc = new MockDocument();
    mockDoc.execCopyResult = false;
    const harness = createHarness(StationDuelModal, 'en');

    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        fetch: async () => ({ ok: false, json: async () => null }),
        navigator: undefined,
      },
      async () => {
        try {
          const props = makeDuelProps();
          let tree = harness.mount(props);
          const shareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          await (shareBtn.props.onClick as () => Promise<void>)();

          // Failure fallback stays persistent (no auto-hide timer).
          assert.equal(timers.scheduled.size, 0);

          tree = harness.mount(props);
          const updatedShareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1142,CB1101'),
          )[0];
          assert.equal(updatedShareBtn.props['aria-describedby'], 'duel-copy-fallback');
          assert.match(String(updatedShareBtn.props.className), /amber/);

          const fallbackEl = findElements(
            tree,
            (el) => el.props['data-testid'] === 'duel-copy-fallback',
          )[0];
          assert.ok(fallbackEl);
          assert.equal(fallbackEl.props.id, 'duel-copy-fallback');
          assert.equal(fallbackEl.props.tabIndex, 0);
          assert.match(String(fallbackEl.props['aria-label']), /CB1142,CB1101/);

          // Swapping station pair triggers effect that clears stale failure fallback.
          const swapBtn = findElements(
            tree,
            (el) => el.type === 'button' && el.props['aria-label'] === 'Swap Station A and Station B',
          )[0];
          (swapBtn.props.onClick as () => void)();
          harness.mount(props);
          tree = harness.mount(props);
          assert.equal(
            findElements(tree, (el) => el.props['data-testid'] === 'duel-copy-fallback').length,
            0,
          );
          const swappedShareBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('CB1101,CB1142'),
          )[0];
          assert.equal(swappedShareBtn.props['aria-describedby'], undefined);
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('ShareSnapshotModal wires aria-describedby, Escape shortcuts, drag-safe backdrop, and missing-location fallback', () => {
    const html = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(ShareSnapshotModal, makeShareProps())),
    );
    assert.match(html, /aria-describedby="share-snapshot-subtitle"/);
    assert.match(html, /<p[^>]*id="share-snapshot-subtitle"/);
    assert.match(html, /aria-keyshortcuts="Escape"/);

    let closeCalls = 0;
    const noLocWin = new MockWindow();
    (noLocWin as { location?: unknown }).location = undefined;
    const harness = createHarness(ShareSnapshotModal, 'en');
    withGlobals(
      {
        window: noLocWin, // missing location object must not throw
        document: new MockDocument(),
        HTMLElement: MockElement,
        navigator: {},
      },
      () => {
        try {
          const tree = harness.mount(makeShareProps({ onClose: () => { closeCalls += 1; } }));
          const dialog = findElements(tree, (el) => el.props.role === 'dialog')[0];
          assert.ok(dialog);

          // Drag-out click (target !== currentTarget) must not dismiss
          (dialog.props.onClick as (e?: { target: unknown; currentTarget: unknown }) => void)({
            target: 'inner',
            currentTarget: 'backdrop',
          });
          assert.equal(closeCalls, 0);

          // Direct backdrop click closes
          (dialog.props.onClick as (e?: { target: unknown; currentTarget: unknown }) => void)({
            target: 'backdrop',
            currentTarget: 'backdrop',
          });
          assert.equal(closeCalls, 1);

          // Legacy no-arg call stays safe
          (dialog.props.onClick as () => void)();
          assert.equal(closeCalls, 2);

          const closeBtns = findElements(
            tree,
            (el) => el.type === 'button' && el.props['aria-keyshortcuts'] === 'Escape',
          );
          assert.equal(closeBtns.length, 2);
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('ShareSnapshotModal fallbackExecCopy preserves focus and manual fallback stays persistent until retry succeeds', async () => {
    const timers = createFakeTimers();
    const mockDoc = new MockDocument();
    const copyTriggerBtn = createMockElement('button', mockDoc);
    mockDoc.body.appendChild(copyTriggerBtn);
    copyTriggerBtn.focus();

    const harness = createHarness(ShareSnapshotModal, 'en');

    // 1) Clipboard rejects -> execCommand succeeds & preserves focus on button
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        HTMLElement: MockElement,
        navigator: {
          clipboard: {
            writeText: async () => {
              throw new Error('Permission denied');
            },
          },
        },
      },
      async () => {
        const props = makeShareProps();
        const tree = harness.mount(props);
        const copyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        await (copyBtn.props.onClick as () => Promise<void>)();

        assert.equal(mockDoc.createdTextareas.length, 1);
        const ta = mockDoc.createdTextareas[0];
        assert.equal(ta.getAttribute('aria-hidden'), 'true');
        assert.equal(ta.tabIndex, -1);
        assert.deepEqual(ta.selectionRange, [0, ta.value.length]);
        assert.equal(mockDoc.activeElement, copyTriggerBtn, 'focus must stay on copy button');
        timers.flushAll();
      },
    );

    // 2) Both fail -> persistent focusable fallback linked via aria-describedby
    mockDoc.execCopyResult = false;
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: undefined,
      },
      async () => {
        const props = makeShareProps();
        let tree = harness.mount(props);
        const copyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        await (copyBtn.props.onClick as () => Promise<void>)();

        assert.equal(timers.scheduled.size, 0);
        tree = harness.mount(props);
        const failedCopyBtn = findElements(
          tree,
          (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
        )[0];
        assert.equal(failedCopyBtn.props['aria-describedby'], 'share-copy-fallback');
        assert.match(String(failedCopyBtn.props.className), /amber/);

        const fallbackEl = findElements(
          tree,
          (el) => el.props['data-testid'] === 'share-copy-fallback',
        )[0];
        assert.equal(fallbackEl.props.id, 'share-copy-fallback');
        assert.equal(fallbackEl.props.tabIndex, 0);
        assert.equal(extractText(fallbackEl), 'https://fb.netdev.be/hotspots?lang=en');
      },
    );

    // 3) Retry succeeds -> clears fallback and schedules 2.2s copied reset timer
    await withGlobalsAsync(
      {
        window: new MockWindow(),
        document: mockDoc,
        HTMLElement: MockElement,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        navigator: {
          clipboard: {
            writeText: async () => {},
          },
        },
      },
      async () => {
        try {
          const props = makeShareProps();
          let tree = harness.mount(props);
          const copyBtn = findElements(
            tree,
            (el) => el.type === 'button' && extractText(el).includes('Copy Summary & Link'),
          )[0];
          await (copyBtn.props.onClick as () => Promise<void>)();

          tree = harness.mount(props);
          assert.equal(
            findElements(tree, (el) => el.props['data-testid'] === 'share-copy-fallback').length,
            0,
          );
          assert.equal(timers.scheduled.size, 1);
          const [firstTimer] = timers.scheduled.values();
          assert.equal(firstTimer.ms, 2200);
          assert.ok(
            findElements(tree, (el) => el.type === 'button' && extractText(el).includes('Copied!'))
              .length === 1,
          );
          timers.flushAll();
        } finally {
          harness.unmount();
        }
      },
    );
  });

  it('both modals cleanly restore trigger focus via useFocusTrap on Escape dismissal', () => {
    const mockDoc = new MockDocument();
    const mockWin = new MockWindow();
    const trigger = createMockElement('button', mockDoc);
    mockDoc.body.appendChild(trigger);
    trigger.focus();

    const dialog = createMockElement('div', mockDoc, { tabindex: '-1' });
    const closeBtn = createMockElement('button', mockDoc);
    dialog.appendChild(closeBtn);
    mockDoc.body.appendChild(dialog);

    const shareHarness = createHarness(ShareSnapshotModal, 'en');
    let closed = false;
    withGlobals(
      { window: mockWin, document: mockDoc, HTMLElement: MockElement },
      () => {
        try {
          shareHarness.mount(makeShareProps({ isOpen: true, onClose: () => { closed = true; } }), dialog);
          assert.equal(getActiveFocusTrapDepth(), 1);
          const esc = mockWin.dispatchKeyDown('Escape');
          assert.equal(esc.defaultPrevented, true);
          assert.equal(closed, true);
          shareHarness.mount(makeShareProps({ isOpen: false }), null);
          assert.equal(getActiveFocusTrapDepth(), 0);
          mockWin.flushRaf();
          assert.equal(mockDoc.activeElement, trigger);
        } finally {
          shareHarness.unmount();
        }
      },
    );
  });
});
