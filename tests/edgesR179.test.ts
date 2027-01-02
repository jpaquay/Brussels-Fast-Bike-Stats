import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER, isWithinBrusselsBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';

import { isQuotaError, pruneCacheDirIfNeeded } from '../src/services/historyStorage';
import { isRetryableStatus, isAbortError } from '../src/services/fetchWithRetry';
import { formatAxisTick, formatPercentAxisTick, niceAxisMax, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import { parseOpenMeteoResponse } from '../src/services/weatherEngine';

import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { CounterDetails } from '../src/components/CounterDetails';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { GracqChatDrawer } from '../src/components/GracqChatDrawer';
import { I18nProvider } from '../src/i18n/useI18n';

describe('[BFBS-HARDEN-R179] Offline tests: data, pages & services edge cases', () => {
  describe('1. Data Layer (src/data)', () => {
    it('STATIONS and CORRIDORS maintain strict invariants and geo bounds', () => {
      assert.ok(STATIONS.length >= 18);
      assert.ok(CORRIDORS.length >= 6);
      assert.ok(CORRIDOR_MAP['pentagon']);
      assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
      assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
    });

    it('counterPhotos provides valid photo mappings for all stations', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 1);
      const photoObj = COUNTER_PHOTOS['CB1101'];
      assert.ok(photoObj);
    });

    it('swaggerDocs exposes valid OpenAPI specification', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info.title.length > 0);
    });
  });

  describe('2. Services Layer (src/services)', () => {
    it('historyStorage quota detection and cache pruning helpers', () => {
      const quotaErr = new Error('ENOSPC disk full');
      (quotaErr as any).code = 'ENOSPC';
      assert.equal(isQuotaError(quotaErr), true);
      assert.equal(isQuotaError(new Error('normal error')), false);

      const removed = pruneCacheDirIfNeeded('/nonexistent-dir-r179', 10);
      assert.equal(removed, 0);
    });

    it('fetchWithRetry retryable status and abort error detection', () => {
      assert.equal(isRetryableStatus(500), true);
      assert.equal(isRetryableStatus(429), true);
      assert.equal(isRetryableStatus(200), false);
      assert.equal(isRetryableStatus(404), false);

      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      assert.equal(isAbortError(abortErr), true);
      assert.equal(isAbortError(new Error('other')), false);
    });

    it('chartAxis formatting and bound calculations', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(NaN), '0');

      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(150), '100%');

      assert.equal(niceAxisMax(45), 50);
      assert.ok(computeSafeAxisUpperBound([10, 20, 100]) >= 100);
    });

    it('weatherEngine parses responses or handles empty/invalid structures', () => {
      const res = parseOpenMeteoResponse(null);
      assert.equal(res.city, 'Brussels, Belgium');
      assert.equal(res.rideabilityScore, 100);
    });
  });

  describe('3. Pages & Components Layer (src/pages / src/components)', () => {
    it('ErrorBoundary renders fallback or children safely', () => {
      const fallbackHtml = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: 'System Error',
          description: 'An unexpected error occurred.',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          onRetry: () => {},
        }),
      );
      assert.ok(fallbackHtml.includes('role="alert"'));
      assert.ok(fallbackHtml.includes('System Error'));
    });

    it('EcoImpactTicker and RideabilityCard render correctly', () => {
      const report = {
        networkTotalCount: 50000,
        totalKmCycled: 12000,
        totalCo2AvoidedKg: 2100,
        totalCarCommutesAvoided: 600,
        activeCorridorsCount: 6,
        corridors: [],
        topMovers: [],
      };
      const tickerHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, { report: report as any, hasLiveData: true, isLoading: false, isDark: false }),
        ),
      );
      assert.ok(tickerHtml.length > 0);

      const weather = {
        city: 'Brussels',
        current: { temp: 18, condition: 'partly cloudy', windSpeed: 8, precipitation: 0, humidity: 60, uvIndex: 3, visibility: 10, code: 1 },
        rideabilityScore: 85,
        rideabilityVerdict: 'Good',
        bestRideWindow: { startTime: '09:00', endTime: '11:00', startLabel: '09:00', endLabel: '11:00', score: 90, tier: 'Good', avgTemperature: 18, maxPrecipitationProbability: 0, maxWindGusts: 10, summary: 'Good' },
        hourly: [],
        gearTips: ['Helmet'],
      };
      const cardHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, { weather: weather as any, isLoading: false, onRefresh: () => {}, isDark: true }),
        ),
      );
      assert.ok(cardHtml.length > 0);
    });

    it('HelpTab, DocsTab, and AnalyticsTab render valid markup', () => {
      const helpHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-slate-800' })));
      assert.ok(helpHtml.length > 50);

      const docsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' })));
      assert.ok(docsHtml.length > 50);

      const analyticsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(AnalyticsTab, { isDark: false, cardBgClass: 'bg-white' })));
      assert.ok(analyticsHtml.length > 50);
    });

    it('Modals, Drawers and Details components render conditionally or correctly', () => {
      const chatHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(GracqChatDrawer, { isOpen: false, onClose: () => {}, isDark: false })));
      assert.equal(chatHtml, '');

      const stationId = STATIONS[0]?.id ?? 'CB1101';
      const duelHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(StationDuelModal, { isOpen: false, onClose: () => {}, isDark: false, initialStationA: stationId })));
      assert.equal(duelHtml, '');

      const detailsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(CounterDetails, { counterId: stationId, onClose: () => {}, isDark: true })));
      assert.ok(detailsHtml.length > 0);
    });
  });
});
