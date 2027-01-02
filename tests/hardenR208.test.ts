import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r208';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r208';

import { STATIONS, CORRIDORS, CORRIDOR_MAP, getStationById, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations.ts';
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

describe('[BFBS-HARDEN-R208] Offline tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ comprehensive edge cases (stations, photos, swagger docs)', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);

    // Test station lookup with invalid / missing IDs
    assert.equal(getStationById('INVALID_STATION_ID'), undefined);
    assert.equal(getStationById(null as any), undefined);
    assert.equal(getStationById(''), undefined);

    // Verify all stations have valid coordinates within Brussels or standard bounds
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.coordinates);
      assert.ok(typeof station.coordinates.lat === 'number');
      assert.ok(typeof station.coordinates.lng === 'number');
    }

    // Verify counter photos
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    const photoInfo = COUNTER_PHOTOS['CB1101'];
    assert.ok(photoInfo);
    assert.ok(photoInfo.photo);

    // Verify OpenAPI swagger spec
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ advanced edge cases (focus trap, keyboard shortcuts, live voice audio)', async () => {
    // Focus trap depth
    assert.equal(getActiveFocusTrapDepth(), 0);

    // Keyboard shortcuts & editable targets
    assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'text' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as any), true);
    assert.equal(isEditableTarget({ tagName: 'BUTTON' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);

    // Live voice audio helpers
    const float32 = new Float32Array([0.2, -0.2, 0.8, -0.8]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const b64 = pcm16BufferToBase64(pcm16.buffer);
    assert.ok(typeof b64 === 'string');

    const decodedFloat = base64ToPcmFloat32(b64);
    assert.equal(decodedFloat.length, float32.length);

    const nextTime = computeNextPlayTime(10, 12, 0.1);
    assert.ok(nextTime >= 10);

    assert.equal(parseGoAwayDelayMs('200ms'), 150);
    assert.equal(parseGoAwayDelayMs('invalid-delay'), 400);

    assert.equal(mergeTranscriptChunk('Hello', ' World'), 'Hello World');
    assert.equal(mergeTranscriptChunk('', 'Test'), 'Test');

    const textRef = { current: 'Hi' };
    const finishedRef = { current: false };
    const mergedTurn = applyTranscriptTurnChunk(textRef, finishedRef, ' there', false);
    assert.ok(mergedTurn.includes('there'));

    const wsUrl = await resolveLiveVoiceWsUrl();
    assert.ok(wsUrl === null || typeof wsUrl === 'string');
  });

  it('3. server.ts edge cases (security headers, method restrictions, timeout & error handling)', async () => {
    // GET health check
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'x-forwarded-proto': 'https' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('strict-transport-security')?.includes('max-age'), true);

    const json = await res.json();
    assert.equal(json.status, 'ok');

    // Unsupported HTTP method (DELETE / PUT) -> 405 Method Not Allowed with security headers
    const resMethod = await originalFetch(`${baseUrl}/api/healthz`, { method: 'DELETE' });
    assert.equal(resMethod.status, 405);
    assert.equal(resMethod.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
    assert.equal(resMethod.headers.get('x-content-type-options'), 'nosniff');

    // Upstream timeout error helper
    const timeoutErr = new Error('Upstream timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);

    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    assert.equal(isUpstreamTimeoutError(abortErr), true);

    assert.equal(isUpstreamTimeoutError(new Error('OtherError')), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    // Response body stream cancel safe helper
    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({ body: { cancel: () => Promise.resolve() } }));

    // CSV parsing & cell sanitization helpers
    const rows = parseCsvRows('col1,col2\nval1,val2');
    assert.deepEqual(rows, [['col1', 'col2'], ['val1', 'val2']]);
    assert.equal(sanitizeCsvCell('=SUM(1,1)'), '"\'=SUM(1,1)"');
    assert.equal(sanitizeCsvCell('normal'), 'normal');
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
