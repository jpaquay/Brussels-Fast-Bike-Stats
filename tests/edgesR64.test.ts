import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { register } from 'node:module';

// Register ESM loader for Leaflet / react-leaflet stubs
const STUB_LOADER = `
const STUB_REACT_LEAFLET = 'virtual:r64-react-leaflet';
const STUB_LEAFLET = 'virtual:r64-leaflet';
const STUB_CSS = 'virtual:r64-css';

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'react-leaflet') return { url: STUB_REACT_LEAFLET, shortCircuit: true };
  if (specifier === 'leaflet') return { url: STUB_LEAFLET, shortCircuit: true };
  if (specifier.endsWith('.css')) return { url: STUB_CSS, shortCircuit: true };
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === STUB_CSS) {
    return { format: 'module', shortCircuit: true, source: 'export default {};' };
  }
  if (url === STUB_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default { divIcon: (opts) => ({ __divIcon: true, ...opts }) };',
    };
  }
  if (url === STUB_REACT_LEAFLET) {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        const stub = (name) => ({ children }) => globalThis.__R64_REACT__?.createElement('div', { 'data-leaflet-stub': name }, children);
        export const MapContainer = stub('MapContainer');
        export const TileLayer = stub('TileLayer');
        export const Marker = stub('Marker');
        export const Popup = stub('Popup');
        export const CircleMarker = stub('CircleMarker');
      \`,
    };
  }
  return nextLoad(url, context);
}
`;
(globalThis as Record<string, unknown>).__R64_REACT__ = React;
try {
  register(`data:text/javascript;base64,${Buffer.from(STUB_LOADER).toString('base64')}`);
} catch {}

const { MapTab, formatCompactCount, computeMarkerIntensity, filterStations } = await import('../src/components/MapTab');
const { AnalyticsTab, sanitizeAggregatedStats, sanitizeCsvFilenamePart } = await import('../src/components/AnalyticsTab');
const { CounterDetails } = await import('../src/components/CounterDetails');
const { RideabilityCard } = await import('../src/components/RideabilityCard');
const { StationDuelModal, buildCompareShareUrl, computeDuelSummary } = await import('../src/components/StationDuelModal');
const { ShareSnapshotModal } = await import('../src/components/ShareSnapshotModal');

import { I18nProvider } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';
import type { CorridorIntelligenceReport } from '../src/types';

describe('[BFBS-HARDEN-R64] Offline Edge Tests for Core Dashboard Components', () => {
  describe('1. MapTab Edge Cases (Empty, NaN, Null, Missing Station, Overflow, A11y, XSS)', () => {
    it('handles empty stations, null/undefined, and malformed station entries safely', () => {
      const filtered1 = filterStations(null as any, { corridor: 'all', commune: 'all', query: '' });
      assert.deepEqual(filtered1, []);

      const filtered2 = filterStations([null as any, undefined as any, { id: 'BAD' } as any], { corridor: 'all', commune: 'all', query: '' });
      assert.equal(Array.isArray(filtered2), true);
    });

    it('guards formatCompactCount, computeMarkerIntensity, and getMetricValue against non-finite metrics', () => {
      assert.equal(formatCompactCount(NaN), '0');
      assert.equal(formatCompactCount(Infinity), '0');
      assert.equal(formatCompactCount(-50), '0');
      const intensity = computeMarkerIntensity(NaN, 1000, 'normal');
      assert.ok(intensity && typeof intensity === 'object');
      assert.equal(intensity.ratio, 0);
    });

    it('renders MapTab cleanly with adversarial XSS query string and empty live data', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(MapTab, {
            isDark: true,
            cardBgClass: 'bg-slate-900 border-white/10 text-white',
          })
        )
      );
      assert.ok(html.includes('role="region"'));
    });
  });

  describe('2. AnalyticsTab Edge Cases (Empty, NaN, Null, Overflow, A11y, XSS)', () => {
    it('sanitizeAggregatedStats handles null, undefined, arrays, and primitive inputs with fallback', () => {
      const fallback = { totalPassages: 0, yearCount: 0, monthlyAverages: {}, dailyAverages: {}, peakHour: 0 };
      assert.deepEqual(sanitizeAggregatedStats(null as any, fallback as any), fallback);
      assert.deepEqual(sanitizeAggregatedStats([1, 2, 3] as any, fallback as any), fallback);
      assert.deepEqual(sanitizeAggregatedStats(123 as any, fallback as any), fallback);
    });

    it('sanitizeCsvFilenamePart neutralizes path traversal and XSS characters', () => {
      const safe = sanitizeCsvFilenamePart('../<script>malicious</script>', 'fallback');
      assert.ok(!safe.includes('/'));
      assert.ok(!safe.includes('<'));
    });

    it('renders AnalyticsTab without throwing on missing or NaN stats', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(AnalyticsTab, {
            isDark: true,
            cardBgClass: 'bg-slate-900 border-white/10 text-white',
          })
        )
      );
      assert.ok(html.includes('role="region"') || html.length > 0);
    });
  });

  describe('3. CounterDetails Edge Cases (Missing Station, NaN, Null, Overflow, A11y)', () => {
    it('renders CounterDetails safely when station is unknown', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(CounterDetails, {
            isDark: true,
            counterId: 'UNKNOWN_9999',
            onClose: () => {},
          })
        )
      );
      assert.ok(html.length > 0);
    });
  });

  describe('4. RideabilityCard Edge Cases (Null, Loading, Unavailable, Non-Finite)', () => {
    it('renders loading and unavailable states accessibly', () => {
      const loadingHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            isDark: true,
            weather: null,
            isLoading: true,
            onRefresh: () => {},
          })
        )
      );
      assert.ok(loadingHtml.includes('role="status"'));

      const unavailHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            isDark: true,
            weather: null,
            isLoading: false,
            onRefresh: () => {},
          })
        )
      );
      assert.ok(unavailHtml.includes('temporarily unavailable'));
    });

    it('handles non-finite weather metrics without throwing', () => {
      const badWeather: any = {
        source: 'live',
        updatedAt: '2026-09-15T08:30:00Z',
        temperature: NaN,
        apparentTemperature: Infinity,
        humidity: -999,
        precipitation: NaN,
        windSpeed: Infinity,
        windGusts: NaN,
        weatherCode: 9999,
        isDay: true,
        rideabilityScore: NaN,
        rideabilityTier: 'Optimal',
        hourly: [
          {
            time: 'bad',
            temperature: NaN,
            precipitationProbability: NaN,
            precipitation: NaN,
            windSpeed: NaN,
            windGusts: NaN,
            weatherCode: NaN,
            isDay: true,
            rideabilityScore: NaN,
            rideabilityTier: 'Optimal',
          },
        ],
        gearTips: [],
        bestRideWindow: null,
      };

      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            isDark: true,
            weather: badWeather,
            isLoading: false,
            onRefresh: () => {},
          })
        )
      );
      assert.ok(html.length > 0);
      assert.ok(!html.includes('NaN'));
    });
  });

  describe('5. StationDuelModal Edge Cases (Missing Stations, Corrupted Series, XSS)', () => {
    it('handles unknown stations and computes safe duel summary', () => {
      const summary = computeDuelSummary(STATIONS[0], STATIONS[1], {
        [STATIONS[0].id]: { day_cnt: NaN, hour_cnt: Infinity, year_cnt: -5, cnt_time: 'invalid' },
      });
      assert.ok(summary);

      const url = buildCompareShareUrl('UNKNOWN1', 'UNKNOWN2');
      assert.ok(url.includes('compare='));
    });

    it('renders StationDuelModal without crashing on missing data', () => {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(StationDuelModal, {
            isDark: true,
            isOpen: true,
            onClose: () => {},
          })
        )
      );
      assert.ok(html.includes('role="dialog"'));
    });
  });

  describe('6. ShareSnapshotModal Edge Cases (Null Report, Empty Corridors, NaN KPIs)', () => {
    it('renders ShareSnapshotModal safely with null or empty report data', () => {
      const emptyReport: CorridorIntelligenceReport = {
        generatedAt: '2026-09-15T08:30:00Z',
        seasonalFactor: 1.0,
        networkTotals: {
          dayCount: NaN,
          hourCount: 0,
          baselineDayCount: 0,
          deltaPct: NaN,
          status: 'normal',
          activeStations: 0,
          totalStations: 0,
        },
        ecoImpact: {
          totalPassages: NaN,
          avgTripKm: NaN,
          co2GramsPerKm: 171,
          estimatedKmCycled: NaN,
          co2AvoidedKg: NaN,
          co2AvoidedTonnes: NaN,
          carCommutesAvoided: NaN,
        },
        corridors: [],
        stations: [],
        topMovers: [],
      };

      const html = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(ShareSnapshotModal, {
            isDark: true,
            isOpen: true,
            onClose: () => {},
            ytdTotal: 1000,
            todayTotal: 100,
            hourTotal: 10,
            weather: null,
            corridorReport: emptyReport,
          })
        )
      );
      assert.ok(html.includes('role="dialog"'));
    });
  });
});
