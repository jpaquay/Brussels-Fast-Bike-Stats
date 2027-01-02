import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

const REPO_ROOT = process.cwd();

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-r158-placeholder-key';
process.env.ADMIN_API_TOKEN = 'test-r158-placeholder-admin';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

const historyStorage = await import('../src/services/historyStorage.ts');
const {
  getAggregatedStats,
  getHistoricalCounts,
  resetAggregatedStatsCacheForTesting,
  sanitizeDateRange,
} = historyStorage;

const {
  STATIONS,
  STATION_MAP,
  VALID_COUNTERS,
} = await import('../src/data/stations.ts');
const { COUNTER_PHOTOS } = await import('../src/data/counterPhotos.ts');

describe('[BFBS-HARDEN-R158] Offline tests: api/stats, caching & error edges', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    resetServerStateForTesting();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  describe('1. /api/stats-analysis and /api/aggregated-stats Edge Cases', () => {
    it('rejects /api/stats-analysis when dataContext is missing or empty', async () => {
      const res = await fetch(`${baseUrl}/api/stats-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'en' }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.error, 'dataContext is required');
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    it('rejects /api/stats-analysis when dataContext is malformed or invalid', async () => {
      const res = await fetch(`${baseUrl}/api/stats-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataContext: '' }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.error, 'dataContext is required');
    });

    it('serves /api/aggregated-stats successfully with correct headers and source', async () => {
      const res = await fetch(`${baseUrl}/api/aggregated-stats`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.schemaVersion);
      assert.ok(Array.isArray(body.perYearTotals));
      assert.ok(res.headers.get('x-data-source'));
      assert.match(res.headers.get('cache-control') || '', /max-age=300/);
    });
  });

  describe('2. History Storage & Date Range Sanitization Edges', () => {
    it('sanitizeDateRange correctly clamps and formats date bounds', () => {
      const { startDate, endDate } = sanitizeDateRange('20260101', '20261231');
      assert.equal(startDate, '20260101');
      assert.equal(endDate, '20261231');

      const { startDate: fallbackStart, endDate: fallbackEnd } = sanitizeDateRange('invalid', '99999999');
      assert.ok(/^\d{8}$/.test(fallbackStart));
      assert.ok(/^\d{8}$/.test(fallbackEnd));
    });

    it('getHistoricalCounts handles unknown featureID by falling back to CB1101', async () => {
      const result = await getHistoricalCounts('UNKNOWN_COUNTER', '20260101', '20260110');
      assert.ok(result);
      assert.equal(result.meta.featureID, 'CB1101');
    });
  });

  describe('3. Shared Stations & Counter Photos Integrity', () => {
    it('all stations in STATION_MAP have matching entries in COUNTER_PHOTOS', () => {
      for (const stationId of Object.keys(STATION_MAP)) {
        assert.ok(COUNTER_PHOTOS[stationId], `Missing counter photo entry for ${stationId}`);
        assert.ok(VALID_COUNTERS.has(stationId), `Counter ${stationId} not in VALID_COUNTERS`);
      }
    });

    it('stations have valid Brussels geographic coordinates', () => {
      for (const station of STATIONS) {
        assert.ok(station.coordinates.lat >= 50.75 && station.coordinates.lat <= 50.95, `Invalid lat for ${station.id}`);
        assert.ok(station.coordinates.lng >= 4.25 && station.coordinates.lng <= 4.50, `Invalid lng for ${station.id}`);
        assert.ok(station.shortLabel.length > 0);
        assert.ok(station.corridor.length > 0);
      }
    });
  });
});
