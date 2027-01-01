import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EcoImpactTicker,
  rankHighlightedCorridors,
} from '../src/components/EcoImpactTicker';
import {
  RideabilityCard,
  computeSparklineMetrics,
} from '../src/components/RideabilityCard';
import {
  AnalyticsTab,
  buildHistoricalSeriesCsv,
  computeCommuterSignatureMetrics,
  sanitizeAggregatedStats,
  toFiniteNumber,
  toNonNegativeFinite,
} from '../src/components/AnalyticsTab';
import type { CorridorId, CorridorIntelligenceReport, CorridorRollup } from '../src/types';
import type { BrusselsWeatherReport, HourlyForecastPoint } from '../src/services/weatherEngine';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeCorridor(overrides: Partial<CorridorRollup> = {}): CorridorRollup {
  return {
    corridor: 'eu-quarter',
    name: 'EU Quarter',
    description: 'EU Quarter bike corridor',
    color: '#10b981',
    stationCount: 4,
    activeStationCount: 4,
    totalDayCount: 4200,
    totalHourCount: 380,
    baselineDayCount: 3900,
    deltaPct: 7.7,
    status: 'normal',
    avgSpeedKmh: 19.4,
    ecoImpact: {
      totalPassages: 4200,
      avgTripKm: 4.2,
      co2GramsPerKm: 171,
      estimatedKmCycled: 17640,
      co2AvoidedKg: 3016.4,
      co2AvoidedTonnes: 3.02,
      carCommutesAvoided: 2730,
    },
    stations: [],
    topStation: {
      stationId: 'CB1101',
      shortLabel: 'CB1101',
      corridor: 'eu-quarter',
      district: 'Brussels',
      liveDayCount: 1500,
      liveHourCount: 140,
      baselineDayCount: 1350,
      baselineHourCount: 120,
      dayDeltaPct: 11.1,
      hourDeltaPct: 16.7,
      compositeDeltaPct: 12.8,
      status: 'elevated',
      observedAt: '2026-09-15T10:00:00Z',
    },
    ...overrides,
  };
}

function makeReport(overrides: Partial<CorridorIntelligenceReport> = {}): CorridorIntelligenceReport {
  return {
    generatedAt: '2026-09-15T10:00:00Z',
    seasonalFactor: 1,
    networkTotals: {
      totalStations: 18,
      activeStations: 16,
      dayCount: 25000,
      hourCount: 2200,
      baselineDayCount: 23000,
      deltaPct: 8.7,
      status: 'elevated',
    },
    ecoImpact: {
      totalPassages: 25000,
      avgTripKm: 4.2,
      co2GramsPerKm: 171,
      estimatedKmCycled: 105000,
      co2AvoidedKg: 17955,
      co2AvoidedTonnes: 17.96,
      carCommutesAvoided: 16250,
    },
    corridors: [makeCorridor()],
    stations: [],
    topMovers: [],
    ...overrides,
  };
}

function makeHourly(overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: '2026-09-15T08:00',
    temperature: 18,
    precipitationProbability: 10,
    precipitation: 0,
    windSpeed: 12,
    windGusts: 18,
    weatherCode: 1,
    isDay: true,
    rideabilityScore: 90,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeWeather(overrides: Partial<BrusselsWeatherReport> = {}): BrusselsWeatherReport {
  return {
    city: 'Brussels',
    temperature: 18,
    apparentTemperature: 17,
    humidity: 55,
    windSpeed: 12,
    windGusts: 20,
    rain: 0,
    precipitation: 0,
    cloudCover: 25,
    weatherCode: 1,
    condition: 'Partly Cloudy',
    isDay: true,
    rideabilityScore: 88,
    rideabilityTier: 'Optimal',
    impactPct: '+14%',
    gearTips: ['Light layers recommended.'],
    hourly: [
      makeHourly({ time: '2026-09-15T08:00' }),
      makeHourly({ time: '2026-09-15T09:00' }),
      makeHourly({ time: '2026-09-15T10:00' }),
    ],
    bestRideWindow: {
      startTime: '2026-09-15T08:00',
      endTime: '2026-09-15T10:00',
      startLabel: '08:00',
      endLabel: '10:00',
      score: 91,
      tier: 'Optimal',
      avgTemperature: 18,
      maxPrecipitationProbability: 10,
      maxWindGusts: 18,
      summary: 'Calm and dry window',
    },
    updatedAt: '2026-09-15T07:30:00Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// R49 Tests: EcoImpactTicker
// ---------------------------------------------------------------------------

describe('EcoImpactTicker R49 prototype-safety, -0 & empty-corridor hardening', () => {
  it('rankHighlightedCorridors treats prototype-key statuses as rank 0 and strips blank corridor names', () => {
    const input = [
      makeCorridor({ corridor: '   ' as unknown as CorridorId, status: 'surge', totalDayCount: 99999 }),
      makeCorridor({ corridor: 'pentagon', status: 'toString' as unknown as CorridorRollup['status'], totalDayCount: 100 }),
      makeCorridor({ corridor: 'eu-quarter', status: 'constructor' as unknown as CorridorRollup['status'], totalDayCount: 500 }),
      makeCorridor({ corridor: 'canal-axis', status: 'valueOf' as unknown as CorridorRollup['status'], totalDayCount: 300 }),
      makeCorridor({ corridor: 'ixelles-ulb', status: 'elevated', totalDayCount: 50 }),
      makeCorridor({ corridor: 'woluwe-east', status: 'surge', totalDayCount: 10 }),
    ];

    const ranked = rankHighlightedCorridors(input, 6);
    assert.deepEqual(
      ranked.map((c) => c.corridor),
      ['woluwe-east', 'ixelles-ulb', 'eu-quarter', 'canal-axis', 'pentagon'],
    );
  });

  it('normalizes -0 co2AvoidedTonnes and renders duplicate corridor names cleanly without -0 t', () => {
    const report = makeReport({
      ecoImpact: {
        totalPassages: 1000,
        avgTripKm: 4,
        co2GramsPerKm: 171,
        estimatedKmCycled: 4000,
        co2AvoidedKg: 1500,
        co2AvoidedTonnes: -0,
        carCommutesAvoided: 100,
      },
      corridors: [
        makeCorridor({ corridor: 'eu-quarter', status: 'surge', totalDayCount: 500 }),
        makeCorridor({ corridor: 'eu-quarter', status: 'normal', totalDayCount: 300 }),
      ],
    });

    const html = renderToStaticMarkup(
      React.createElement(EcoImpactTicker, {
        report,
        isDark: false,
        hasLiveData: true,
        isLoading: false,
      }),
    );

    assert.doesNotMatch(html, /-0\s*t\b/);
    assert.match(html, /0\s*t/);
    assert.doesNotMatch(html, /NaN|Infinity/);
  });
});

// ---------------------------------------------------------------------------
// R49 Tests: RideabilityCard
// ---------------------------------------------------------------------------

describe('RideabilityCard R49 label, bestRideWindow, sparkline & a11y hardening', () => {
  it('computeSparklineMetrics trims whitespace timestamps so best-window lookup matches', () => {
    const metrics = computeSparklineMetrics([
      makeHourly({ time: '  2026-09-15T08:00  ', precipitationProbability: 20, windGusts: 15 }),
      makeHourly({ time: ' 2026-09-15T09:00 ', precipitationProbability: 10, windGusts: 25 }),
    ]);

    assert.equal(metrics.points[0].time, '2026-09-15T08:00');
    assert.equal(metrics.points[1].time, '2026-09-15T09:00');
    assert.equal(metrics.hasLine, true);
  });

  it('sanitizes NaN/Infinity window labels and guards non-ISO tomorrowPrefix comparison', () => {
    const weather = makeWeather({
      updatedAt: '2026-09-15T07:30:00Z',
      bestRideWindow: {
        startTime: 'tomorrow afternoon',
        endTime: 'later',
        startLabel: 'NaN',
        endLabel: 'Infinity',
        score: 80,
        tier: 'Good',
        avgTemperature: 19,
        maxPrecipitationProbability: 15,
        maxWindGusts: 20,
        summary: 'Mild afternoon',
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather,
        isLoading: false,
        onRefresh: () => {},
        isDark: true,
      }),
    );

    assert.doesNotMatch(html, /NaN|Infinity/);
    assert.doesNotMatch(html, /Tomorrow/);
    assert.match(html, /—–—/);
  });

  it('handles truthy non-object bestRideWindow safely without crashing', () => {
    const weather = makeWeather({
      bestRideWindow: 'invalid-window' as unknown as BrusselsWeatherReport['bestRideWindow'],
    });

    const html = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather,
        isLoading: false,
        onRefresh: () => {},
        isDark: false,
      }),
    );

    assert.match(html, /No optimal 2-hour window found|No dry ride window|window/i);
    assert.doesNotMatch(html, /NaN|Infinity/);
  });

  it('keeps aria-live="polite" on the unavailable state when weather is null and not loading', () => {
    const html = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather: null,
        isLoading: false,
        onRefresh: () => {},
        isDark: false,
      }),
    );

    assert.match(html, /aria-live="polite"/);
    assert.doesNotMatch(html, /aria-busy="true"/);
  });

  it('highlights the best ride window even when hourly point timestamp has surrounding whitespace', () => {
    const weather = makeWeather({
      hourly: [
        makeHourly({ time: '  2026-09-15T08:00  ', precipitationProbability: 10, windGusts: 15 }),
        makeHourly({ time: '  2026-09-15T09:00  ', precipitationProbability: 5, windGusts: 12 }),
        makeHourly({ time: '  2026-09-15T10:00  ', precipitationProbability: 15, windGusts: 18 }),
      ],
      bestRideWindow: {
        startTime: '2026-09-15T08:00',
        endTime: '2026-09-15T10:00',
        startLabel: '08:00',
        endLabel: '10:00',
        score: 92,
        tier: 'Optimal',
        avgTemperature: 18,
        maxPrecipitationProbability: 15,
        maxWindGusts: 18,
        summary: 'Dry morning',
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather,
        isLoading: false,
        onRefresh: () => {},
        isDark: true,
      }),
    );

    assert.match(html, /rgba\(16,185,129,0\.18\)/);
  });
});

// ---------------------------------------------------------------------------
// R49 Tests: AnalyticsTab
// ---------------------------------------------------------------------------

describe('AnalyticsTab R49 -0, blank-key, negative-CSV & overflow hardening', () => {
  it('toFiniteNumber and toNonNegativeFinite normalize -0 to +0', () => {
    assert.equal(Object.is(toFiniteNumber(-0, 5), 0), true);
    assert.equal(Object.is(toFiniteNumber('-0', 5), 0), true);
    assert.equal(Object.is(toNonNegativeFinite(-0, 5), 0), true);
    assert.equal(Object.is(toNonNegativeFinite('-0.0', 5), 0), true);
  });

  it('sanitizeAggregatedStats trims row.month and replaces whitespace-only month with default label', () => {
    const fallback = {
      schemaVersion: 'v2-verified-2026',
      asOfDate: '2026-09-15',
      dottedScatterData: [{ month: 'Jan', monthIdx: 1, '2026': 750000 }],
      perYearTotals: [{ year: '2026', total: 750000, remainingProjected: 12760000 }],
      dayOfWeekAverage: [{ day: 'Mon', count: 40000, fill: '#3b82f6' }],
      topRecordDays: [{ date: '2026-09-08', count: 69000 }],
      weekdayAvg: 41848,
      weekendAvg: 23445,
      ytdTotal: 750000,
      projectedFullYear: 13510000,
      currentMonthFullPace: 1410000,
      currentMonthIdx: 8,
      currentDay: 15,
    };

    const sanitized = sanitizeAggregatedStats(
      {
        dottedScatterData: [
          { month: '   ', monthIdx: 1, '2026': 700000 },
          { month: '  Feb  ', monthIdx: 2, '2026': -0 },
        ],
      },
      fallback,
    );

    assert.equal(sanitized.dottedScatterData[0].month, 'Jan');
    assert.equal(sanitized.dottedScatterData[1].month, 'Feb');
    assert.equal(Object.is(sanitized.dottedScatterData[1]['2026'], 0), true);
  });

  it('computeCommuterSignatureMetrics ignores blank/non-string day labels and normalizes -0 counts', () => {
    const metrics = computeCommuterSignatureMetrics(
      [
        { day: '   ', count: 999999 },
        { day: null as unknown as string, count: 888888 },
        { day: 'Wed', count: -0 },
      ],
      40000,
      20000,
    );

    assert.equal(metrics.peakDay.day, 'Wed');
    assert.equal(Object.is(metrics.peakDay.count, 0), true);
    assert.equal(Object.is(metrics.commuterRatio, 2), true);
  });

  it('buildHistoricalSeriesCsv omits negative cells, trims override years, and guards sum overflow', () => {
    const csv = buildHistoricalSeriesCsv(
      [
        { month: 'Jan', '2024': -500, '2025': 1000, '2026': 2000 },
        { month: 'Feb', '2024': 300, '2025': Number.MAX_VALUE, '2026': 500 },
        { month: 'Mar', '2025': Number.MAX_VALUE },
      ],
      [{ year: ' 2026 ', total: 9999 }],
    );

    const lines = csv.trimEnd().split('\r\n');
    // 2024 negative cell is blank; annual total sums only non-negative finite 300
    assert.equal(lines[1], 'Jan,,,,,,,1000,2000');
    assert.equal(lines[4], `Annual Total,0,0,0,0,0,300,${Number.MAX_VALUE},9999`);
    assert.doesNotMatch(lines[4], /Infinity|NaN|-500/);
  });

  it('AnalyticsTab source guards backfill overflow days, corridor array entries, and monthIdx bounds', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'AnalyticsTab.tsx'), 'utf8');
    assert.match(src, /if \(Number\.isFinite\(nextSum\)\) \{\s*sum = nextSum;\s*days \+= 1;/);
    assert.match(src, /c && typeof c === 'object' && !Array\.isArray\(c\)/);
    assert.match(src, /aggStats\.currentMonthIdx >= 0 &&\s*aggStats\.currentMonthIdx <= 11/);
    assert.match(src, /setSimulatedTemp\(toFiniteNumber\(e\.target\.value, 21\)\)/);
  });

  it('renders AnalyticsTab cleanly via SSR with accessible chart regions and no NaN/Infinity', () => {
    const html = renderToStaticMarkup(
      React.createElement(AnalyticsTab, {
        isDark: true,
        cardBgClass: 'bg-slate-900 border-white/10',
      }),
    );

    assert.match(html, /role="region"/);
    assert.match(html, /role="group"/);
    assert.match(html, /role="tablist"/);
    assert.doesNotMatch(html, /NaN|Infinity/);
  });
});
