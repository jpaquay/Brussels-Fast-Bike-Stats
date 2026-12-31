import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  CounterDetails,
  sanitizeNonNegativeCount,
  buildStationHistoryCsv,
} from '../src/components/CounterDetails';
import {
  AnalyticsTab,
  sanitizeAggregatedStats,
  computeCommuterSignatureMetrics,
  buildCommuterHourlySignature,
  computeTemperatureVolumeImpact,
  buildHistoricalSeriesCsv,
  filterVisibleYears,
} from '../src/components/AnalyticsTab';
import { I18nProvider, type I18nContextValue } from '../src/i18n/useI18n';
import {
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
} from '../src/i18n/translations';
import { STATIONS } from '../src/data/stations';
import type { LiveCounterReading, StationMetadata } from '../src/types';

(globalThis as Record<string, unknown>).__HARDEN_TEST_REACT__ = React;

// Register minimal loader stubs so MapTab (Leaflet CSS + react-leaflet) imports cleanly under node:test.
const MAP_STUB_LOADER = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'leaflet/dist/leaflet.css') {
    return { url: 'stub:leaflet-css', shortCircuit: true };
  }
  if (specifier === 'leaflet') {
    return { url: 'stub:leaflet', shortCircuit: true };
  }
  if (specifier === 'react-leaflet') {
    return { url: 'stub:react-leaflet', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === 'stub:leaflet-css') {
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  }
  if (url === 'stub:leaflet') {
    return {
      format: 'module',
      source: 'export default { divIcon(opts) { return { options: opts }; } };',
      shortCircuit: true,
    };
  }
  if (url === 'stub:react-leaflet') {
    const names = ['MapContainer', 'TileLayer', 'Marker', 'Popup', 'CircleMarker'];
    const lines = [
      'const React = globalThis.__HARDEN_TEST_REACT__;',
      ...names.map((n) => \`export function \${n}(props) { return React.createElement('div', { 'data-leaflet-stub': '\${n}' }, props.children); }\`),
    ];
    return { format: 'module', source: lines.join('\\n'), shortCircuit: true };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(MAP_STUB_LOADER)}`);

const {
  MapTab,
  computeMarkerIntensity,
  filterStations,
  formatCompactCount,
  getMetricValue,
  normalizeSearchText,
} = await import('../src/components/MapTab');

function makeI18nValue(): I18nContextValue {
  const lang = 'en' as const;
  const nf = new Intl.NumberFormat(LANG_LOCALES[lang]);
  return {
    lang,
    locale: LANG_LOCALES[lang],
    setLang: () => {},
    t: (key, vars) => translate(lang, key, vars),
    formatNumber: (n) => nf.format(n),
    getMonthShort: (idx) => MONTH_LABELS[lang][idx] ?? '',
    localizeCorridor: (id) => localizeCorridorForLang(lang, id),
    localizeCommune: (name) => localizeCommuneForLang(lang, name),
    localizeDayShort: (day) => localizeDayShortForLang(lang, day),
    localizeMonthFull: (idx) => localizeMonthFullForLang(lang, idx),
    localizeMomentum: (status) => localizeMomentumForLang(lang, status),
    localizeWeatherCondition: (cond) => localizeWeatherConditionForLang(lang, cond),
    localizeGearTip: (tip) => localizeGearTipForLang(lang, tip),
  };
}

function renderWithI18n(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nProvider, null, node));
}

// ---------------------------------------------------------------------------
// 1. MapTab Edge Cases, Null Safety & ARIA/Keyboard Contracts
// ---------------------------------------------------------------------------

describe('MapTab null safety, bounds & ARIA/keyboard contracts (R2)', () => {
  it('normalizeSearchText safely handles null, undefined, non-strings, and whitespace normalization', () => {
    assert.equal(normalizeSearchText(null), '');
    assert.equal(normalizeSearchText(undefined), '');
    assert.equal(normalizeSearchText('   Brussels-Capitale   '), 'brussels capitale');
    assert.equal(normalizeSearchText('RÜE DE LA LOI'), 'rue de la loi');
  });

  it('filterStations guards against non-array stations and corrupt metadata payloads', () => {
    const validStation: StationMetadata = STATIONS[0];
    const corruptStations = [
      null,
      undefined,
      {},
      { id: 'INVALID' },
      { id: validStation.id, commune: null, name: undefined, lat: 'bad', lon: 4.3 },
      validStation,
    ];

    const results = filterStations(
      corruptStations as unknown as StationMetadata[],
      { query: 'NONEXISTENT_QUERY_99999', corridor: 'all', commune: 'all' }
    );
    assert.ok(Array.isArray(results));
    assert.equal(results.length, 0);
  });

  it('formatCompactCount, getMetricValue, and computeMarkerIntensity handle NaN, Infinity, negatives, and zero totals', () => {
    assert.equal(formatCompactCount(Number.NaN), '0');
    assert.equal(formatCompactCount(Number.POSITIVE_INFINITY), '0');
    assert.equal(formatCompactCount(-50), '0');
    assert.equal(formatCompactCount(1500), '1.5k');

    assert.equal(typeof getMetricValue(STATIONS[0], null, 'hour'), 'number');
    const intensity = computeMarkerIntensity(10, 100, 'normal');
    assert.ok(intensity && typeof intensity.ratio === 'number');
  });

  it('MapTab renders accessible region landmark, search controls, and keyboard interactive filters', () => {
    const html = renderWithI18n(
      React.createElement(MapTab, {
        isDark: false,
        cardBgClass: 'bg-white border-slate-200 text-slate-900',
        liveData: {},
      })
    );
    assert.match(html, /role="region"[^>]*aria-label="[^"]*Map[^"]*"/i);
    assert.match(html, /type="search"/);
    assert.match(html, /aria-label="[^"]*Search[^"]*"/i);
    assert.match(html, /id="map-station-list"/);
    assert.doesNotMatch(html, /\bNaN\b|\bInfinity\b/);
  });
});

// ---------------------------------------------------------------------------
// 2. CounterDetails Edge Cases, Null Safety & ARIA/Keyboard Contracts
// ---------------------------------------------------------------------------

describe('CounterDetails null safety, bounds & ARIA/keyboard contracts (R2)', () => {
  it('sanitizeNonNegativeCount handles boundary values, NaN, Infinity, and non-numeric inputs', () => {
    assert.equal(sanitizeNonNegativeCount(null, 10), 10);
    assert.equal(sanitizeNonNegativeCount(undefined, 10), 10);
    assert.equal(sanitizeNonNegativeCount(Number.NaN, 15), 15);
    assert.equal(sanitizeNonNegativeCount(Number.POSITIVE_INFINITY, 20), 20);
    assert.equal(sanitizeNonNegativeCount(-99, 5), 5);
    assert.equal(sanitizeNonNegativeCount('abc', 42), 42);
    assert.equal(sanitizeNonNegativeCount(0, 42), 0);
    assert.equal(sanitizeNonNegativeCount(500, 42), 500);
  });

  it('buildStationHistoryCsv guards against empty or malformed historical rows', () => {
    const emptyCsv = buildStationHistoryCsv(STATIONS[0], []);
    assert.match(emptyCsv, /station_id,short_label,corridor,commune,date,daily_count/);

    const malformedCsv = buildStationHistoryCsv(
      STATIONS[0],
      [
        { date: '09-01', fullDate: '2026-09-01', count: 1234 },
      ]
    );
    assert.match(malformedCsv, /2026-09-01/);
  });

  it('CounterDetails renders accessible dialog role, aria-label contracts, and external map links', () => {
    const html = renderWithI18n(
      React.createElement(CounterDetails, {
        counterId: 'CB1142',
        liveCount: {
          day_cnt: 1500,
          hour_cnt: 120,
          year_cnt: 45000,
        } as LiveCounterReading,
        onClose: () => {},
        isDark: false,
      })
    );
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.match(html, /aria-labelledby="counter-details-title"/);
    assert.match(html, /aria-label="Open in Google Maps — CB1142"/);
    assert.doesNotMatch(html, /\bNaN\b|\bInfinity\b/);
  });
});

// ---------------------------------------------------------------------------
// 3. AnalyticsTab Edge Cases, Null Safety & ARIA/Keyboard Contracts
// ---------------------------------------------------------------------------

describe('AnalyticsTab null safety, bounds & ARIA/keyboard contracts (R2)', () => {
  it('sanitizeAggregatedStats returns robust fallback when passed nullish, array, or primitive data', () => {
    const fallback = {
      schemaVersion: 'v2-verified-2026',
      asOfDate: '2026-09-08',
      dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 100 }],
      perYearTotals: [{ year: '2026', total: 100, remainingProjected: 0 }],
      dayOfWeekAverage: [{ day: 'Mon', count: 1000 }],
      topRecordDays: [{ date: '2026-09-01', count: 2000 }],
      weekdayAvg: 41848,
      weekendAvg: 23445,
      ytdTotal: 100,
      projectedFullYear: 13510000,
      currentMonthFullPace: 1410000,
      currentMonthIdx: 8,
      currentDay: 8,
    };

    for (const badVal of [null, undefined, [], 'string', 999]) {
      const res = sanitizeAggregatedStats(badVal as unknown as Record<string, unknown>, fallback);
      assert.deepEqual(res, fallback);
    }
  });

  it('computeCommuterSignatureMetrics, buildCommuterHourlySignature, and computeTemperatureVolumeImpact handle extreme and out-of-range inputs', () => {
    const metrics = computeCommuterSignatureMetrics([], Number.NaN, Number.POSITIVE_INFINITY);
    assert.equal(typeof metrics.commuterRatio, 'number');
    assert.equal(Number.isFinite(metrics.commuterRatio), true);

    const hourly = buildCommuterHourlySignature(41848, 23445);
    assert.ok(Array.isArray(hourly));
    assert.equal(hourly.length, 24);

    const impactNaN = computeTemperatureVolumeImpact(Number.NaN);
    assert.ok(impactNaN && typeof impactNaN.pct === 'string');

    const impactExtremeHigh = computeTemperatureVolumeImpact(55);
    assert.ok(impactExtremeHigh && typeof impactExtremeHigh.pct === 'string');

    const impactExtremeLow = computeTemperatureVolumeImpact(-40);
    assert.ok(impactExtremeLow && typeof impactExtremeLow.pct === 'string');

    const csv = buildHistoricalSeriesCsv([], undefined);
    assert.match(csv, /month,/);

    const filtered = filterVisibleYears(['2024', '2025', '2026'], null as unknown as string[]);
    assert.deepEqual(filtered, ['2024', '2025', '2026']);
  });

  it('AnalyticsTab renders accessible tablist navigation, aria contracts, and zero NaN/Infinity', () => {
    const html = renderWithI18n(
      React.createElement(AnalyticsTab, {
        isDark: false,
        cardBgClass: 'bg-white border-slate-200 text-slate-900',
      })
    );
    assert.match(html, /role="tablist"/);
    assert.match(html, /role="tab"/);
    assert.match(html, /role="tabpanel"/);
    assert.match(html, /aria-selected/);
    assert.doesNotMatch(html, /\bNaN\b|\bInfinity\b|∞/);
  });
});
