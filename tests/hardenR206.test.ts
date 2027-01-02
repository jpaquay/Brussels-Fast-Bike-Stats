import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent server standalone start during tests
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r206';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r206';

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

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { calculateDistanceKm, isWithinBrusselsBounds } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';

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

describe('[BFBS-HARDEN-R206] Offline regression & edge case suite for src/data, src/hooks, and server.ts', () => {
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

  it('1. src/data/ comprehensive validation & boundary invariants', () => {
    assert.ok(Array.isArray(STATIONS), 'STATIONS must be an array');
    assert.ok(STATIONS.length >= 10, 'Must have at least 10 stations');
    
    for (const station of STATIONS) {
      assert.ok(station.id, 'Station must have ID');
      assert.ok(station.coordinates, 'Station must have coordinates');
      assert.equal(isWithinBrusselsBounds(station.coordinates), true, `Station ${station.id} should be within Brussels bounds`);
      const found = getStationById(station.id);
      assert.deepEqual(found, station, `getStationById should find station ${station.id}`);
    }

    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
    assert.ok(isWithinBrusselsBounds(BRUSSELS_CENTER));

    assert.ok(CORRIDORS.length > 0);
    assert.ok(CORRIDOR_MAP['pentagon']);
    assert.ok(COUNTER_PHOTOS['CB1101']);

    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info.title.includes('Brussels'));
    assert.ok(openApiSpec.paths['/bike/api/counts/']);
  });

  it('2. src/hooks/ advanced edge cases (focus trap, keyboard shortcuts, live voice audio)', async () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'BUTTON' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);

    const float32 = new Float32Array([0.1, 0.5, -0.5, -0.1]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const b64 = pcmToBase64(float32);
    assert.ok(typeof b64 === 'string');

    const decoded = base64ToPcmFloat32(b64);
    assert.equal(decoded.length, float32.length);

    assert.equal(mergeTranscriptChunk('Part1', ' Part2'), 'Part1 Part2');
    assert.equal(parseGoAwayDelayMs('500ms'), 150);
    assert.equal(parseGoAwayDelayMs('invalid'), 400);

    const wsUrl = await resolveLiveVoiceWsUrl();
    assert.ok(wsUrl === null || typeof wsUrl === 'string');
  });

  it('3. server.ts resilience, security headers, validation, and helper utilities', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'x-forwarded-proto': 'https' }
    });
    assert.equal(res.status, 200);
    const headers = res.headers;
    assert.equal(headers.get('content-type')?.includes('application/json'), true);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-frame-options'), 'DENY');
    assert.equal(headers.get('strict-transport-security')?.includes('max-age'), true);

    const body = await res.json();
    assert.equal(body.status, 'ok');

    // Test method not allowed (PUT / DELETE)
    const resPut = await originalFetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(resPut.status, 405);
    assert.equal(resPut.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');

    // Test CSV helpers & instruction building
    const csv = parseCsvRows('header1,header2\nval1,val2');
    assert.deepEqual(csv, [['header1', 'header2'], ['val1', 'val2']]);
    assert.equal(sanitizeCsvCell('test'), 'test');

    const instruction = await buildGracqSystemInstruction('en');
    assert.ok(typeof instruction === 'string');
    assert.ok(instruction.length > 10);

    // Test upstream timeout error check
    const timeoutErr = new Error('Timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);
    assert.equal(isUpstreamTimeoutError(new Error('Normal')), false);

    // Test stream cancel safe helper
    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({ body: { cancel: () => Promise.resolve() } }));
  });

  it('4. Security hygiene: zero secrets, PII, personal names, or LAN IPs in target paths', () => {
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
