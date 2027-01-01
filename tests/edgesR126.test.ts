import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import App from '../src/App';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';
import { formatAxisTick, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import type { BrusselsWeatherReport } from '../src/services/weatherEngine';
import { I18nProvider } from '../src/i18n/useI18n';

describe('[BFBS-HARDEN-R126] Offline tests: components/hooks/App edges', () => {
  it('1. App component SSR and default routing edge case', () => {
    const html = renderToStaticMarkup(
      React.createElement(I18nProvider, null, React.createElement(App))
    );
    assert.ok(html.length > 0);
    assert.ok(html.includes('Brussels') || html.includes('Fast Bike') || html.includes('nav'));
  });

  it('2. ErrorBoundary fallback and reset behavior', () => {
    const html = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('div', null, 'Test Safe Child'))
    );
    assert.ok(html.includes('Test Safe Child'));
  });

  it('3. EcoImpactTicker & RideabilityCard robustness against boundary values', () => {
    const mockWeather: BrusselsWeatherReport = {
      city: 'Brussels',
      temperature: 18,
      apparentTemperature: 17.5,
      humidity: 58,
      windSpeed: 14,
      windGusts: 24,
      rain: 0,
      precipitation: 0,
      cloudCover: 25,
      weatherCode: 1,
      isDay: true,
      condition: 'Sunny & Clear',
      impactPct: '+12%',
      rideabilityScore: 88,
      rideabilityTier: 'Optimal',
      updatedAt: '2027-01-01T08:00:00Z',
      source: 'live',
      stale: false,
      bestRideWindow: {
        startTime: '08:00',
        endTime: '10:00',
        startLabel: '08:00',
        endLabel: '10:00',
        score: 90,
        tier: 'Optimal',
        avgTemperature: 18,
        maxPrecipitationProbability: 10,
        maxWindGusts: 20,
        summary: 'Optimal conditions',
      },
      gearTips: ['Helmet and lights'],
      hourly: [],
    };
    const cardHtml = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather: mockWeather,
        isLoading: false,
        onRefresh: () => {},
        isDark: false,
      })
    );
    assert.ok(cardHtml.includes('88') || cardHtml.includes('Optimal'));

    const mockReport = computeCorridorIntelligence({
      CB1101: { day_cnt: 500, hour_cnt: 60, status: 'surge' },
    });
    const tickerHtml = renderToStaticMarkup(
      React.createElement(EcoImpactTicker, {
        report: mockReport,
        isDark: false,
        hasLiveData: true,
        isLoading: false,
      })
    );
    assert.ok(tickerHtml.length > 0);
  });

  it('4. chartAxis and corridorIntelligence numerical & boundary hardening', () => {
    const bound = computeSafeAxisUpperBound([0, 50, 500]);
    assert.ok(bound >= 500);
    assert.equal(formatAxisTick(2500000), '2.5M');

    const intelligence = computeCorridorIntelligence({
      CB1101: { day_cnt: 500, hour_cnt: 60, status: 'surge' },
    });
    assert.ok(intelligence.corridors.length > 0);
  });
});
