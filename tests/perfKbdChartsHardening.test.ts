import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { rankHighlightedCorridors } from '../src/components/EcoImpactTicker';
import {
  computeSparklineMetrics,
  RideabilityCard,
} from '../src/components/RideabilityCard';
import {
  isEditableTarget,
  resolveAppShortcut,
  shouldIgnoreShortcutEvent,
  TAB_SHORTCUT_KEYS,
} from '../src/hooks/useKeyboardShortcuts';
import { I18nProvider } from '../src/i18n/useI18n';
import type { CorridorRollup } from '../src/types';
import type { BrusselsWeatherReport, HourlyForecastPoint } from '../src/services/weatherEngine';

const ROOT_DIR = process.cwd();

function makeCorridorRollup(
  overrides: Partial<CorridorRollup> & Pick<CorridorRollup, 'corridor' | 'status' | 'totalDayCount'>,
): CorridorRollup {
  return {
    name: overrides.corridor,
    description: '',
    color: '#10b981',
    stationCount: 3,
    activeStationCount: 3,
    totalHourCount: 100,
    baselineDayCount: 1000,
    deltaPct: 0,
    avgSpeedKmh: 18.5,
    ecoImpact: {
      totalPassages: overrides.totalDayCount,
      avgTripKm: 4.2,
      co2GramsPerKm: 171,
      estimatedKmCycled: 0,
      co2AvoidedKg: 0,
      co2AvoidedTonnes: 0,
      carCommutesAvoided: 0,
    },
    topStation: null,
    stations: [],
    ...overrides,
  };
}

function makeHourly(overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: '2026-09-15T08:00',
    temperature: 17,
    precipitationProbability: 20,
    precipitation: 0,
    windSpeed: 12,
    windGusts: 22,
    weatherCode: 2,
    isDay: true,
    rideabilityScore: 84,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeWeather(hourly: HourlyForecastPoint[]): BrusselsWeatherReport {
  return {
    city: 'Brussels',
    temperature: 18,
    apparentTemperature: 17,
    humidity: 55,
    windSpeed: 12,
    windGusts: 22,
    rain: 0,
    precipitation: 0,
    cloudCover: 20,
    weatherCode: 1,
    isDay: true,
    condition: 'Sunny & Clear',
    impactPct: '+10%',
    rideabilityScore: 88,
    rideabilityTier: 'Optimal',
    bestRideWindow: null,
    gearTips: [],
    hourly,
    updatedAt: '2026-09-15T08:30:00.000Z',
    source: 'live',
    stale: false,
  };
}

describe('Corridor & station ranking memoization', () => {
  it('rankHighlightedCorridors sorts by surge status then volume, handles non-finite counts, and never mutates input', () => {
    const input: readonly CorridorRollup[] = Object.freeze([
      makeCorridorRollup({ corridor: 'ixelles-ulb', status: 'quiet', totalDayCount: 9000 }),
      makeCorridorRollup({ corridor: 'pentagon', status: 'normal', totalDayCount: 4000 }),
      makeCorridorRollup({ corridor: 'canal-axis', status: 'elevated', totalDayCount: 3000 }),
      makeCorridorRollup({ corridor: 'eu-quarter', status: 'surge', totalDayCount: 2000 }),
      makeCorridorRollup({ corridor: 'woluwe-east', status: 'surge', totalDayCount: 5000 }),
      makeCorridorRollup({ corridor: 'sonian-forest', status: 'elevated', totalDayCount: Number.NaN }),
    ]);

    const ranked = rankHighlightedCorridors(input, 5);
    assert.deepEqual(
      ranked.map((c) => c.corridor),
      ['woluwe-east', 'eu-quarter', 'canal-axis', 'sonian-forest', 'pentagon'],
    );
    // Original order untouched
    assert.equal(input[0].corridor, 'ixelles-ulb');

    // Edge limits
    assert.deepEqual(rankHighlightedCorridors(input, 0), []);
    assert.deepEqual(rankHighlightedCorridors(input, -3), []);
    assert.equal(rankHighlightedCorridors(input, Number.NaN).length, 6);
    assert.deepEqual(rankHighlightedCorridors([], 6), []);
  });

  it('hoists static lookup maps and memoizes rankings/comparisons in hot components', () => {
    const ecoSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'EcoImpactTicker.tsx'), 'utf8');
    assert.match(ecoSrc, /const SURGE_STATUS_RANK:/);
    assert.match(ecoSrc, /const highlightedCorridors = useMemo\(\(\) => rankHighlightedCorridors\(corridors, 6\), \[corridors\]\);/);
    assert.ok(
      ecoSrc.indexOf('const highlightedCorridors = useMemo') < ecoSrc.indexOf('if (!hasLiveData)'),
      'highlightedCorridors useMemo must run before early return to obey Rules of Hooks',
    );

    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /const STATION_META_BY_ID = new Map\(STATIONS\.map/);
    assert.match(appSrc, /STATION_META_BY_ID\.get\(s\.stationId\)/);

    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'MapTab.tsx'), 'utf8');
    assert.match(mapSrc, /const CORRIDOR_STATION_COUNTS:/);
    assert.equal(
      /STATIONS\.filter\(\(s\) => s\.corridor === corridor\.id\)\.length/.test(
        mapSrc.slice(mapSrc.indexOf('export function MapTab')),
      ),
      false,
      'MapTab must not re-filter STATIONS per corridor on every render',
    );
    assert.match(mapSrc, /const monthlyComparisonsById = useMemo\(/);
    assert.match(mapSrc, /if \(!isCompareMode\) return null;/);

    const corridorSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'services', 'corridorIntelligence.ts'), 'utf8');
    assert.match(corridorSrc, /const SPEED_BY_STATION_ID = new Map<string, number>/);
    assert.equal(
      corridorSrc.indexOf('const SPEED_BY_STATION_ID') < corridorSrc.indexOf('export function computeCorridorRollups'),
      true,
    );
  });
});

describe('Keyboard navigation shortcuts, input-focus guards & ARIA metadata', () => {
  it('isEditableTarget guards form controls, contenteditable regions, and ARIA text roles', () => {
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
    assert.equal(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget), false);

    assert.equal(isEditableTarget({ tagName: 'input' } as unknown as EventTarget), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget), true);
    assert.equal(isEditableTarget({ tagName: 'select' } as unknown as EventTarget), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget), true);
    assert.equal(
      isEditableTarget({ tagName: 'DIV', getAttribute: (k: string) => (k === 'contenteditable' ? '' : null) } as unknown as EventTarget),
      true,
    );
    assert.equal(
      isEditableTarget({ tagName: 'DIV', getAttribute: (k: string) => (k === 'contenteditable' ? 'plaintext-only' : null) } as unknown as EventTarget),
      true,
    );
    assert.equal(
      isEditableTarget({ tagName: 'DIV', getAttribute: (k: string) => (k === 'contenteditable' ? 'false' : null) } as unknown as EventTarget),
      false,
    );
    assert.equal(
      isEditableTarget({ tagName: 'DIV', getAttribute: (k: string) => (k === 'role' ? 'textbox' : null) } as unknown as EventTarget),
      true,
    );
    assert.equal(
      isEditableTarget({ tagName: 'DIV', getAttribute: (k: string) => (k === 'role' ? 'searchbox' : null) } as unknown as EventTarget),
      true,
    );
    assert.equal(
      isEditableTarget({ tagName: 'SPAN', closest: () => ({}) } as unknown as EventTarget),
      true,
    );
  });

  it('shouldIgnoreShortcutEvent blocks modifiers, IME composition, repeats, defaultPrevented, and editable targets', () => {
    assert.equal(shouldIgnoreShortcutEvent({ key: 't' }), false);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', defaultPrevented: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', isComposing: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', repeat: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', ctrlKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', metaKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', altKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 't', shiftKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '/', shiftKey: true }, { allowShift: true }), false);
    assert.equal(
      shouldIgnoreShortcutEvent({ key: '/', target: { tagName: 'INPUT' } as unknown as EventTarget }, { allowShift: true }),
      true,
    );
  });

  it('resolveAppShortcut maps 1-5, t, g, s and ignores unbound or guarded keys', () => {
    assert.deepEqual(resolveAppShortcut({ key: '1' }), { type: 'tab', tab: 'dashboard', key: '1' });
    assert.deepEqual(resolveAppShortcut({ key: '2' }), { type: 'tab', tab: 'hotspots', key: '2' });
    assert.deepEqual(resolveAppShortcut({ key: '3' }), { type: 'tab', tab: 'analytics', key: '3' });
    assert.deepEqual(resolveAppShortcut({ key: '4' }), { type: 'tab', tab: 'help', key: '4' });
    assert.deepEqual(resolveAppShortcut({ key: '5' }), { type: 'tab', tab: 'docs', key: '5' });
    assert.deepEqual(resolveAppShortcut({ key: 't' }), { type: 'toggle-theme', key: 't' });
    assert.deepEqual(resolveAppShortcut({ key: 'g' }), { type: 'toggle-chat', key: 'g' });
    assert.deepEqual(resolveAppShortcut({ key: 's' }), { type: 'open-share', key: 's' });

    assert.equal(resolveAppShortcut({ key: 'T', shiftKey: true }), null);
    assert.equal(resolveAppShortcut({ key: 's', ctrlKey: true }), null);
    assert.equal(resolveAppShortcut({ key: '1', target: { tagName: 'TEXTAREA' } as unknown as EventTarget }), null);
    assert.equal(resolveAppShortcut({ key: 'Enter' }), null);
    assert.equal(resolveAppShortcut({ key: 'x' }), null);

    assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
    assert.equal(TAB_SHORTCUT_KEYS.docs, '5');
  });

  it('App.tsx, MapTab.tsx, AnalyticsTab.tsx, and CounterDetails.tsx declare ARIA keyshortcuts and modifier guards', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /useAppKeyboardShortcuts\(\{/);
    assert.match(appSrc, /enabled: !hasOpenOverlay/);
    assert.match(appSrc, /aria-keyshortcuts=\{TAB_SHORTCUT_KEYS\[item\.tab\]\}/);
    assert.match(appSrc, /aria-keyshortcuts="s"/);
    assert.match(appSrc, /aria-keyshortcuts="t"/);
    assert.match(appSrc, /aria-keyshortcuts="g"/);

    const mapSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'MapTab.tsx'), 'utf8');
    assert.match(mapSrc, /if \(getActiveFocusTrapDepth\(\) > 0\) return;/);
    assert.match(mapSrc, /shouldIgnoreShortcutEvent\(event, \{ allowShift: true \}\)/);
    assert.match(mapSrc, /aria-keyshortcuts="\/"/);
    assert.match(mapSrc, /if \(\s*e\.nativeEvent\?\.isComposing \|\|[\s\S]*?e\.altKey \|\|[\s\S]*?e\.ctrlKey \|\|[\s\S]*?e\.metaKey \|\|[\s\S]*?e\.shiftKey[\s\S]*?\)\s*\{?\s*return;/);

    const analyticsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');
    assert.match(analyticsSrc, /if \(\s*e\.nativeEvent\?\.isComposing \|\|[\s\S]*?e\.altKey \|\|[\s\S]*?e\.ctrlKey \|\|[\s\S]*?e\.metaKey \|\|[\s\S]*?e\.shiftKey[\s\S]*?\)\s*\{?\s*return;/);

    const counterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'CounterDetails.tsx'), 'utf8');
    assert.match(counterSrc, /if \(\s*e\.nativeEvent\?\.isComposing \|\|[\s\S]*?e\.altKey \|\|[\s\S]*?e\.ctrlKey \|\|[\s\S]*?e\.metaKey \|\|[\s\S]*?e\.shiftKey[\s\S]*?\)\s*\{?\s*return;/);
  });
});

describe('Empty & single-point chart rendering edge cases', () => {
  it('computeSparklineMetrics handles empty, single-point, NaN, Infinity, negative, and >24 point arrays safely', () => {
    const empty = computeSparklineMetrics([]);
    assert.equal(empty.points.length, 0);
    assert.equal(empty.hasLine, false);
    assert.equal(empty.maxRainPct, 0);
    assert.equal(empty.maxGusts, 0);
    assert.equal(empty.scaleMaxGusts, 40);
    assert.equal(empty.windLinePoints, '');

    const fromNull = computeSparklineMetrics(null);
    assert.equal(fromNull.points.length, 0);
    assert.equal(fromNull.hasLine, false);

    const single = computeSparklineMetrics([
      makeHourly({ precipitationProbability: 140, windGusts: Number.NaN }),
    ]);
    assert.equal(single.points.length, 1);
    assert.equal(single.hasLine, false);
    assert.equal(single.maxRainPct, 100);
    assert.equal(single.maxGusts, 0);
    assert.equal(single.windLinePoints.includes('NaN'), false);
    assert.equal(single.windLinePoints, '130.0,48.0');

    const noisy = Array.from({ length: 30 }, (_, idx) =>
      makeHourly({
        time: `2026-09-15T${String(idx % 24).padStart(2, '0')}:00`,
        precipitationProbability: idx === 0 ? Number.NaN : idx === 1 ? -15 : idx === 2 ? Number.POSITIVE_INFINITY : 30,
        windGusts: idx === 0 ? Number.NEGATIVE_INFINITY : idx === 1 ? Number.NaN : idx === 2 ? -10 : 60,
      }),
    );
    const metrics = computeSparklineMetrics(noisy);
    assert.equal(metrics.points.length, 24);
    assert.equal(metrics.hasLine, true);
    assert.equal(metrics.maxRainPct, 30);
    assert.equal(metrics.maxGusts, 60);
    assert.equal(metrics.scaleMaxGusts, 60);
    assert.equal(metrics.windLinePoints.includes('NaN'), false);
    assert.equal(metrics.windLinePoints.includes('Infinity'), false);
  });

  it('RideabilityCard renders no NaN values when hourly points contain non-finite fields', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: makeWeather([
            makeHourly({ precipitationProbability: Number.NaN, windGusts: Number.NaN }),
            makeHourly({ time: '2026-09-15T09:00', precipitationProbability: 120, windGusts: -5 }),
          ]),
          isLoading: false,
          onRefresh: () => {},
          isDark: false,
        }),
      ),
    );
    assert.equal(html.includes('NaN'), false, 'Sparkline markup must never emit NaN');
    assert.match(html, /100% max/);
    assert.match(html, /0 km\/h max/);
  });

  it('AnalyticsTab, CounterDetails, and StationDuelModal guard empty charts outside ResponsiveContainer and render single-point Area dots', () => {
    const analyticsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');
    // Daily and hourly empty states must sit outside ResponsiveContainer
    assert.match(
      analyticsSrc,
      /commuterViewMode === 'daily' \? \(\s*localizedDayOfWeekData\.length === 0 \? \(\s*<div role="status"/,
    );
    assert.match(
      analyticsSrc,
      /: hourlySignatureData\.length === 0 \? \(\s*<div role="status"/,
    );
    assert.match(analyticsSrc, /dot=\{hourlySignatureData\.length === 1 \? \{ r: 4, fill: '#3b82f6' \} : false\}/);
    assert.match(analyticsSrc, /dot=\{hourlySignatureData\.length === 1 \? \{ r: 4, fill: '#f59e0b' \} : false\}/);

    const counterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'CounterDetails.tsx'), 'utf8');
    assert.match(counterSrc, /\) : dailyData\.length === 0 \? \(\s*<div\s+role="status"/);

    const duelSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'StationDuelModal.tsx'), 'utf8');
    assert.match(duelSrc, /\) : historySeries\.length === 0 \? \(\s*<div\s+role="status"/);
    assert.match(duelSrc, /dot=\{historySeries\.length === 1 \? \{ r: 4, fill: '#10b981' \} : false\}/);
    assert.match(duelSrc, /dot=\{historySeries\.length === 1 \? \{ r: 4, fill: '#3b82f6' \} : false\}/);
  });
});
