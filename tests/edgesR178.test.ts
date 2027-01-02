import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { GracqChatDrawer } from '../src/components/GracqChatDrawer';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { CounterDetails } from '../src/components/CounterDetails';
import { isRetryableStatus, isAbortError } from '../src/services/fetchWithRetry';
import { isQuotaError, pruneCacheDirIfNeeded } from '../src/services/historyStorage';
import { formatAxisTick, formatPercentAxisTick, niceAxisMax, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import { I18nProvider } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';

describe('[BFBS-HARDEN-R178] Offline tests: utils, components & services edge cases', () => {
  describe('1. Utils (dataSanitizer, geoUtils, stringUtils)', () => {
    it('sanitizeNumber handles numbers, numeric strings, and fallbacks', () => {
      assert.equal(sanitizeNumber(42, 10), 42);
      assert.equal(sanitizeNumber('1,234.56', 0), 1234.56);
      assert.equal(sanitizeNumber(NaN, 99), 99);
      assert.equal(sanitizeNumber('invalid', 5), 5);
      assert.equal(sanitizeNumber(null, 7), 7);
    });

    it('sanitizeString handles strings, numbers, and fallbacks', () => {
      assert.equal(sanitizeString('  hello  ', 'fallback'), 'hello');
      assert.equal(sanitizeString(123, 'fallback'), '123');
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
    });

    it('sanitizeArray filters with validator', () => {
      const arr = [1, 'two', 3, null, 5];
      const numbers = sanitizeArray(arr, (x): x is number => typeof x === 'number');
      assert.deepEqual(numbers, [1, 3, 5]);
      assert.deepEqual(sanitizeArray('not-array'), []);
    });

    it('geoUtils handles bounds, radians, and distance calculations', () => {
      assert.equal(toRadians(180), Math.PI);
      assert.equal(toRadians(NaN), 0);

      const brusselsCoord = { lat: 50.8503, lng: 4.3517 };
      assert.equal(isWithinBrusselsBounds(brusselsCoord), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds(null as any), false);

      const dist = calculateDistanceKm(brusselsCoord, { lat: 50.86, lng: 4.36 });
      assert.ok(dist > 0 && dist < 10);
      assert.equal(calculateDistanceKm(null as any, brusselsCoord), 0);
      assert.ok(distanceFromBrusselsCenterKm(brusselsCoord) >= 0);
    });

    it('stringUtils handles truncation, slugification, and capitalization', () => {
      assert.equal(truncateString('hello world', 8), 'hello...');
      assert.equal(truncateString('short', 10), 'short');
      assert.equal(truncateString(null, 5), '');

      assert.equal(slugify('Brussels Vélo & Mobilité!'), 'brussels-velo-mobilite');
      assert.equal(slugify(123), '');

      assert.equal(capitalizeFirst('brussels'), 'Brussels');
      assert.equal(capitalizeFirst(''), '');
      assert.equal(capitalizeFirst(null), '');
    });
  });

  describe('2. Services (fetchWithRetry, historyStorage, chartAxis)', () => {
    it('fetchWithRetry helpers identify retryable status and abort errors', () => {
      assert.equal(isRetryableStatus(500), true);
      assert.equal(isRetryableStatus(429), true);
      assert.equal(isRetryableStatus(408), true);
      assert.equal(isRetryableStatus(200), false);
      assert.equal(isRetryableStatus(404), false);
      assert.equal(isRetryableStatus(NaN), false);

      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      assert.equal(isAbortError(abortErr), true);
      assert.equal(isAbortError(new Error('other')), false);
      assert.equal(isAbortError(null), false);
    });

    it('historyStorage quota error detection and pruning', () => {
      const quotaErr = new Error('disk full');
      (quotaErr as any).code = 'ENOSPC';
      assert.equal(isQuotaError(quotaErr), true);

      const nestedErr = { cause: { code: 'EDQUOT' } };
      assert.equal(isQuotaError(nestedErr), true);
      assert.equal(isQuotaError(new Error('random')), false);

      const removed = pruneCacheDirIfNeeded('/nonexistent-dir-r178', 10);
      assert.equal(removed, 0);
    });

    it('chartAxis formatting and bound calculations', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(2500000), '2.5M');
      assert.equal(formatAxisTick(NaN), '0');

      assert.equal(formatPercentAxisTick(75.5), '75.5%');
      assert.equal(formatPercentAxisTick(120), '100%');

      assert.equal(niceAxisMax(42), 50);
      assert.equal(niceAxisMax(0), 10);

      const upperBound = computeSafeAxisUpperBound([10, 20, 85]);
      assert.ok(upperBound >= 85);
      assert.equal(computeSafeAxisUpperBound([]), 10);
    });
  });

  describe('3. Components (ErrorBoundary, Tickers, Cards, Modals, Tabs - a11y & edge cases)', () => {
    it('ErrorBoundary and ErrorBoundaryFallback render successfully', () => {
      const fallbackHtml = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: 'Error Title',
          description: 'Error Description',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          onRetry: () => {},
        }),
      );
      assert.ok(fallbackHtml.includes('role="alert"'));
      assert.ok(fallbackHtml.includes('Error Title'));

      const healthyHtml = renderToStaticMarkup(
        React.createElement(
          ErrorBoundary,
          null,
          React.createElement('div', null, 'Healthy Child'),
        ),
      );
      assert.ok(healthyHtml.includes('Healthy Child'));
    });

    it('EcoImpactTicker and RideabilityCard render correctly with various props', () => {
      const report = {
        networkTotalCount: 100000,
        totalKmCycled: 25000,
        totalCo2AvoidedKg: 4200,
        totalCarCommutesAvoided: 1200,
        activeCorridorsCount: 8,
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
        current: { temp: 20, condition: 'sunny', windSpeed: 10, precipitation: 0, humidity: 50, uvIndex: 4, visibility: 12, code: 0 },
        rideabilityScore: 90,
        rideabilityVerdict: 'Excellent',
        bestRideWindow: { start: '10:00', end: '12:00', score: 95 },
        hourly: [],
        gearTips: ['Sunglasses'],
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

    it('HelpTab, DocsTab, and AnalyticsTab render accessibility attributes and content', () => {
      const helpHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-slate-800' })));
      assert.ok(helpHtml.length > 100);

      const docsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' })));
      assert.ok(docsHtml.length > 100);

      const analyticsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(AnalyticsTab, { isDark: false, cardBgClass: 'bg-white' })));
      assert.ok(analyticsHtml.length > 100);
    });

    it('Modals, Drawers and Details components render conditionally', () => {
      const chatHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(GracqChatDrawer, { isOpen: false, onClose: () => {}, isDark: false })));
      assert.equal(chatHtml, '');

      const stationId = STATIONS[0]?.id ?? 'CAT17';
      const duelHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(StationDuelModal, { isOpen: false, onClose: () => {}, isDark: false, initialStationA: stationId })));
      assert.equal(duelHtml, '');

      const detailsHtml = renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(CounterDetails, { counterId: stationId, onClose: () => {}, isDark: true })));
      assert.ok(detailsHtml.length > 0);
    });
  });
});
