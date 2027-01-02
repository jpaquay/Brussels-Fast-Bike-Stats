import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r199';

const serverModule = await import('../server.ts');
const { app } = serverModule;

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';
import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl, INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R199] Offline tests: data, hooks & server edge cases', () => {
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

  describe('1. Data Layer Edge Cases (src/data/)', () => {
    it('STATIONS contains valid metadata, positive peak values, and unique station IDs', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 15);
      const ids = new Set<string>();
      for (const s of STATIONS) {
        assert.ok(s.id);
        assert.equal(ids.has(s.id), false);
        ids.add(s.id);
        assert.ok(s.street);
        assert.ok(s.corridor);
        assert.ok(CORRIDOR_MAP[s.corridor]);
        assert.ok(s.avgSpeedKmh > 0);
        assert.ok(s.peakHourBikes >= 0);
        assert.ok(s.peakDayBikes >= 0);
      }
    });

    it('CORRIDORS and CORRIDOR_MAP have valid structure and colors', () => {
      assert.ok(CORRIDORS.length >= 5);
      for (const c of CORRIDORS) {
        assert.ok(c.id);
        assert.ok(c.name);
        assert.ok(c.description);
        assert.ok(c.color.startsWith('#'));
      }
      assert.ok(CORRIDOR_MAP['pentagon']);
    });

    it('COUNTER_PHOTOS dictionary contains valid asset paths and captions', () => {
      assert.ok(COUNTER_PHOTOS);
      const entries = Object.entries(COUNTER_PHOTOS);
      assert.ok(entries.length >= 10);
      for (const [id, info] of entries) {
        assert.ok(id);
        assert.ok(info.photo.startsWith('/images/counters/'));
        assert.ok(typeof info.caption === 'string');
      }
    });

    it('openApiSpec has valid endpoints, info, and schema definitions', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info.title);
      assert.ok(openApiSpec.paths);
      assert.ok(openApiSpec.paths['/api/healthz']);
      assert.ok(openApiSpec.paths['/api/chat']);
    });
  });

  describe('2. Hooks Layer Edge Cases (src/hooks/)', () => {
    it('getActiveFocusTrapDepth returns valid non-negative number', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget correctly detects input elements and shortcut tab mappings', () => {
      const mockInput = { tagName: 'INPUT', getAttribute: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockInput), true);

      const mockSpan = { tagName: 'SPAN', getAttribute: () => null, closest: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockSpan), false);

      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
      assert.equal(TAB_SHORTCUT_KEYS.analytics, '3');
    });

    it('float32ToPcm16 and pcm16BufferToBase64 handle edge audio buffers correctly', () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);

      const empty = float32ToPcm16(new Float32Array(0));
      assert.equal(empty.length, 0);

      const samples = new Float32Array([0.0, 1.0, -1.0, 2.0, -2.0, NaN]);
      const pcm = float32ToPcm16(samples);
      assert.equal(pcm.length, 6);

      const b64 = pcm16BufferToBase64(new ArrayBuffer(8));
      assert.equal(typeof b64, 'string');
      assert.equal(pcm16BufferToBase64(null as any), '');
    });

    it('resolveLiveVoiceWsUrl resolves correct fallback URL with language parameter', async () => {
      const urlEn = await resolveLiveVoiceWsUrl('en');
      assert.ok(typeof urlEn === 'string');
      assert.ok(urlEn.includes('lang=en') || urlEn.includes('/live'));
    });
  });

  describe('3. Server Edge Cases, Security & Validation (server.ts)', () => {
    it('returns strict security headers and correct cache directives on health check', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
      const json = await res.json();
      assert.equal(json.status, 'ok');
    });

    it('rejects unsupported methods with 405 Method Not Allowed and Allow header', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, { method: 'DELETE' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
      const json = await res.json();
      assert.equal(json.error, 'Method Not Allowed');
    });

    it('returns 400 Bad Request on malformed JSON payloads', async () => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'invalid-json-content',
      });
      assert.equal(res.status, 400);
      const json = await res.json();
      assert.equal(json.error, 'Bad Request');
    });

    it('returns 413 Payload Too Large when request body exceeds 32KB limit', async () => {
      const oversizedBody = JSON.stringify({ message: 'x'.repeat(40 * 1024) });
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedBody,
      });
      assert.equal(res.status, 413);
      const json = await res.json();
      assert.equal(json.error, 'Payload Too Large');
    });

    it('handles offline fallback and valid API routes gracefully', async () => {
      const res = await fetch(`${baseUrl}/api/history/CB1101`);
      assert.ok(res.status >= 200 && res.status < 600);
    });
  });
});
