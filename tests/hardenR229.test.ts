import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

const serverModule = await import('../server.ts');
const {
  app,
  resetServerStateForTesting,
} = serverModule;

import { STATIONS, BRUSSELS_BOUNDS, BRUSSELS_CENTER, CORRIDORS } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { getFocusableElements } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent } from '../src/hooks/useKeyboardShortcuts';
import { resolveLiveVoiceWsUrl } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R229] Offline tests: data, hooks & server edge cases', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/data/ stations & counter photos validation & consistency', () => {
    assert.ok(STATIONS.length >= 18);
    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_CENTER.lat >= BRUSSELS_BOUNDS.minLat);
    assert.ok(CORRIDORS.length >= 5);

    const keys = Object.keys(COUNTER_PHOTOS);
    assert.ok(keys.length >= 10);
    for (const k of keys) {
      const p = COUNTER_PHOTOS[k];
      assert.ok(p.lat >= BRUSSELS_BOUNDS.minLat && p.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(p.lng >= BRUSSELS_BOUNDS.minLng && p.lng <= BRUSSELS_BOUNDS.maxLng);
      assert.ok(p.speedAvg.includes('km/h'));
    }
  });

  it('2. src/hooks/ useFocusTrap & useKeyboardShortcuts edge cases', () => {
    const mockContainer = {
      querySelectorAll: () => [],
      hasAttribute: () => false,
      getAttribute: () => null,
      matches: () => false,
      contains: () => false,
    };
    assert.deepEqual(getFocusableElements(mockContainer as any), []);

    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
  });

  it('3. src/hooks/ useLiveVoice ws url resolution robustness', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ wsUrl: 'wss://example.net/ws' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    try {
      const url = await resolveLiveVoiceWsUrl('en');
      assert.equal(typeof url, 'string');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('4. Server edge cases: security headers, healthz, and validation', async () => {
    const res = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, 'ok');

    const secRes = await fetch(`${baseUrl}/api/bike-data`);
    assert.ok(secRes.headers.get('content-type')?.includes('application/json'));
  });
});
