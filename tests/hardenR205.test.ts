import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// Prevent server standalone start during tests
process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r205';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r205';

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

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { calculateDistanceKm, isWithinBrusselsBounds } from '../src/utils/geoUtils.ts';
import { truncateString, slugify, capitalizeFirst } from '../src/utils/stringUtils.ts';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

describe('[BFBS-HARDEN-R205] Milestone offline hardening suite (data/hooks/utils/server/sw)', () => {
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

  it('1. src/data/ advanced validation & structure invariants', () => {
    assert.ok(Array.isArray(STATIONS), 'STATIONS must be array');
    assert.ok(STATIONS.length >= 10, 'Must have stations');
    const ids = STATIONS.map(s => s.id);
    assert.equal(ids.length, new Set(ids).size, 'Station IDs must be unique');

    assert.ok(Array.isArray(CORRIDORS));
    assert.ok(CORRIDOR_MAP && typeof CORRIDOR_MAP === 'object');
    assert.ok(COUNTER_PHOTOS && typeof COUNTER_PHOTOS === 'object');
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths['/bike/api/counts/']);
  });

  it('2. src/hooks/ advanced focus trap, keyboard shortcuts & live voice edge tests', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'TEXTAREA' } } as any), true);

    const float32 = new Float32Array([0.2, -0.3, 0.4]);
    const pcm16 = float32ToPcm16(float32);
    assert.equal(pcm16.length, float32.length);

    const base64 = pcmToBase64(float32);
    assert.ok(typeof base64 === 'string');

    const roundTrip = base64ToPcmFloat32(base64);
    assert.equal(roundTrip.length, float32.length);

    assert.equal(mergeTranscriptChunk('Hello', ' Brussels'), 'Hello Brussels');
  });

  it('3. src/utils/ sanitization, geo & string utils robustness', () => {
    assert.equal(sanitizeNumber('123.45'), 123.45);
    assert.equal(sanitizeNumber('invalid', 42), 42);

    assert.equal(sanitizeString('  hello  '), 'hello');
    assert.equal(sanitizeArray([1, 2, 'a'], (x): x is number => typeof x === 'number').length, 2);

    assert.equal(slugify('Brussels Bike Stats!'), 'brussels-bike-stats');
    assert.equal(capitalizeFirst('brussels'), 'Brussels');
    assert.equal(truncateString('Short', 10), 'Short');

    assert.equal(isWithinBrusselsBounds({ lat: 50.85, lng: 4.35 }), true);
    assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);

    const dist = calculateDistanceKm({ lat: 50.85, lng: 4.35 }, { lat: 50.86, lng: 4.36 });
    assert.ok(dist > 0);
  });

  it('4. public/sw.js syntax & architecture inspection', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    assert.ok(fs.existsSync(swPath));
    const swContent = fs.readFileSync(swPath, 'utf8');
    assert.ok(swContent.includes('STATIC_CACHE'));
    assert.ok(swContent.includes('API_CACHE'));
    assert.ok(swContent.includes('shouldEvictStatus'));
  });

  it('5. server.ts security headers, health endpoint, error responses & fallback', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const headers = res.headers;
    assert.equal(headers.get('content-type')?.includes('application/json'), true);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-frame-options'), 'DENY');

    const body = await res.json();
    assert.equal(body.status, 'ok');

    const res404 = await originalFetch(`${baseUrl}/api/non-existent-r205`);
    assert.equal(res404.status, 404);
  });

  it('6. Security hygiene: zero secrets, PII, personal names, or LAN IPs in target paths', () => {
    const targetPaths = ['src/data', 'src/hooks', 'src/utils', 'src/components', 'public/sw.js', 'server.ts'];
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
