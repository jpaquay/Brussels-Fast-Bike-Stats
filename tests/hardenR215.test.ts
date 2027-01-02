import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';

import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts.ts';
import { STATIONS } from '../src/data/stations.ts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';

const serverModule = await import('../server.ts');
const { app, isUpstreamTimeoutError } = serverModule;

describe('[BFBS-HARDEN-R215] Components, hooks & server integration hardening', () => {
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

  it('1. Focus trap and keyboard shortcut hooks robustness', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
  });

  it('2. Stations and Counter Photos data consistency', () => {
    assert.ok(STATIONS.length > 0);
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.shortLabel);
    }
  });

  it('3. Server resilience and API health response checks', async () => {
    const timeoutErr = new Error('Timeout');
    timeoutErr.name = 'TimeoutError';
    assert.equal(isUpstreamTimeoutError(timeoutErr), true);

    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const data = await res.json() as any;
    assert.equal(data.status, 'ok');
  });
});
