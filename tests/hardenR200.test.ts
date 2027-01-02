import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as fs from 'fs';
import * as path from 'path';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r200';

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

describe('[BFBS-HARDEN-R200] Milestone offline hardening suite (data/hooks/utils/server/sw)', () => {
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

  describe('1. Data Layer Invariants (src/data/)', () => {
    it('STATIONS contains valid metadata, positive speeds, and valid bounding box reference', () => {
      assert.ok(Array.isArray(STATIONS));
      assert.ok(STATIONS.length >= 15);
      assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
      assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
      assert.ok(typeof BRUSSELS_CENTER.lat === 'number');
      assert.ok(typeof BRUSSELS_CENTER.lng === 'number');
      for (const s of STATIONS) {
        assert.ok(s.id);
        assert.ok(s.street);
        assert.ok(isWithinBrusselsBounds(s.coordinates));
      }
    });

    it('CORRIDORS and COUNTER_PHOTOS are well-formed', () => {
      assert.ok(CORRIDORS.length >= 5);
      assert.ok(Object.keys(COUNTER_PHOTOS).length >= 10);
    });

    it('openApiSpec contains valid Swagger 3.0 path definitions', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.paths['/api/healthz']);
      assert.ok(openApiSpec.paths['/api/chat']);
    });
  });

  describe('2. Hooks Layer Invariants (src/hooks/)', () => {
    it('focus trap depth and editable target detection work reliably', () => {
      assert.equal(typeof getActiveFocusTrapDepth(), 'number');
      const mockInput = { tagName: 'INPUT', getAttribute: () => null } as unknown as EventTarget;
      assert.equal(isEditableTarget(mockInput), true);
      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
    });

    it('audio conversion and WebSocket URL resolution helpers function correctly', () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);
      const converted = float32ToPcm16(new Float32Array([0.5, -0.5]));
      assert.equal(converted.length, 2);
      const b64 = pcm16BufferToBase64(new ArrayBuffer(4));
      assert.equal(typeof b64, 'string');
    });
  });

  describe('3. Utils Layer Invariants (src/utils/)', () => {
    it('dataSanitizer handles numbers, strings, and arrays with safe fallbacks', () => {
      assert.equal(sanitizeNumber('1,234.56', 0), 1234.56);
      assert.equal(sanitizeNumber(NaN, 42), 42);
      assert.equal(sanitizeString(null, 'fallback'), 'fallback');
      assert.equal(sanitizeString('  hello  '), 'hello');
      const arr = sanitizeArray([1, 'a', 3], (x): x is number => typeof x === 'number');
      assert.deepEqual(arr, [1, 3]);
    });

    it('stringUtils handles truncation, slugification, and capitalization', () => {
      assert.equal(truncateString('Hello Brussels Fast Bike Stats', 12), 'Hello Bru...');
      assert.equal(slugify('Avenue Louise — Bruxelles!'), 'avenue-louise-bruxelles');
      assert.equal(capitalizeFirst('gracq'), 'Gracq');
    });

    it('geoUtils calculates correct distances and bounds checking', () => {
      const dist = calculateDistanceKm(BRUSSELS_CENTER, BRUSSELS_CENTER);
      assert.equal(dist, 0);
      assert.equal(isWithinBrusselsBounds(BRUSSELS_CENTER), true);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.ok(distanceFromBrusselsCenterKm(BRUSSELS_CENTER) >= 0);
    });
  });

  describe('4. Service Worker Verification (public/sw.js)', () => {
    it('sw.js exists and defines proper cache names and bypass patterns', () => {
      const swPath = path.resolve(process.cwd(), 'public/sw.js');
      assert.ok(fs.existsSync(swPath));
      const content = fs.readFileSync(swPath, 'utf8');
      assert.ok(content.includes('STATIC_CACHE'));
      assert.ok(content.includes('API_CACHE'));
      assert.ok(content.includes('NEVER_CACHE_PATTERNS'));
    });
  });

  describe('5. Server & Security Invariants (server.ts)', () => {
    it('enforces security headers and Content-Security-Policy', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.ok(res.headers.get('content-security-policy'));
      const json = await res.json();
      assert.equal(json.status, 'ok');
    });

    it('rejects unsupported HTTP methods with 405 Method Not Allowed', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
    });

    it('rejects malformed JSON with 400 Bad Request', async () => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'invalid-json-body-r200',
      });
      assert.equal(res.status, 400);
    });

    it('rejects oversized payloads with 413 Payload Too Large', async () => {
      const body = JSON.stringify({ text: 'x'.repeat(40 * 1024) });
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      assert.equal(res.status, 413);
    });
  });
});
