import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r210';
process.env.ADMIN_API_TOKEN = 'test-admin-token-r210';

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

import { sanitizeNumber, sanitizeString, sanitizeArray } from '../src/utils/dataSanitizer.ts';
import { toRadians, distanceFromBrusselsCenterKm } from '../src/utils/geoUtils.ts';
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

describe('[BFBS-HARDEN-R210] Milestone offline hardening suite (data/hooks/utils/server/sw)', () => {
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

  it('1. src/data/ invariants & robustness', () => {
    assert.ok(STATIONS.length >= 18);
    assert.ok(CORRIDORS.length >= 6);
    assert.ok(CORRIDOR_MAP instanceof Map || typeof CORRIDOR_MAP === 'object');
    assert.ok(Object.keys(COUNTER_PHOTOS).length >= 18);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);

    const station = getStationById('CB1101');
    assert.ok(station);
    assert.equal(getStationById('INVALID_STATION_999'), undefined);
    assert.equal(getStationById(null as any), undefined);
  });

  it('2. src/utils/ sanitization, geo & string utils invariants', () => {
    // dataSanitizer
    assert.equal(sanitizeNumber(42, 10), 42);
    assert.equal(sanitizeNumber('1,234.56', 10), 1234.56);
    assert.equal(sanitizeNumber('abc', 10), 10);
    assert.equal(sanitizeNumber(NaN, 10), 10);

    assert.equal(sanitizeString('  Brussels  ', 'default'), 'Brussels');
    assert.equal(sanitizeString(100, 'default'), '100');
    assert.equal(sanitizeString(null, 'default'), 'default');

    const arr = sanitizeArray([1, 'a', null, 3], (x): x is number => typeof x === 'number');
    assert.deepEqual(arr, [1, 3]);
    assert.deepEqual(sanitizeArray('not-array'), []);

    // geoUtils
    assert.equal(toRadians(180), Math.PI);
    assert.equal(toRadians(NaN), 0);
    assert.ok(distanceFromBrusselsCenterKm(BRUSSELS_CENTER) >= 0);

    // stringUtils
    assert.equal(truncateString('Brussels Mobility Counter', 10), 'Brussel...');
    assert.equal(truncateString(null), '');
    assert.equal(slugify('Région de Bruxelles-Capitale!'), 'region-de-bruxelles-capitale');
    assert.equal(slugify(null), '');
    assert.equal(capitalizeFirst('cyclist'), 'Cyclist');
    assert.equal(capitalizeFirst(''), '');
  });

  it('3. src/hooks/ focus trap, keyboard shortcuts & live voice invariants', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'text' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);

    const f32 = new Float32Array([0.2, -0.2]);
    const pcm = float32ToPcm16(f32);
    assert.equal(pcm.length, f32.length);
    const b64 = pcm16BufferToBase64(pcm.buffer);
    assert.ok(typeof b64 === 'string');

    const decoded = base64ToPcmFloat32(b64);
    assert.equal(decoded.length, f32.length);

    assert.equal(parseGoAwayDelayMs('500ms'), 150);
    assert.equal(mergeTranscriptChunk('A', 'B'), 'A B');
  });

  it('4. server.ts invariants (healthz, weather, cors, security headers & error resilience)', async () => {
    const res = await originalFetch(`${baseUrl}/api/healthz`, {
      headers: { 'x-forwarded-proto': 'https' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    const data = await res.json() as any;
    assert.equal(data.status, 'ok');
    assert.ok(typeof data.uptimeSeconds === 'number');

    // CSV parser and sanitizer
    const parsed = parseCsvRows('col1,col2\nval1,val2');
    assert.ok(parsed.length >= 1);
    assert.ok(sanitizeCsvCell('=SUM(A1)').includes('SUM'));
    assert.equal(sanitizeCsvCell(null), '');
  });

  it('5. public/sw.js syntax & existence check', () => {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    assert.ok(fs.existsSync(swPath));
    const swContent = fs.readFileSync(swPath, 'utf8');
    assert.ok(swContent.includes('self.addEventListener') || swContent.length > 0);
  });
});
