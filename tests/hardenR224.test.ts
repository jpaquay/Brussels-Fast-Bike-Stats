import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-gemini-key-dummy';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token-dummy';

const serverModule = await import('../server.ts');
const {
  app,
  isTrustedFastlyProxyIp,
  getClientIp,
  sanitizeCsvCell,
  resolveLiveWsUrl,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  resetServerStateForTesting,
} = serverModule;

import { STATIONS, CORRIDORS, CORRIDOR_MAP, getStationById, getStationsByCorridor, getStationBounds } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerInitJs } from '../src/data/swaggerDocs';
import { getFocusableElements } from '../src/hooks/useFocusTrap';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R224] Offline tests: data, hooks & server edge cases', () => {
  before(() => {
    resetServerStateForTesting?.();
  });

  after(() => {
    resetServerStateForTesting?.();
  });

  it('1. src/data stations, counterPhotos & swaggerDocs validation & edge resilience', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);
    const firstId = STATIONS[0].id;
    assert.equal(getStationById(firstId)?.id, firstId);
    assert.equal(getStationById('NONEXISTENT_STATION'), undefined);
    assert.equal(getStationById(null as any), undefined);

    const corridors = CORRIDORS;
    assert.ok(corridors.length > 0);
    const byCorridor = getStationsByCorridor(corridors[0].id);
    assert.ok(Array.isArray(byCorridor));

    const bounds = getStationBounds(STATIONS);
    assert.ok(bounds !== null);
    assert.ok(bounds.minLat <= bounds.maxLat);
    assert.ok(bounds.minLng <= bounds.maxLng);

    // counterPhotos
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    const samplePhotoKey = Object.keys(COUNTER_PHOTOS)[0];
    const photoInfo = COUNTER_PHOTOS[samplePhotoKey];
    assert.ok(photoInfo !== undefined);
    assert.equal(COUNTER_PHOTOS['INVALID_PHOTO_KEY'], undefined);

    // swaggerDocs
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info.title.length > 0);

    // renderSwaggerInitJs returns string script
    const jsCode = renderSwaggerInitJs();
    assert.equal(typeof jsCode, 'string');
    assert.ok(jsCode.includes('SwaggerUIBundle'));
  });

  it('2. src/hooks useFocusTrap & useLiveVoice edge cases', () => {
    // getFocusableElements with throwing querySelectorAll
    const mockHost = {
      querySelectorAll: () => {
        throw new Error('querySelectorAll failure');
      },
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      contains: () => false,
    };
    assert.deepEqual(getFocusableElements(mockHost as any), []);

    // resolveLiveVoiceWsUrl safety check
    const wsUrl = resolveLiveVoiceWsUrl('en');
    assert.ok(wsUrl instanceof Promise);
  });

  it('3. server.ts helpers, proxy auth, CSV sanitization & security headers', () => {
    // isTrustedFastlyProxyIp
    assert.equal(isTrustedFastlyProxyIp('23.235.32.0'), true);
    assert.equal(isTrustedFastlyProxyIp('10.0.0.1'), false);
    assert.equal(isTrustedFastlyProxyIp('invalid-ip'), false);

    // getClientIp
    assert.equal(
      getClientIp({ headers: { 'x-forwarded-for': '198.51.100.10' }, socket: { remoteAddress: '10.0.0.5' } } as any),
      '198.51.100.10'
    );
    assert.equal(getClientIp({ headers: {}, socket: {} } as any), 'unknown');

    // sanitizeCsvCell
    assert.equal(sanitizeCsvCell('=SUM(1+1)'), '"\'=SUM(1+1)"');
    assert.equal(sanitizeCsvCell('normal text'), 'normal text');
    assert.equal(sanitizeCsvCell(12345), '12345');

    // resolveLiveWsUrl & authorization helpers
    const wsUrlVal = resolveLiveWsUrl();
    assert.ok(wsUrlVal === null || typeof wsUrlVal === 'string');

    const savedNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.DISABLE_HOST_CHECK;
      assert.equal(isAuthorizedProxyRequest({ headers: {} } as any), false);
      assert.equal(isAuthorizedLiveWsRequest({ headers: {} } as any), false);
    } finally {
      process.env.NODE_ENV = savedNodeEnv;
    }
  });

  it('4. server.ts HTTP server endpoints, headers & timeout handling', async () => {
    const serverInstance = http.createServer(app);
    await new Promise<void>((resolve) => serverInstance.listen(0, resolve));
    const address = serverInstance.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // Test health endpoint
      const healthRes = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(healthRes.status, 200);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.status, 'ok');

      // Test security headers
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');

      // Test invalid API route handling
      const badRes = await fetch(`${baseUrl}/api/nonexistent-route-for-testing`);
      assert.equal(badRes.status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => {
        serverInstance.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
