import { after, afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// ---------------------------------------------------------------------------
// Isolate filesystem side effects in a temp cwd before importing historyStorage
// ---------------------------------------------------------------------------
const ORIGINAL_CWD = process.cwd();
const REPO_ROOT = ORIGINAL_CWD;
const TEMP_CWD = fs.mkdtempSync(path.join(os.tmpdir(), 'bfbs-tz-edge-'));
process.chdir(TEMP_CWD);

const originalFetch = globalThis.fetch;

const {
  computeReconciledStats,
  getHistoricalCounts,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
} = await import('../src/services/historyStorage');

// Lightweight ESM stub loader so MapTab pure helpers load without browser DOM
const MAP_STUB_LOADER = `
const REACT_LEAFLET = 'virtual:tz-edge-react-leaflet';
const LEAFLET = 'virtual:tz-edge-leaflet';
const CSS = 'virtual:tz-edge-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === CSS) return { format: 'module', shortCircuit: true, source: 'export default {};' };
  if (url === LEAFLET) {
    return { format: 'module', shortCircuit: true, source: 'export default { divIcon: (o) => o };' };
  }
  if (url === REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const MapContainer = () => null; export const TileLayer = () => null; export const Marker = () => null; export const Circle = () => null; export const CircleMarker = () => null; export const Popup = () => null; export const useMap = () => ({ flyTo() {}, setView() {} });',
    };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(MAP_STUB_LOADER)}`);

const {
  formatCompactCount,
  computeMarkerIntensity,
  filterStations,
} = await import('../src/components/MapTab');

import {
  CORRIDORS,
  STATIONS,
  getStationById,
  getStationsByCorridor,
  isValidCounterId,
} from '../src/data/stations';
import {
  calculateEcologicalImpact,
  computeCorridorIntelligence,
  computeCorridorRollups,
  computeStationMomentum,
  escapeCsvField,
  formatCorridorReportAsCsv,
  formatCorridorReportAsJson,
  formatCorridorsSummaryAsCsv,
  getSeasonalMultiplier,
  getTopMovers,
  neutralizeCsvFormula,
} from '../src/services/corridorIntelligence';
import {
  buildDeterministicFallbackWeather,
  computeBestRideWindow,
  parseOpenMeteoResponse,
  type BrusselsWeatherReport,
  type HourlyForecastPoint,
} from '../src/services/weatherEngine';
import {
  buildCommuterHourlySignature,
  buildHistoricalSeriesCsv,
  computeCommuterSignatureMetrics,
} from '../src/components/AnalyticsTab';
import { buildStationHistoryCsv } from '../src/components/CounterDetails';
import {
  computeDuelSummary,
  mergeDualHistorySeries,
  resolveLiveReading,
} from '../src/components/StationDuelModal';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { I18nProvider } from '../src/i18n/useI18n';
import { LANG_LOCALES, type SupportedLang } from '../src/i18n/translations';
import type { LiveCounterMap, StationMetadata, StationMomentum } from '../src/types';

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.timers.reset();
  resetAggregatedStatsCacheForTesting();
  const snapDir = path.join(TEMP_CWD, 'data', 'snapshots');
  if (fs.existsSync(snapDir)) {
    for (const file of fs.readdirSync(snapDir)) {
      fs.unlinkSync(path.join(snapDir, file));
    }
  }
});

after(() => {
  process.chdir(ORIGINAL_CWD);
  fs.rmSync(TEMP_CWD, { recursive: true, force: true });
});

function withLang<T>(lang: SupportedLang, fn: () => T): T {
  const globalObj = globalThis as unknown as { window?: unknown };
  const prevWindow = globalObj.window;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalObj, 'window');

  globalObj.window = {
    location: {
      search: `?lang=${lang}`,
      href: `https://fb.netdev.be/?lang=${lang}`,
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
  };

  try {
    return fn();
  } finally {
    if (hadWindow) {
      globalObj.window = prevWindow;
    } else {
      delete globalObj.window;
    }
  }
}

function makeHourly(overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: '2026-09-15T08:00',
    temperature: 17,
    precipitationProbability: 10,
    precipitation: 0,
    windSpeed: 10,
    windGusts: 15,
    weatherCode: 1,
    isDay: true,
    rideabilityScore: 86,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeWeather(overrides: Partial<BrusselsWeatherReport> = {}): BrusselsWeatherReport {
  return {
    city: 'Brussels, Belgium',
    temperature: 18,
    apparentTemperature: 17,
    humidity: 55,
    windSpeed: 11,
    windGusts: 16,
    rain: 0,
    precipitation: 0,
    cloudCover: 25,
    weatherCode: 1,
    isDay: true,
    condition: 'Sunny & Clear',
    impactPct: '+12%',
    rideabilityScore: 88,
    rideabilityTier: 'Optimal',
    bestRideWindow: {
      startTime: '2026-09-15T10:00',
      endTime: '2026-09-15T12:00',
      startLabel: '10:00',
      endLabel: '12:00',
      score: 90,
      tier: 'Optimal',
      avgTemperature: 19,
      maxPrecipitationProbability: 5,
      maxWindGusts: 14,
      summary: '10:00–12:00 (Optimal, 90/100)',
    },
    gearTips: [],
    hourly: [makeHourly()],
    updatedAt: '2026-09-15T08:30:00.000Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function expectedBrusselsFormatted(iso: string, lang: SupportedLang): string {
  return new Intl.DateTimeFormat(LANG_LOCALES[lang], {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Brussels',
  }).format(new Date(iso));
}

function renderRideabilityCard(weather: BrusselsWeatherReport, lang: SupportedLang = 'en'): string {
  return withLang(lang, () =>
    renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather,
          isLoading: false,
          onRefresh: () => {},
          isDark: true,
        }),
      ),
    ),
  );
}

// ===========================================================================
// 1. DST, Timezone, Leap-Year & Calendar Boundary Tests
// ===========================================================================

describe('DST, timezone & calendar boundary handling', () => {
  it('sanitizeDateRange enforces exact 370-day ceiling and rejects impossible month-end dates', () => {
    const exact370 = sanitizeDateRange('20240229', '20250305');
    assert.deepEqual(exact370, { startDate: '20240229', endDate: '20250305' });

    const over371 = sanitizeDateRange('20240229', '20250306');
    assert.equal(over371.endDate, '20250306');
    assert.equal(over371.startDate, '20240301');

    // 30-day months must reject day 31; non-leap 2025 must reject Feb 29
    const defaults = sanitizeDateRange(undefined, undefined);
    for (const invalid of ['20250431', '20250631', '20250931', '20251131', '20250229']) {
      const res = sanitizeDateRange(invalid, invalid);
      assert.equal(res.endDate, defaults.endDate, `Expected fallback for invalid date ${invalid}`);
      assert.equal(res.startDate, defaults.startDate);
    }

    // DST and year-rollover boundaries pass through intact
    assert.deepEqual(sanitizeDateRange('20251225', '20260105'), {
      startDate: '20251225',
      endDate: '20260105',
    });
    assert.deepEqual(sanitizeDateRange('20260328', '20260330'), {
      startDate: '20260328',
      endDate: '20260330',
    });
    assert.deepEqual(sanitizeDateRange('20261024', '20261026'), {
      startDate: '20261024',
      endDate: '20261026',
    });
  });

  it('getHistoricalCounts generates continuous unique dates across DST transitions, leap days & year rollover', async () => {
    globalThis.fetch = (async () => {
      throw new Error('Offline test: network disabled');
    }) as typeof fetch;

    const ranges: Array<{ label: string; start: string; end: string; expected: string[] }> = [
      {
        label: 'Europe/Brussels spring-forward (CET -> CEST)',
        start: '20260328',
        end: '20260330',
        expected: ['2026-03-28', '2026-03-29', '2026-03-30'],
      },
      {
        label: 'Europe/Brussels fall-back (CEST -> CET)',
        start: '20261024',
        end: '20261026',
        expected: ['2026-10-24', '2026-10-25', '2026-10-26'],
      },
      {
        label: 'Leap-year February rollover (2024)',
        start: '20240228',
        end: '20240301',
        expected: ['2024-02-28', '2024-02-29', '2024-03-01'],
      },
      {
        label: 'Non-leap February rollover (2025)',
        start: '20250228',
        end: '20250301',
        expected: ['2025-02-28', '2025-03-01'],
      },
      {
        label: 'New Year rollover (2025 -> 2026)',
        start: '20251230',
        end: '20260102',
        expected: ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02'],
      },
    ];

    for (const r of ranges) {
      const res = await getHistoricalCounts('CB1101', r.start, r.end);
      const dates = Object.values(res.data).map((row) => row.count_date).sort();
      assert.deepEqual(dates, r.expected, `${r.label} date continuity failed`);
      assert.equal(res.meta.recordCount, r.expected.length, `${r.label} recordCount mismatch`);
      assert.ok(Object.values(res.data).every((row) => Number.isFinite(row.count) && row.count > 0));
    }
  });

  it('computeReconciledStats preserves invariants at leap day, Jan 1, Dec 31 & DST instants', () => {
    const instants: Array<{
      label: string;
      iso: string;
      expectedDate: string;
      expectedMonthIdx: number;
      expectedDay: number;
      expectedRangeLabel: string;
      expectedNonNullMonths: number;
    }> = [
      {
        label: 'Leap day 2024-02-29 midnight',
        iso: '2024-02-29T00:01:00.000Z',
        expectedDate: '2024-02-29',
        expectedMonthIdx: 1,
        expectedDay: 29,
        expectedRangeLabel: 'Jan–Feb 29',
        expectedNonNullMonths: 2,
      },
      {
        label: 'Non-leap 2025-02-28 late night',
        iso: '2025-02-28T23:59:00.000Z',
        expectedDate: '2025-02-28',
        expectedMonthIdx: 1,
        expectedDay: 28,
        expectedRangeLabel: 'Jan–Feb 28',
        expectedNonNullMonths: 2,
      },
      {
        label: 'New Year 2026-01-01 00:00Z',
        iso: '2026-01-01T00:00:00.000Z',
        expectedDate: '2026-01-01',
        expectedMonthIdx: 0,
        expectedDay: 1,
        expectedRangeLabel: 'Jan–Jan 1',
        expectedNonNullMonths: 1,
      },
      {
        label: 'New Year Eve 2026-12-31 23:59Z',
        iso: '2026-12-31T23:59:00.000Z',
        expectedDate: '2026-12-31',
        expectedMonthIdx: 11,
        expectedDay: 31,
        expectedRangeLabel: 'Jan–Dec 31',
        expectedNonNullMonths: 12,
      },
      {
        label: 'Spring-forward instant 2026-03-29 01:00Z',
        iso: '2026-03-29T01:00:00.000Z',
        expectedDate: '2026-03-29',
        expectedMonthIdx: 2,
        expectedDay: 29,
        expectedRangeLabel: 'Jan–Mar 29',
        expectedNonNullMonths: 3,
      },
      {
        label: 'Fall-back instant 2026-10-25 01:00Z',
        iso: '2026-10-25T01:00:00.000Z',
        expectedDate: '2026-10-25',
        expectedMonthIdx: 9,
        expectedDay: 25,
        expectedRangeLabel: 'Jan–Oct 25',
        expectedNonNullMonths: 10,
      },
    ];

    for (const tc of instants) {
      mock.timers.enable({ apis: ['Date'], now: new Date(tc.iso) });
      try {
        const stats = computeReconciledStats(null);
        assert.equal(stats.asOfDate, tc.expectedDate, tc.label);
        assert.equal(stats.currentMonthIdx, tc.expectedMonthIdx, tc.label);
        assert.equal(stats.currentDay, tc.expectedDay, tc.label);
        assert.equal(stats.ytdRangeLabel, tc.expectedRangeLabel, tc.label);

        const nonNull2026 = stats.dottedScatterData.filter((row) => typeof row['2026'] === 'number');
        assert.equal(nonNull2026.length, tc.expectedNonNullMonths, tc.label);

        const sum2026 = nonNull2026.reduce((acc, row) => acc + Number(row['2026']), 0);
        assert.equal(sum2026, stats.ytdTotal, `${tc.label}: 2026 monthly sum != ytdTotal`);

        const annual2026 = stats.perYearTotals.find((y) => y.year === '2026');
        assert.equal(annual2026?.total, stats.ytdTotal, tc.label);
        assert.ok(stats.currentMonthMtd > 0, tc.label);

        if (tc.expectedDay === 1 && tc.expectedMonthIdx === 0) {
          assert.equal(stats.completedMonthsSum, 0);
          assert.equal(stats.currentMonthMtd, stats.ytdTotal);
        }
      } finally {
        mock.timers.reset();
      }
    }
  });

  it('computeReconciledStats rejects rollover-invalid snapshot dates and enforces DOW threshold boundaries', () => {
    const snapDir = path.join(TEMP_CWD, 'data', 'snapshots');
    fs.mkdirSync(snapDir, { recursive: true });

    // Impossible calendar dates that Date.parse would otherwise roll over (e.g. 2026-02-30 -> 2026-03-02)
    for (const [idx, badDate] of ['2026-02-30', '2025-02-29', '2026-04-31', '2026-13-01'].entries()) {
      fs.writeFileSync(
        path.join(snapDir, `bad-${idx}.json`),
        JSON.stringify({ date: badDate, totalDayCnt: 95000 }),
        'utf-8',
      );
    }

    // Valid threshold snapshots:
    // - 2026-03-29 (Sunday, DST spring-forward) at 14999 -> MUST be excluded from Sun DOW avg
    // - 2026-03-30 (Monday) at 15000 -> MUST be included in Mon DOW avg (pulls Mon downward)
    // - 2024-02-29 (Thursday, leap day) at 91000 -> MUST appear in topRecordDays & pull Thu upward
    fs.writeFileSync(
      path.join(snapDir, 'sun-below.json'),
      JSON.stringify({ date: '2026-03-29', totalDayCnt: 14999 }),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(snapDir, 'mon-exact.json'),
      JSON.stringify({ date: '2026-03-30', totalDayCnt: 15000 }),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(snapDir, 'leap-thu.json'),
      JSON.stringify({ date: '2024-02-29', totalDayCnt: 91000 }),
      'utf-8',
    );

    const stats = computeReconciledStats(undefined);
    const datesInTop = new Set(stats.topRecordDays.map((d) => d.date));
    for (const badDate of ['2026-02-30', '2025-02-29', '2026-04-31', '2026-13-01']) {
      assert.equal(datesInTop.has(badDate), false, `Invalid snapshot date leaked: ${badDate}`);
    }
    assert.equal(stats.topRecordDays[0].date, '2024-02-29');
    assert.equal(stats.topRecordDays[0].count, 91000);

    const dow = Object.fromEntries(stats.dayOfWeekAverage.map((d) => [d.day, d.count]));
    assert.equal(dow.Sun, 22740, '14999 snapshot must NOT alter Sunday baseline');
    assert.ok(dow.Mon < 40350, `15000 snapshot must blend into Monday baseline, got ${dow.Mon}`);
    assert.ok(dow.Thu > 44120, `91000 leap-day snapshot must blend into Thursday baseline, got ${dow.Thu}`);
  });

  it('weatherEngine rolls hourly ride windows across midnight, month-end, leap day & year boundary', () => {
    const cases = [
      { start: '2026-01-31T23:00', expectedEnd: '2026-02-01T01:00', expectedEndLabel: '01:00' },
      { start: '2024-02-28T23:00', expectedEnd: '2024-02-29T01:00', expectedEndLabel: '01:00' },
      { start: '2024-02-29T23:00', expectedEnd: '2024-03-01T01:00', expectedEndLabel: '01:00' },
      { start: '2025-02-28T23:00', expectedEnd: '2025-03-01T01:00', expectedEndLabel: '01:00' },
      { start: '2026-12-31T23:00', expectedEnd: '2027-01-01T01:00', expectedEndLabel: '01:00' },
    ];

    for (const tc of cases) {
      const win = computeBestRideWindow([makeHourly({ time: tc.start })], tc.start);
      assert.ok(win);
      assert.equal(win.endTime, tc.expectedEnd, `Wrong endTime for ${tc.start}`);
      assert.equal(win.startLabel, '23:00');
      assert.equal(win.endLabel, tc.expectedEndLabel);
      assert.ok(win.summary.startsWith('23:00–01:00'));
    }

    // Deterministic fallback crossing leap day and year rollover yields 24 sequential slots
    const leapFb = buildDeterministicFallbackWeather(Date.UTC(2024, 1, 28, 22, 45, 0));
    assert.equal(leapFb.hourly[0].time, '2024-02-28T22:00');
    assert.equal(leapFb.hourly[2].time, '2024-02-29T00:00');
    assert.equal(new Set(leapFb.hourly.map((h) => h.time)).size, 24);

    const nyeFb = buildDeterministicFallbackWeather(Date.UTC(2026, 11, 31, 22, 15, 0));
    assert.equal(nyeFb.hourly[0].time, '2026-12-31T22:00');
    assert.equal(nyeFb.hourly[2].time, '2027-01-01T00:00');
    assert.equal(new Set(nyeFb.hourly.map((h) => h.time)).size, 24);
  });

  it('RideabilityCard formats Europe/Brussels CET/CEST, DST transitions, invalid & empty timestamps', () => {
    const timestamps = [
      { label: 'Winter CET midnight date-rollover', iso: '2026-01-15T23:30:00.000Z', expectTime: '00:30' },
      { label: 'Summer CEST midnight date-rollover', iso: '2026-07-15T22:30:00.000Z', expectTime: '00:30' },
      { label: 'Spring-forward before gap', iso: '2026-03-29T00:59:00.000Z', expectTime: '01:59' },
      { label: 'Spring-forward after gap (skips 02:xx)', iso: '2026-03-29T01:00:00.000Z', expectTime: '03:00' },
      { label: 'Fall-back before repeat', iso: '2026-10-25T00:59:00.000Z', expectTime: '02:59' },
      { label: 'Fall-back after repeat', iso: '2026-10-25T01:00:00.000Z', expectTime: '02:00' },
    ];

    for (const tc of timestamps) {
      const enHtml = renderRideabilityCard(makeWeather({ updatedAt: tc.iso }), 'en');
      const expected = expectedBrusselsFormatted(tc.iso, 'en');
      assert.ok(expected.includes(tc.expectTime), `${tc.label}: expected ${tc.expectTime} in ${expected}`);
      assert.ok(enHtml.includes(escapeHtml(expected)), `${tc.label}: missing ${expected}`);
    }

    // French and Dutch DST transition formatting
    const frDst = renderRideabilityCard(makeWeather({ updatedAt: '2026-03-29T01:00:00.000Z' }), 'fr');
    assert.ok(frDst.includes(escapeHtml(expectedBrusselsFormatted('2026-03-29T01:00:00.000Z', 'fr'))));
    const nlDst = renderRideabilityCard(makeWeather({ updatedAt: '2026-10-25T01:00:00.000Z' }), 'nl');
    assert.ok(nlDst.includes(escapeHtml(expectedBrusselsFormatted('2026-10-25T01:00:00.000Z', 'nl'))));

    // Malformed and empty updatedAt values degrade without throwing
    const badDateHtml = renderRideabilityCard(makeWeather({ updatedAt: 'not-a-timestamp' }), 'en');
    assert.ok(badDateHtml.includes('not-a-timestamp'));
    const emptyDateHtml = renderRideabilityCard(makeWeather({ updatedAt: '' }), 'en');
    assert.ok(emptyDateHtml.includes('As of —'));
  });

  it('StationDuelModal fallback series uses UTC date math immune to local DST shifts', () => {
    const duelSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'components', 'StationDuelModal.tsx'),
      'utf-8',
    );
    const fnMatch = duelSrc.match(/function buildFallbackSeries[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'Expected buildFallbackSeries in StationDuelModal.tsx');
    assert.match(fnMatch[0], /Date\.UTC\(/);
    assert.match(fnMatch[0], /getUTCDay\(\)/);
    assert.doesNotMatch(fnMatch[0], /\.setDate\(/);
  });
});

// ===========================================================================
// 2. Empty & Malformed Station Payload Aggregation Tests
// ===========================================================================

describe('Empty & malformed station payloads and aggregation edge cases', () => {
  it('stations registry lookups reject empty, wrong-case, whitespace & prototype keys', () => {
    for (const badId of ['', '   ', 'cb1101', 'CB1101 ', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.equal(isValidCounterId(badId), false, `Expected invalid ID: '${badId}'`);
      assert.equal(getStationById(badId), undefined);
    }
    assert.deepEqual(getStationsByCorridor('nonexistent' as never), []);
  });

  it('computeCorridorIntelligence safely handles null, array, primitive, prototype & non-finite payloads', () => {
    const emptyInputs: unknown[] = [
      null,
      undefined,
      [],
      'corrupt-payload',
      42,
      {
        __proto__: { day_cnt: 99999, hour_cnt: 9999 },
        constructor: { day_cnt: 99999, hour_cnt: 9999 },
        UNKNOWN_ID: { day_cnt: 12345, hour_cnt: 999 },
        CB1101: { day_cnt: Number.NaN, hour_cnt: Number.POSITIVE_INFINITY },
        CB1142: { day_cnt: -500, hour_cnt: '300' },
      },
    ];

    for (const input of emptyInputs) {
      const report = computeCorridorIntelligence(input as LiveCounterMap, {
        asOfDate: new Date('2026-09-15T08:00:00Z'),
      });
      assert.equal(report.networkTotals.dayCount, 0);
      assert.equal(report.networkTotals.hourCount, 0);
      assert.equal(report.networkTotals.activeStations, 0);
      assert.equal(report.networkTotals.totalStations, STATIONS.length);
      assert.equal(report.networkTotals.status, 'quiet');
      assert.equal(report.corridors.length, CORRIDORS.length);
      assert.equal(report.ecoImpact.co2AvoidedKg, 0);
      assert.equal(report.ecoImpact.carCommutesAvoided, 0);
    }
  });

  it('computeStationMomentum guards partial readings, monthIdx wraparound, invalid options & zero baselines', () => {
    assert.equal(getSeasonalMultiplier(-1), getSeasonalMultiplier(11));
    assert.equal(getSeasonalMultiplier(12), getSeasonalMultiplier(0));
    assert.equal(getSeasonalMultiplier(Number.NaN), 1);

    const zeroStation: StationMetadata = {
      ...STATIONS[0],
      peakDayBikes: 0,
      peakHourBikes: 0,
    };
    const fromZero = computeStationMomentum(
      zeroStation,
      { day_cnt: 0, hour_cnt: 0, cnt_time: 12345 as unknown as string },
      { seasonalFactor: -5, asOfDate: new Date('invalid') },
    );
    assert.equal(fromZero.baselineDayCount, 1);
    assert.equal(fromZero.baselineHourCount, 1);
    assert.equal(fromZero.observedAt, null);
    assert.equal(Number.isFinite(fromZero.compositeDeltaPct), true);

    // Hour-only reading drives compositeDeltaPct exclusively from hourDeltaPct
    const hourOnly = computeStationMomentum(
      STATIONS[0],
      { hour_cnt: Math.round(STATIONS[0].peakHourBikes * 1.3) } as never,
      { seasonalFactor: 1 },
    );
    assert.equal(hourOnly.compositeDeltaPct, hourOnly.hourDeltaPct);
    assert.equal(hourOnly.status, 'surge');

    // Day-only reading drives compositeDeltaPct exclusively from dayDeltaPct
    const dayOnly = computeStationMomentum(
      STATIONS[0],
      { day_cnt: Math.round(STATIONS[0].peakDayBikes * 1.15) } as never,
      { seasonalFactor: 1 },
    );
    assert.equal(dayOnly.compositeDeltaPct, dayOnly.dayDeltaPct);
    assert.equal(dayOnly.status, 'elevated');
  });

  it('computeCorridorRollups, getTopMovers & calculateEcologicalImpact handle empty and boundary inputs', () => {
    const emptyRollups = computeCorridorRollups([]);
    assert.equal(emptyRollups.length, CORRIDORS.length);
    for (const c of emptyRollups) {
      assert.equal(c.stationCount, 0);
      assert.equal(c.activeStationCount, 0);
      assert.equal(c.deltaPct, 0);
      assert.equal(c.avgSpeedKmh, 0);
      assert.equal(c.topStation, null);
    }

    // Unknown corridor is ignored safely; tied liveDayCount breaks by compositeDeltaPct
    const synthetic: StationMomentum[] = [
      {
        stationId: 'CB1101',
        shortLabel: 'A',
        corridor: CORRIDORS[0].id,
        district: 'Test',
        liveDayCount: 1000,
        liveHourCount: 100,
        baselineDayCount: 1000,
        baselineHourCount: 100,
        dayDeltaPct: 0,
        hourDeltaPct: 0,
        compositeDeltaPct: 5,
        status: 'normal',
        observedAt: null,
      },
      {
        stationId: 'CB1142',
        shortLabel: 'B',
        corridor: CORRIDORS[0].id,
        district: 'Test',
        liveDayCount: 1000,
        liveHourCount: 100,
        baselineDayCount: 800,
        baselineHourCount: 80,
        dayDeltaPct: 25,
        hourDeltaPct: 25,
        compositeDeltaPct: 25,
        status: 'surge',
        observedAt: null,
      },
      {
        stationId: 'FAKE',
        shortLabel: 'Ignored',
        corridor: 'ghost-corridor' as never,
        district: 'Nowhere',
        liveDayCount: 9999,
        liveHourCount: 999,
        baselineDayCount: 1000,
        baselineHourCount: 100,
        dayDeltaPct: 0,
        hourDeltaPct: 0,
        compositeDeltaPct: 50,
        status: 'surge',
        observedAt: null,
      },
    ];
    const rollups = computeCorridorRollups(synthetic);
    const first = rollups.find((r) => r.corridor === CORRIDORS[0].id);
    assert.equal(first?.topStation?.stationId, 'CB1142');

    assert.deepEqual(getTopMovers([], 5), []);
    assert.deepEqual(getTopMovers(synthetic, 0), []);
    assert.deepEqual(getTopMovers(synthetic, -3), []);
    assert.equal(getTopMovers(synthetic, Number.NaN).length, synthetic.length);
    assert.equal(getTopMovers(synthetic, Number.POSITIVE_INFINITY).length, synthetic.length);

    // Ecological impact guards
    for (const bad of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(calculateEcologicalImpact(bad).totalPassages, 0);
      assert.equal(calculateEcologicalImpact(bad).co2AvoidedKg, 0);
    }
    assert.equal(calculateEcologicalImpact(10.6).totalPassages, 11);
  });

  it('parseOpenMeteoResponse handles null, primitive, sparse and mismatched hourly arrays', () => {
    for (const badPayload of [null, undefined, 'bad', 123, {}]) {
      const parsed = parseOpenMeteoResponse(badPayload);
      assert.equal(parsed.hourly.length, 0);
      assert.equal(parsed.bestRideWindow, null);
      assert.ok(parsed.rideabilityScore >= 0 && parsed.rideabilityScore <= 100);
      assert.ok(parsed.gearTips.length > 0);
    }

    const sparse = parseOpenMeteoResponse({
      current: { temperature_2m: Number.NaN, wind_speed_10m: -10, is_day: 0 },
      hourly: {
        time: ['', null, '2026-09-15T10:00', 42, '2026-09-15T11:00'],
        temperature_2m: [null, 'warm', Number.NaN], // shorter & malformed
        precipitation_probability: [null, null, 150, null, -20],
        wind_speed_10m: [null, null, 20, null, 5],
        wind_gusts_10m: [null, null, 10], // below sustained wind -> clamped
        is_day: [null, null, 0],
      },
    });
    assert.equal(sparse.isDay, false);
    assert.equal(sparse.windSpeed, 0);
    assert.equal(sparse.hourly.length, 2);
    assert.equal(sparse.hourly[0].time, '2026-09-15T10:00');
    assert.equal(sparse.hourly[0].precipitationProbability, 100);
    assert.equal(sparse.hourly[0].windGusts, 20);
    assert.equal(sparse.hourly[1].time, '2026-09-15T11:00');
    assert.equal(sparse.hourly[1].isDay, false);
  });

  it('StationDuelModal mergeDualHistorySeries & computeDuelSummary handle malformed payloads and disjoint dates', () => {
    for (const bad of [null, undefined, 0, 'invalid', true]) {
      assert.deepEqual(mergeDualHistorySeries(bad, bad), []);
    }

    const merged = mergeDualHistorySeries(
      {
        data: [
          null,
          'bad',
          [],
          { count_date: '2026-05-03T12:00:00Z', count: 400 },
          { count_date: '2026/05/01', count: 200, cnt: 999, value: 888 }, // count wins precedence
          { count_date: '2026-05-01', count: Number.NaN },
          { count_date: '2026-05-01', count: Number.POSITIVE_INFINITY },
          { count_date: '2026-05-01', count: 100 },
        ],
      },
      [
        { date: '2026-05-02', cnt: 550 },
        { date: '2026-05-04', value: -30 },
        { date: '2026-05', count: 9999 }, // too short (< 8 chars)
      ],
    );

    assert.deepEqual(merged, [
      { date: '05-01', fullDate: '2026-05-01', countA: 300, countB: 0, delta: 300 },
      { date: '05-02', fullDate: '2026-05-02', countA: 0, countB: 550, delta: -550 },
      { date: '05-03', fullDate: '2026-05-03', countA: 400, countB: 0, delta: 400 },
      { date: '05-04', fullDate: '2026-05-04', countA: 0, countB: 0, delta: 0 },
    ]);

    const resolved = resolveLiveReading(STATIONS[0], {
      day_cnt: Number.POSITIVE_INFINITY,
      hour_cnt: Number.NEGATIVE_INFINITY,
      year_cnt: -1,
    });
    assert.equal(resolved.day_cnt, STATIONS[0].peakDayBikes);
    assert.equal(resolved.hour_cnt, STATIONS[0].peakHourBikes);
    assert.equal(resolved.year_cnt, 0);

    const zeroStation: StationMetadata = {
      ...STATIONS[0],
      peakDayBikes: 0,
      peakHourBikes: 0,
      avgSpeedKmh: 0,
    };
    const summary = computeDuelSummary(
      zeroStation,
      STATIONS[1],
      { day_cnt: 0, hour_cnt: 0, year_cnt: 0 },
      { day_cnt: 500, hour_cnt: 50, year_cnt: 10000 },
      new Date('2026-09-15T08:00:00Z'),
    );
    assert.equal(summary.day.winner, 'B');
    assert.equal(summary.day.deltaPct, -100);
    assert.equal(Number.isFinite(summary.momentumPctA), true);
  });
});

// ===========================================================================
// 3. Chart, Display & CSV Formatting Helper Edge Tests
// ===========================================================================

describe('Chart, display & CSV formatting helper edges', () => {
  it('formatCompactCount handles exact rounding boundaries around 1k, 10k & 1M', () => {
    const cases: Array<[number, string]> = [
      [-0, '0'],
      [0.4, '0'],
      [999, '999'],
      [999.4, '999'],
      [1000, '1k'],
      [1049, '1k'],
      [1050, '1.1k'],
      [9949, '9.9k'],
      [9999, '10k'],
      [10000, '10k'],
      [10499, '10k'],
      [10500, '11k'],
      [999500, '1000k'],
      [1000000, '1M'],
      [1050000, '1.1M'],
      [1999999, '2M'],
    ];
    for (const [input, expected] of cases) {
      assert.equal(formatCompactCount(input), expected, `formatCompactCount(${input})`);
    }
  });

  it('computeMarkerIntensity and filterStations handle negative, empty & unmatched inputs', () => {
    const neg = computeMarkerIntensity(-100, -50, 'quiet');
    assert.equal(neg.ratio, 0);
    assert.equal(neg.iconSize, 34);
    assert.equal(neg.haloRadius, 16);
    assert.equal(neg.haloOpacity, 0.14);

    assert.deepEqual(filterStations([], { corridor: 'all', commune: 'all', query: 'CB1101' }), []);
    assert.deepEqual(
      filterStations(STATIONS, { corridor: CORRIDORS[0].id, commune: 'NonExistent', query: '' }),
      [],
    );
    const byPostal = filterStations(STATIONS, {
      corridor: 'all',
      commune: 'all',
      query: `  ${STATIONS[0].postalCode.toUpperCase()}  `,
    });
    assert.ok(byPostal.some((s) => s.id === STATIONS[0].id));
  });

  it('AnalyticsTab formatting helpers handle ties, negative/non-finite inputs & formula payloads', () => {
    const sig = buildCommuterHourlySignature(-1, Number.NaN);
    assert.equal(sig.length, 24);
    assert.equal(sig[0].hour, '00:00');
    assert.equal(sig[23].hour, '23:00');

    const tiedDays = [
      { day: 'Mon', count: 50000 },
      { day: 'Wed', count: 50000 },
    ];
    const metrics = computeCommuterSignatureMetrics(tiedDays, Number.POSITIVE_INFINITY, -20);
    assert.deepEqual(metrics.peakDay, { day: 'Mon', count: 50000 });
    assert.ok(Number.isFinite(metrics.commuterRatio));
    assert.equal(Math.round((metrics.weekdaySharePct + metrics.weekendSharePct) * 10) / 10, 100);

    const csv = buildHistoricalSeriesCsv([
      { month: '\u00a0=cmd|calc', '2019': 10, '2020': 'bad', '2026': null },
      { month: '\ufeff+1+1', '2019': 20, '2020': undefined },
    ]);
    const lines = csv.trimEnd().split('\r\n');
    assert.ok(lines[1].startsWith("'\u00a0=cmd|calc,10,"));
    assert.ok(lines[2].startsWith("'\ufeff+1+1,20,"));
    assert.equal(lines[3], 'Annual Total,30,0,0,0,0,0,0,0');
  });

  it('CSV & JSON open-data exporters neutralize formula triggers and handle empty inputs', () => {
    assert.equal(neutralizeCsvFormula(''), '');
    assert.equal(neutralizeCsvFormula(null as unknown as string), '');
    assert.equal(neutralizeCsvFormula('\u00a0=HYPERLINK("x")'), `'\u00a0=HYPERLINK("x")`);
    assert.equal(neutralizeCsvFormula('\ufeff-1'), `'\ufeff-1`);
    assert.equal(neutralizeCsvFormula('\tpayload'), `'\tpayload`);
    assert.equal(neutralizeCsvFormula('\rpayload'), `'\rpayload`);

    assert.equal(escapeCsvField(Number.NaN), '');
    assert.equal(escapeCsvField(Number.POSITIVE_INFINITY), '');
    assert.equal(escapeCsvField(null), '');
    assert.equal(escapeCsvField(undefined), '');
    assert.equal(escapeCsvField(true), 'true');
    assert.equal(escapeCsvField('a,"b"\nc'), '"a,""b""\nc"');

    const emptyHistoryCsv = buildStationHistoryCsv(
      { ...STATIONS[0], shortLabel: '=Station, "West"' },
      [],
    );
    assert.ok(emptyHistoryCsv.endsWith('\r\n'));
    assert.equal(emptyHistoryCsv.trimEnd().split('\r\n').length, 1);

    const emptyReport = computeCorridorIntelligence({});
    const reportCsv = formatCorridorReportAsCsv(emptyReport);
    assert.equal(reportCsv.trimEnd().split('\r\n').length, STATIONS.length + 1);

    const emptySummaryCsv = formatCorridorsSummaryAsCsv([]);
    assert.equal(emptySummaryCsv.trimEnd().split('\r\n').length, 1);

    const json = JSON.parse(formatCorridorReportAsJson(emptyReport, { pretty: true }));
    assert.equal(json.schema, 'fb.netdev.be/corridor-intelligence/v1');
    assert.equal(json.data.networkTotals.activeStations, 0);
  });
});
