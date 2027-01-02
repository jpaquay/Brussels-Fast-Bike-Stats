import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r201';

const serverModule = await import('../server.ts');
const { app } = serverModule;

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';
import { float32ToPcm16, pcm16BufferToBase64, resolveLiveVoiceWsUrl, INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE } from '../src/hooks/useLiveVoice';
import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils';
import { calculateDistanceKm, isWithinBrusselsBounds, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils';

describe('[BFBS-HARDEN-R201] Offline regression & hardening suite: data, hooks & server edge cases', () => {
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

  describe('1. Data Layer Deep Validation (src/data/)', () => {
    it('all stations conform to schema and map to valid corridors', () => {
      assert.ok(STATIONS.length >= 15);
      const corridorIds = new Set(CORRIDORS.map(c => c.id));
      for (const station of STATIONS) {
        assert.ok(station.id, 'Station ID required');
        assert.ok(station.street, 'Station street required');
        assert.ok(corridorIds.has(station.corridor), `Station ${station.id} has invalid corridor: ${station.corridor}`);
        assert.ok(isWithinBrusselsBounds(station.coordinates), `Station ${station.id} coordinates out of bounds`);
        assert.ok(typeof station.avgSpeedKmh === 'number' && station.avgSpeedKmh > 0);
      }
    });

    it('CORRIDOR_MAP covers all defined corridors with non-empty metadata', () => {
      assert.ok(CORRIDORS.length > 0);
      for (const corridor of CORRIDORS) {
        const mapped = CORRIDOR_MAP[corridor.id];
        assert.ok(mapped, `Corridor map missing id: ${corridor.id}`);
        assert.equal(mapped.name, corridor.name);
        assert.ok(mapped.color.startsWith('#'));
      }
    });

    it('COUNTER_PHOTOS dictionary aligns with key station identifiers', () => {
      const photoKeys = Object.keys(COUNTER_PHOTOS);
      assert.ok(photoKeys.length >= 10);
      for (const key of photoKeys) {
        const info = COUNTER_PHOTOS[key];
        assert.ok(info.photo);
        assert.ok(info.caption);
        assert.ok(typeof info.lat === 'number');
        assert.ok(typeof info.lng === 'number');
      }
    });

    it('openApiSpec has valid OpenAPI version, info, and endpoints', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info);
      assert.equal(openApiSpec.info.title, 'Brussels Mobility Bike Counts & BBBC Platform API');
      assert.ok(openApiSpec.paths['/api/healthz']);
      assert.ok(openApiSpec.paths['/api/chat']);
      assert.ok(openApiSpec.paths['/bike/api/counts/']);
    });
  });

  describe('2. Hooks Layer Edge Cases (src/hooks/)', () => {
    it('getActiveFocusTrapDepth returns valid non-negative integer', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget correctly identifies form input elements and non-inputs', () => {
      const mockInput = { tagName: 'INPUT', getAttribute: (name: string) => name === 'type' ? 'text' : null } as unknown as EventTarget;
      const mockDiv = { tagName: 'DIV', getAttribute: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockInput), true);
      assert.equal(isEditableTarget(mockDiv), false);
      assert.ok(Object.keys(TAB_SHORTCUT_KEYS).length > 0);
      assert.ok(TAB_SHORTCUT_KEYS['dashboard']);
      assert.ok(TAB_SHORTCUT_KEYS['analytics']);
    });

    it('useLiveVoice audio conversion and WebSocket URL helpers function robustly', () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);
      const emptyFloats = new Float32Array(0);
      const emptyPcm = float32ToPcm16(emptyFloats);
      assert.equal(emptyPcm.length, 0);

      const sampleFloats = new Float32Array([1.0, 0.0, -1.0]);
      const converted = float32ToPcm16(sampleFloats);
      assert.equal(converted.length, 3);

      const b64 = pcm16BufferToBase64(new ArrayBuffer(8));
      assert.equal(typeof b64, 'string');
    });
  });

  describe('3. Server Edge Cases & Security Headers (server.ts)', () => {
    it('returns strict security headers and CSP on healthz', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'self'"));
      const body = await res.json();
      assert.equal(body.status, 'ok');
    });

    it('rejects unsupported HTTP methods with 405 and correct Allow header', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, { method: 'PATCH' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.error, 'Method Not Allowed');
    });

    it('rejects malformed JSON payloads with 400 Bad Request and security headers', async () => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ malformed json r201 ...',
      });
      assert.equal(res.status, 400);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.error, 'Bad Request');
    });

    it('rejects oversized JSON payloads with 413 Payload Too Large', async () => {
      const largePayload = JSON.stringify({ data: 'a'.repeat(40 * 1024) });
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: largePayload,
      });
      assert.equal(res.status, 413);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json();
      assert.equal(body.error, 'Payload Too Large');
    });
  });
});
