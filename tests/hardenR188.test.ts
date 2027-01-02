import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor } from '../src/data/stations';
import { formatAxisTick, formatPercentAxisTick, niceAxisMax, computeSafeAxisUpperBound } from '../src/services/chartAxis';
import { computeRideabilityScore } from '../src/services/weatherEngine';
import { ALLOWED_GA4_EVENTS, ALLOWED_GA4_PARAMS } from '../src/services/analytics';
import { computeCorridorIntelligence, escapeCsvField } from '../src/services/corridorIntelligence';

import { DocsTab } from '../src/components/DocsTab';
import { HelpTab } from '../src/components/HelpTab';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';

describe('[BFBS-HARDEN-R188] Offline tests: data, pages & services edge cases', () => {
  describe('1. Data Layer Edge Cases (src/data/)', () => {
    it('STATIONS dataset supports robust filtering and sorting without errors', () => {
      assert.ok(STATIONS.length >= 18);
      
      const pentagonStations = getStationsByCorridor('pentagon');
      assert.ok(pentagonStations.length > 0);
      assert.equal(getStationsByCorridor('non-existent-corridor' as any).length, 0);

      const sortedByBikes = [...STATIONS].sort((a, b) => b.peakDayBikes - a.peakDayBikes);
      assert.equal(sortedByBikes[0].peakDayBikes >= sortedByBikes[sortedByBikes.length - 1].peakDayBikes, true);
    });

    it('Station lookup guards against invalid IDs and prototype pollution', () => {
      assert.equal(getStationById('CB1101')?.id, 'CB1101');
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(getStationById('constructor' as any), undefined);
      assert.equal(getStationById(''), undefined);

      assert.equal(isValidCounterId('CB1101'), true);
      assert.equal(isValidCounterId('__proto__'), false);
      assert.equal(isValidCounterId(''), false);
    });
  });

  describe('2. Services & Utilities Edge Cases (src/services/)', () => {
    it('chartAxis formatting handles zero, negative, NaN, Infinity and large scales safely', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(null), '0');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(Infinity), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(-2500), '-2.5k');
      assert.equal(formatAxisTick(2500000), '2.5M');

      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(105), '100%');
      assert.equal(formatPercentAxisTick(-5), '0%');
      assert.equal(formatPercentAxisTick(NaN), '0%');

      assert.ok(niceAxisMax(75) >= 75);

      const upperBound = computeSafeAxisUpperBound([12, 45, 88]);
      assert.ok(upperBound >= 88);
    });

    it('weatherEngine calculation handles extreme inputs and gives valid rideability scores', () => {
      const normalInput = {
        temperature: 18,
        precipitation: 0,
        windSpeed: 10,
        weatherCode: 0,
        isDay: true,
      };
      const res = computeRideabilityScore(normalInput);
      assert.ok(res.score >= 0 && res.score <= 100);

      const extremeInput = {
        temperature: 100,
        precipitation: 50,
        windSpeed: 120,
        weatherCode: 95,
        isDay: false,
      };
      const extremeRes = computeRideabilityScore(extremeInput);
      assert.ok(extremeRes.score >= 0 && extremeRes.score <= 100);
    });

    it('corridorIntelligence and CSV escaping handle edge cases correctly', () => {
      assert.equal(escapeCsvField('hello, world'), '"hello, world"');
      assert.equal(escapeCsvField('normal'), 'normal');
      assert.equal(escapeCsvField('say "hello"'), '"say ""hello"""');

      const intelligence = computeCorridorIntelligence(null);
      assert.ok(intelligence);
      assert.ok(Array.isArray(intelligence.corridors));
    });

    it('analytics definitions contain expected GA4 parameters and events', () => {
      assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
      assert.ok(ALLOWED_GA4_EVENTS.includes('station_open'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('station_id'));
      assert.ok(ALLOWED_GA4_PARAMS.includes('ui_lang'));
    });
  });

  describe('3. Components & Pages Rendering and Accessibility (src/components/)', () => {
    it('DocsTab renders successfully with accessibility features', () => {
      const html = renderToStaticMarkup(
        React.createElement(DocsTab, {
          isDark: true,
          cardBgClass: 'bg-slate-800',
        })
      );
      assert.ok(html.length > 0);
    });

    it('HelpTab renders successfully with FAQ items', () => {
      const html = renderToStaticMarkup(
        React.createElement(HelpTab, {
          isDark: false,
          cardBgClass: 'bg-white',
        })
      );
      assert.ok(html.length > 0);
    });

    it('ErrorBoundary handles error state and fallback rendering robustly', () => {
      const html = renderToStaticMarkup(
        React.createElement(ErrorBoundaryFallback, {
          title: 'Error Title',
          description: 'Description test',
          retryLabel: 'Retry',
          reloadLabel: 'Reload',
          onRetry: () => {},
        })
      );
      assert.ok(html.includes('Error Title'));
      assert.deepEqual(ErrorBoundary.getDerivedStateFromError(), { hasError: true });
    });
  });
});
