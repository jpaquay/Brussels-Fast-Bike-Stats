import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  buildAnalyticsChartStyles,
  computeTemperatureVolumeImpact,
  filterVisibleYears,
  HISTORICAL_EXPORT_YEARS,
} from '../src/components/AnalyticsTab';

const ROOT_DIR = process.cwd();

describe('AnalyticsTab memoizable pure helpers', () => {
  it('filterVisibleYears preserves order, returns all years when selection is empty, and does not mutate inputs', () => {
    const allYears = Object.freeze([...HISTORICAL_EXPORT_YEARS]);
    const emptySelection: readonly string[] = Object.freeze([]);
    const subset: readonly string[] = Object.freeze(['2026', '2024', '2022', '1999']);

    const unfiltered = filterVisibleYears(allYears, emptySelection);
    assert.deepEqual(unfiltered, [...HISTORICAL_EXPORT_YEARS]);
    assert.notEqual(unfiltered, allYears);

    const filtered = filterVisibleYears(allYears, subset);
    assert.deepEqual(filtered, ['2022', '2024', '2026']);

    const noneMatched = filterVisibleYears(allYears, ['2010']);
    assert.deepEqual(noneMatched, []);
  });

  it('computeTemperatureVolumeImpact covers every Brussels sensitivity band and clamps extremes', () => {
    assert.deepEqual(computeTemperatureVolumeImpact(-30), {
      pct: '-50%',
      color: 'text-blue-600 dark:text-blue-400',
      badgeKey: 'tempBadgeFreezing',
      badgeVars: { temp: -30 },
    });
    assert.deepEqual(computeTemperatureVolumeImpact(-1), {
      pct: '-17%',
      color: 'text-blue-600 dark:text-blue-400',
      badgeKey: 'tempBadgeFreezing',
      badgeVars: { temp: -1 },
    });
    assert.equal(computeTemperatureVolumeImpact(0).badgeKey, 'tempBadgeCold');
    assert.equal(computeTemperatureVolumeImpact(9).badgeKey, 'tempBadgeCold');
    assert.equal(computeTemperatureVolumeImpact(10).badgeKey, 'tempBadgeMild');
    assert.equal(computeTemperatureVolumeImpact(18).badgeKey, 'tempBadgeMild');
    assert.equal(computeTemperatureVolumeImpact(19).badgeKey, 'tempBadgeOptimal');
    assert.equal(computeTemperatureVolumeImpact(28).badgeKey, 'tempBadgeOptimal');
    assert.equal(computeTemperatureVolumeImpact(29).badgeKey, 'tempBadgeSummer');
    assert.equal(computeTemperatureVolumeImpact(34).badgeKey, 'tempBadgeSummer');
    assert.equal(computeTemperatureVolumeImpact(35).badgeKey, 'tempBadgeHot');
    assert.equal(computeTemperatureVolumeImpact(37).badgeKey, 'tempBadgeHot');
    assert.equal(computeTemperatureVolumeImpact(38).badgeKey, 'tempBadgeHeatwave');
    assert.equal(computeTemperatureVolumeImpact(42).badgeKey, 'tempBadgeHeatwave');
    assert.equal(computeTemperatureVolumeImpact(43).badgeKey, 'tempBadgeExtremeHeat');
    assert.equal(computeTemperatureVolumeImpact(100).pct, '-75%');
  });

  it('buildAnalyticsChartStyles returns complete theme-aware style palettes for dark and light modes', () => {
    const dark = buildAnalyticsChartStyles(true);
    const light = buildAnalyticsChartStyles(false);

    assert.equal(dark.standardTooltip.backgroundColor, '#0f172a');
    assert.equal(light.standardTooltip.backgroundColor, '#ffffff');
    assert.equal(dark.standardTooltip.color, '#f8fafc');
    assert.equal(light.standardTooltip.color, '#0f172a');

    assert.equal(dark.scatterTooltip.boxShadow, '0 10px 25px -5px rgba(0, 0, 0, 0.25)');
    assert.equal(light.scatterTooltip.boxShadow, '0 10px 25px -5px rgba(0, 0, 0, 0.25)');
    assert.equal(dark.boldTooltip.fontWeight, 'bold');
    assert.equal(light.boldTooltip.fontWeight, 'bold');

    assert.notEqual(dark.gridStroke, light.gridStroke);
    assert.notEqual(dark.axisStroke, light.axisStroke);
    assert.equal(dark.corridorTick.fill, dark.axisStrong);
    assert.equal(light.recordTick.fill, light.axisStrong);
  });
});

describe('Chart memoization & lazy-split performance invariants', () => {
  it('AnalyticsTab memoizes derived series, temperature curves, and Recharts style objects', () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');

    assert.match(src, /const ALL_YEAR_KEYS = Object\.keys\(YEAR_DOT_COLORS\)/);
    assert.match(src, /const GROUPED_BAR_YEARS = \[/);
    assert.match(src, /const SHORT_STATION_IDS = Object\.keys\(SHORT_STATION_NAMES\)/);

    assert.match(src, /useMemo\(\s*\(\) => filterVisibleYears\(ALL_YEAR_KEYS, activeYears\)/);
    assert.match(src, /useMemo\(\s*\(\) => filterVisibleYears\(GROUPED_BAR_YEARS, activeYears\)/);
    assert.match(src, /useMemo\(\(\) => buildAnalyticsChartStyles\(isDark\), \[isDark\]\)/);
    assert.match(src, /useMemo\(\s*\(\) => computeTemperatureVolumeImpact\(simulatedTemp\)/);

    // No inline tooltip/margin object allocations in AnalyticsTab chart JSX
    assert.equal(/contentStyle=\{\{/.test(src), false, 'AnalyticsTab must reuse memoized tooltip contentStyle');
    assert.equal(/margin=\{\{/.test(src), false, 'AnalyticsTab must reuse hoisted chart margin constants');
  });

  it('CounterDetails and StationDuelModal reuse memoized chart themes and hoisted chart constants', () => {
    const counterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'CounterDetails.tsx'), 'utf8');
    assert.match(counterSrc, /const COUNTER_CHART_MARGIN =/);
    assert.match(counterSrc, /const chartTheme = useMemo\(/);
    assert.equal(/contentStyle=\{\{/.test(counterSrc), false);
    assert.equal(/margin=\{\{/.test(counterSrc), false);

    const duelSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'StationDuelModal.tsx'), 'utf8');
    assert.match(duelSrc, /const DUEL_CHART_MARGIN =/);
    assert.match(duelSrc, /const DUEL_CORRIDOR_COLORS:/);
    assert.match(duelSrc, /const chartTheme = useMemo\(/);
    assert.equal(/contentStyle=\{\{/.test(duelSrc), false);
    assert.equal(/margin=\{\{/.test(duelSrc), false);
  });

  it('App.tsx hoists FALLBACK_ACTIVE_DEVICES and lazy-loads all secondary views', () => {
    const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /const FALLBACK_ACTIVE_DEVICES = \[/);
    assert.match(appSrc, /devicesList\.length > 0 \? devicesList : FALLBACK_ACTIVE_DEVICES/);

    for (const lazyComponent of [
      'MapTab',
      'AnalyticsTab',
      'HelpTab',
      'DocsTab',
      'CounterDetails',
      'ShareSnapshotModal',
      'GracqChatDrawer',
    ]) {
      assert.match(appSrc, new RegExp(`const ${lazyComponent} = lazy\\(`));
    }
  });
});

describe('PWA manifest identity, icon purpose separation & cache header hygiene', () => {
  it('manifest.webmanifest sets stable id and avoids combined "any maskable" icon purposes', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'public', 'manifest.webmanifest'), 'utf8'),
    ) as {
      id?: string;
      start_url?: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };

    assert.equal(manifest.id, '/');
    assert.equal(manifest.start_url, '/');

    const purposes = new Set<string>();
    for (const icon of manifest.icons) {
      if (icon.purpose) {
        const tokens = icon.purpose.trim().split(/\s+/);
        assert.equal(
          tokens.length,
          1,
          `Icon ${icon.src} should declare a single explicit purpose token instead of "${icon.purpose}"`,
        );
        purposes.add(tokens[0]);
      }
    }
    assert.ok(purposes.has('any'), 'Manifest must provide an "any" icon');
    assert.ok(purposes.has('maskable'), 'Manifest must provide a separate "maskable" icon');
  });

  it('firebase.json and server.ts serve /manifest.webmanifest with manifest MIME type and non-immutable cache', () => {
    const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'firebase.json'), 'utf8')) as {
      hosting: Array<{
        headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
      }>;
    };
    const manifestRule = fbConfig.hosting[0].headers.find((r) => r.source === '/manifest.webmanifest');
    assert.ok(manifestRule, 'firebase.json must define /manifest.webmanifest header rule');

    const headerMap = new Map(manifestRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
    assert.equal(headerMap.get('content-type'), 'application/manifest+json; charset=utf-8');
    const cacheControl = headerMap.get('cache-control') ?? '';
    assert.equal(cacheControl, 'public, max-age=3600, s-maxage=86400');
    assert.equal(cacheControl.includes('immutable'), false);

    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /else if \(base === "manifest\.webmanifest"\) \{\s*res\.setHeader\("Content-Type", "application\/manifest\+json; charset=utf-8"\);\s*res\.setHeader\("Cache-Control", "public, max-age=3600, s-maxage=86400"\);/,
    );
  });
});
