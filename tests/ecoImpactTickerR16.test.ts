import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EcoImpactTicker,
  toSafeCssColor,
  rankHighlightedCorridors,
} from '../src/components/EcoImpactTicker';
import { I18nProvider } from '../src/i18n/useI18n';
import type { CorridorIntelligenceReport, CorridorRollup, StationMomentum } from '../src/types';

describe('EcoImpactTicker R16 helper & component hardening', () => {
  it('toSafeCssColor validates CSS colors strictly and rejects injection/malformed values', () => {
    assert.equal(toSafeCssColor('#10b981'), '#10b981');
    assert.equal(toSafeCssColor('#ABCDEF88'), '#ABCDEF88');
    assert.equal(toSafeCssColor('rgb(16, 185, 129)'), 'rgb(16, 185, 129)');
    assert.equal(toSafeCssColor('hsl(150, 50%, 40%)'), 'hsl(150, 50%, 40%)');
    assert.equal(toSafeCssColor('emerald'), 'emerald');
    assert.equal(toSafeCssColor('   #3b82f6   '), '#3b82f6');

    // Invalid / injection inputs falling back
    assert.equal(toSafeCssColor('url(http://evil)'), '#10b981');
    assert.equal(toSafeCssColor('expression(alert(1))'), '#10b981');
    assert.equal(toSafeCssColor(''), '#10b981');
    assert.equal(toSafeCssColor(null), '#10b981');
    assert.equal(toSafeCssColor(undefined), '#10b981');
    assert.equal(toSafeCssColor(123), '#10b981');
  });

  it('rankHighlightedCorridors sorts by surge rank, daily volume, and alphabetical ID without mutating input', () => {
    const mockStation: StationMomentum = {
      stationId: 'CB1142',
      shortLabel: 'Loi',
      corridor: 'pentagon',
      district: 'Brussels',
      liveDayCount: 500,
      liveHourCount: 50,
      baselineDayCount: 400,
      baselineHourCount: 40,
      dayDeltaPct: 25,
      hourDeltaPct: 25,
      compositeDeltaPct: 25,
      status: 'normal',
      observedAt: '2026-07-28T16:00:00Z',
    };

    const corridors: CorridorRollup[] = [
      {
        corridor: 'pentagon',
        name: 'Pentagon',
        description: 'Inner ring',
        color: '#3b82f6',
        stationCount: 5,
        activeStationCount: 5,
        totalDayCount: 1000,
        totalHourCount: 100,
        baselineDayCount: 900,
        deltaPct: 5,
        status: 'normal',
        avgSpeedKmh: 18,
        ecoImpact: { totalPassages: 1000, avgTripKm: 4, co2GramsPerKm: 140, estimatedKmCycled: 4000, co2AvoidedKg: 500, co2AvoidedTonnes: 0.5, carCommutesAvoided: 100 },
        topStation: mockStation,
        stations: [],
      },
      {
        corridor: 'eu-quarter',
        name: 'EU Quarter',
        description: 'European district',
        color: '#10b981',
        stationCount: 4,
        activeStationCount: 4,
        totalDayCount: 2000,
        totalHourCount: 200,
        baselineDayCount: 1600,
        deltaPct: 25,
        status: 'surge',
        avgSpeedKmh: 18,
        ecoImpact: { totalPassages: 2000, avgTripKm: 4, co2GramsPerKm: 140, estimatedKmCycled: 8000, co2AvoidedKg: 1000, co2AvoidedTonnes: 1.0, carCommutesAvoided: 200 },
        topStation: { ...mockStation, stationId: 'CB1101', shortLabel: 'Schuman', corridor: 'eu-quarter' },
        stations: [],
      },
      {
        corridor: 'canal-axis',
        name: 'Canal Axis',
        description: 'Canal route',
        color: '#f59e0b',
        stationCount: 3,
        activeStationCount: 3,
        totalDayCount: 3000,
        totalHourCount: 300,
        baselineDayCount: 2600,
        deltaPct: 15,
        status: 'elevated',
        avgSpeedKmh: 18,
        ecoImpact: { totalPassages: 3000, avgTripKm: 4, co2GramsPerKm: 140, estimatedKmCycled: 12000, co2AvoidedKg: 1500, co2AvoidedTonnes: 1.5, carCommutesAvoided: 300 },
        topStation: { ...mockStation, stationId: 'CJM90', shortLabel: 'Molenbeek', corridor: 'canal-axis' },
        stations: [],
      },
      {
        corridor: 'sonian-forest',
        name: 'Sonian Forest',
        description: 'Forest route',
        color: '#8b5cf6',
        stationCount: 2,
        activeStationCount: 2,
        totalDayCount: 4000,
        totalHourCount: 400,
        baselineDayCount: 4000,
        deltaPct: 0,
        status: 'quiet',
        avgSpeedKmh: 18,
        ecoImpact: { totalPassages: 4000, avgTripKm: 4, co2GramsPerKm: 140, estimatedKmCycled: 16000, co2AvoidedKg: 2000, co2AvoidedTonnes: 2.0, carCommutesAvoided: 400 },
        topStation: { ...mockStation, stationId: 'CB1599', shortLabel: 'Auderghem', corridor: 'sonian-forest' },
        stations: [],
      },
    ];

    const copy = JSON.parse(JSON.stringify(corridors));
    const ranked = rankHighlightedCorridors(corridors, 3);

    // Verify immutability
    assert.deepEqual(corridors, copy);

    // Sorted order: surge ('eu-quarter') > elevated ('canal-axis') > normal ('pentagon') [quiet excluded by limit=3]
    assert.equal(ranked.length, 3);
    assert.equal(ranked[0].corridor, 'eu-quarter');
    assert.equal(ranked[1].corridor, 'canal-axis');
    assert.equal(ranked[2].corridor, 'pentagon');
  });

  it('rankHighlightedCorridors handles null, non-array, and malformed inputs safely', () => {
    assert.deepEqual(rankHighlightedCorridors(null), []);
    assert.deepEqual(rankHighlightedCorridors(undefined), []);
    assert.deepEqual(rankHighlightedCorridors([] as any), []);
    assert.deepEqual(rankHighlightedCorridors([null, undefined, { corridor: 'valid' }] as any).length, 1);
  });

  it('EcoImpactTicker SSR renders cleanly with zero non-finite values', () => {
    const report: CorridorIntelligenceReport = {
      generatedAt: '2026-07-28T16:15:00Z',
      seasonalFactor: 1.0,
      ecoImpact: {
        totalPassages: 12450,
        avgTripKm: 4.2,
        co2GramsPerKm: 143,
        estimatedKmCycled: 52290,
        co2AvoidedKg: 7477.47,
        co2AvoidedTonnes: 7.48,
        carCommutesAvoided: 3200,
      },
      networkTotals: {
        dayCount: 12450,
        hourCount: 1200,
        baselineDayCount: 11000,
        deltaPct: 13,
        status: 'elevated',
        activeStations: 18,
        totalStations: 18,
      },
      corridors: [
        {
          corridor: 'eu-quarter',
          name: 'EU Quarter',
          description: 'European district',
          color: '#10b981',
          stationCount: 4,
          activeStationCount: 4,
          totalDayCount: 2000,
          totalHourCount: 200,
          baselineDayCount: 1600,
          deltaPct: 25,
          status: 'surge',
          avgSpeedKmh: 18,
          ecoImpact: { totalPassages: 2000, avgTripKm: 4, co2GramsPerKm: 140, estimatedKmCycled: 8000, co2AvoidedKg: 1000, co2AvoidedTonnes: 1.0, carCommutesAvoided: 200 },
          topStation: {
            stationId: 'CB1101',
            shortLabel: 'Schuman',
            corridor: 'eu-quarter',
            district: 'Brussels',
            liveDayCount: 800,
            liveHourCount: 80,
            baselineDayCount: 640,
            baselineHourCount: 64,
            dayDeltaPct: 25,
            hourDeltaPct: 25,
            compositeDeltaPct: 25,
            status: 'surge',
            observedAt: '2026-07-28T16:00:00Z',
          },
          stations: [],
        },
      ],
      stations: [],
      topMovers: [],
    };

    const element = React.createElement(
      I18nProvider,
      null,
      React.createElement(EcoImpactTicker, {
        report,
        isDark: false,
        isLoading: false,
        hasLiveData: true,
        dataSource: 'live',
        observedAt: '2026-07-28T16:00:00Z',
      })
    );

    const html = renderToStaticMarkup(element);
    assert.ok(html.includes('European Quarter'));
    assert.ok(!html.includes('NaN'));
    assert.ok(!html.includes('undefined'));
  });
});
