import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r246';

import { STATIONS, CORRIDORS, BRUSSELS_BOUNDS, BRUSSELS_CENTER, getStationById, isValidCounterId } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec, renderSwaggerHtml, renderSwaggerCss, renderSwaggerInitJs } from '../src/data/swaggerDocs';
import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts';

describe('[BFBS-HARDEN-R246] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ comprehensive validation and edge cases', () => {
    it('STATIONS and COUNTER_PHOTOS integrity and coordinate bounds', () => {
      assert.ok(STATIONS.length >= 18);
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);

      for (const st of STATIONS) {
        assert.ok(st.id);
        assert.ok(st.coordinates);
        assert.ok(st.coordinates.lat >= BRUSSELS_BOUNDS.minLat && st.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
        assert.ok(st.coordinates.lng >= BRUSSELS_BOUNDS.minLng && st.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
        
        const photoInfo = COUNTER_PHOTOS[st.id];
        assert.ok(photoInfo, `Photo info exists for ${st.id}`);
        assert.ok(photoInfo.photo);
        assert.ok(photoInfo.caption);
        assert.equal(isValidCounterId(st.id), true);
        assert.equal(getStationById(st.id)?.id, st.id);
      }

      assert.equal(isValidCounterId('NONEXISTENT_999'), false);
      assert.equal(getStationById('NONEXISTENT_999'), undefined);
    });

    it('CORRIDORS and swagger documentation rendering helpers', () => {
      assert.ok(CORRIDORS.length >= 6);
      assert.equal(openApiSpec.openapi, '3.0.0');

      const html = renderSwaggerHtml();
      const css = renderSwaggerCss();
      const initJs = renderSwaggerInitJs();

      assert.ok(typeof html === 'string' && html.length > 0);
      assert.ok(typeof css === 'string' && css.length > 0);
      assert.ok(typeof initJs === 'string' && initJs.length > 0);
    });
  });

  describe('2. src/hooks/ audio conversion, WS resolution & UI shortcuts', () => {
    it('float32ToPcm16 handles normal samples, clamping, and invalid inputs', () => {
      const samples = new Float32Array([0.0, 0.5, -0.5, 1.5, -1.5, NaN]);
      const pcm = float32ToPcm16(samples);
      assert.equal(pcm.length, samples.length);
      assert.equal(pcm[0], 0);
      assert.ok(pcm[1] > 0);
      assert.ok(pcm[2] < 0);
      assert.equal(float32ToPcm16(null as any).length, 0);
    });

    it('pcm16BufferToBase64 handles valid and invalid ArrayBuffers', () => {
      const buf = new Int16Array([100, -100]).buffer;
      const b64 = pcm16BufferToBase64(buf);
      assert.equal(typeof b64, 'string');
      assert.ok(b64.length > 0);
      assert.equal(pcm16BufferToBase64(null as any), '');
    });

    it('resolveLiveVoiceWsUrl respects aborted signals and returns valid WS URL', async () => {
      const controller = new AbortController();
      controller.abort();
      const url = await resolveLiveVoiceWsUrl('en', controller.signal);
      assert.equal(typeof url, 'string');
      assert.ok(url.startsWith('ws://') || url.startsWith('wss://'));
    });

    it('focus trap depth and keyboard shortcut helpers behave robustly', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);

      assert.equal(isEditableTarget(null), false);
      assert.equal(shouldIgnoreShortcutEvent(null), true);
    });
  });

  describe('3. server.ts dynamic import, helpers, and endpoint hardening', () => {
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

    it('server helper functions handle error and stream cases correctly', () => {
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TypeError' }), false);

      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe(null));
      assert.doesNotThrow(() => serverModule.cancelResponseBodySafe({ body: { cancel: () => {} } }));
    });

    it('enforces API security headers on healthz and corridor endpoints', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));

      const corrRes = await fetch(`${baseUrl}/api/corridors`);
      assert.equal(corrRes.status, 200);
      assert.equal(corrRes.headers.get('x-content-type-options'), 'nosniff');
    });

    it('rejects unsupported HTTP methods with 405 Method Not Allowed', async () => {
      const res = await fetch(`${baseUrl}/api/corridors`, { method: 'PUT' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    });
  });
});
