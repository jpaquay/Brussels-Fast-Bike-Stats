import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  COMMUNE_NAMES,
  CORRIDOR_NAMES,
  DAY_SHORT_LABELS,
  DEFAULT_LANG,
  LANG_LABELS,
  LANG_LOCALES,
  LANG_STORAGE_KEY,
  MONTH_FULL_LABELS,
  MONTH_LABELS,
  SUPPORTED_LANGS,
  TRANSLATIONS,
  WEATHER_CONDITION_LABELS,
  interpolate,
  localizeCommuneForLang,
  localizeCorridorForLang,
  localizeDayShortForLang,
  localizeGearTipForLang,
  localizeMomentumForLang,
  localizeMonthFullForLang,
  localizeWeatherConditionForLang,
  normalizeLang,
  translate,
  type SupportedLang,
  type TranslationKey,
} from '../src/i18n/translations';
import {
  I18nProvider,
  resolveInitialLang,
  useI18n,
  type I18nContextValue,
} from '../src/i18n/useI18n';
import { CORRIDORS, STATIONS } from '../src/data/stations';

// ---------------------------------------------------------------------------
// Global env snapshot / restore helpers (zero external test deps)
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
// Minimal window / document mock for I18nProvider lifecycle tests
// ---------------------------------------------------------------------------

interface MockBrowserOptions {
  href?: string;
  storage?: Record<string, string>;
  throwOnStorageGet?: boolean;
  throwOnStorageSet?: boolean;
  throwOnReplaceState?: boolean;
  throwOnLocationSearch?: boolean;
  navigatorLang?: string;
}

interface MockBrowser {
  windowObj: Record<string, unknown>;
  documentObj: { documentElement: { lang: string } };
  storageMap: Map<string, string>;
  ndSetLangCalls: string[];
  replaceStateCalls: Array<{ url: string }>;
  dispatchPopState: (nextHref: string) => void;
  getListenerCount: (event: string) => number;
}

function createMockBrowser(opts: MockBrowserOptions = {}): MockBrowser {
  const storageMap = new Map<string, string>(Object.entries(opts.storage ?? {}));
  const ndSetLangCalls: string[] = [];
  const replaceStateCalls: Array<{ url: string }> = [];
  const listeners = new Map<string, Set<() => void>>();

  let currentUrl = new URL(opts.href ?? 'https://fb.netdev.be/');

  const location = {
    get href() {
      return currentUrl.toString();
    },
    get search() {
      if (opts.throwOnLocationSearch) {
        throw new Error('blocked location.search');
      }
      return currentUrl.search;
    },
    get pathname() {
      return currentUrl.pathname;
    },
    get hash() {
      return currentUrl.hash;
    },
  };

  const localStorage = {
    getItem(key: string): string | null {
      if (opts.throwOnStorageGet) throw new Error('storage blocked');
      return storageMap.has(key) ? (storageMap.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      if (opts.throwOnStorageSet) throw new Error('quota exceeded');
      storageMap.set(key, value);
    },
  };

  const history = {
    replaceState(_state: unknown, _title: string, url: string): void {
      if (opts.throwOnReplaceState) throw new Error('history blocked');
      replaceStateCalls.push({ url });
      currentUrl = new URL(url, currentUrl.origin);
    },
  };

  const windowObj: Record<string, unknown> = {
    location,
    localStorage,
    history,
    ndSetLang: (lang: string) => {
      ndSetLangCalls.push(lang);
    },
    addEventListener(event: string, fn: () => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
    },
    removeEventListener(event: string, fn: () => void) {
      listeners.get(event)?.delete(fn);
    },
  };

  const documentObj = { documentElement: { lang: '' } };

  setGlobal('window', windowObj);
  setGlobal('document', documentObj);
  if (opts.navigatorLang !== undefined) {
    setGlobal('navigator', { language: opts.navigatorLang });
  } else {
    deleteGlobal('navigator');
  }

  return {
    windowObj,
    documentObj,
    storageMap,
    ndSetLangCalls,
    replaceStateCalls,
    dispatchPopState(nextHref: string) {
      currentUrl = new URL(nextHref, currentUrl.origin);
      for (const fn of Array.from(listeners.get('popstate') ?? [])) {
        fn();
      }
    },
    getListenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Minimal React 19 hook dispatcher to exercise I18nProvider state & effects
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
  flush: () => void;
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
    flush: render,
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
// Tests: src/i18n/translations.ts parity & helpers
// ---------------------------------------------------------------------------

describe('translations.ts EN/FR/NL parity and helper edge cases', () => {
  it('maintains exact key parity across all dictionary tables (TRANSLATIONS, WEATHER, CORRIDOR, COMMUNE, DAY, MONTH)', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort() as TranslationKey[];
    assert.ok(enKeys.length > 0);
    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(Object.keys(TRANSLATIONS[lang]).sort(), enKeys);
      assert.equal(typeof LANG_LOCALES[lang], 'string');
      assert.ok(LANG_LOCALES[lang].length >= 5);
      assert.ok(LANG_LABELS[lang].short.length >= 2);
      assert.ok(LANG_LABELS[lang].native.length >= 2);
      assert.equal(MONTH_LABELS[lang].length, 12);
      assert.equal(MONTH_FULL_LABELS[lang].length, 12);
      for (const m of MONTH_LABELS[lang]) assert.ok(m.trim().length > 0);
      for (const m of MONTH_FULL_LABELS[lang]) assert.ok(m.trim().length > 0);
    }

    const dayKeys = Object.keys(DAY_SHORT_LABELS.en).sort();
    assert.deepEqual(dayKeys, ['Fri', 'Mon', 'Sat', 'Sun', 'Thu', 'Tue', 'Wed']);
    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(Object.keys(DAY_SHORT_LABELS[lang]).sort(), dayKeys);
    }

    const expectedCorridorIds = CORRIDORS.map((c) => c.id).sort();
    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(
        Object.keys(CORRIDOR_NAMES[lang]).sort(),
        expectedCorridorIds,
      );
    }

    const communeKeys = Object.keys(COMMUNE_NAMES.en).sort();
    const stationCommunes = Array.from(new Set(STATIONS.map((s) => s.commune)));
    for (const commune of stationCommunes) {
      assert.ok(communeKeys.includes(commune), `COMMUNE_NAMES.en missing ${commune}`);
    }
    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(Object.keys(COMMUNE_NAMES[lang]).sort(), communeKeys);
    }

    const weatherKeys = Object.keys(WEATHER_CONDITION_LABELS.en).sort();
    assert.ok(weatherKeys.length >= 15);
    for (const lang of SUPPORTED_LANGS) {
      assert.deepEqual(Object.keys(WEATHER_CONDITION_LABELS[lang]).sort(), weatherKeys);
      for (const key of weatherKeys) {
        assert.ok(WEATHER_CONDITION_LABELS[lang][key].trim().length > 0);
      }
    }
  });

  it('normalizes language tags and falls back to DEFAULT_LANG for invalid or non-string values', () => {
    assert.equal(normalizeLang('fr'), 'fr');
    assert.equal(normalizeLang('FR-be'), 'fr');
    assert.equal(normalizeLang('  fr-FR  '), 'fr');
    assert.equal(normalizeLang('nl'), 'nl');
    assert.equal(normalizeLang('NL-BE'), 'nl');
    assert.equal(normalizeLang('nl-nl'), 'nl');
    assert.equal(normalizeLang('en'), 'en');
    assert.equal(normalizeLang('en-US'), 'en');
    assert.equal(normalizeLang('en-gb'), 'en');

    assert.equal(normalizeLang('de'), DEFAULT_LANG);
    assert.equal(normalizeLang('fr_BE'), DEFAULT_LANG); // underscore not BCP-47 hyphen
    assert.equal(normalizeLang(''), DEFAULT_LANG);
    assert.equal(normalizeLang('   '), DEFAULT_LANG);
    assert.equal(normalizeLang(null), DEFAULT_LANG);
    assert.equal(normalizeLang(undefined), DEFAULT_LANG);
    assert.equal(normalizeLang(42), DEFAULT_LANG);
    assert.equal(normalizeLang({}), DEFAULT_LANG);
  });

  it('interpolates placeholders cleanly, handles falsy 0/empty string, and leaves missing keys intact', () => {
    assert.equal(interpolate('Hello {name}', undefined), 'Hello {name}');
    assert.equal(
      interpolate('{count} bikes on {corridor} ({count} total)', {
        count: 0,
        corridor: 'Canal',
      }),
      '0 bikes on Canal (0 total)',
    );
    assert.equal(interpolate('Prefix {a} {b}', { a: '' }), 'Prefix  {b}');
    assert.equal(interpolate('No vars here', { unused: 123 }), 'No vars here');
    assert.equal(interpolate('', { a: 'x' }), '');
  });

  it('translates keys with interpolation and handles runtime unknown lang/key fallbacks', () => {
    assert.equal(
      translate('en', 'allCounters', { count: 18 }),
      'All Brussels Counters (18)',
    );
    assert.equal(translate('fr', 'allCounters', { count: 18 }), TRANSLATIONS.fr.allCounters.replace('{count}', '18'));
    assert.equal(translate('nl', 'allCounters', { count: 18 }), TRANSLATIONS.nl.allCounters.replace('{count}', '18'));

    // Runtime fallback for unknown lang falls back to DEFAULT_LANG dictionary
    assert.equal(
      translate('de' as SupportedLang, 'navDashboard'),
      TRANSLATIONS.en.navDashboard,
    );
    // Runtime fallback for unknown key returns the key itself
    assert.equal(
      translate('fr', 'nonExistentKey' as TranslationKey),
      'nonExistentKey',
    );
  });

  it('handles edge cases across domain localization helpers', () => {
    assert.equal(localizeCorridorForLang('nl', 'canal-axis'), 'Kanaal-as');
    assert.equal(localizeCorridorForLang('de' as SupportedLang, 'eu-quarter'), 'European Quarter');
    assert.equal(localizeCorridorForLang('en', 'unknown-corridor'), 'unknown-corridor');

    assert.equal(localizeCommuneForLang('nl', 'Molenbeek-Saint-Jean'), 'Sint-Jans-Molenbeek');
    assert.equal(localizeCommuneForLang('fr', 'UnknownTown'), 'UnknownTown');

    assert.equal(localizeDayShortForLang('fr', 'Sun'), 'Dim');
    assert.equal(localizeDayShortForLang('en', 'Holiday'), 'Holiday');

    assert.equal(localizeMonthFullForLang('en', 0), 'January');
    assert.equal(localizeMonthFullForLang('fr', 11), 'Décembre');
    assert.equal(localizeMonthFullForLang('nl', -1), '');
    assert.equal(localizeMonthFullForLang('en', 12), '');

    assert.equal(localizeWeatherConditionForLang('fr', 'Overcast'), 'Couvert');
    assert.equal(localizeWeatherConditionForLang('nl', 'Custom Condition'), 'Custom Condition');

    assert.equal(localizeMomentumForLang('en', 'elevated'), TRANSLATIONS.en.elevatedBadge);
    assert.equal(localizeMomentumForLang('fr', 'elevated'), TRANSLATIONS.fr.elevatedBadge);
    assert.equal(localizeMomentumForLang('nl', 'quiet'), TRANSLATIONS.nl.quietBadge);
    assert.equal(localizeMomentumForLang('fr', 'unexpected-status'), TRANSLATIONS.fr.normalBadge);

    assert.equal(localizeGearTipForLang('en', 'Custom tip'), 'Custom tip');
    assert.equal(localizeGearTipForLang('fr', ''), '');
    assert.equal(localizeGearTipForLang('nl', 'Unrecognized gear tip'), 'Unrecognized gear tip');
    assert.match(
      localizeGearTipForLang('fr', 'Canal crosswind advisory (gusts up to 62 km/h) — hold tight'),
      /62 km\/h/,
    );
    assert.match(
      localizeGearTipForLang('nl', 'Canal crosswind advisory (gusts up to 62 km/h) — hold tight'),
      /62 km\/u/,
    );
  });
});

// ---------------------------------------------------------------------------
// Tests: src/i18n/useI18n.tsx
// ---------------------------------------------------------------------------

describe('useI18n.tsx resolveInitialLang, I18nProvider, and default context', () => {
  it('returns DEFAULT_LANG when window and navigator are undefined (SSR)', () => {
    deleteGlobal('window');
    deleteGlobal('navigator');
    assert.equal(resolveInitialLang(), DEFAULT_LANG);
  });

  it('prioritizes URL ?lang= over localStorage and navigator.language', () => {
    createMockBrowser({
      href: 'https://fb.netdev.be/?lang=nl',
      storage: { [LANG_STORAGE_KEY]: 'fr' },
      navigatorLang: 'en-GB',
    });
    assert.equal(resolveInitialLang(), 'nl');

    createMockBrowser({
      href: 'https://fb.netdev.be/?lang=FR-BE',
      storage: { [LANG_STORAGE_KEY]: 'nl' },
      navigatorLang: 'en-US',
    });
    assert.equal(resolveInitialLang(), 'fr');
  });

  it('ignores unsupported URL ?lang= values and falls back to localStorage then navigator.language', () => {
    createMockBrowser({
      href: 'https://fb.netdev.be/?lang=de',
      storage: { [LANG_STORAGE_KEY]: 'fr' },
      navigatorLang: 'nl-BE',
    });
    assert.equal(resolveInitialLang(), 'fr');

    createMockBrowser({
      href: 'https://fb.netdev.be/?lang=es',
      storage: {},
      navigatorLang: 'nl-BE',
    });
    assert.equal(resolveInitialLang(), 'nl');

    createMockBrowser({
      href: 'https://fb.netdev.be/',
      storage: {},
      navigatorLang: 'de-DE',
    });
    assert.equal(resolveInitialLang(), 'en');
  });

  it('handles throwing location.search and localStorage.getItem gracefully', () => {
    createMockBrowser({
      href: 'https://fb.netdev.be/?lang=nl',
      throwOnLocationSearch: true,
      storage: { [LANG_STORAGE_KEY]: 'fr' },
    });
    assert.equal(resolveInitialLang(), 'fr');

    createMockBrowser({
      href: 'https://fb.netdev.be/',
      throwOnStorageGet: true,
      navigatorLang: 'nl-BE',
    });
    assert.equal(resolveInitialLang(), 'nl');
  });

  it('exposes working default context helpers when useI18n is called outside I18nProvider', () => {
    deleteGlobal('window');
    deleteGlobal('navigator');

    let captured!: I18nContextValue;
    function Consumer() {
      captured = useI18n();
      return React.createElement('span', null, captured.t('navDashboard'));
    }

    const html = renderToStaticMarkup(React.createElement(Consumer));
    assert.equal(html, `<span>${TRANSLATIONS.en.navDashboard}</span>`);
    assert.equal(captured.lang, 'en');
    assert.equal(captured.locale, 'en-GB');
    assert.doesNotThrow(() => captured.setLang('fr'));
    assert.equal(captured.formatNumber(1234), (1234).toLocaleString('en-GB'));
    assert.equal(captured.getMonthShort(0), 'Jan');
    assert.equal(captured.getMonthShort(99), '');
    assert.equal(captured.localizeCorridor('eu-quarter'), 'European Quarter');
    assert.equal(captured.localizeCommune('Brussels-City'), 'Brussels-City');
    assert.equal(captured.localizeDayShort('Mon'), 'Mon');
    assert.equal(captured.localizeMonthFull(1), 'February');
    assert.equal(captured.localizeGearTip('Custom tip'), 'Custom tip');
    assert.equal(captured.localizeWeatherCondition('Overcast'), 'Overcast');
    assert.equal(captured.localizeMomentum('surge'), TRANSLATIONS.en.surgeBadge);
  });

  it('synchronizes documentElement.lang, ndSetLang, localStorage, URL query, and popstate inside I18nProvider', () => {
    const browser = createMockBrowser({
      href: 'https://fb.netdev.be/dashboard?tab=map#top',
      storage: { [LANG_STORAGE_KEY]: 'fr' },
    });

    const mounted = mountI18nProvider();
    try {
      const ctx0 = mounted.getContext();
      assert.equal(ctx0.lang, 'fr');
      assert.equal(ctx0.locale, 'fr-BE');
      assert.equal(browser.documentObj.documentElement.lang, 'fr');
      assert.deepEqual(browser.ndSetLangCalls, ['fr']);
      assert.equal(browser.getListenerCount('popstate'), 1);

      // Verify localized helpers reflect active language
      assert.equal(ctx0.t('allCounters', { count: 18 }), TRANSLATIONS.fr.allCounters.replace('{count}', '18'));
      assert.equal(ctx0.getMonthShort(1), 'Fév');
      assert.equal(ctx0.getMonthShort(99), '');
      assert.equal(ctx0.localizeCorridor('eu-quarter'), 'Quartier Européen');
      assert.equal(ctx0.localizeCommune('Brussels-City'), 'Bruxelles-Ville');
      assert.equal(ctx0.localizeDayShort('Mon'), 'Lun');
      assert.equal(ctx0.localizeMonthFull(1), 'Février');
      assert.equal(ctx0.localizeWeatherCondition('Overcast'), 'Couvert');
      assert.equal(ctx0.localizeMomentum('surge'), TRANSLATIONS.fr.surgeBadge);
      assert.equal(ctx0.formatNumber(1234), (1234).toLocaleString('fr-BE'));
      assert.match(
        ctx0.localizeGearTip('Canal crosswind advisory (gusts up to 50 km/h)'),
        /50 km\/h/,
      );

      // Switch to NL via setLang (with uppercase/region tag to confirm normalization)
      ctx0.setLang('NL-BE' as SupportedLang);
      const ctx1 = mounted.getContext();
      assert.equal(ctx1.lang, 'nl');
      assert.equal(ctx1.locale, 'nl-BE');
      assert.equal(browser.documentObj.documentElement.lang, 'nl');
      assert.equal(browser.storageMap.get(LANG_STORAGE_KEY), 'nl');
      assert.equal(browser.replaceStateCalls.length, 1);
      assert.equal(
        browser.replaceStateCalls[0].url,
        '/dashboard?tab=map&lang=nl#top',
      );
      assert.ok(browser.ndSetLangCalls.includes('nl'));

      // popstate with new URL lang updates provider state
      browser.dispatchPopState('https://fb.netdev.be/dashboard?lang=en');
      assert.equal(mounted.getContext().lang, 'en');
      assert.equal(browser.documentObj.documentElement.lang, 'en');

      // popstate with invalid lang does not change active language
      browser.dispatchPopState('https://fb.netdev.be/dashboard?lang=xx');
      assert.equal(mounted.getContext().lang, 'en');
    } finally {
      mounted.unmount();
    }

    assert.equal(browser.getListenerCount('popstate'), 0);
  });

  it('swallows localStorage.setItem and history.replaceState errors during setLang', () => {
    const browser = createMockBrowser({
      href: 'https://fb.netdev.be/',
      throwOnStorageSet: true,
      throwOnReplaceState: true,
    });

    const mounted = mountI18nProvider();
    try {
      assert.equal(mounted.getContext().lang, 'en');
      assert.doesNotThrow(() => mounted.getContext().setLang('fr'));
      assert.equal(mounted.getContext().lang, 'fr');
      assert.equal(browser.documentObj.documentElement.lang, 'fr');
    } finally {
      mounted.unmount();
    }
  });
});
