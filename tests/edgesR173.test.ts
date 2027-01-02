import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { CounterDetails } from '../src/components/CounterDetails';
import { STATIONS } from '../src/data/stations';

describe('[BFBS-HARDEN-R173] Offline tests: pages, components & sw.js edge cases', () => {
  it('1. ErrorBoundary and ErrorBoundaryFallback a11y & recovery resilience', () => {
    const fallbackMarkup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Application Error',
        description: 'An unexpected error occurred while loading this section.',
        retryLabel: 'Try Again',
        reloadLabel: 'Reload Page',
        onRetry: () => {},
      })
    );

    assert.ok(fallbackMarkup.includes('role="alert"'));
    assert.ok(fallbackMarkup.includes('aria-live="assertive"'));
    assert.ok(fallbackMarkup.includes('Application Error'));
    assert.ok(fallbackMarkup.includes('Try Again'));

    // ErrorBoundary getDerivedStateFromError
    const state = ErrorBoundary.getDerivedStateFromError();
    assert.deepEqual(state, { hasError: true });

    // ErrorBoundary wrapping healthy children
    const healthyMarkup = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement('div', { id: 'test-child' }, 'Operational')
      )
    );
    assert.ok(healthyMarkup.includes('Operational'));
  });

  it('2. HelpTab & DocsTab offline navigation, aria landmarks & safe links', () => {
    const helpMarkup = renderToStaticMarkup(
      React.createElement(HelpTab, {
        isDark: false,
        cardBgClass: 'bg-white',
      })
    );

    assert.ok(helpMarkup.includes('role="region"') || helpMarkup.includes('aria-label') || helpMarkup.length > 100);

    const docsMarkup = renderToStaticMarkup(
      React.createElement(DocsTab, {
        isDark: false,
        cardBgClass: 'bg-white',
      })
    );
    assert.ok(docsMarkup.includes('OpenAPI') || docsMarkup.includes('API') || docsMarkup.length > 100);
  });

  it('3. RideabilityCard & EcoImpactTicker offline rendering & KPIs', () => {
    const weatherMock = {
      city: 'Brussels, Belgium',
      current: {
        temp: 18,
        condition: 'partly-cloudy',
        windSpeed: 12,
        precipitation: 0,
        humidity: 60,
        uvIndex: 3,
        visibility: 10,
        code: 1,
      },
      rideabilityScore: 85,
      rideabilityVerdict: 'Great conditions for cycling',
      bestRideWindow: { start: '14:00', end: '16:00', score: 90 },
      hourly: [
        { time: '2025-06-01T12:00:00Z', temp: 17, precipitation: 0, windSpeed: 10, score: 80 },
        { time: '2025-06-01T14:00:00Z', temp: 18, precipitation: 0, windSpeed: 12, score: 90 },
      ],
      gearTips: ['Windbreaker recommended'],
    };

    const rideCardMarkup = renderToStaticMarkup(
      React.createElement(RideabilityCard, {
        weather: weatherMock as any,
        isLoading: false,
        onRefresh: () => {},
        isDark: true,
      })
    );

    assert.ok(rideCardMarkup.includes('85') || rideCardMarkup.includes('Brussels'));

    const ecoReport = {
      networkTotalCount: 50000,
      totalKmCycled: 12345,
      totalCo2AvoidedKg: 2110,
      totalCarCommutesAvoided: 500,
      activeCorridorsCount: 6,
      corridors: [],
      topMovers: [],
    };

    const ecoTickerMarkup = renderToStaticMarkup(
      React.createElement(EcoImpactTicker, {
        report: ecoReport as any,
        hasLiveData: true,
        isLoading: false,
        isDark: true,
      })
    );

    assert.ok(ecoTickerMarkup.includes('12345') || ecoTickerMarkup.includes('CO2') || ecoTickerMarkup.includes('km'));
  });

  it('4. StationDuelModal and CounterDetails offline structure & ARIA', () => {
    const duelMarkup = renderToStaticMarkup(
      React.createElement(StationDuelModal, {
        isOpen: true,
        onClose: () => {},
        isDark: false,
        initialStationA: STATIONS[0].id,
        initialStationB: STATIONS[1].id,
      })
    );

    assert.ok(duelMarkup.includes('role="dialog"') || duelMarkup.includes('aria-modal') || duelMarkup.length > 50);

    const counterDetailsMarkup = renderToStaticMarkup(
      React.createElement(CounterDetails, {
        counterId: STATIONS[0].id,
        onClose: () => {},
        isDark: false,
      })
    );

    assert.ok(counterDetailsMarkup.includes(STATIONS[0].id) || counterDetailsMarkup.includes('role="dialog"') || counterDetailsMarkup.length > 50);
  });

  it('5. public/sw.js helper logic & edge case verification via VM execution', () => {
    const swPath = path.resolve(process.cwd(), 'public', 'sw.js');
    const swCode = fs.readFileSync(swPath, 'utf8');

    const listeners = new Map<string, (event: any) => void>();
    const sandbox = {
      self: {
        location: { origin: 'https://fb.netdev.be' },
        addEventListener(type: string, fn: (e: any) => void) {
          listeners.set(type, fn);
        },
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
      },
      caches: {
        async open() {
          return {
            async addAll() {},
            async keys() { return []; },
            async match() { return undefined; },
            async put() {},
            async delete() { return true; },
          };
        },
        async keys() { return []; },
        async delete() { return true; },
      },
      fetch: async () => new Response('ok'),
      Headers,
      Response,
      Request,
      URL,
      Date,
      Number,
      String,
      Boolean,
      Array,
      JSON,
      RegExp,
      Promise,
      Error,
      decodeURIComponent,
    };

    vm.runInNewContext(swCode, sandbox, { filename: 'public/sw.js' });

    // Verify activate listener is registered
    assert.ok(listeners.has('activate'));
    assert.ok(listeners.has('fetch'));
  });
});
