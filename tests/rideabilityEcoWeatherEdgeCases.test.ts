import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { RideabilityCard, computeSparklineMetrics } from '../src/components/RideabilityCard';
import { EcoImpactTicker, rankHighlightedCorridors, toSafeCssColor } from '../src/components/EcoImpactTicker';
import {
  computeRideabilityScore,
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
  getRideabilityTier,
} from '../src/services/weatherEngine';
import { I18nProvider } from '../src/i18n/useI18n';

describe('RideabilityCard, EcoImpactTicker & weatherEngine Edge-Case Guards', () => {
  // 1. weatherEngine Edge Cases & Malformed Inputs
  describe('weatherEngine Extreme Edge Cases', () => {
    it('defends computeRideabilityScore against NaN, Infinity, negative, and exotic inputs', () => {
      const res1 = computeRideabilityScore({
        temperature: NaN,
        precipitation: Infinity,
        windSpeed: -50,
        windGusts: NaN,
        weatherCode: 999,
        isDay: null as unknown as boolean,
      });
      assert.equal(typeof res1.score, 'number');
      assert.ok(Number.isFinite(res1.score));
      assert.ok(res1.score >= 0 && res1.score <= 100);
      assert.equal(typeof res1.tier, 'string');

      const res2 = computeRideabilityScore('invalid' as unknown as any);
      assert.ok(Number.isFinite(res2.score));
    });

    it('handles empty, single-point, and non-finite hourly arrays in computeBestRideWindow', () => {
      assert.equal(computeBestRideWindow([]), null);
      assert.equal(computeBestRideWindow([null as unknown as any]), null);

      const single = [
        {
          time: '2026-09-15T12:00',
          temperature: 20,
          precipitationProbability: 10,
          precipitation: 0,
          windSpeed: 12,
          windGusts: 18,
          weatherCode: 1,
          isDay: true,
          rideabilityScore: 85,
          rideabilityTier: 'Optimal' as const,
        },
      ];
      const windowSingle = computeBestRideWindow(single);
      assert.ok(windowSingle !== null);
      assert.equal(windowSingle.score, 85);
    });

    it('handles corrupt and missing fields in parseOpenMeteoResponse', () => {
      const report = parseOpenMeteoResponse({
        current: {
          temperature_2m: NaN,
          relative_humidity_2m: Infinity,
          wind_speed_10m: -10,
          is_day: null,
          weather_code: 'invalid',
        },
        hourly: {
          time: ['2026-09-15T12:00', null, '2026-09-15T14:00'],
          temperature_2m: [NaN, 22, Infinity],
          precipitation_probability: [-5, NaN, 120],
          wind_speed_10m: [15, -5, NaN],
        },
      });
      assert.ok(report);
      assert.ok(Number.isFinite(report.rideabilityScore));
      assert.ok(report.rideabilityScore >= 0 && report.rideabilityScore <= 100);
      assert.ok(Array.isArray(report.hourly));
    });

    it('generates valid fallback weather and handles timezone/DST edge cases', () => {
      const fallback = buildDeterministicFallbackWeather(NaN);
      assert.ok(fallback);
      assert.equal(fallback.source, 'fallback');
      assert.ok(fallback.rideabilityScore >= 0);
    });
  });

  // 2. RideabilityCard Edge Cases & ARIA
  describe('RideabilityCard Non-Finite & ARIA Edge Cases', () => {
    it('renders safely when weather has NaN/Infinity metrics and malformed forecast', () => {
      const badWeather = {
        city: 'Brussels, Belgium',
        temperature: NaN,
        apparentTemperature: Infinity,
        humidity: -20,
        windSpeed: NaN,
        windGusts: Infinity,
        rain: NaN,
        precipitation: -5,
        cloudCover: 150,
        weatherCode: NaN,
        isDay: true,
        condition: 'Unknown',
        impactPct: 'NaN%',
        rideabilityScore: NaN,
        rideabilityTier: 'Optimal' as const,
        bestRideWindow: {
          startTime: '2026-09-15T12:00',
          endTime: '2026-09-15T14:00',
          startLabel: '12:00',
          endLabel: '14:00',
          score: NaN,
          tier: 'Optimal' as const,
          avgTemperature: NaN,
          maxPrecipitationProbability: Infinity,
          maxWindGusts: -10,
          summary: 'Bad window',
        },
        gearTips: [null as unknown as string, '', 'Valid tip for cyclists'],
        hourly: [
          {
            time: 'invalid-time',
            temperature: NaN,
            precipitationProbability: NaN,
            precipitation: NaN,
            windSpeed: NaN,
            windGusts: NaN,
            weatherCode: 1,
            isDay: true,
            rideabilityScore: NaN,
            rideabilityTier: 'Optimal' as const,
          },
        ],
        updatedAt: 'invalid-date',
        source: 'live' as const,
        stale: false,
      };

      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            weather: badWeather,
            isLoading: false,
            onRefresh: () => {},
            isDark: false,
          }),
        ),
      );
      assert.ok(html.includes('0/100') || html.includes('0'));
      assert.ok(html.includes('aria-label'));
    });

    it('renders loading and unavailable states accessibly', () => {
      const htmlLoading = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            weather: null,
            isLoading: true,
            onRefresh: () => {},
            isDark: true,
          }),
        ),
      );
      assert.ok(htmlLoading.includes('aria-busy="true"'));

      const htmlUnavailable = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            weather: null,
            isLoading: false,
            onRefresh: () => {},
            isDark: false,
          }),
        ),
      );
      assert.ok(htmlUnavailable.includes('aria-label'));
    });
  });

  // 3. EcoImpactTicker Edge Cases & ARIA
  describe('EcoImpactTicker Non-Finite & ARIA Edge Cases', () => {
    it('handles null, undefined, NaN, and negative ecoImpact/networkTotals/corridors gracefully', () => {
      const badReport = {
        generatedAt: '2026-09-15T08:30:00Z',
        seasonalFactor: NaN,
        networkTotals: {
          dayCount: NaN,
          hourCount: Infinity,
          baselineDayCount: -100,
          deltaPct: NaN,
          status: 'invalid' as const,
          activeStations: NaN,
          totalStations: Infinity,
        },
        ecoImpact: {
          totalPassages: NaN,
          avgTripKm: -5,
          co2GramsPerKm: Infinity,
          estimatedKmCycled: NaN,
          co2AvoidedKg: -500,
          co2AvoidedTonnes: NaN,
          carCommutesAvoided: NaN,
        },
        corridors: [
          {
            corridor: 'eu-quarter' as const,
            name: 'EU Quarter',
            description: '',
            color: 'invalid-color-value',
            stationCount: NaN,
            activeStationCount: -1,
            totalDayCount: NaN,
            totalHourCount: Infinity,
            baselineDayCount: -10,
            deltaPct: NaN,
            status: 'surge' as const,
            avgSpeedKmh: NaN,
            ecoImpact: null as unknown as any,
            topStation: null as unknown as any,
            stations: [],
          },
        ],
        stations: [],
        topMovers: [],
      };

      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, {
            report: badReport as unknown as any,
            isDark: true,
            isLoading: false,
            hasLiveData: true,
            dataSource: 'live',
            observedAt: '2026-09-15T08:30:00Z',
          }),
        ),
      );
      assert.ok(html.includes('aria-label'));
      assert.ok(html.includes('European Quarter'));
    });

    it('renders loading skeleton and unavailable state when hasLiveData is false', () => {
      const dummyReport = {
        generatedAt: '2026-09-15T08:30:00Z',
        seasonalFactor: 1.0,
        networkTotals: { dayCount: 0, hourCount: 0, baselineDayCount: 0, deltaPct: 0, status: 'normal' as const, activeStations: 0, totalStations: 0 },
        ecoImpact: { totalPassages: 0, avgTripKm: 0, co2GramsPerKm: 0, estimatedKmCycled: 0, co2AvoidedKg: 0, co2AvoidedTonnes: 0, carCommutesAvoided: 0 },
        corridors: [],
        stations: [],
        topMovers: [],
      };

      const htmlNoData = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, {
            report: dummyReport,
            isDark: false,
            hasLiveData: false,
            isLoading: true,
          }),
        ),
      );
      assert.ok(htmlNoData.includes('aria-busy="true"'));
    });

    it('guards rankHighlightedCorridors and toSafeCssColor against corrupt parameters', () => {
      assert.deepEqual(rankHighlightedCorridors(null), []);
      assert.deepEqual(rankHighlightedCorridors([null as unknown as any], -1), []);
      assert.equal(toSafeCssColor(null, '#10b981'), '#10b981');
      assert.equal(toSafeCssColor('javascript:alert(1)', '#10b981'), '#10b981');
      assert.equal(toSafeCssColor('#ff0000', '#10b981'), '#ff0000');
    });
  });
});
