import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';

const serverModule = await import('../server.ts');
const { app, resetServerStateForTesting } = serverModule;

describe('[BFBS-HARDEN-R220] Offline tests: data, hooks & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<boolean>((resolve) => server.close(() => resolve(true)));
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/data/ stations, counterPhotos & swaggerDocs edge cases', () => {
    assert.ok(Array.isArray(STATIONS) && STATIONS.length > 0);
    assert.ok(Array.isArray(CORRIDORS) && CORRIDORS.length > 0);
    assert.ok(CORRIDOR_MAP['eu-quarter']);
    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_CENTER.lat > 50 && BRUSSELS_CENTER.lng > 4);

    // Counter photos edge cases
    assert.ok(COUNTER_PHOTOS);
    const photo = COUNTER_PHOTOS['CB1142'];
    assert.ok(photo);
    assert.equal(typeof photo.caption, 'string');

    // Swagger docs edge cases
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info?.title);
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ focusTrap, keyboardShortcuts & liveVoice edge cases', async () => {
    assert.equal(getActiveFocusTrapDepth(), 0);

    // isEditableTarget edge cases
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false } as any), false);

    // resolveLiveVoiceWsUrl edge cases
    const controller = new AbortController();
    controller.abort();
    const resolvedUrl = await resolveLiveVoiceWsUrl('en', controller.signal);
    assert.equal(typeof resolvedUrl, 'string');
  });

  it('3. server.ts security headers, error handling & method allow-list edge cases', async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(res.headers.get('content-security-policy')?.includes("default-src 'self'"));

    // 405 Method Not Allowed
    const putRes = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(putRes.status, 405);
    assert.equal(putRes.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');

    // 413 Payload Too Large (JSON body > 32KB)
    const largePayload = JSON.stringify({ data: 'x'.repeat(40 * 1024) });
    const jsonRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: largePayload,
    });
    assert.equal(jsonRes.status, 413);

    // 400 Bad Request on malformed JSON
    const badJsonRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ invalid json ...',
    });
    assert.equal(badJsonRes.status, 400);
  });
});
