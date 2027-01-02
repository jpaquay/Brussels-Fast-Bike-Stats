import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';

import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts.ts';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice.ts';
import { STATIONS } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';

const serverModule = await import('../server.ts');
const { app, isUpstreamTimeoutError, cancelResponseBodySafe } = serverModule;

describe('[BFBS-HARDEN-R216] Offline tests: data, hooks & server edge cases', () => {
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

  it('1. src/data/ data integrity (stations, counter photos, openApiSpec)', () => {
    assert.ok(Array.isArray(STATIONS));
    assert.ok(STATIONS.length > 0);
    const ids = new Set<string>();
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(!ids.has(station.id));
      ids.add(station.id);
      assert.ok(station.coordinates);
      assert.ok(typeof station.coordinates.lat === 'number');
      assert.ok(typeof station.coordinates.lng === 'number');
    }

    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    for (const [key, val] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(key);
      assert.ok(val.photo);
      assert.ok(val.district);
    }

    assert.ok(openApiSpec);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ robustness and timeout/abort handling', async () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'text' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);

    const controller = new AbortController();
    controller.abort();
    const wsUrl = await resolveLiveVoiceWsUrl('en', controller.signal);
    assert.equal(typeof wsUrl, 'string');
  });

  it('3. server.ts security headers, error handling & timeout utilities', async () => {
    const timeoutErr = new Error('Timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);

    const abortErr = new Error('Abort');
    abortErr.name = 'AbortError';
    assert.equal(isUpstreamTimeoutError(abortErr), true);

    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({ body: { cancel: () => {} } }));

    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('content-security-policy'));

    const data = await res.json() as any;
    assert.equal(data.status, 'ok');

    const putRes = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(putRes.status, 405);
    assert.equal(putRes.headers.get('allow'), 'GET, HEAD, POST, OPTIONS');
  });
});
