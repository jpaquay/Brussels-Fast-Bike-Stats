import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r211';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r211';

import {
  STATIONS,
  CORRIDORS,
  CORRIDOR_MAP,
  getStationById,
  BRUSSELS_BOUNDS,
  BRUSSELS_CENTER,
  isWithinBrusselsBounds,
  calculateDistanceKm,
  findNearestStations,
  getStationBounds
} from '../src/data/stations.ts';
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
const {
  app,
  resetServerStateForTesting,
  getClientIp,
  parseCsvRows,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
  isUpstreamTimeoutError,
  cancelResponseBodySafe
} = serverModule;

describe('[BFBS-HARDEN-R211] Offline tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ validation, boundary & spatial edge cases', () => {
    assert.ok(STATIONS.length > 0);
    for (const s of STATIONS) {
      assert.ok(s.id);
      assert.ok(s.coordinates);
      assert.ok(typeof s.coordinates.lat === 'number');
      assert.ok(typeof s.coordinates.lng === 'number');
    }

    // Invalid bounds & coords
    assert.equal(isWithinBrusselsBounds(null as any), false);
    assert.equal(isWithinBrusselsBounds({ lat: NaN, lng: 4.35 } as any), false);
    assert.equal(calculateDistanceKm(null, BRUSSELS_CENTER), null);
    assert.deepEqual(findNearestStations(null, STATIONS, 2), []);
    assert.equal(getStationBounds([]), null);
  });

  it('2. src/hooks/ live voice, shortcuts & focus trap edge robustness', async () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'TEXTAREA' } } as any), true);

    const f32 = new Float32Array([0.5, -0.5, 0.0]);
    const pcm = float32ToPcm16(f32);
    assert.equal(pcm.length, 3);
    const b64 = pcm16BufferToBase64(pcm.buffer);
    assert.ok(typeof b64 === 'string');
    const decoded = base64ToPcmFloat32(b64);
    assert.equal(decoded.length, 3);

    assert.equal(parseGoAwayDelayMs('invalid'), 400);
    assert.equal(mergeTranscriptChunk('Hello', 'World'), 'Hello World');
    assert.equal(computeNextPlayTime(100, 100.2), 100.2);
  });

  it('3. server.ts validation, timeout, abort & security headers resilience', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('content-security-policy'));

    const json = await res.json() as any;
    assert.equal(json.status, 'ok');

    // Timeout / abort helpers
    assert.equal(isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
    assert.equal(isUpstreamTimeoutError({ name: 'AbortError' }), true);
    assert.equal(isUpstreamTimeoutError(new Error('other')), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    // Cancel response body safe
    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({ body: { cancel: () => Promise.resolve() } }));

    // CSV parsing & cell sanitization
    const csv = parseCsvRows('a,b\n1,2');
    assert.ok(Array.isArray(csv));
    assert.equal(typeof sanitizeCsvCell('+SUM(1+1)'), 'string');
    assert.equal(sanitizeCsvCell(null), '');
  });
});
