import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r198';

const serverModule = await import('../server.ts');
const { app } = serverModule;

import { STATIONS, CORRIDORS, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R198] Offline regression & hardening tests: data, hooks & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  describe('1. Data Layer & Dataset Integrity (src/data/)', () => {
    it('STATIONS contains valid metadata, coordinates within Brussels bounds, and no empty fields', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 10);
      for (const s of STATIONS) {
        assert.ok(s.id);
        assert.ok(s.street);
        assert.ok(s.coordinates);
        assert.ok(s.coordinates.lat >= BRUSSELS_BOUNDS.minLat && s.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
        assert.ok(s.coordinates.lng >= BRUSSELS_BOUNDS.minLng && s.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
      }
    });

    it('CORRIDORS and CORRIDOR_MAP define valid Brussels routes', () => {
      assert.ok(Array.isArray(CORRIDORS));
      assert.ok(CORRIDORS.length >= 4);
      for (const c of CORRIDORS) {
        assert.ok(c.id);
        assert.ok(c.name);
        assert.ok(c.color.startsWith('#'));
      }
    });

    it('COUNTER_PHOTOS dictionary has valid entries and photo paths', () => {
      assert.ok(COUNTER_PHOTOS);
      const entries = Object.entries(COUNTER_PHOTOS);
      assert.ok(entries.length >= 10);
      for (const [id, info] of entries) {
        assert.ok(id);
        assert.ok(info.photo.startsWith('/images/counters/'));
        assert.ok(info.caption.length > 0);
      }
    });

    it('openApiSpec contains valid OpenAPI 3.0 info and servers', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info);
      assert.ok(openApiSpec.servers.length >= 2);
    });
  });

  describe('2. Hooks Layer Edge Cases (src/hooks/)', () => {
    it('getActiveFocusTrapDepth returns non-negative number', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget detects form inputs and contenteditable elements correctly', () => {
      const mockInput = { tagName: 'INPUT', getAttribute: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockInput), true);

      const mockDiv = { tagName: 'DIV', getAttribute: () => null, closest: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockDiv), false);
    });

    it('float32ToPcm16 and pcm16BufferToBase64 handle input bounds and empty buffers robustly', () => {
      const emptyPcm = float32ToPcm16(new Float32Array(0));
      assert.equal(emptyPcm.length, 0);

      const sample = new Float32Array([0.0, 1.5, -1.5, NaN, 0.5]);
      const converted = float32ToPcm16(sample);
      assert.equal(converted.length, 5);

      const b64 = pcm16BufferToBase64(new ArrayBuffer(4));
      assert.equal(typeof b64, 'string');
      assert.equal(pcm16BufferToBase64(null as any), '');
    });

    it('resolveLiveVoiceWsUrl resolves valid websocket URL', async () => {
      const url = await resolveLiveVoiceWsUrl('en');
      assert.ok(typeof url === 'string');
      assert.ok(url.includes('ws'));
    });
  });

  describe('3. Server Edge Cases & Security Headers (server.ts)', () => {
    it('responds with strict security headers on standard GET requests', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
    });

    it('rejects unsupported HTTP methods with 405 Method Not Allowed and Allow header', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, {
        method: 'PUT',
      });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
      const json = await res.json();
      assert.equal(json.error, 'Method Not Allowed');
    });

    it('returns 400 Bad Request on malformed JSON payload', async () => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json',
      });
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.equal(json.error, 'Bad Request');
    });

    it('returns 413 Payload Too Large when body exceeds 32KB limit', async () => {
      const largeBody = JSON.stringify({ prompt: 'a'.repeat(35 * 1024) });
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: largeBody,
      });
      assert.equal(res.status, 413);
      const json = await res.json();
      assert.equal(json.error, 'Payload Too Large');
    });
  });
});
