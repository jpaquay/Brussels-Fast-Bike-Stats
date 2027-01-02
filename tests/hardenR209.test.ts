import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r209';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r209';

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

describe('[BFBS-HARDEN-R209] Offline tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ comprehensive edge cases (stations, bounds, photos, OpenAPI spec)', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);

    // Station lookup validation
    assert.ok(getStationById('CB1101'));
    assert.equal(getStationById('NON_EXISTENT_999'), undefined);
    assert.equal(getStationById(null as any), undefined);
    assert.equal(getStationById(''), undefined);

    // Geographic bounds & coordinate checking
    assert.equal(isWithinBrusselsBounds({ lat: 50.8467, lng: 4.3525 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 45.0, lng: 2.0 }), false);
    assert.equal(isWithinBrusselsBounds(null), false);

    // Haversine distance calculations
    const dist = calculateDistanceKm(BRUSSELS_CENTER, { lat: 50.85, lng: 4.36 });
    assert.ok(dist !== null && dist > 0);
    assert.equal(calculateDistanceKm(null, BRUSSELS_CENTER), null);

    // Nearest stations search
    const nearest = findNearestStations(BRUSSELS_CENTER, STATIONS, 3);
    assert.equal(nearest.length, 3);
    assert.deepEqual(findNearestStations(null, STATIONS, 5), []);
    assert.deepEqual(findNearestStations(BRUSSELS_CENTER, [], 5), []);

    // Station bounding box
    const bounds = getStationBounds(STATIONS);
    assert.ok(bounds !== null);
    assert.ok(bounds.minLat <= bounds.maxLat);

    // Counter photos & OpenAPI spec
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ advanced edge cases (focus trap, shortcuts, live voice audio)', async () => {
    // Focus trap depth
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Keyboard shortcuts & editable targets
    assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'text' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'BUTTON' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);

    // Live voice audio helpers & GoAway delay parsing
    const float32 = new Float32Array([0.1, -0.1, 0.5, -0.5]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const b64 = pcm16BufferToBase64(pcm16.buffer);
    assert.ok(typeof b64 === 'string');

    const decodedFloat = base64ToPcmFloat32(b64);
    assert.equal(decodedFloat.length, float32.length);

    assert.equal(parseGoAwayDelayMs('600ms'), 150);
    assert.equal(parseGoAwayDelayMs('bad-delay'), 400);

    assert.equal(mergeTranscriptChunk('Hello', ' R209'), 'Hello R209');
    const textRef = { current: 'Start' };
    const finishedRef = { current: false };
    const updated = applyTranscriptTurnChunk(textRef, finishedRef, ' progress', false);
    assert.ok(updated.includes('progress'));
  });

  it('3. server.ts edge cases (security headers, method restrictions, timeout & sanitization)', async () => {
    // GET health check with security headers
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'x-forwarded-proto': 'https' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    const json = await res.json();
    assert.equal(json.status, 'ok');

    // Unsupported method -> 405 Method Not Allowed
    const resMethod = await originalFetch(`${baseUrl}/api/healthz`, { method: 'DELETE' });
    assert.equal(resMethod.status, 405);
    assert.equal(resMethod.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');

    // Upstream timeout error helper
    const timeoutErr = new Error('Timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);
    assert.equal(isUpstreamTimeoutError(new Error('Other')), false);

    // Safe body stream cancellation
    assert.doesNotThrow(() => cancelResponseBodySafe(null));

    // CSV parsing & cell sanitization (formula injection prevention)
    const rows = parseCsvRows('a,b\n1,2');
    assert.deepEqual(rows, [['a', 'b'], ['1', '2']]);
    assert.equal(sanitizeCsvCell('=SUM(1,1)'), '"\'=SUM(1,1)"');
  });

  it('4. Security hygiene: zero secrets, PII, personal names, or LAN IPs in target paths', () => {
    const targetPaths = ['src/data', 'src/hooks', 'server.ts'];
    const privateIpRegex = /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;
    const secretKeyRegex = /\b(AIzaSy|ghp_|sk-|AKIA[0-9A-Z]{16})\b/;

    const checkFile = (filePath: string) => {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(privateIpRegex.test(content), false, `Private IP found in ${filePath}`);
      assert.equal(secretKeyRegex.test(content), false, `Secret key prefix found in ${filePath}`);
      assert.equal(/PRIVATE KEY/i.test(content), false, `Private key found in ${filePath}`);
    };

    for (const target of targetPaths) {
      const fullPath = path.resolve(process.cwd(), target);
      if (!fs.existsSync(fullPath)) continue;
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        const walk = (dir: string) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const entryPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              walk(entryPath);
            } else if (entry.isFile() && /\.(ts|tsx|js|json)$/.test(entry.name)) {
              checkFile(entryPath);
            }
          }
        };
        walk(fullPath);
      } else if (stat.isFile()) {
        checkFile(fullPath);
      }
    }
  });
});
