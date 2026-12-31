import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EcoImpactTicker,
  rankHighlightedCorridors,
  toSafeCssColor,
  type EcoImpactTickerProps,
} from '../src/components/EcoImpactTicker';

import {
  ErrorBoundary,
  ErrorBoundaryFallback,
} from '../src/components/ErrorBoundary';

import {
  RideabilityCard,
  computeSparklineMetrics,
  sanitizeImpactPct,
  type RideabilityCardProps,
} from '../src/components/RideabilityCard';

import { I18nProvider } from '../src/i18n/useI18n';
import type {
  CorridorIntelligenceReport,
  CorridorRollup,
  EcologicalImpact,
  StationMomentum,
} from '../src/types';
import type { BrusselsWeatherReport, HourlyForecastPoint } from '../src/services/weatherEngine';

// ---------------------------------------------------------------------------
// Helpers and Mock Factories
// ---------------------------------------------------------------------------

function makeEcoImpact(overrides: Partial<EcologicalImpact> = {}): EcologicalImpact {
  return {
    totalPassages: 1000,
    avgTripKm: 4.2,
    co2GramsPerKm: 171,
    estimatedKmCycled: 4200,
    co2AvoidedKg: 1250, // >= 1000 to test tonnes formatting
    co2AvoidedTonnes: 1.25,
    carCommutesAvoided: 450,
    ...overrides,
  };
}

function makeTopStation(stationId: string): StationMomentum {
  return {
    stationId,
    shortLabel: stationId,
    corridor: 'eu-quarter',
    district: 'Brussels',
    liveDayCount: 1200,
    liveHourCount: 150,
    baselineDayCount: 1000,
    baselineHourCount: 120,
    dayDeltaPct: 20,
    hourDeltaPct: 25,
    compositeDeltaPct: 22,
    status: 'surge',
    observedAt: '2026-06-15T09:00:00Z',
  };
}

function makeCorridor(overrides: Partial<CorridorRollup> = {}): CorridorRollup {
  return {
    corridor: 'eu-quarter',
    name: 'EU Quarter',
    description: 'EU Quarter corridor',
    color: '#10b981',
    stationCount: 5,
    activeStationCount: 5,
    totalDayCount: 5400,
    totalHourCount: 450,
    baselineDayCount: 4500,
    deltaPct: 20,
    status: 'surge',
    avgSpeedKmh: 17.5,
    ecoImpact: makeEcoImpact(),
    topStation: makeTopStation('ST_EU_1'),
    stations: [],
    ...overrides,
  };
}

function makeReport(overrides: Partial<CorridorIntelligenceReport> = {}): CorridorIntelligenceReport {
  return {
    generatedAt: '2026-06-15T09:00:00Z',
    seasonalFactor: 1.0,
    networkTotals: {
      dayCount: 15000,
      hourCount: 1500,
      baselineDayCount: 13000,
      deltaPct: 15,
      status: 'elevated',
      activeStations: 12,
      totalStations: 15,
    },
    ecoImpact: makeEcoImpact(),
    corridors: [
      makeCorridor({ corridor: 'eu-quarter', status: 'surge', totalDayCount: 6000, deltaPct: 25 }),
      makeCorridor({ corridor: 'canal-axis', status: 'elevated', totalDayCount: 4500, deltaPct: 10, color: '#0ea5e9', topStation: makeTopStation('ST_CANAL_1') }),
      makeCorridor({ corridor: 'pentagon', status: 'normal', totalDayCount: 3000, deltaPct: 0, color: '#3b82f6', topStation: undefined }),
      makeCorridor({ corridor: 'ixelles-ulb', status: 'quiet', totalDayCount: 1200, deltaPct: -12, color: '#64748b', topStation: makeTopStation('ST_IXELLES_1') }),
    ],
    stations: [],
    topMovers: [],
    ...overrides,
  };
}

function makeHourly(overrides: Partial<HourlyForecastPoint> = {}): HourlyForecastPoint {
  return {
    time: '2026-06-15T12:00',
    temperature: 21,
    precipitationProbability: 15,
    precipitation: 0.1,
    windSpeed: 12,
    windGusts: 18,
    weatherCode: 2,
    isDay: true,
    rideabilityScore: 82,
    rideabilityTier: 'Optimal',
    ...overrides,
  };
}

function makeWeather(overrides: Partial<BrusselsWeatherReport> = {}): BrusselsWeatherReport {
  return {
    city: 'Brussels, Belgium',
    temperature: 19,
    apparentTemperature: 19,
    humidity: 60,
    windSpeed: 14,
    windGusts: 22,
    rain: 0,
    precipitation: 0,
    cloudCover: 30,
    weatherCode: 1,
    isDay: true,
    condition: 'Mostly Sunny',
    impactPct: '+18%',
    rideabilityScore: 85,
    rideabilityTier: 'Optimal',
    bestRideWindow: {
      startTime: '2026-06-15T14:00',
      endTime: '2026-06-15T16:00',
      startLabel: '14:00',
      endLabel: '16:00',
      score: 90,
      tier: 'Optimal',
      avgTemperature: 22,
      maxPrecipitationProbability: 5,
      maxWindGusts: 15,
      summary: '14:00–16:00 (Optimal, 90/100)',
    },
    gearTips: ['Wear light breathable jersey', 'Check tire pressure'],
    hourly: [
      makeHourly({ time: '2026-06-15T10:00', windGusts: 10 }),
      makeHourly({ time: '2026-06-15T12:00', windGusts: 22 }),
      makeHourly({ time: '2026-06-15T14:00', windGusts: 15 }),
    ],
    updatedAt: '2026-06-15T09:30:00Z',
    source: 'live',
    stale: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. EcoImpactTicker & Helpers Tests
// ---------------------------------------------------------------------------

describe('EcoImpactTicker & helper offline tests', () => {
  it('toSafeCssColor validates correct colors and falls back on malformed input', () => {
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor(' #3b82f6 '), '#3b82f6');
    assert.equal(toSafeCssColor('rgba(16, 185, 129, 0.5)'), 'rgba(16, 185, 129, 0.5)');
    assert.equal(toSafeCssColor('hsla(120, 50%, 50%, 0.8)'), 'hsla(120, 50%, 50%, 0.8)');
    assert.equal(toSafeCssColor('emerald'), 'emerald');

    assert.equal(toSafeCssColor(null, '#abcdef'), '#abcdef');
    assert.equal(toSafeCssColor(12345, '#abcdef'), '#abcdef');
    assert.equal(toSafeCssColor('url(http://evil.com)', '#abcdef'), '#abcdef');
    assert.equal(toSafeCssColor('expression(alert(1))', '#abcdef'), '#abcdef');
  });

  it('rankHighlightedCorridors sorts by surge status then volume then corridor name, respecting limit', () => {
    const c1 = makeCorridor({ corridor: 'canal-axis', status: 'elevated', totalDayCount: 5000 });
    const c2 = makeCorridor({ corridor: 'eu-quarter', status: 'surge', totalDayCount: 3000 });
    const c3 = makeCorridor({ corridor: 'pentagon', status: 'surge', totalDayCount: 8000 });
    const c4 = makeCorridor({ corridor: 'ixelles-ulb', status: 'normal', totalDayCount: 1000 });

    const ranked = rankHighlightedCorridors([c1, c2, c3, c4], 3);
    assert.equal(ranked.length, 3);
    // Surge status 3 comes first: c3 (8000) then c2 (3000), then elevated c1 (5000)
    assert.equal(ranked[0].corridor, 'pentagon');
    assert.equal(ranked[1].corridor, 'eu-quarter');
    assert.equal(ranked[2].corridor, 'canal-axis');

    // Edge cases for rankHighlightedCorridors
    assert.deepEqual(rankHighlightedCorridors(null), []);
    assert.deepEqual(rankHighlightedCorridors(undefined), []);
    assert.deepEqual(rankHighlightedCorridors([]), []);
    assert.deepEqual(rankHighlightedCorridors([null as any, undefined as any, { corridor: 'valid', status: 'normal', totalDayCount: 100 } as any]), [
      { corridor: 'valid', status: 'normal', totalDayCount: 100 },
    ]);
    assert.deepEqual(rankHighlightedCorridors([c1], 0), []);
  });

  it('EcoImpactTicker renders successfully with valid report and handles tonnes CO2 formatting', () => {
    const report = makeReport({
      ecoImpact: makeEcoImpact({ co2AvoidedKg: 2500, co2AvoidedTonnes: 2.5 }),
    });

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report,
          isDark: false,
          isLoading: false,
          hasLiveData: true,
          dataSource: 'live',
          observedAt: '11:00',
        }),
      ),
    );

    assert.ok(html.includes('2.5 t') || html.includes('2,5 t'));
    assert.ok(html.length > 100);
  });

  it('EcoImpactTicker renders loading skeleton and unavailable state when hasLiveData is false', () => {
    const report = makeReport();

    const loadingHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report,
          isDark: true,
          isLoading: true,
          hasLiveData: false,
        }),
      ),
    );
    assert.ok(loadingHtml.includes('animate-pulse') || loadingHtml.includes('aria-busy'));

    const unavailableHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report,
          isDark: false,
          isLoading: false,
          hasLiveData: false,
        }),
      ),
    );
    assert.ok(unavailableHtml.length > 0);
  });

  it('EcoImpactTicker handles nullish, NaN, and corrupt report fields gracefully', () => {
    const corruptReport = {
      generatedAt: '',
      seasonalFactor: NaN,
      networkTotals: {
        dayCount: NaN,
        hourCount: -50,
        baselineDayCount: Infinity,
        deltaPct: NaN,
        status: 'normal' as const,
        activeStations: -1,
        totalStations: NaN,
      },
      ecoImpact: {
        totalPassages: NaN,
        avgTripKm: -1,
        co2GramsPerKm: NaN,
        estimatedKmCycled: NaN,
        co2AvoidedKg: -500,
        co2AvoidedTonnes: NaN,
        carCommutesAvoided: NaN,
      },
      corridors: null as any,
      stations: [],
      topMovers: [],
    };

    assert.doesNotThrow(() => {
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, {
            report: corruptReport,
            isDark: true,
            isLoading: false,
            hasLiveData: true,
            dataSource: 'stale-cache',
            observedAt: null,
          }),
        ),
      );
    });
  });
});

// ---------------------------------------------------------------------------
// 2. ErrorBoundary & ErrorBoundaryFallback Tests
// ---------------------------------------------------------------------------

describe('ErrorBoundary & ErrorBoundaryFallback offline tests', () => {
  it('ErrorBoundaryFallback renders accessible alert with custom title, description, buttons and h1/h2 headings', () => {
    const htmlH2 = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Custom Error Title',
        description: 'Something failed in this view.',
        retryLabel: 'Retry Now',
        reloadLabel: 'Reload App',
        isDark: true,
        headingLevel: 'h2',
        headingId: 'custom-heading-id',
        onRetry: () => {},
      }),
    );

    assert.ok(htmlH2.includes('role="alert"'));
    assert.ok(htmlH2.includes('Custom Error Title'));
    assert.ok(htmlH2.includes('Something failed in this view.'));
    assert.ok(htmlH2.includes('Retry Now'));
    assert.ok(htmlH2.includes('Reload App'));
    assert.ok(htmlH2.includes('<h2'));

    const htmlH1 = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: '',
        description: '',
        retryLabel: '',
        reloadLabel: '',
        isDark: false,
        headingLevel: 'h1',
        onRetry: () => {},
      }),
    );
    assert.ok(htmlH1.includes('<h1'));
    assert.ok(htmlH1.includes('Something went wrong'));
  });

  it('ErrorBoundary getDerivedStateFromError and render behavior', () => {
    const state = ErrorBoundary.getDerivedStateFromError();
    assert.deepEqual(state, { hasError: true });

    let resetCalled = false;
    const boundary = new ErrorBoundary({
      children: null,
      onReset: () => {
        resetCalled = true;
      },
    });
    boundary.state = { hasError: true };
    (boundary as any).setState = function (s: any) {
      this.state = { ...this.state, ...s };
    };
    const fallbackNode = boundary.render();
    const fallbackHtml = renderToStaticMarkup(fallbackNode as React.ReactElement);
    assert.ok(fallbackHtml.includes('role="alert"'));

    boundary.handleRetry();
    assert.equal(boundary.state.hasError, false);
    assert.equal(resetCalled, true);
  });
});

// ---------------------------------------------------------------------------
// 3. RideabilityCard & Helpers Tests
// ---------------------------------------------------------------------------

describe('RideabilityCard & helper offline tests', () => {
  it('sanitizeImpactPct handles valid percentages, NaN, Infinity, and non-string inputs', () => {
    assert.equal(sanitizeImpactPct('+24%'), '+24%');
    assert.equal(sanitizeImpactPct('-5%'), '-5%');
    assert.equal(sanitizeImpactPct('NaN'), '—');
    assert.equal(sanitizeImpactPct('Infinity'), '—');
    assert.equal(sanitizeImpactPct(''), '—');
    assert.equal(sanitizeImpactPct(null), '—');
    assert.equal(sanitizeImpactPct(123), '—');
  });

  it('computeSparklineMetrics handles empty, single-point, and multi-point forecasts safely', () => {
    const emptyMetrics = computeSparklineMetrics([]);
    assert.deepEqual(emptyMetrics.points, []);
    assert.equal(emptyMetrics.hasLine, false);
    assert.equal(emptyMetrics.maxRainPct, 0);

    const singleMetrics = computeSparklineMetrics([
      makeHourly({ time: '2026-06-15T12:00', precipitationProbability: 40, windGusts: 25 }),
    ] as unknown as HourlyForecastPoint[]);
    assert.equal(singleMetrics.points.length, 1);
    assert.equal(singleMetrics.hasLine, false);
    assert.equal(singleMetrics.maxRainPct, 40);
    assert.equal(singleMetrics.maxGusts, 25);

    const multiMetrics = computeSparklineMetrics([
      makeHourly({ time: '2026-06-15T10:00', precipitationProbability: 10, windGusts: 15 }),
      makeHourly({ time: '2026-06-15T11:00', precipitationProbability: 80, windGusts: 45 }),
      makeHourly({ time: '2026-06-15T12:00', precipitationProbability: 30, windGusts: 20 }),
    ] as unknown as HourlyForecastPoint[]);
    assert.equal(multiMetrics.points.length, 3);
    assert.equal(multiMetrics.hasLine, true);
    assert.equal(multiMetrics.maxRainPct, 80);
    assert.equal(multiMetrics.maxGusts, 45);
    assert.ok(multiMetrics.windLinePoints.includes(','));
  });

  it('RideabilityCard renders normal weather report with SVG gauge, best window, sparkline, and gear tips', () => {
    const weather = makeWeather();

    const html = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather,
          isLoading: false,
          isDark: true,
          onRefresh: () => {},
        }),
      ),
    );

    assert.ok(html.includes('85'));
    assert.ok(html.includes('Brussels'));
    assert.ok(html.includes('19°C'));
    assert.ok(html.includes('14 km/h'));
    assert.ok(html.includes('60%'));
    assert.ok(html.includes('svg'));
  });

  it('RideabilityCard renders loading state and unavailable fallback when weather is null', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: null,
          isLoading: true,
          isDark: false,
          onRefresh: () => {},
        }),
      ),
    );
    assert.ok(loadingHtml.includes('animate-pulse') || loadingHtml.includes('aria-busy'));

    const unavailableHtml = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: null,
          isLoading: false,
          isDark: true,
          onRefresh: () => {},
        }),
      ),
    );
    assert.ok(unavailableHtml.length > 0);
  });

  it('RideabilityCard defends against non-finite metrics, corrupt forecasts, and missing bestRideWindow', () => {
    const corruptWeather: BrusselsWeatherReport = {
      city: 'Brussels',
      temperature: NaN,
      apparentTemperature: Infinity,
      humidity: -50,
      windSpeed: NaN,
      windGusts: -10,
      rain: NaN,
      precipitation: Infinity,
      cloudCover: NaN,
      weatherCode: NaN,
      isDay: true,
      condition: '',
      impactPct: 'NaN',
      rideabilityScore: NaN,
      rideabilityTier: 'Challenging',
      bestRideWindow: null,
      gearTips: ['', null as any, 'Valid gear tip with leading/trailing spaces   '],
      hourly: [
        { time: '', precipitationProbability: NaN, precipitation: NaN, windSpeed: NaN, windGusts: NaN, weatherCode: 0, isDay: true, temperature: NaN, rideabilityScore: NaN, rideabilityTier: 'Optimal' },
      ],
      updatedAt: 'invalid-date',
      source: 'fallback',
      stale: true,
    };

    assert.doesNotThrow(() => {
      renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            weather: corruptWeather,
            isLoading: false,
            isDark: false,
            onRefresh: () => {},
          }),
        ),
      );
    });
  });
});
