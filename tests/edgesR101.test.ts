import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';

process.env.SKIP_STANDALONE_START = '1';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r101-react-leaflet';
const STUB_LEAFLET = 'virtual:r101-leaflet';
const STUB_CSS = 'virtual:r101-css';
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', shortCircuit: true, source: 'export default {};' };
  if (url === STUB_LEAFLET) {
    return { format: 'module', shortCircuit: true, source: 'export default { divIcon: (o) => o };' };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const MapContainer = () => null; export const TileLayer = () => null; export const Marker = () => null; export const Popup = () => null; export const CircleMarker = () => null;',
    };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(STUB_LOADER)}`);

const { getFocusableElements, useFocusTrap, getActiveFocusTrapDepth } = await import(
  '../src/hooks/useFocusTrap'
);
const { resolveLiveVoiceWsUrl } = await import('../src/hooks/useLiveVoice');
const { toSafeDocsHref } = await import('../src/components/DocsTab');
const { toSafeHelpHref } = await import('../src/components/HelpTab');
const { isSafeMarkdownHref } = await import('../src/components/GracqChatDrawer');
const { getSafeShareUrl } = await import('../src/components/ShareSnapshotModal');
const { buildCompareShareUrl } = await import('../src/components/StationDuelModal');
const { isSafePhotoUrl } = await import('../src/components/MapTab');
const { resolvePrimaryCompareId } = await import('../src/App');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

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

function createHookRunner() {
  const refs: Array<{ current: unknown }> = [];
  const effects: EffectSlot[] = [];
  let refIdx = 0;
  let effectIdx = 0;

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: {
        H: Record<string, unknown> | null;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;

  function run<T>(render: () => T): T {
    const prev = internals.H;
    const pendingEffects: Array<{
      idx: number;
      fn: () => (() => void) | void;
      deps: readonly unknown[] | undefined;
    }> = [];
    refIdx = 0;
    effectIdx = 0;
    internals.H = {
      useRef(initial: unknown) {
        const idx = refIdx++;
        if (idx >= refs.length) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
      },
      useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
        const idx = effectIdx++;
        const existing = effects[idx];
        if (!existing || depsChanged(existing.deps, deps)) {
          pendingEffects.push({ idx, fn, deps });
        }
      },
    };
    let result: T;
    try {
      result = render();
    } finally {
      internals.H = prev;
    }
    for (const item of pendingEffects) {
      const existing = effects[item.idx];
      if (existing && typeof existing.cleanup === 'function') {
        existing.cleanup();
      }
      effects[item.idx] = { deps: item.deps, cleanup: item.fn() };
    }
    return result;
  }

  function unmount() {
    for (const slot of effects) {
      if (slot && typeof slot.cleanup === 'function') {
        slot.cleanup();
      }
    }
    effects.length = 0;
  }

  return { run, unmount };
}

const origWindow = (globalThis as Record<string, unknown>).window;
const origDocument = (globalThis as Record<string, unknown>).document;
const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
const origFetch = globalThis.fetch;

function restoreGlobals() {
  if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
  else (globalThis as Record<string, unknown>).window = origWindow;
  if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
  else (globalThis as Record<string, unknown>).document = origDocument;
  if (origHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
  else (globalThis as Record<string, unknown>).HTMLElement = origHTMLElement;
  globalThis.fetch = origFetch;
}

afterEach(() => {
  restoreGlobals();
});

describe('[BFBS-HARDEN-R101] useFocusTrap safe DOM guards & negative tabindex parsing', () => {
  it('excludes whitespace-padded and arbitrary negative tabindex attributes even when tabIndex defaults to 0', () => {
    const mk = (attrs: Record<string, string>, tabIndex = 0) =>
      ({
        tabIndex,
        hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(attrs, name),
        getAttribute: (name: string) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
        getClientRects: () => [{ width: 10, height: 10 }],
      }) as unknown as HTMLElement;

    const validBtn = mk({ tabindex: '0' }, 0);
    const paddedNeg = mk({ tabindex: ' -1 ' }, 0);
    const negTwo = mk({ tabindex: '-2' }, 0);
    const posBtn = mk({ tabindex: '2' }, 2);
    const negProp = mk({}, -1);

    const container = {
      querySelectorAll: () => [validBtn, paddedNeg, negTwo, posBtn, negProp],
    } as unknown as HTMLElement;

    const result = getFocusableElements(container);
    assert.deepEqual(result, [validBtn, posBtn]);
  });

  it('survives elements with missing or throwing hasAttribute in getFocusableElements', () => {
    const missingHasAttr = {
      tabIndex: 0,
      getAttribute: () => null,
      getClientRects: () => [{ width: 20, height: 20 }],
    } as unknown as HTMLElement;

    const throwingHasAttr = {
      tabIndex: 0,
      hasAttribute: () => {
        throw new Error('synthetic hasAttribute failure');
      },
      getAttribute: () => null,
      getClientRects: () => [{ width: 20, height: 20 }],
    } as unknown as HTMLElement;

    const container = {
      querySelectorAll: () => [missingHasAttr, throwingHasAttr],
    } as unknown as HTMLElement;

    const result = getFocusableElements(container);
    assert.deepEqual(result, [missingHasAttr, throwingHasAttr]);
  });

  it('survives containerRef nodes missing or throwing contains() and hasAttribute() in useFocusTrap', () => {
    class FakeHTMLElement {
      isConnected = true;
      tabIndex = 0;
      focused = false;
      focus() {
        this.focused = true;
      }
      hasAttribute() {
        return false;
      }
      getAttribute() {
        return null;
      }
      getClientRects() {
        return [{ width: 10, height: 10 }];
      }
    }

    const activeTrigger = new FakeHTMLElement();
    const attrs = new Map<string, string>();
    const container = {
      isConnected: true,
      contains: () => {
        throw new Error('contains failed');
      },
      hasAttribute: () => {
        throw new Error('hasAttribute failed');
      },
      setAttribute: (k: string, v: string) => {
        attrs.set(k, v);
      },
      querySelectorAll: () => [],
      focus: () => {},
    } as unknown as HTMLElement;

    (globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;
    (globalThis as Record<string, unknown>).document = {
      activeElement: activeTrigger,
      body: {},
      documentElement: {},
    };
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      cancelAnimationFrame: () => {},
    };

    const runner = createHookRunner();
    const containerRef = { current: container };
    const initialFocusRef = { current: activeTrigger as unknown as HTMLElement };

    assert.doesNotThrow(() => {
      runner.run(() =>
        useFocusTrap({
          isOpen: true,
          containerRef,
          initialFocusRef,
        }),
      );
    });
    assert.equal(getActiveFocusTrapDepth(), 1);
    assert.equal(attrs.get('tabindex'), '-1');

    runner.unmount();
    assert.equal(getActiveFocusTrapDepth(), 0);
  });
});

describe('[BFBS-HARDEN-R101] empty-credential authority rejection across client URL guards', () => {
  it('blocks https://@host and http://:@host across DocsTab, HelpTab, GracqChatDrawer, ShareSnapshotModal, StationDuelModal & MapTab', () => {
    const blocked = [
      'https://@example.invalid/path',
      'https://:@example.invalid/path',
      'http://@example.invalid/path',
      'http://:@example.invalid/path',
      'https://user:pass@example.invalid/path',
    ];

    for (const bad of blocked) {
      assert.equal(toSafeDocsHref(bad), '#', `DocsTab must reject ${bad}`);
      assert.equal(toSafeHelpHref(bad), '#', `HelpTab must reject ${bad}`);
      assert.equal(isSafeMarkdownHref(bad), false, `GracqChatDrawer must reject ${bad}`);
      assert.equal(getSafeShareUrl(bad), 'https://fb.netdev.be', `ShareSnapshotModal must reject ${bad}`);
      assert.match(
        buildCompareShareUrl('CB1142', 'CB1101', bad),
        /^\?compare=CB1142(?:%2C|,)CB1101$/,
        `StationDuelModal must reject ${bad}`,
      );
      assert.equal(isSafePhotoUrl(bad), false, `MapTab must reject ${bad}`);
    }

    assert.equal(toSafeDocsHref('https://example.invalid/docs?ref=a@b'), 'https://example.invalid/docs?ref=a@b');
    assert.equal(toSafeHelpHref('https://example.invalid/help?x=1@2'), 'https://example.invalid/help?x=1@2');
    assert.equal(isSafeMarkdownHref('https://example.invalid/info?k=v@w'), true);
    assert.equal(getSafeShareUrl('https://example.invalid/stats?a=1@2'), 'https://example.invalid/stats?a=1@2');
    assert.equal(isSafePhotoUrl('https://example.invalid/img.webp'), true);
    assert.equal(isSafePhotoUrl('/images/counters/CB1142.webp'), true);
    assert.equal(
      buildCompareShareUrl('CB1142', 'CB1101', 'https://example.invalid/map'),
      'https://example.invalid/map?compare=CB1142%2CCB1101',
    );
  });
});

describe('[BFBS-HARDEN-R101] useLiveVoice empty-credential WS URL rejection & max-goAway cleanup', () => {
  it('rejects empty-credential wsUrl responses without caching them, then caches a clean wss:// URL', async () => {
    const rejected = [
      'wss://@example.invalid/live',
      'wss://:@example.invalid/live',
      'ws://@example.invalid/live',
    ];
    for (const wsUrl of rejected) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ wsUrl }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      const resolved = await resolveLiveVoiceWsUrl('en');
      assert.equal(resolved, 'ws://localhost/live?lang=en', `must reject and not cache ${wsUrl}`);
    }

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ wsUrl: 'wss://voice.example.invalid/live' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    assert.equal(await resolveLiveVoiceWsUrl('fr'), 'wss://voice.example.invalid/live?lang=fr');
  });

  it('stops microphone recording when MAX_GO_AWAY_RECONNECTS is reached after socket closure', () => {
    const voiceSrc = readRepoFile('src/hooks/useLiveVoice.ts');
    assert.match(
      voiceSrc,
      /if \(reconnectAttemptsRef\.current >= MAX_GO_AWAY_RECONNECTS\) \{[\s\S]*?if \(!isWebSocketOpen\(wsRef\.current\)\) \{\s*stopRecording\(\);\s*\}/,
    );
    assert.match(voiceSrc, /\/\^wss\?:\\\/\\\/\[\^\/\?#\]\*@\/i\.test\(trimmed\)/);
  });
});

describe('[BFBS-HARDEN-R101] MapTab, AnalyticsTab & App.tsx a11y/cleanup hardening', () => {
  it('MapTab search Escape handler guards shiftKey and AltGraph modifiers safely', () => {
    const mapSrc = readRepoFile('src/components/MapTab.tsx');
    assert.match(
      mapSrc,
      /e\.key === 'Escape' &&[\s\S]*?!e\.shiftKey &&[\s\S]*?!hasAltGraph/,
    );
    assert.match(mapSrc, /e\.getModifierState\('AltGraph'\)/);
  });

  it('AnalyticsTab wraps URL.createObjectURL in try/catch and guards revoke when url is empty', () => {
    const analyticsSrc = readRepoFile('src/components/AnalyticsTab.tsx');
    assert.match(analyticsSrc, /let url = '';[\s\S]*?try \{[\s\S]*?url = URL\.createObjectURL\(blob\);/);
    assert.match(analyticsSrc, /if \(!didScheduleRevoke\) \{\s*if \(url\) \{/);
  });

  it('App.tsx clears stale privacyTriggerRef on documentElement/body, checks computed visibility and hasAttribute on restore, and avoids self-compare analytics', () => {
    assert.equal(resolvePrimaryCompareId('', 'CB1142'), 'CB1101');
    assert.equal(resolvePrimaryCompareId('', 'CB1101'), 'CB1142');
    assert.equal(resolvePrimaryCompareId('CEK18', 'CB1142'), 'CEK18');

    const appSrc = readRepoFile('src/App.tsx');
    assert.match(
      appSrc,
      /document\.activeElement !== document\.body &&\s*document\.activeElement !== document\.documentElement/,
    );
    assert.match(appSrc, /\} else \{\s*privacyTriggerRef\.current = null;\s*\}/);
    assert.match(appSrc, /const canCheckAttr = typeof trigger\.hasAttribute === 'function';/);
    assert.match(appSrc, /style\.visibility === 'hidden' \|\| style\.visibility === 'collapse'/);
    assert.match(appSrc, /station_id: resolvePrimaryCompareId\(selectedCounterId, nextCompare\)/);
  });
});
