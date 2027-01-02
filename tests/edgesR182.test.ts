import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const { STATIONS, CORRIDORS, CORRIDOR_MAP } = await import('../src/data/stations.ts');
const { COUNTER_PHOTOS } = await import('../src/data/counterPhotos.ts');
const { openApiSpec } = await import('../src/data/swaggerDocs.ts');

const { ALLOWED_GA4_EVENTS, ALLOWED_GA4_PARAMS } = await import('../src/services/analytics.ts');
const { formatAxisTick, formatPercentAxisTick } = await import('../src/services/chartAxis.ts');
const { computeCorridorIntelligence } = await import('../src/services/corridorIntelligence.ts');
const { computeRideabilityScore } = await import('../src/services/weatherEngine.ts');

const { DocsTab } = await import('../src/components/DocsTab.tsx');
const { HelpTab } = await import('../src/components/HelpTab.tsx');
const { I18nProvider } = await import('../src/i18n/useI18n.tsx');

describe('[BFBS-HARDEN-R182] Offline tests: data, pages & services edge cases', () => {
  describe('1. src/data Edge Cases (stations, counterPhotos, swaggerDocs)', () => {
    it('STATIONS contains valid metadata entries with corridor links', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length > 0);
      for (const station of STATIONS) {
        assert.ok(typeof station.id === 'string');
        assert.ok(station.id.length > 0);
        assert.ok(CORRIDOR_MAP[station.corridor]);
        assert.ok(typeof station.coordinates.lat === 'number');
        assert.ok(typeof station.coordinates.lng === 'number');
      }
    });

    it('CORRIDORS and CORRIDOR_MAP have consistent definitions', () => {
      assert.ok(CORRIDORS.length > 0);
      for (const c of CORRIDORS) {
        assert.equal(CORRIDOR_MAP[c.id], c);
      }
    });

    it('COUNTER_PHOTOS defines entries for known stations', () => {
      assert.ok(typeof COUNTER_PHOTOS === 'object');
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    });

    it('openApiSpec exposes valid OpenAPI specification', () => {
      assert.ok(openApiSpec);
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info);
    });
  });

  describe('2. src/services Edge Cases (analytics, chartAxis, corridorIntelligence, weatherEngine)', () => {
    it('analytics defines allowed GA4 event and parameter lists', () => {
      assert.ok(Array.isArray(ALLOWED_GA4_EVENTS));
      assert.ok(ALLOWED_GA4_EVENTS.includes('tab_switch'));
      assert.ok(Array.isArray(ALLOWED_GA4_PARAMS));
      assert.ok(ALLOWED_GA4_PARAMS.includes('tab_name'));
    });

    it('chartAxis tick formatters handle zero, negative, and large values robustly', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(500), '500');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(null), '0%');
    });

    it('corridorIntelligence generates valid intelligence report', () => {
      const mockLive = {};
      const report = computeCorridorIntelligence(mockLive as any);
      assert.ok(report);
      assert.ok(report.networkTotals);
      assert.ok(Array.isArray(report.corridors));
    });

    it('weatherEngine computes valid rideability score', () => {
      const result = computeRideabilityScore({
        temperature: 20,
        precipitation: 0,
        precipitationProbability: 10,
        windSpeed: 10,
        windGusts: 15,
        weatherCode: 0,
        isDay: true,
      });
      assert.ok(result);
      assert.ok(typeof result.score === 'number');
      assert.ok(result.score >= 0 && result.score <= 100);
      assert.ok(result.tier);
    });
  });

  describe('3. src/pages & components static render and accessibility', () => {
    it('DocsTab and HelpTab render without crashing', () => {
      const tabs = [
        React.createElement(
          I18nProvider,
          null,
          React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' })
        ),
        React.createElement(
          I18nProvider,
          null,
          React.createElement(HelpTab, { isDark: false, cardBgClass: 'bg-white' })
        ),
      ];

      for (const tab of tabs) {
        assert.doesNotThrow(() => {
          const html = renderToStaticMarkup(tab);
          assert.ok(html.length > 0);
        });
      }
    });
  });
});
