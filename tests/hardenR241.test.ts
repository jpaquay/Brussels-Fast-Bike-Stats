import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r241';

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

describe('[BFBS-HARDEN-R241] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ edge cases & validation', () => {
    it('STATIONS contains valid metadata and coordinates', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 18);
      for (const station of STATIONS) {
        assert.ok(station.id);
        assert.ok(station.coordinates);
        assert.ok(typeof station.coordinates.lat === 'number');
        assert.ok(typeof station.coordinates.lng === 'number');
        assert.ok(station.coordinates.lat >= BRUSSELS_BOUNDS.minLat && station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
        assert.ok(station.coordinates.lng >= BRUSSELS_BOUNDS.minLng && station.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
      }
    });

    it('CORRIDORS and CORRIDOR_MAP are properly defined', () => {
      assert.ok(CORRIDORS.length > 0);
      for (const c of CORRIDORS) {
        assert.ok(c.id);
        assert.ok(c.name);
        assert.ok(CORRIDOR_MAP[c.id]);
      }
      assert.equal(BRUSSELS_CENTER.lat, 50.8467);
    });

    it('openApiSpec defines valid OpenAPI 3.0 specification', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info);
      assert.ok(openApiSpec.paths);
      assert.ok(openApiSpec.paths['/api/bike-data']);
    });
  });

  describe('2. src/hooks/ edge cases & focus trap stack', () => {
    it('getActiveFocusTrapDepth returns a non-negative number', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. server.ts edge cases, security headers & resilience', () => {
    let server: http.Server;
    let baseUrl: string;
    let serverModule: any;

    before(async () => {
      serverModule = await import('../server.ts');
      const { app } = serverModule;
      server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    it('isUpstreamTimeoutError and cancelResponseBodySafe handle inputs correctly', () => {
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'OtherError' }), false);

      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe(null));
      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe({ body: { cancel: () => {} } }));
    });

    it('returns strict security headers and handles unsupported HTTP methods (405)', async () => {
      const res = await fetch(`${baseUrl}/api/bike-data`, { method: 'PUT' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.ok(res.headers.get('content-security-policy'));
    });

    it('handles malformed JSON payload with 400 Bad Request', async () => {
      const res = await fetch(`${baseUrl}/api/ai-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json }',
      });
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.equal(data.error, 'Bad Request');
    });
  });
});
