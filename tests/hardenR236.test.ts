import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import { STATIONS, getStationById, getStationsByCorridor, VALID_COUNTERS, isValidCounterId } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth, getFocusableElements } from '../src/hooks/useFocusTrap';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r236';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token-r236';

const serverModule = await import('../server.ts');
const {
  app,
  sanitizeCsvCell,
  getClientIp,
  isTrustedFastlyProxyIp,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resetServerStateForTesting,
} = serverModule;

describe('[BFBS-HARDEN-R236] Offline regression & hardening tests: data, hooks & server edge cases', () => {
  beforeEach(() => {
    resetServerStateForTesting();
  });

  describe('1. src/data/ validation & robust lookup edges', () => {
    it('stations registry lookups defend against prototype pollution and malformed keys', () => {
      assert.equal(getStationById('CB1142')?.id, 'CB1142');
      assert.equal(getStationById('__proto__'), undefined);
      assert.equal(getStationById('constructor'), undefined);
      assert.equal(getStationById('toString'), undefined);
      assert.equal(getStationById(''), undefined);
      assert.equal(getStationById(null as any), undefined);

      assert.ok(VALID_COUNTERS.has('CB1142'));
      assert.ok(!VALID_COUNTERS.has('MALICIOUS_KEY'));
      assert.equal(isValidCounterId('CB1142'), true);
      assert.equal(isValidCounterId('__proto__'), false);

      const corridorStations = getStationsByCorridor('pentagon');
      assert.ok(Array.isArray(corridorStations));
      assert.ok(corridorStations.length > 0);
    });

    it('counterPhotos dataset includes all canonical stations and valid metadata', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);
      const photo = COUNTER_PHOTOS['CB1142'];
      assert.ok(photo);
      assert.ok(photo.photo.startsWith('/'));
      assert.equal(COUNTER_PHOTOS['UNKNOWN_COUNTER_ID'], undefined);
    });

    it('openApiSpec structure adheres to expected swagger schema invariants', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.paths['/api/healthz']);
      assert.ok(openApiSpec.paths['/api/weather']);
      assert.ok(openApiSpec.paths['/api/corridors']);
      assert.ok(openApiSpec.paths['/api/aggregated-stats']);
    });
  });

  describe('2. src/hooks/ defensive guards & safety edges', () => {
    it('useFocusTrap handles null container ref and returns safe defaults', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.deepEqual(getFocusableElements(null as any), []);
      assert.deepEqual(getFocusableElements({ querySelectorAll: () => { throw new Error('DOM error'); } } as any), []);
    });
  });

  describe('3. server.ts proxy guards, CSV sanitization & endpoint security edges', () => {
    it('sanitizeCsvCell neutralizes formula injection triggers safely', () => {
      assert.equal(sanitizeCsvCell('=SUM(A1:A5)'), `"'=SUM(A1:A5)"`);
      assert.equal(sanitizeCsvCell('Normal Data'), 'Normal Data');
      assert.equal(sanitizeCsvCell(null as any), '');
    });

    it('proxy authorization guards respect NODE_ENV production and proxy headers', () => {
      const origNodeEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = 'production';
        process.env.DISABLE_HOST_CHECK = '0';
        const mockReqSpoofed = {
          headers: { 'x-forwarded-for': '10.0.0.1' },
          socket: { remoteAddress: '192.168.1.50' },
        };
        assert.equal(isAuthorizedProxyRequest(mockReqSpoofed as any), false);
      } finally {
        process.env.NODE_ENV = origNodeEnv;
      }
    });

    it('GET /api/healthz returns liveness telemetry and security headers', async () => {
      const serverInstance = http.createServer(app);
      await new Promise<void>((resolve) => serverInstance.listen(0, resolve));
      const addr = serverInstance.address() as AddressInfo;
      const url = `http://127.0.0.1:${addr.port}/api/healthz`;

      try {
        const res = await fetch(url);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('x-frame-options'), 'DENY');
        const json = await res.json() as any;
        assert.equal(json.status, 'ok');
      } finally {
        await new Promise<void>((resolve) => serverInstance.close(() => resolve()));
      }
    });

    it('GET /api/unknown-route returns JSON 404 with no-store cache control', async () => {
      const serverInstance = http.createServer(app);
      await new Promise<void>((resolve) => serverInstance.listen(0, resolve));
      const addr = serverInstance.address() as AddressInfo;
      const url = `http://127.0.0.1:${addr.port}/api/nonexistent-route-r236`;

      try {
        const res = await fetch(url);
        assert.equal(res.status, 404);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const json = await res.json() as any;
        assert.equal(json.error, 'Not Found');
      } finally {
        await new Promise<void>((resolve) => serverInstance.close(() => resolve()));
      }
    });
  });
});
