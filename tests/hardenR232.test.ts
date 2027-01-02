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
  isUpstreamTimeoutError,
  cancelResponseBodySafe,
  isTrustedFastlyProxyIp,
  getClientIp,
  resolveLiveWsUrl,
  isAuthorizedProxyRequest,
  isAuthorizedLiveWsRequest,
  parseCsvRows,
  sanitizeCsvCell,
  buildGracqSystemInstruction,
} = serverModule;

import { STATIONS, BRUSSELS_BOUNDS, BRUSSELS_CENTER, CORRIDORS, CORRIDOR_MAP } from '../src/data/stations';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { getActiveFocusTrapDepth, getFocusableElements } from '../src/hooks/useFocusTrap';
import { isEditableTarget, shouldIgnoreShortcutEvent, resolveAppShortcut, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';
import { INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE } from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R232] Offline tests: data, hooks & server edge cases', () => {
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
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  beforeEach(() => {
    resetServerStateForTesting();
  });

  it('1. src/data stations and counterPhotos integrity and boundary checks', () => {
    assert.ok(STATIONS.length > 0);
    assert.ok(CORRIDORS.length > 0);
    assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
    assert.ok(BRUSSELS_CENTER.lat >= BRUSSELS_BOUNDS.minLat && BRUSSELS_CENTER.lat <= BRUSSELS_BOUNDS.maxLat);
    assert.ok(CORRIDOR_MAP['eu-quarter']);

    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.coordinates.lat >= BRUSSELS_BOUNDS.minLat - 0.1);
      assert.ok(station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat + 0.1);
      assert.ok(station.coordinates.lng >= BRUSSELS_BOUNDS.minLng - 0.1);
      assert.ok(station.coordinates.lng <= BRUSSELS_BOUNDS.maxLng + 0.1);
    }

    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    for (const [key, photo] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(key);
      assert.ok(photo.photo);
      assert.ok(photo.caption);
    }
  });

  it('2. src/hooks focusTrap and keyboardShortcuts edge cases', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
    assert.deepEqual(getFocusableElements(null as any), []);

    // isEditableTarget / shouldIgnoreShortcutEvent
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', getAttribute: () => 'true' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', getAttribute: () => 'false' } as any), false);

    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', repeat: true } as any), true);

    const action1 = resolveAppShortcut({ key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.deepEqual(action1, { type: 'tab', tab: 'dashboard', key: '1' });

    const actionTheme = resolveAppShortcut({ key: 't', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.deepEqual(actionTheme, { type: 'toggle-theme', key: 't' });

    const actionChat = resolveAppShortcut({ key: 'g', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.deepEqual(actionChat, { type: 'toggle-chat', key: 'g' });

    const actionShare = resolveAppShortcut({ key: 's', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.deepEqual(actionShare, { type: 'open-share', key: 's' });
  });

  it('3. src/hooks useLiveVoice constants and helpers', () => {
    assert.equal(INPUT_SAMPLE_RATE, 16000);
    assert.equal(OUTPUT_SAMPLE_RATE, 24000);
  });

  it('4. server.ts timeout, cancelResponseBodySafe & CSV helper edge cases', () => {
    const timeoutErr = { name: 'TimeoutError' };
    const abortErr = { name: 'AbortError' };
    const otherErr = { name: 'TypeError' };

    assert.equal(isUpstreamTimeoutError(timeoutErr), true);
    assert.equal(isUpstreamTimeoutError(abortErr), true);
    assert.equal(isUpstreamTimeoutError(otherErr), false);
    assert.equal(isUpstreamTimeoutError(null), false);

    assert.doesNotThrow(() => cancelResponseBodySafe(null));
    assert.doesNotThrow(() => cancelResponseBodySafe({ body: { cancel: () => Promise.resolve() } }));

    assert.equal(sanitizeCsvCell('hello,world'), '"hello,world"');
    assert.equal(sanitizeCsvCell('no-comma'), 'no-comma');
    assert.equal(sanitizeCsvCell(123), '123');

    const csvRows = parseCsvRows('a,b,c\n"d,e",f,g');
    assert.equal(csvRows.length, 2);
    assert.deepEqual(csvRows[0], ['a', 'b', 'c']);
    assert.deepEqual(csvRows[1], ['d,e', 'f', 'g']);
  });

  it('5. server.ts HTTP security headers, 405 Method Not Allowed, and API routes', async () => {
    const healthRes = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(healthRes.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(healthRes.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

    const putRes = await fetch(`${baseUrl}/api/healthz`, { method: 'PUT' });
    assert.equal(putRes.status, 405);
    assert.equal(putRes.headers.get('Allow'), 'GET, HEAD, POST, OPTIONS');

    const corridorsRes = await fetch(`${baseUrl}/api/corridors`);
    assert.ok(corridorsRes.status === 200 || corridorsRes.status === 503);

    const badJsonRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'invalid-json-payload{{{',
    });
    assert.equal(badJsonRes.status, 400);
  });
});
