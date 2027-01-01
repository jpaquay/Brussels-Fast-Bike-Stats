import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { STATIONS } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import {
  DEFAULT_LANG,
  LANG_STORAGE_KEY,
  TRANSLATIONS,
  type SupportedLang,
} from '../src/i18n/translations.ts';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
  type I18nContextValue,
} from '../src/i18n/useI18n.tsx';

// ---------------------------------------------------------------------------
// Global env snapshot / restore helpers
// ---------------------------------------------------------------------------

interface SavedGlobal {
  had: boolean;
  descriptor: PropertyDescriptor | undefined;
}

const savedGlobals = new Map<string, SavedGlobal>();

function setGlobal(key: string, value: unknown): void {
  if (!savedGlobals.has(key)) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, key);
    const descriptor = had ? Object.getOwnPropertyDescriptor(globalThis, key) : undefined;
    savedGlobals.set(key, { had, descriptor });
  }
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    configurable: true,
  });
}

function deleteGlobal(key: string): void {
  if (!savedGlobals.has(key)) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, key);
    const descriptor = had ? Object.getOwnPropertyDescriptor(globalThis, key) : undefined;
    savedGlobals.set(key, { had, descriptor });
  }
  delete (globalThis as Record<string, unknown>)[key];
}

function restoreGlobals(): void {
  for (const [key, saved] of savedGlobals.entries()) {
    if (saved.had && saved.descriptor) {
      Object.defineProperty(globalThis, key, saved.descriptor);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
  savedGlobals.clear();
}

afterEach(() => {
  restoreGlobals();
});

// ---------------------------------------------------------------------------
// Minimal React 19 hook dispatcher for I18nProvider lifecycle tests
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

function mountI18nProvider(): {
  getContext: () => I18nContextValue;
  unmount: () => void;
} {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const states: unknown[] = [];
  const callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }> = [];
  const memos: Array<{ value: unknown; deps: readonly unknown[] | undefined }> = [];
  const effects: EffectSlot[] = [];

  let latestValue!: I18nContextValue;
  let needsRerender = false;
  let rendering = false;

  const render = () => {
    rendering = true;
    needsRerender = false;
    let stateIdx = 0;
    let cbIdx = 0;
    let memoIdx = 0;
    let effectIdx = 0;
    const pendingEffects: Array<{
      slot: EffectSlot;
      create: () => (() => void) | void;
      deps: readonly unknown[] | undefined;
    }> = [];

    const prevDispatcher = internals.H;
    internals.H = {
      useState<S>(initial: S | (() => S)) {
        const idx = stateIdx++;
        if (idx >= states.length) {
          states.push(typeof initial === 'function' ? (initial as () => S)() : initial);
        }
        const setState = (next: S | ((prev: S) => S)) => {
          const prevVal = states[idx] as S;
          const nextVal =
            typeof next === 'function' ? (next as (prev: S) => S)(prevVal) : next;
          if (!Object.is(prevVal, nextVal)) {
            states[idx] = nextVal;
            if (rendering) {
              needsRerender = true;
            } else {
              render();
            }
          }
        };
        return [states[idx] as S, setState] as const;
      },
      useCallback<T extends (...args: never[]) => unknown>(
        fn: T,
        deps: readonly unknown[],
      ): T {
        const idx = cbIdx++;
        if (idx >= callbacks.length || depsChanged(callbacks[idx].deps, deps)) {
          callbacks[idx] = { fn, deps };
        }
        return callbacks[idx].fn as T;
      },
      useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
        const idx = memoIdx++;
        if (idx >= memos.length || depsChanged(memos[idx].deps, deps)) {
          memos[idx] = { value: factory(), deps };
        }
        return memos[idx].value as T;
      },
      useEffect(create: () => (() => void) | void, deps?: readonly unknown[]) {
        const idx = effectIdx++;
        if (idx >= effects.length) {
          const slot: EffectSlot = { deps: undefined, cleanup: undefined };
          effects.push(slot);
          pendingEffects.push({ slot, create, deps });
        } else {
          const slot = effects[idx];
          if (depsChanged(slot.deps, deps)) {
            pendingEffects.push({ slot, create, deps });
          }
        }
      },
    };

    try {
      const element = I18nProvider({ children: null }) as React.ReactElement<{
        value: I18nContextValue;
      }>;
      latestValue = element.props.value;
    } finally {
      internals.H = prevDispatcher;
      rendering = false;
    }

    for (const pending of pendingEffects) {
      if (typeof pending.slot.cleanup === 'function') {
        pending.slot.cleanup();
      }
      pending.slot.deps = pending.deps;
      pending.slot.cleanup = pending.create();
    }

    if (needsRerender) {
      render();
    }
  };

  render();

  return {
    getContext: () => latestValue,
    unmount() {
      for (const slot of effects) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// R51 fix verification: stations.ts & counterPhotos.ts time label normalization
// ---------------------------------------------------------------------------

describe('Round 52: stations.ts & counterPhotos.ts peak-hour time normalization', () => {
  const STRICT_12H_RE = /^(0[1-9]|1[0-2]):[0-5]\d (AM|PM)$/;
  const R51_PM_STATIONS: Readonly<Record<string, string>> = {
    CB1143: '05:30 PM',
    CB2105: '05:15 PM',
    CAT17: '06:00 PM',
    CB1699: '05:45 PM',
    CEK18: '06:10 PM',
    CJE181: '05:30 PM',
    CLW239: '06:00 PM',
    COM205: '05:45 PM',
  };

  it('eliminates all hybrid 24h+AM/PM timestamps across STATIONS and COUNTER_PHOTOS', () => {
    const stationIds = STATIONS.map((s) => s.id).sort();
    assert.deepEqual(Object.keys(COUNTER_PHOTOS).sort(), stationIds);

    for (const station of STATIONS) {
      assert.match(
        station.peakHourTime,
        STRICT_12H_RE,
        `${station.id} peakHourTime "${station.peakHourTime}" must be strict 12-hour HH:MM AM/PM`,
      );

      const expectedLabel = `${station.peakHourBikes} bikes/h (${station.peakHourTime})`;
      assert.equal(station.peakHourLabel, expectedLabel);

      const photo = COUNTER_PHOTOS[station.id];
      assert.ok(photo, `Missing COUNTER_PHOTOS entry for ${station.id}`);
      assert.equal(photo.peakHour, expectedLabel);
      assert.equal(photo.photo, station.photo);
      assert.equal(photo.caption, station.caption);
      assert.equal(photo.district, station.district);
      assert.equal(photo.speedAvg, station.speedAvgLabel);
      assert.equal(photo.peakDay, station.peakDayLabel);
      assert.equal(photo.lat, station.coordinates.lat);
      assert.equal(photo.lng, station.coordinates.lng);

      // Ensure no hybrid 00:xx or 13:xx-23:xx paired with AM/PM anywhere in the label
      assert.doesNotMatch(station.peakHourLabel, /\b(00|1[3-9]|2[0-3]):\d{2}\s*(AM|PM)\b/i);
      assert.doesNotMatch(photo.peakHour, /\b(00|1[3-9]|2[0-3]):\d{2}\s*(AM|PM)\b/i);
    }
  });

  it('normalizes the 8 R51 evening-peak stations to canonical 12-hour PM times', () => {
    for (const [id, expectedTime] of Object.entries(R51_PM_STATIONS)) {
      const station = STATIONS.find((s) => s.id === id);
      assert.ok(station, `Missing station ${id}`);
      assert.equal(station.peakHourTime, expectedTime);
      assert.equal(station.peakHourLabel, `${station.peakHourBikes} bikes/h (${expectedTime})`);
      assert.equal(COUNTER_PHOTOS[id].peakHour, station.peakHourLabel);
    }
  });
});

// ---------------------------------------------------------------------------
// Round 52: useI18n.tsx edge & fallback hardening
// ---------------------------------------------------------------------------

describe('Round 52: useI18n.tsx edge cases & fallback hardening', () => {
  it('falls back from invalid/corrupt localStorage values to navigator.language', () => {
    const invalidStoredValues = ['de', 'es', 'fr_BE', '   ', '__proto__', 'constructor'];
    for (const badVal of invalidStoredValues) {
      setGlobal('window', {
        location: { search: '', hash: '' },
        localStorage: { getItem: () => badVal, setItem: () => {} },
      });
      setGlobal('navigator', { language: 'nl-BE' });
      assert.equal(
        resolveInitialLang(),
        'nl',
        `Expected invalid localStorage value "${badVal}" to fall back to navigator "nl"`,
      );
    }

    // Non-string runtime corruption from storage mock
    setGlobal('window', {
      location: { search: '', hash: '' },
      localStorage: { getItem: () => 42 as unknown as string, setItem: () => {} },
    });
    setGlobal('navigator', { language: 'fr-BE' });
    assert.equal(resolveInitialLang(), 'fr');
  });

  it('accepts valid BCP-47 region tags in localStorage and hash params, and ignores underscores', () => {
    setGlobal('window', {
      location: { search: '', hash: '' },
      localStorage: { getItem: () => '  NL-BE  ', setItem: () => {} },
    });
    setGlobal('navigator', { language: 'en-GB' });
    assert.equal(resolveInitialLang(), 'nl');

    // Whitespace-only search lang falls through to hash param
    setGlobal('window', {
      location: { search: '?lang=%20%20', hash: '#/analytics?lang=FR-BE' },
      localStorage: { getItem: () => 'nl', setItem: () => {} },
    });
    assert.equal(resolveInitialLang(), 'fr');

    // Explicit unsupported search lang skips hash and falls back to localStorage
    setGlobal('window', {
      location: { search: '?lang=de', hash: '#/analytics?lang=fr' },
      localStorage: { getItem: () => 'nl', setItem: () => {} },
    });
    assert.equal(resolveInitialLang(), 'nl');

    // Underscore locale in URL is rejected (BCP-47 hyphen required)
    setGlobal('window', {
      location: { search: '?lang=fr_BE', hash: '' },
      localStorage: { getItem: () => null, setItem: () => {} },
    });
    setGlobal('navigator', { language: 'nl-BE' });
    assert.equal(resolveInitialLang(), 'nl');

    // Missing location & navigator falls back to DEFAULT_LANG
    setGlobal('window', {});
    deleteGlobal('navigator');
    assert.equal(resolveInitialLang(), DEFAULT_LANG);
  });

  it('normalizes -0 and guards non-finite / non-integer inputs in default context', () => {
    deleteGlobal('window');
    deleteGlobal('navigator');

    let captured!: I18nContextValue;
    function Consumer() {
      captured = useI18n();
      return React.createElement('span', null, captured.t('navDashboard'));
    }

    const html = renderToStaticMarkup(React.createElement(Consumer));
    assert.equal(html, `<span>${TRANSLATIONS.en.navDashboard}</span>`);
    assert.equal(captured.formatNumber(-0), '0');
    assert.equal(captured.formatNumber(0), '0');
    assert.equal(captured.formatNumber(NaN), '—');
    assert.equal(captured.formatNumber(Infinity), '—');
    assert.equal(captured.formatNumber(-Infinity), '—');
    assert.equal(captured.getMonthShort(1.5), '');
    assert.equal(captured.getMonthShort(NaN), '');
    assert.equal(captured.getMonthShort(-1), '');
    assert.equal(captured.getMonthShort(12), '');
  });

  it('handles missing documentElement, non-function/throwing ndSetLang, and missing event APIs', () => {
    setGlobal('document', { documentElement: null });
    setGlobal('window', {
      location: { href: 'https://fb.netdev.be/', search: '', hash: '' },
      localStorage: { getItem: () => null, setItem: () => {} },
      ndSetLang: true, // non-function truthy value must not throw
    });

    const mounted1 = mountI18nProvider();
    try {
      const ctx = mounted1.getContext();
      assert.equal(ctx.lang, 'en');
      assert.equal(ctx.formatNumber(-0), '0');
      assert.doesNotThrow(() => ctx.setLang('fr'));
      assert.equal(mounted1.getContext().lang, 'fr');
    } finally {
      assert.doesNotThrow(() => mounted1.unmount());
    }

    // Throwing ndSetLang hook must not break provider mount or setLang
    setGlobal('document', { documentElement: { lang: '' } });
    setGlobal('window', {
      location: { href: 'https://fb.netdev.be/', search: '', hash: '' },
      localStorage: { getItem: () => null, setItem: () => {} },
      ndSetLang: () => {
        throw new Error('external hook failed');
      },
    });

    const mounted2 = mountI18nProvider();
    try {
      assert.doesNotThrow(() => mounted2.getContext().setLang('nl'));
      assert.equal(mounted2.getContext().lang, 'nl');
    } finally {
      mounted2.unmount();
    }
  });

  it('keeps popstate/hashchange listeners stable across setLang updates and handles hashchange', () => {
    const listeners = new Map<string, Set<() => void>>();
    let addCalls = 0;
    let removeCalls = 0;
    let currentUrl = new URL('https://fb.netdev.be/dashboard');
    const storageMap = new Map<string, string>();

    const windowObj = {
      location: {
        get href() {
          return currentUrl.toString();
        },
        get search() {
          return currentUrl.search;
        },
        get pathname() {
          return currentUrl.pathname;
        },
        get hash() {
          return currentUrl.hash;
        },
      },
      localStorage: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, val: string) => {
          storageMap.set(key, val);
        },
      },
      history: {
        replaceState: (_state: unknown, _title: string, url: string) => {
          currentUrl = new URL(url, currentUrl.origin);
        },
      },
      addEventListener(event: string, fn: () => void) {
        addCalls++;
        let set = listeners.get(event);
        if (!set) {
          set = new Set();
          listeners.set(event, set);
        }
        set.add(fn);
      },
      removeEventListener(event: string, fn: () => void) {
        removeCalls++;
        listeners.get(event)?.delete(fn);
      },
    };

    setGlobal('window', windowObj);
    setGlobal('document', { documentElement: { lang: '' } });

    const mounted = mountI18nProvider();
    try {
      assert.equal(addCalls, 2); // popstate + hashchange
      assert.equal(removeCalls, 0);

      // Multiple setLang calls must not churn listeners
      mounted.getContext().setLang('fr');
      mounted.getContext().setLang('NL-BE' as SupportedLang);
      assert.equal(addCalls, 2);
      assert.equal(removeCalls, 0);
      assert.equal(mounted.getContext().lang, 'nl');
      assert.equal(storageMap.get(LANG_STORAGE_KEY), 'nl');

      // hashchange with supported lang when search is cleared updates active lang
      currentUrl = new URL('https://fb.netdev.be/dashboard#/map?lang=fr');
      for (const fn of Array.from(listeners.get('hashchange') ?? [])) {
        fn();
      }
      assert.equal(mounted.getContext().lang, 'fr');

      // hashchange with unsupported lang leaves active lang unchanged
      currentUrl = new URL('https://fb.netdev.be/dashboard#/map?lang=xx');
      for (const fn of Array.from(listeners.get('hashchange') ?? [])) {
        fn();
      }
      assert.equal(mounted.getContext().lang, 'fr');
    } finally {
      mounted.unmount();
    }

    assert.equal(removeCalls, 2);
    assert.equal(listeners.get('popstate')?.size ?? 0, 0);
    assert.equal(listeners.get('hashchange')?.size ?? 0, 0);
  });
});
