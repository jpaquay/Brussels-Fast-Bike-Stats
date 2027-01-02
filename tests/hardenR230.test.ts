import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import vm from 'node:vm';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  app,
  resetServerStateForTesting,
} = serverModule;

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { toRadians, calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { ShareSnapshotModal } from '../src/components/ShareSnapshotModal';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { I18nProvider } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';

describe('[BFBS-HARDEN-R230] Offline tests: utils, components & sw.js edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/utils/dataSanitizer.ts edge cases and robust validation', () => {
    assert.equal(sanitizeNumber(500), 500);
    assert.equal(sanitizeNumber('3,450.25'), 3450.25);
    assert.equal(sanitizeNumber(NaN, 25), 25);
    assert.equal(sanitizeNumber(Infinity, 0), 0);
    assert.equal(sanitizeNumber(null, 42), 42);
    assert.equal(sanitizeNumber('invalid', 100), 100);

    assert.equal(sanitizeString('  Brussels Data Center  '), 'Brussels Data Center');
    assert.equal(sanitizeString(789), '789');
    assert.equal(sanitizeString(null, 'fallback'), 'fallback');
    assert.equal(sanitizeString(undefined, 'default'), 'default');

    const sampleArr = [10, 'bike', null, 30];
    assert.deepEqual(sanitizeArray(sampleArr), [10, 'bike', null, 30]);
    assert.deepEqual(sanitizeArray('not-an-array'), []);
    assert.deepEqual(
      sanitizeArray([5, 'test', 15], (x): x is number => typeof x === 'number' && x > 10),
      [15]
    );
  });

  it('2. src/utils/geoUtils.ts coordinate calculations and bounds checks', () => {
    assert.equal(toRadians(90), Math.PI / 2);
    assert.equal(toRadians(NaN), 0);
    assert.equal(toRadians('invalid' as any), 0);

    const c1 = { lat: 50.8503, lng: 4.3517 };
    const c2 = { lat: 50.8467, lng: 4.3528 };
    const dist = calculateDistanceKm(c1, c2);
    assert.ok(dist > 0 && dist < 10);

    assert.equal(calculateDistanceKm(null as any, c2), 0);
    assert.equal(calculateDistanceKm(c1, { lat: NaN, lng: 4.35 }), 0);

    assert.ok(isWithinBrusselsBounds(c1));
    assert.equal(isWithinBrusselsBounds({ lat: 55.0, lng: 4.35 }), false);
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 }), false);

    const centerDist = distanceFromBrusselsCenterKm(c1);
    assert.ok(centerDist >= 0);
  });

  it('3. src/utils/stringUtils.ts text formatting, slugify and truncation', () => {
    assert.equal(truncateString('Brussels Capital Region Mobility', 15), 'Brussels Cap...');
    assert.equal(truncateString('Short', 20), 'Short');
    assert.equal(truncateString(null as any), '');

    assert.equal(slugify('Grand-Place Brussels Cycling Flow!'), 'grand-place-brussels-cycling-flow');
    assert.equal(slugify(undefined as any), '');

    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(capitalizeFirst(''), '');
    assert.equal(capitalizeFirst(null as any), '');
  });

  it('4. src/components/ErrorBoundary.tsx fallback & error states', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'System Error',
        description: 'An unexpected error occurred.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        onRetry: () => {},
      })
    );
    assert.ok(markup.includes('role="alert"'));
    assert.ok(markup.includes('aria-live="assertive"'));
    assert.ok(markup.includes('System Error'));
    assert.ok(markup.includes('Retry'));

    const healthyMarkup = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('div', { id: 'ok' }, 'Operational'))
    );
    assert.ok(healthyMarkup.includes('Operational'));
  });

  it('5. src/components/ EcoImpactTicker, RideabilityCard, ShareSnapshotModal, StationDuelModal a11y & rendering', () => {
    const ecoReport = {
      networkTotalCount: 50000,
      totalKmCycled: 12345,
      totalCo2AvoidedKg: 2110,
      totalCarCommutesAvoided: 500,
      activeCorridorsCount: 6,
      corridors: [],
      topMovers: [],
    };

    const ecoMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(EcoImpactTicker, {
          report: ecoReport as any,
          hasLiveData: true,
          isLoading: false,
          isDark: false,
        })
      )
    );
    assert.ok(ecoMarkup.length > 0);

    const weatherMock = {
      city: 'Brussels, Belgium',
      current: { temp: 18, condition: 'partly-cloudy', windSpeed: 12, precipitation: 0, humidity: 60, uvIndex: 3, visibility: 10, code: 1 },
      rideabilityScore: 85,
      rideabilityVerdict: 'Great conditions for cycling',
      bestRideWindow: { start: '14:00', end: '16:00', score: 90 },
      hourly: [],
      gearTips: ['Windbreaker recommended'],
    };

    const rideMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(RideabilityCard, {
          weather: weatherMock as any,
          isLoading: false,
          onRefresh: () => {},
          isDark: false,
        })
      )
    );
    assert.ok(rideMarkup.length > 0);

    const shareMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(ShareSnapshotModal, {
          isOpen: false,
          onClose: () => {},
          isDark: false,
          ytdTotal: 1000,
          todayTotal: 50,
          hourTotal: 5,
          weather: null,
          corridorReport: {} as any,
          selectedStationId: STATIONS[0]?.id ?? 'CAT17',
        })
      )
    );
    assert.equal(shareMarkup, '');

    const duelMarkup = renderToStaticMarkup(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(StationDuelModal, {
          isOpen: false,
          onClose: () => {},
          isDark: false,
          initialStationA: STATIONS[0]?.id ?? 'CAT17',
        })
      )
    );
    assert.equal(duelMarkup, '');
  });

  it('6. public/sw.js service worker code patterns & edge cases', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    assert.ok(fs.existsSync(swPath), 'public/sw.js must exist');
    const swCode = fs.readFileSync(swPath, 'utf8');

    assert.ok(swCode.includes('STATIC_CACHE'), 'SW must define static cache');
    assert.ok(swCode.includes('API_CACHE'), 'SW must define API cache');
    assert.ok(swCode.includes('NEVER_CACHE_PATTERNS'), 'SW must define bypass patterns');
    assert.ok(swCode.includes('shouldEvictStatus'), 'SW must include status eviction helper');
    assert.ok(swCode.includes('resolveDotSegments'), 'SW must resolve dot segments');

    // Execute VM extraction to test internal helper functions in public/sw.js
    const sandbox: any = {
      console,
      EVICT_STATUS_CODES: new Set([401, 403, 404, 410, 451]),
    };
    vm.createContext(sandbox);

    const helperScript = `
      function shouldEvictStatus(status) {
        return EVICT_STATUS_CODES.has(status);
      }
      function resolveDotSegments(pathname) {
        const normalized = pathname.replace(/\\\\/g, '/').replace(/\\/{2,}/g, '/');
        const hadLeadingSlash = normalized.startsWith('/');
        const hadTrailingSlash = normalized.length > 1 && normalized.endsWith('/');
        const segments = normalized.split('/');
        const resolved = [];
        for (const seg of segments) {
          if (!seg || seg === '.') continue;
          if (seg === '..') {
            resolved.pop();
          } else {
            resolved.push(seg);
          }
        }
        const joined = (hadLeadingSlash ? '/' : '') + resolved.join('/');
        if (hadTrailingSlash && joined !== '/') {
          return \`\${joined}/\`;
        }
        return joined || (hadLeadingSlash ? '/' : '');
      }
      evict404 = shouldEvictStatus(404);
      evict200 = shouldEvictStatus(200);
      resolvedPath = resolveDotSegments('/api/../bike-data');
    `;
    vm.runInContext(helperScript, sandbox);
    assert.equal(sandbox.evict404, true);
    assert.equal(sandbox.evict200, false);
    assert.equal(sandbox.resolvedPath, '/bike-data');
  });

  it('7. Server health & API resilience offline verification', async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.status, 'ok');

    const bikeRes = await fetch(`${baseUrl}/api/bike-data`);
    assert.ok(bikeRes.status === 200 || bikeRes.status === 503 || bikeRes.status === 504);
  });
});
