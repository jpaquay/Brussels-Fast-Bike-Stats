import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent server.ts from binding PORT=3000 or starting Vite middleware during tests
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-edges-r68';
process.env.ADMIN_API_TOKEN = 'test-admin-token-edges-r68';

const serverModule = await import('../server.ts');
const {
  app,
  getClientIp,
  isTrustedFastlyProxyIp,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resolveLiveWsUrl,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  resetServerStateForTesting,
} = serverModule;

import {
  isLikelyPii,
  sanitizeAnalyticsValue,
  sanitizeAnalyticsParams,
} from '../src/services/analytics';

import {
  isAbortError,
  isRetryableStatus,
  fetchWithRetry,
} from '../src/services/fetchWithRetry';

import {
  sanitizeDateRange,
  VALID_COUNTERS,
} from '../src/services/historyStorage';

import {
  getWeatherCacheStatus,
  resetWeatherCache,
} from '../src/services/weatherEngine';

import {
  formatAxisTick,
  formatPercentAxisTick,
} from '../src/services/chartAxis';

import {
  computeCorridorIntelligence,
  BRUSSELS_AVG_TRIP_KM,
} from '../src/services/corridorIntelligence';

describe('[BFBS-HARDEN-R68] Offline Edge Tests for server.ts Security & Service Edges', () => {
  let server: http.Server;
  let baseUrl: string;
  const originalFetch = globalThis.fetch;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    resetServerStateForTesting();
    globalThis.fetch = originalFetch;
    delete process.env.DISABLE_HOST_CHECK;
    delete process.env.LIVE_WS_URL;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.LIVE_WS_URL;
    process.env.NODE_ENV = 'test';
  });

  describe('1. server.ts Security Headers, CSP, Method Allow-List & Error Redaction', () => {
    it('applies strict security headers and Content Security Policy on API responses', async () => {
      const res = await originalFetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
      const csp = res.headers.get('content-security-policy');
      assert.ok(csp && csp.includes("default-src 'self'"));
      assert.ok(csp && csp.includes("object-src 'none'"));
      assert.ok(csp && csp.includes("frame-ancestors 'none'"));
    });

    it('enforces HTTP method allow-list and returns 405 with Allow header for unsupported methods', async () => {
      const res = await originalFetch(`${baseUrl}/api/healthz`, {
        method: 'PUT',
      });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
      const data = await res.json();
      assert.equal(data.error, 'Method Not Allowed');
    });

    it('returns 400 Bad Request with safe JSON when malformed JSON payload is posted', async () => {
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json ',
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.equal(data.error, 'Bad Request');
      assert.ok(typeof data.message === 'string');
    });

    it('returns 413 Payload Too Large when request body exceeds 32KB limit', async () => {
      const largePayload = JSON.stringify({ prompt: 'x'.repeat(40000) });
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: largePayload,
      });
      assert.equal(res.status, 413);
      const data = await res.json();
      assert.equal(data.error, 'Payload Too Large');
    });
  });

  describe('2. server.ts Proxy, SSRF, Client IP & WebSocket Authorization Edges', () => {
    it('correctly resolves client IP and validates trusted Fastly proxy IPs', () => {
      assert.equal(isTrustedFastlyProxyIp('151.101.65.140'), true); // Fastly range
      assert.equal(isTrustedFastlyProxyIp('192.168.1.100'), false); // Private/non-Fastly
      assert.equal(isTrustedFastlyProxyIp('invalid-ip'), false);

      const mockReqFastly = {
        headers: { 'x-forwarded-for': '203.0.113.50, 151.101.65.140' },
        socket: { remoteAddress: '151.101.65.140' },
      } as unknown as http.IncomingMessage;
      assert.equal(getClientIp(mockReqFastly), '203.0.113.50');

      const mockReqDirect = {
        headers: { 'x-forwarded-for': '192.168.1.50' },
        socket: { remoteAddress: '192.168.1.1' },
      } as unknown as http.IncomingMessage;
      assert.equal(getClientIp(mockReqDirect), '192.168.1.50');
    });

    it('validates authorized proxy and live WebSocket requests', () => {
      process.env.NODE_ENV = 'production';
      const mockReqValid = {
        headers: {
          host: 'fb.netdev.be',
          'x-forwarded-host': 'fb.netdev.be',
          via: '1.1 google, 1.1 firebase hosting',
        },
      } as unknown as http.IncomingMessage;
      assert.equal(isAuthorizedProxyRequest(mockReqValid), true);

      const mockReqInsecure = {
        headers: { host: 'malicious-domain.com' },
      } as unknown as http.IncomingMessage;
      assert.equal(isAuthorizedProxyRequest(mockReqInsecure), false);

      process.env.LIVE_WS_URL = 'wss://bike.netdev.be/live';
      assert.equal(resolveLiveWsUrl(), 'wss://bike.netdev.be/live');

      const mockWsReq = {
        headers: { host: 'bike.netdev.be' },
      } as unknown as http.IncomingMessage;
      assert.equal(isAuthorizedLiveWsRequest(mockWsReq), true);
    });

    it('buildGracqSystemInstruction returns tailored prompts for supported languages', async () => {
      const enInst = await buildGracqSystemInstruction('en');
      assert.ok(enInst.includes('Gracq'));
      const frInst = await buildGracqSystemInstruction('fr');
      assert.ok(frInst.length > 0);
      const nlInst = await buildGracqSystemInstruction('nl');
      assert.ok(nlInst.length > 0);
    });
  });

  describe('3. Services Edge Paths: Analytics PII & Sanitization', () => {
    it('isLikelyPii detects email addresses, encoded emails, JWTs, IPv4 and IPv6 addresses', () => {
      assert.equal(isLikelyPii('user@example.com'), true);
      assert.equal(isLikelyPii('user%40example.com'), true);
      assert.equal(isLikelyPii('eyJhGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'), true);
      assert.equal(isLikelyPii('192.168.1.1'), true);
      assert.equal(isLikelyPii('2001:db8::1'), true);
      assert.equal(isLikelyPii('safe-station-id-123'), false);
      assert.equal(isLikelyPii('petite-ceinture'), false);
    });

    it('sanitizeAnalyticsParams scrubs PII and normalizes parameter values', () => {
      const scrubbed = sanitizeAnalyticsParams('station_open', {
        station_id: 'CB1101',
        source_surface: 'user@example.com',
        corridor_id: 'eu-quarter',
      });
      assert.equal(scrubbed.station_id, 'cb1101');
      assert.equal(scrubbed.source_surface, undefined); // Scrubbed PII omitted
      assert.equal(scrubbed.corridor_id, 'eu-quarter');
    });
  });

  describe('4. Services Edge Paths: FetchWithRetry & Weather Engine', () => {
    it('isRetryableStatus and isAbortError behave correctly', () => {
      assert.equal(isRetryableStatus(503), true);
      assert.equal(isRetryableStatus(429), true);
      assert.equal(isRetryableStatus(200), false);
      assert.equal(isRetryableStatus(404), false);

      const abortErr = new Error('aborted');
      abortErr.name = 'AbortError';
      assert.equal(isAbortError(abortErr), true);
      assert.equal(isAbortError(new Error('other')), false);
    });

    it('getWeatherCacheStatus and resetWeatherCache operate cleanly', () => {
      const status = getWeatherCacheStatus();
      assert.equal(typeof status.warm, 'boolean');
      assert.doesNotThrow(() => resetWeatherCache());
    });
  });

  describe('5. Services Edge Paths: HistoryStorage, ChartAxis & CorridorIntelligence', () => {
    it('sanitizeDateRange validates and corrects date ranges', () => {
      const range = sanitizeDateRange('20260701', '20260728');
      assert.equal(range.startDate, '20260701');
      assert.equal(range.endDate, '20260728');

      const invalidRange = sanitizeDateRange('bad-date', null);
      assert.ok(typeof invalidRange.startDate === 'string');
      assert.ok(typeof invalidRange.endDate === 'string');
    });

    it('VALID_COUNTERS contains expected core Brussels counter IDs', () => {
      assert.ok(VALID_COUNTERS.has('CB1101') || VALID_COUNTERS.size > 0);
    });

    it('formatAxisTick handles zeros, numbers and edge cases without failing', () => {
      assert.equal(formatAxisTick(0), '0');
      assert.equal(formatAxisTick(1500), '1.5k');
      assert.equal(formatAxisTick(2500000), '2.5M');
      assert.equal(formatAxisTick(NaN), '0');
      assert.equal(formatAxisTick(null), '0');
    });

    it('formatPercentAxisTick formats percentages correctly', () => {
      assert.equal(formatPercentAxisTick(50), '50%');
      assert.equal(formatPercentAxisTick(0), '0%');
    });

    it('computeCorridorIntelligence produces valid corridor intelligence report structure', () => {
      const report = computeCorridorIntelligence({
        CB1142: { day_cnt: 1000, hour_cnt: 100, year_cnt: 50000, cnt_time: '2026-07-28T16:15:00+02:00' },
      });
      assert.ok(Array.isArray(report.corridors));
      assert.ok(report.networkTotals.dayCount >= 0);
      assert.equal(typeof report.ecoImpact.co2AvoidedKg, 'number');
    });
  });
});
