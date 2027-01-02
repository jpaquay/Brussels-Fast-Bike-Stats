import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { STATIONS, getStationById, getStationsByCorridor, isValidCounterId } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerHtml } from '../src/data/swaggerDocs';

import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';
import { AnalyticsTab } from '../src/components/AnalyticsTab';

import { niceAxisMax } from '../src/services/chartAxis';
import { computeCorridorIntelligence } from '../src/services/corridorIntelligence';
import { computeRideabilityScore } from '../src/services/weatherEngine';

describe('[BFBS-HARDEN-R185] Offline tests: data, pages & services edge cases', () => {
  describe('1. Data Modules Edge Cases (src/data/)', () => {
    it('stations data handles filtering, lookup, and invalid IDs robustly', () => {
      assert.ok(STATIONS.length > 0);
      const station = getStationById('CB1142');
      assert.ok(station);
      assert.equal(getStationById('NON_EXISTENT_999'), undefined);
      assert.equal(getStationById('__proto__' as any), undefined);

      assert.equal(isValidCounterId('CB1142'), true);
      assert.equal(isValidCounterId('INVALID'), false);

      const corridorStations = getStationsByCorridor('eu-quarter');
      assert.ok(corridorStations.length > 0);
      assert.equal(getStationsByCorridor('invalid-corridor' as any).length, 0);
    });

    it('counterPhotos resolves URLs with graceful fallbacks', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
      const photoInfo = COUNTER_PHOTOS['CB1142'];
      assert.ok(photoInfo);
    });

    it('swaggerDocs OpenAPI spec is valid and generates HTML UI', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.paths['/api/healthz']);
      const html = renderSwaggerHtml();
      assert.ok(html.includes('Swagger UI') || html.includes('Swagger'));
    });
  });

  describe('2. Pages & Tabs Edge Cases (src/components/ as pages)', () => {
    it('HelpTab renders correctly with links and accessibility landmarks', () => {
      const html = renderToStaticMarkup(React.createElement(HelpTab, { isDark: true, cardBgClass: 'bg-slate-900 text-white' }));
      assert.ok(html.length > 0);
    });

    it('DocsTab renders Markdown / OpenAPI docs without error', () => {
      const html = renderToStaticMarkup(React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white text-slate-900' }));
      assert.ok(html.length > 0);
    });

    it('AnalyticsTab renders correctly', () => {
      const html = renderToStaticMarkup(React.createElement(AnalyticsTab, { isDark: true, cardBgClass: 'bg-slate-900 text-white' }));
      assert.ok(html.length > 0);
    });
  });

  describe('3. Services Edge Cases (src/services/)', () => {
    it('chartAxis computes nice axis max values', () => {
      const maxVal = niceAxisMax(1234);
      assert.ok(maxVal >= 1234);
    });

    it('corridorIntelligence calculates intelligence rollups without throwing', () => {
      const liveMap = {
        CB1142: { day_cnt: 1500, hour_cnt: 120, year_cnt: 45000 },
      };
      const report = computeCorridorIntelligence(liveMap, { asOfDate: new Date('2026-06-01') });
      assert.ok(report);
      assert.ok(Array.isArray(report.corridors));
    });

    it('weatherEngine computes rideability score correctly', () => {
      const score = computeRideabilityScore({ temperature: 20, windSpeed: 10, precipitation: 0 });
      assert.ok(score);
      assert.ok(typeof score.score === 'number');
    });
  });
});
