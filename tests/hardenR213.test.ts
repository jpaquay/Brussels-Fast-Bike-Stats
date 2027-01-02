import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos.ts';
import { STATIONS, BRUSSELS_BOUNDS, CORRIDORS } from '../src/data/stations.ts';
import { openApiSpec } from '../src/data/swaggerDocs.ts';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts.ts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap.ts';

const serverModule = await import('../server.ts');
const {
  isUpstreamTimeoutError,
  cancelResponseBodySafe,
} = serverModule;

describe('[BFBS-HARDEN-R213] Offline tests: data, hooks & server edge cases', () => {
  it('1. src/data/ edge cases (counterPhotos, stations, swaggerDocs)', () => {
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    for (const [, info] of Object.entries(COUNTER_PHOTOS)) {
      assert.ok(info.photo);
      assert.ok(info.caption);
      assert.ok(info.lat >= BRUSSELS_BOUNDS.minLat && info.lat <= BRUSSELS_BOUNDS.maxLat);
      assert.ok(info.lng >= BRUSSELS_BOUNDS.minLng && info.lng <= BRUSSELS_BOUNDS.maxLng);
    }

    assert.ok(STATIONS.length >= 18);
    for (const station of STATIONS) {
      assert.ok(station.id);
      assert.ok(station.coordinates);
      assert.ok(station.coordinates.lat >= BRUSSELS_BOUNDS.minLat && station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
    }

    assert.ok(CORRIDORS.length > 0);
    assert.equal(openApiSpec.openapi, '3.0.0');
    assert.ok(openApiSpec.paths);
  });

  it('2. src/hooks/ edge cases (isEditableTarget, focus trap)', () => {
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', getAttribute: () => 'true' } as any), true);
    assert.equal(
      isEditableTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
        parentElement: { tagName: 'DIV', getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null) },
      } as any),
      false
    );

    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('3. server.ts edge cases (timeout, abort, safety helpers)', () => {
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
  });
});
