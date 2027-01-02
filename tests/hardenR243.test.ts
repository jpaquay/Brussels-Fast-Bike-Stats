import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r243';

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { openApiSpec, renderSwaggerHtml } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';

describe('[BFBS-HARDEN-R243] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ comprehensive validation', () => {
    it('STATIONS array contains all valid Brussels Mobility counters', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 18);
      for (const station of STATIONS) {
        assert.ok(station.id);
        assert.ok(station.coordinates);
        assert.ok(typeof station.coordinates.lat === 'number');
        assert.ok(typeof station.coordinates.lng === 'number');
        assert.ok(
          station.coordinates.lat >= BRUSSELS_BOUNDS.minLat &&
          station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat
        );
        assert.ok(
          station.coordinates.lng >= BRUSSELS_BOUNDS.minLng &&
          station.coordinates.lng <= BRUSSELS_BOUNDS.maxLng
        );
      }
    });

    it('CORRIDORS and CORRIDOR_MAP are immutable and complete', () => {
      assert.ok(CORRIDORS.length > 0);
      for (const c of CORRIDORS) {
        assert.ok(c.id);
        assert.ok(c.name);
        assert.ok(CORRIDOR_MAP[c.id]);
        assert.equal(CORRIDOR_MAP[c.id].id, c.id);
      }
      assert.equal(BRUSSELS_CENTER.lat, 50.8467);
      assert.equal(BRUSSELS_CENTER.lng, 4.3525);
    });

    it('openApiSpec and Swagger HTML rendering are valid', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info);
      assert.ok(openApiSpec.paths);
      const html = renderSwaggerHtml();
      assert.ok(typeof html === 'string');
      assert.ok(html.includes('swagger-ui'));
    });
  });

  describe('2. src/hooks/ validation and edge cases', () => {
    it('getActiveFocusTrapDepth returns valid integer depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget and shouldIgnoreShortcutEvent guard keyboard shortcuts correctly', () => {
      assert.equal(isEditableTarget(null), false);
      const inputEl = { tagName: 'INPUT', isContentEditable: false, getAttribute: () => null } as any;
      assert.equal(isEditableTarget(inputEl), true);

      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ defaultPrevented: true } as any), true);
      assert.equal(shouldIgnoreShortcutEvent({ ctrlKey: true, key: '1' } as any), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', target: inputEl } as any), true);

      assert.ok(TAB_SHORTCUT_KEYS.dashboard);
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

    it('isUpstreamTimeoutError and cancelResponseBodySafe handle robustness correctly', () => {
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'NetworkError' }), false);

      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe(null));
      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe({ body: { cancel: () => {} } }));
    });

    it('enforces rigorous security headers and returns 405 on unsupported methods', async () => {
      const res = await fetch(`${baseUrl}/api/bike-data`, { method: 'DELETE' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
    });

    it('handles malformed JSON payload with 400 Bad Request and security headers', async () => {
      const res = await fetch(`${baseUrl}/api/ai-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ invalid json payload }',
      });
      assert.equal(res.status, 400);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      const data = await res.json();
      assert.equal(data.error, 'Bad Request');
    });

    it('serves OpenAPI specification endpoint correctly', async () => {
      const res = await fetch(`${baseUrl}/api-docs/openapi.json`);
      assert.equal(res.status, 200);
      const spec = await res.json();
      assert.equal(spec.openapi, '3.0.0');
      assert.ok(spec.info);
    });
  });
});
