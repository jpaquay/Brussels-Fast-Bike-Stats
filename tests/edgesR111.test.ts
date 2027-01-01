import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';

process.env.SKIP_STANDALONE_START = '1';

const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r111-react-leaflet';
const STUB_LEAFLET = 'virtual:r111-leaflet';
const STUB_CSS = 'virtual:r111-css';
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) return { format: 'module', shortCircuit: true, source: 'export default {};' };
  if (url === STUB_LEAFLET) {
    return { format: 'module', shortCircuit: true, source: 'export default { divIcon: (o) => ({ options: o }) };' };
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

const { sanitizeAggregatedStats, clampSimulatedTemp } = await import(
  '../src/components/AnalyticsTab'
);
const { patchSwaggerAccessibility, toSafeDocsHref } = await import(
  '../src/components/DocsTab'
);
const { createBikeCounterIcon, filterStations } = await import(
  '../src/components/MapTab'
);
const { compareValues, parseCompareQueryParam } = await import(
  '../src/components/StationDuelModal'
);
const { getFocusableElements } = await import('../src/hooks/useFocusTrap');
const { isEditableTarget } = await import('../src/hooks/useKeyboardShortcuts');
import type { StationMetadata } from '../src/types';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('[BFBS-HARDEN-R111] Deep audit: components/hooks/App a11y & state edges', () => {
  describe('1. src/hooks/useKeyboardShortcuts.ts — contenteditable="false" boundary', () => {
    it('does not treat a non-editable island inside contenteditable="true" as editable', () => {
      const outerEditable = {
        tagName: 'DIV',
        isContentEditable: true,
        getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
        parentElement: null,
        closest: (selector: string) =>
          selector.includes('contenteditable') ? outerEditable : null,
      };
      const nonEditableIsland = {
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
        parentElement: outerEditable,
        closest: (selector: string) =>
          selector.includes('contenteditable') ? outerEditable : null,
      };
      const buttonInsideIsland = {
        tagName: 'BUTTON',
        isContentEditable: false,
        getAttribute: () => null,
        parentElement: nonEditableIsland,
        closest: (selector: string) =>
          selector.includes('contenteditable') ? outerEditable : null,
      };

      assert.equal(isEditableTarget(buttonInsideIsland as unknown as EventTarget), false);
      assert.equal(isEditableTarget(nonEditableIsland as unknown as EventTarget), false);
      assert.equal(isEditableTarget(outerEditable as unknown as EventTarget), true);
    });

    it('still blocks shortcuts for inputs or ARIA text roles inside a contenteditable="false" island', () => {
      const outerEditable = {
        tagName: 'DIV',
        isContentEditable: true,
        getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
        parentElement: null,
      };
      const nonEditableIsland = {
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
        parentElement: outerEditable,
      };
      const inputInsideIsland = {
        tagName: 'INPUT',
        isContentEditable: false,
        getAttribute: () => null,
        parentElement: nonEditableIsland,
      };
      const roleSpanInsideIsland = {
        tagName: 'SPAN',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'role' ? 'searchbox' : null),
        parentElement: nonEditableIsland,
      };
      const innerChildWithClosestRole = {
        tagName: 'SPAN',
        isContentEditable: false,
        getAttribute: () => null,
        parentElement: nonEditableIsland,
        closest: (selector: string) =>
          selector.includes('role="textbox"') ? roleSpanInsideIsland : null,
      };

      assert.equal(isEditableTarget(inputInsideIsland as unknown as EventTarget), true);
      assert.equal(isEditableTarget(roleSpanInsideIsland as unknown as EventTarget), true);
      assert.equal(isEditableTarget(innerChildWithClosestRole as unknown as EventTarget), true);
    });
  });

  describe('2. src/hooks/useFocusTrap.ts — hostile querySelectorAll, .disabled prop & case-insensitive aria-hidden', () => {
    it('returns [] cleanly if container.querySelectorAll throws', () => {
      const hostileContainer = {
        querySelectorAll: () => {
          throw new Error('querySelectorAll failed');
        },
      } as unknown as HTMLElement;

      assert.deepEqual(getFocusableElements(hostileContainer), []);
    });

    it('excludes elements with aria-hidden="TRUE", padded aria-hidden ancestors, or .disabled=true property', () => {
      const hiddenParent = {
        hasAttribute: () => false,
        getAttribute: (name: string) => (name === 'aria-hidden' ? ' TRUE ' : null),
        parentElement: null,
        closest: () => null,
      };
      const childInHiddenParent = {
        disabled: false,
        tabIndex: 0,
        parentElement: hiddenParent,
        hasAttribute: () => false,
        getAttribute: () => null,
        closest: () => null,
        matches: () => false,
        getClientRects: () => [{ width: 40, height: 24 }],
      };
      const propDisabledButton = {
        disabled: true,
        tabIndex: 0,
        parentElement: null,
        hasAttribute: () => false,
        getAttribute: () => null,
        closest: () => null,
        matches: () => false,
        getClientRects: () => [{ width: 40, height: 24 }],
      };
      const throwingDisabledGetter = {
        tabIndex: 0,
        parentElement: null,
        hasAttribute: () => false,
        getAttribute: () => null,
        closest: () => null,
        matches: () => false,
        getClientRects: () => [{ width: 40, height: 24 }],
      };
      Object.defineProperty(throwingDisabledGetter, 'disabled', {
        get() {
          throw new Error('hostile disabled getter');
        },
      });
      const validButton = {
        disabled: false,
        tabIndex: 0,
        parentElement: null,
        hasAttribute: () => false,
        getAttribute: () => null,
        closest: () => null,
        matches: () => false,
        getClientRects: () => [{ width: 40, height: 24 }],
      };

      const container = {
        querySelectorAll: () => [
          childInHiddenParent,
          propDisabledButton,
          throwingDisabledGetter,
          validButton,
        ],
      } as unknown as HTMLElement;

      const focusables = getFocusableElements(container);
      assert.deepEqual(focusables, [throwingDisabledGetter, validButton]);
    });
  });

  describe('3. src/components/DocsTab.tsx — area/form scheme neutralization, rel="opener" stripping & title preservation', () => {
    function makeMockElement(attrs: Record<string, string>) {
      const store = new Map(Object.entries(attrs));
      return {
        getAttribute: (name: string) => store.get(name) ?? null,
        setAttribute: (name: string, val: string) => {
          store.set(name, val);
        },
        removeAttribute: (name: string) => {
          store.delete(name);
        },
        snapshot: () => Object.fromEntries(store.entries()),
      };
    }

    it('neutralizes unsafe area[href] and form[action] and strips opener token from target="_blank" rel', () => {
      const unsafeArea = makeMockElement({
        href: 'javascript:void(0)',
        target: '_blank',
        rel: 'opener',
      });
      const unsafeForm = makeMockElement({
        action: 'data:text/html,<form>',
      });
      const safeForm = makeMockElement({
        action: '/api/submit',
      });
      const blankAnchor = makeMockElement({
        href: 'https://example.invalid/docs',
        target: '_blank',
        rel: 'opener external',
      });

      const container = {
        querySelectorAll: (selector: string) => {
          if (selector === 'a[href]') return [blankAnchor];
          if (selector === 'area[href]') return [unsafeArea];
          if (selector === 'form[action]') return [unsafeForm, safeForm];
          if (selector === 'a[target="_blank"]' || selector === 'a[target]') return [blankAnchor];
          return [];
        },
      } as unknown as HTMLElement;

      patchSwaggerAccessibility(container, 'Server');

      assert.equal(unsafeArea.getAttribute('href'), '#');
      assert.equal(unsafeArea.getAttribute('target'), null);
      assert.equal(unsafeArea.getAttribute('rel'), null);
      assert.equal(unsafeForm.getAttribute('action'), '#');
      assert.equal(safeForm.getAttribute('action'), '/api/submit');
      assert.equal(blankAnchor.getAttribute('rel'), 'external noopener noreferrer');
      assert.equal(toSafeDocsHref('javascript:void(0)'), '#');
      assert.equal(toSafeDocsHref('/api/submit'), '/api/submit');
    });

    it('preserves title attribute when replacing nested button a.nostyle with span', () => {
      const src = readRepoFile('src/components/DocsTab.tsx');
      assert.match(src, /const title = typeof anchor\.getAttribute === 'function' \? anchor\.getAttribute\('title'\) : null;/);
      assert.match(src, /replacement\.setAttribute\('title', title\)/);
    });
  });

  describe('4. src/components/StationDuelModal.tsx — path+query parsing, overflow guard, partial live fetch & resilience', () => {
    it('parses pathname+query strings without losing compare= and avoids cutting off compare= before a ?', () => {
      assert.deepEqual(
        parseCompareQueryParam('/map?compare=CB1142,CB1101'),
        ['CB1142', 'CB1101'],
      );
      assert.deepEqual(
        parseCompareQueryParam('/map?tab=hotspots&compare=cb1142,cb1101'),
        ['CB1142', 'CB1101'],
      );
      assert.deepEqual(
        parseCompareQueryParam('compare=CB1142,CB1101&extra=a?b'),
        ['CB1142', 'CB1101'],
      );
      assert.equal(parseCompareQueryParam('/map?tab=hotspots'), null);
    });

    it('prevents Infinity delta in compareValues for extreme finite inputs', () => {
      const extreme = compareValues(1e308, -1e308);
      assert.equal(Number.isFinite(extreme.delta), true);
      assert.equal(extreme.winner, 'A');

      const extremeNeg = compareValues(-1e308, 1e308);
      assert.equal(Number.isFinite(extremeNeg.delta), true);
      assert.equal(extremeNeg.winner, 'B');
    });

    it('fetches live data when either station is missing, merges fetched + prop liveData, guards corridor colors, and sets role="note" on fallback', () => {
      const src = readRepoFile('src/components/StationDuelModal.tsx');
      assert.match(src, /hasOwnProperty\.call\(liveData,\s*stationAId\)/);
      assert.match(src, /hasOwnProperty\.call\(liveData,\s*stationBId\)/);
      assert.match(src, /const merged: LiveCounterMap = \{ \.\.\.fetchedLiveData \};/);
      assert.match(src, /hasOwnProperty\.call\(DUEL_CORRIDOR_COLORS,\s*stationA\.corridor\)/);
      assert.match(src, /hasOwnProperty\.call\(DUEL_CORRIDOR_COLORS,\s*stationB\.corridor\)/);
      assert.match(src, /data-testid="duel-copy-fallback"[\s\S]{0,120}role="note"/);
    });
  });

  describe('5. src/components/ShareSnapshotModal.tsx — ARIA validity & control-char stripping', () => {
    it('adds role="note" on share-copy-fallback and strips control chars from selectedStationId in summaryText', () => {
      const src = readRepoFile('src/components/ShareSnapshotModal.tsx');
      assert.match(src, /data-testid="share-copy-fallback"[\s\S]{0,120}role="note"/);
      assert.match(src, /const safeSelectedStationId =/);
      assert.match(src, /replace\(\/\[\\u0000-\\u001f\\u007f-\\u009f\]\+\/g,\s*' '\)/);
    });
  });

  describe('6. src/components/MapTab.tsx — prototype-safe corridor & commune lookups', () => {
    it('ignores prototype property keys for station corridor and commune in search indexing and marker icon creation', () => {
      const protoStation = {
        id: 'PROTO1',
        shortLabel: 'Prototype Station',
        street: 'Test Street 1',
        caption: 'Test Caption',
        photo: '/images/counters/CB1142.webp',
        postalCode: '1000',
        commune: 'toString',
        district: 'Brussels',
        corridor: 'constructor',
        coordinates: { lat: 50.8467, lng: 4.3525 },
        avgSpeedKmh: 18,
        speedAvgLabel: '18.0 km/h',
        peakHourBikes: 100,
        peakHourTime: '08:00 AM',
        peakHourLabel: '100 bikes/h',
        peakDayBikes: 1000,
        peakDayLabel: '1,000 bikes',
      } as unknown as StationMetadata;

      // Searching for "function" must NOT match Object.prototype.toString/constructor source text
      const matches = filterStations([protoStation], {
        corridor: 'all',
        commune: 'all',
        query: 'function',
      });
      assert.equal(matches.length, 0);

      // Marker creation with prototype corridor falls back cleanly to default color
      const icon = createBikeCounterIcon(
        protoStation,
        '100',
        {
          ratio: 0.5,
          iconSize: 40,
          haloRadius: 20,
          haloColor: '#10b981',
          haloOpacity: 0.3,
          badgeColorClass: 'bg-emerald-600 text-white',
          hasSurgeHalo: false,
        },
        undefined,
        false,
      );
      assert.match(String(icon.options.html), /border-color:#10b981;/);
    });
  });

  describe('7. src/components/AnalyticsTab.tsx & src/App.tsx — state clamping, strict sanitization & safe guards', () => {
    it('does not copy unexpected arbitrary fields or non-string metadata in sanitizeAggregatedStats', () => {
      const fallback = {
        schemaVersion: 'v2-verified-2026',
        asOfDate: '2026-09-01',
        ytdRangeLabel: 'Jan–Sep 1',
        yoyGrowthPct: '+0.5%',
        completedMonthsSum: 100,
        currentMonthMtd: 20,
        dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 100 }],
        perYearTotals: [{ year: '2026', total: 100, remainingProjected: 0 }],
        dayOfWeekAverage: [{ day: 'Mon', count: 100 }],
        topRecordDays: [{ date: '2026-09-01', count: 100 }],
        weekdayAvg: 40000,
        weekendAvg: 20000,
        ytdTotal: 100,
        projectedFullYear: 13510000,
        currentMonthFullPace: 1000000,
        currentMonthIdx: 8,
        currentDay: 1,
      };
      const hostile = {
        schemaVersion: 'v2-verified-2026',
        asOfDate: '2026-09-02',
        ytdRangeLabel: { bad: true },
        yoyGrowthPct: 999,
        completedMonthsSum: -50,
        currentMonthMtd: Number.NaN,
        injectedUnexpectedKey: 'evil',
        dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 200, extraUnsafe: 'bad' }],
      };

      const clean = sanitizeAggregatedStats(hostile, fallback) as Record<string, unknown>;
      assert.equal(clean.asOfDate, '2026-09-02');
      assert.equal(clean.ytdRangeLabel, 'Jan–Sep 1');
      assert.equal(clean.yoyGrowthPct, '+0.5%');
      assert.equal(clean.completedMonthsSum, 100);
      assert.equal(clean.currentMonthMtd, 20);
      assert.equal('injectedUnexpectedKey' in clean, false);
      assert.equal('extraUnsafe' in (clean.dottedScatterData as Record<string, unknown>[])[0], false);
    });

    it('clamps simulatedTemp aria-valuenow within [-15, 55]', () => {
      assert.equal(clampSimulatedTemp(-99, 21), -15);
      assert.equal(clampSimulatedTemp(99, 21), 55);
      const src = readRepoFile('src/components/AnalyticsTab.tsx');
      assert.match(src, /aria-valuenow=\{clampSimulatedTemp\(simulatedTemp,\s*21\)\}/);
    });

    it('guards TAB_TO_PATH own-property lookup in syncDeepLinkUrl and dialog.close() in App.tsx', () => {
      const src = readRepoFile('src/App.tsx');
      assert.match(src, /hasOwnProperty\.call\(TAB_TO_PATH,\s*params\.tab\)/);
      assert.match(src, /if \(dlg\) \{\s*try \{\s*if \(typeof dlg\.close === 'function'\)/);
    });
  });
});
