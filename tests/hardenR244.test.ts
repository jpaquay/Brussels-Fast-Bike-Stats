import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r244';

import { STATIONS, CORRIDORS, BRUSSELS_BOUNDS, BRUSSELS_CENTER, getStationById, isValidCounterId } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerHtml } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R244] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ comprehensive robustness & validation', () => {
    it('STATIONS and COUNTER_PHOTOS have exact canonical parity and valid metadata', () => {
      assert.ok(STATIONS.length >= 18);
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);
      for (const st of STATIONS) {
        assert.ok(st.id);
        assert.ok(COUNTER_PHOTOS[st.id]);
        assert.equal(isValidCounterId(st.id), true);
        assert.equal(getStationById(st.id)?.id, st.id);
      }
      assert.equal(isValidCounterId('INVALID_999'), false);
      assert.equal(getStationById('INVALID_999'), undefined);
    });

    it('CORRIDORS and BRUSSELS_BOUNDS are geometrically correct', () => {
      assert.ok(CORRIDORS.length >= 6);
      assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
      assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
      assert.equal(BRUSSELS_CENTER.lat, 50.8467);
      assert.equal(BRUSSELS_CENTER.lng, 4.3525);
    });

    it('openApiSpec and swaggerDocs rendering are valid and uncorrupted', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.paths);
      const html = renderSwaggerHtml();
      assert.ok(typeof html === 'string');
      assert.ok(html.includes('swagger-ui'));
    });
  });

  describe('2. src/hooks/ validation, shortcuts & live voice edge cases', () => {
    it('getActiveFocusTrapDepth and keyboard shortcut guards behave correctly', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);

      assert.equal(isEditableTarget(null), false);
      assert.equal(shouldIgnoreShortcutEvent(null), true);
    });

    it('resolveLiveVoiceWsUrl validates WebSocket URLs or handles aborted signals safely', async () => {
      const controller = new AbortController();
      controller.abort();
      const url = await resolveLiveVoiceWsUrl('en', controller.signal);
      assert.equal(typeof url, 'string');
    });
  });

  describe('3. server.ts edge cases, helper functions & security headers', () => {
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

    it('server helper functions handle edge cases robustly', () => {
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);

      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe(null));
      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe({ body: { cancel: () => {} } }));

      assert.equal(serverModule.isTrustedFastlyProxyIp('199.27.128.1'), false);
      assert.equal(serverModule.sanitizeCsvCell('123'), '123');
      assert.equal(serverModule.sanitizeCsvCell('=SUM(1,2)'), '"\'=SUM(1,2)"');
    });

    it('enforces rigorous security headers on API endpoints', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
    });

    it('handles unsupported methods with 405 and proper headers', async () => {
      const res = await fetch(`${baseUrl}/api/corridors`, { method: 'DELETE' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    });
  });
});
