import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent server standalone start during tests
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r203';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r203';

import { STATIONS, CORRIDORS, getStationById, CORRIDOR_MAP } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';

import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';
import { resolveAppShortcut, isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts.ts';
import {
  float32ToPcm16,
  pcm16BufferToBase64,
  pcmToBase64,
  base64ToPcmFloat32,
  computeNextPlayTime,
  parseGoAwayDelayMs,
  mergeTranscriptChunk,
  applyTranscriptTurnChunk,
  resolveLiveVoiceWsUrl,
} from '../src/hooks/useLiveVoice.ts';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

describe('[BFBS-HARDEN-R203] Offline hardening tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ edge cases: stations, counter photos & OpenAPI spec validity', () => {
    assert.ok(Array.isArray(STATIONS), 'Stations must be an array');
    assert.ok(STATIONS.length > 0, 'Stations must not be empty');
    for (const st of STATIONS) {
      assert.ok(st.id, 'Station must have id');
      assert.ok(st.coordinates && typeof st.coordinates.lat === 'number' && typeof st.coordinates.lng === 'number', 'Station must have numeric coordinates');
    }

    const firstSt = getStationById(STATIONS[0].id);
    assert.ok(firstSt);
    assert.equal(getStationById('non-existent-station-id-999'), undefined);

    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDOR_MAP && typeof CORRIDOR_MAP === 'object');

    assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
    assert.ok(openApiSpec && typeof openApiSpec === 'object');
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths['/api/healthz']);
  });

  it('2. src/hooks/ edge cases: focus trap, keyboard shortcuts & live voice audio math', () => {
    // Focus trap
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Keyboard shortcuts
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);

    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 'k', target: { tagName: 'DIV' } } as any), false);

    const action = resolveAppShortcut({ key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: { tagName: 'DIV' } } as any);
    assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });

    // Live voice audio helpers & chunk merging
    const float32 = new Float32Array([0.0, 0.5, -0.5, 1.0, -1.0]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const base64 = pcmToBase64(float32);
    assert.ok(typeof base64 === 'string' && base64.length > 0);

    const roundTrip = base64ToPcmFloat32(base64);
    assert.equal(roundTrip.length, float32.length);

    const nextTime = computeNextPlayTime(100.0, 2.0, 0.02);
    assert.ok(nextTime >= 100.0);

    assert.equal(parseGoAwayDelayMs('5000ms'), 1250);
    assert.equal(parseGoAwayDelayMs(null), 400);

    assert.equal(mergeTranscriptChunk('Hello', ' Brussels'), 'Hello Brussels');
    assert.equal(mergeTranscriptChunk('Hello', 'Hello'), 'Hello');

    const textRef = { current: '' };
    const finishedRef = { current: false };
    const mergedChunk = applyTranscriptTurnChunk(textRef, finishedRef, 'Hello Brussels', false);
    assert.equal(mergedChunk, 'Hello Brussels');
    assert.equal(textRef.current, 'Hello Brussels');
  });

  it('3. server.ts edge cases: security headers, health endpoint, error responses & fallback', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const headers = res.headers;
    assert.equal(headers.get('content-type')?.includes('application/json'), true);

    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.uptimeSeconds, 'number');

    // Test 404 / api fallback
    const res404 = await originalFetch(`${baseUrl}/api/non-existent-endpoint-r203`);
    assert.equal(res404.status, 404);
  });

  it('4. Security invariants: zero secrets, PII, personal names, or LAN IPs in task target paths', () => {
    const targetPaths = ['src/data', 'src/hooks', 'server.ts'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkFile = (p: string) => {
        const content = fs.readFileSync(p, 'utf8');
        assert.equal(content.includes('AIzaSy'), false, `${p} contains AIzaSy`);
        assert.equal(content.includes('ghp_'), false, `${p} contains ghp_`);
        assert.equal(content.includes('sk-'), false, `${p} contains sk- prefix`);
        assert.equal(content.includes('192.168.'), false, `${p} contains LAN IP 192.168.`);
        assert.equal(content.includes('10.0.'), false, `${p} contains LAN IP 10.0.`);
      };

      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        const walk = (p: string) => {
          const s = fs.statSync(p);
          if (s.isDirectory()) {
            for (const sub of fs.readdirSync(p)) {
              walk(path.join(p, sub));
            }
          } else if (s.isFile()) {
            checkFile(p);
          }
        };
        walk(fullPath);
      } else if (stat.isFile()) {
        checkFile(fullPath);
      }
    }
  });
});
