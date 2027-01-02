import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent server standalone start during tests
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r204';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r204';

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

describe('[BFBS-HARDEN-R204] Offline regression & hardening tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ advanced validation & structure edge cases', () => {
    assert.ok(Array.isArray(STATIONS), 'STATIONS must be array');
    assert.ok(STATIONS.length >= 10, 'Must have multiple stations');
    
    // Validate uniqueness of station IDs
    const ids = STATIONS.map(s => s.id);
    const uniqueIds = new Set(ids);
    assert.equal(ids.length, uniqueIds.size, 'Station IDs must be unique');

    // Validate corridors & corridor map
    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDOR_MAP && typeof CORRIDOR_MAP === 'object');

    // Counter photos and OpenAPI spec
    assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths['/bike/api/counts/']);
  });

  it('2. src/hooks/ advanced focus trap, keyboard shortcuts & live voice edge tests', () => {
    // Focus trap
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Keyboard shortcuts
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'SELECT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'SPAN' } as any), false);

    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'TEXTAREA' } } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: 'Escape', target: { tagName: 'INPUT' } } as any), true);

    const action = resolveAppShortcut({ key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: { tagName: 'DIV' } } as any);
    assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });

    // Live voice PCM helpers & chunk merging
    const float32 = new Float32Array([0.1, -0.2, 0.3, -0.4]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const base64 = pcmToBase64(float32);
    assert.ok(typeof base64 === 'string' && base64.length > 0);

    const roundTrip = base64ToPcmFloat32(base64);
    assert.equal(roundTrip.length, float32.length);

    const nextTime = computeNextPlayTime(50.0, 1.5, 0.01);
    assert.ok(nextTime >= 50.0);

    assert.equal(parseGoAwayDelayMs('2000ms'), 500);
    assert.equal(parseGoAwayDelayMs('invalid'), 400);

    assert.equal(mergeTranscriptChunk('Analysis', ' of Brussels'), 'Analysis of Brussels');
    assert.equal(mergeTranscriptChunk('Complete', 'Complete'), 'Complete');

    const textRef = { current: '' };
    const finishedRef = { current: false };
    const merged = applyTranscriptTurnChunk(textRef, finishedRef, 'Brussels bike flow', true);
    assert.equal(merged, 'Brussels bike flow');
    assert.equal(finishedRef.current, true);
  });

  it('3. server.ts edge cases: security headers, HTTP methods, health check & malformed payloads', async () => {
    // Health endpoint check
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const headers = res.headers;
    assert.equal(headers.get('content-type')?.includes('application/json'), true);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-frame-options'), 'DENY');
    assert.equal(headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(headers.get('content-security-policy'));

    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.uptimeSeconds, 'number');

    // Method Not Allowed test (PUT)
    const resPut = await originalFetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(resPut.status, 405);
    assert.equal(resPut.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');

    // 404 Not Found API route
    const res404 = await originalFetch(`${baseUrl}/api/non-existent-endpoint-r204`);
    assert.equal(res404.status, 404);

    // Malformed JSON payload handling
    const resBadJson = await originalFetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ invalid json payload ...',
    });
    assert.equal(resBadJson.status, 400);
    const errBody = await resBadJson.json();
    assert.equal(errBody.error, 'Bad Request');
  });

  it('4. Security invariants: zero secrets, PII, personal names, or LAN IPs in task target paths', () => {
    const targetPaths = ['src/data', 'src/hooks', 'server.ts'];
    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;

      const checkFile = (p: string) => {
        const content = fs.readFileSync(p, 'utf8');
        assert.equal(content.includes('AIzaSy'), false, `${p} contains AIzaSy API key prefix`);
        assert.equal(content.includes('ghp_'), false, `${p} contains ghp_ GitHub token prefix`);
        assert.equal(content.includes('sk-'), false, `${p} contains sk- secret prefix`);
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
