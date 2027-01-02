import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { STATIONS, BRUSSELS_BOUNDS, CORRIDORS } from '../src/data/stations.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts.ts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice.ts';

const serverModule = await import('../server.ts');
const {
  isUpstreamTimeoutError,
  cancelResponseBodySafe,
  app,
} = serverModule;

describe('[BFBS-HARDEN-R214] Offline tests: data, hooks & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('1. src/data/ edge cases & validation (counterPhotos, stations, swaggerDocs)', () => {
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    for (const [id, info] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(id.length > 0);
      assert.ok(info.photo.startsWith('/'));
      assert.ok(info.caption.length > 0);
      assert.ok(info.lat >= BRUSSELS_BOUNDS.minLat && info.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(info.lng >= BRUSSELS_BOUNDS.minLng && info.lng <= BRUSSELS_BOUNDS.maxLng);
    }

    assert.ok(STATIONS.length >= 18);
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.shortLabel);
      assert.ok(station.coordinates.lat >= BRUSSELS_BOUNDS.minLat && station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
    }

    assert.ok(CORRIDORS.length > 0);
    for (const corridor of CORRIDORS) {
      assert.ok(corridor.id);
      assert.ok(corridor.name);
      assert.ok(corridor.description);
    }

    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.info);
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ edge cases (isEditableTarget, focus trap, live voice)', async () => {
    // isEditableTarget
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'SELECT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', getAttribute: () => 'true' } as any), true);

    // Focus trap depth
    assert.equal(getActiveFocusTrapDepth(), 0);

    // resolveLiveVoiceWsUrl offline fallback
    const controller = new AbortController();
    controller.abort();
    const wsUrl = await resolveLiveVoiceWsUrl('en', controller.signal);
    assert.equal(typeof wsUrl, 'string');
  });

  it('3. server.ts edge cases (timeout, abort, safety helpers, security headers)', async () => {
    const timeoutErr = new Error('Timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);

    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    assert.equal(isUpstreamTimeoutError(abortErr), true);

    assert.equal(isUpstreamTimeoutError(new Error('Other')), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    assert.doesNotThrow(() => {
      cancelResponseBodySafe(null);
      cancelResponseBodySafe({ body: { cancel: () => {} } });
      cancelResponseBodySafe({ body: { cancel: () => Promise.reject(new Error('fail')) } });
    });

    // Test server security headers via HTTP fetch
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(res.headers.get('content-security-policy'));
  });
});
