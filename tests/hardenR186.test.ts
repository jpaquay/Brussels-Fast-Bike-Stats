import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';
import { isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

describe('[BFBS-HARDEN-R186] Offline tests: data, hooks & server edge cases', () => {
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
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('1. Data Validation & Integrity (src/data/)', () => {
    it('stations registry contains valid stations and guards against prototype pollution', () => {
      assert.ok(STATIONS.length >= 18);
      const station = getStationById('CB1142');
      assert.ok(station);
      assert.equal(station?.id, 'CB1142');
      assert.equal(getStationById('NON_EXISTENT'), undefined);
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(getStationById('constructor' as any), undefined);

      assert.equal(isValidCounterId('CB1142'), true);
      assert.equal(isValidCounterId('INVALID_ID'), false);
      assert.equal(isValidCounterId('__proto__'), false);

      const corridorStations = getStationsByCorridor('eu-quarter');
      assert.ok(corridorStations.length > 0);
      assert.equal(getStationsByCorridor('invalid-corridor' as any).length, 0);
    });

    it('counterPhotos dataset is robust and non-empty', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
      assert.ok(COUNTER_PHOTOS['CB1142']);
      assert.equal(COUNTER_PHOTOS['CB1142'].district, 'European Quarter');
    });
  });

  describe('2. Hooks Edge Cases & Utilities (src/hooks/)', () => {
    it('float32ToPcm16 handles boundary and malformed arrays safely', () => {
      const normal = new Float32Array([0.0, 0.5, -0.5, 1.5, -1.5, Number.NaN]);
      const pcm = float32ToPcm16(normal);
      assert.equal(pcm.length, 6);
      assert.equal(pcm[0], 0);
      assert.ok(pcm[1] > 0);
      assert.ok(pcm[2] < 0);
      assert.equal(pcm[5], 0); // NaN handled as 0

      const empty = float32ToPcm16(null as any);
      assert.equal(empty.length, 0);
    });

    it('pcm16BufferToBase64 and resolveLiveVoiceWsUrl handle options and fallbacks', async () => {
      const buf = new ArrayBuffer(4);
      const b64 = pcm16BufferToBase64(buf);
      assert.equal(typeof b64, 'string');

      const url = await resolveLiveVoiceWsUrl('en');
      assert.ok(url.includes('lang=en') || url.includes('/live'));
    });

    it('isEditableTarget and shouldIgnoreShortcutEvent guard keyboard navigation', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
      assert.equal(getActiveFocusTrapDepth(), 0);
    });
  });

  describe('3. Server Edge Cases, Security Headers & Abort Handling (server.ts)', () => {
    it('enforces mandatory security headers on all responses', async () => {
      const res = await originalFetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(res.headers.get('x-powered-by'), null);
    });

    it('handles malformed endpoints and invalid query params gracefully', async () => {
      const res = await originalFetch(`${baseUrl}/api/nonexistent-edge-route`);
      assert.equal(res.status, 404);
    });

    it('finops quota headers or tracking works properly on healthz', async () => {
      const res = await originalFetch(`${baseUrl}/api/healthz`);
      const json = await res.json();
      assert.equal(json.status, 'ok');
      assert.ok(typeof json.uptimeSeconds === 'number');
      assert.ok(json.finops);
    });
  });
});
