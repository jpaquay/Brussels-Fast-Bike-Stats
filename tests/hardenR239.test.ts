import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';
import { INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE, WORKLET_MODULE_URL } from '../src/hooks/useLiveVoice';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-r239';

describe('[BFBS-HARDEN-R239] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ edge cases & validation', () => {
    it('COUNTER_PHOTOS entries have valid structure and frozen state', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
      assert.ok(Object.isFrozen(COUNTER_PHOTOS));
      const entry = COUNTER_PHOTOS['CB1142'];
      assert.ok(entry);
      assert.equal(typeof entry.lat, 'number');
      assert.equal(typeof entry.lng, 'number');
      assert.ok(entry.lat > 50 && entry.lat < 51);
      assert.ok(entry.lng > 4 && entry.lng < 5);
      assert.ok(Object.isFrozen(entry));
    });

    it('STATIONS and CORRIDORS metadata are complete and correctly bounded', () => {
      assert.ok(STATIONS.length >= 15);
      for (const st of STATIONS) {
        assert.ok(st.id);
        assert.ok(st.street);
        assert.ok(st.coordinates);
        assert.equal(typeof st.coordinates.lat, 'number');
        assert.equal(typeof st.coordinates.lng, 'number');
      }
      assert.ok(CORRIDORS.length >= 4);
      assert.ok(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat);
      assert.ok(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng);
      assert.equal(BRUSSELS_CENTER.lat, 50.8467);
    });

    it('openApiSpec defines valid OpenAPI schema endpoints', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info.title);
      assert.ok(openApiSpec.paths);
    });
  });

  describe('2. src/hooks/ edge cases & validation', () => {
    it('getActiveFocusTrapDepth returns valid depth number', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget identifies input and non-editable elements correctly', () => {
      const inputNode = { tagName: 'INPUT', isContentEditable: false };
      assert.equal(isEditableTarget(inputNode as any), true);

      const divNode = { tagName: 'DIV', isContentEditable: false, getAttribute: () => null };
      assert.equal(isEditableTarget(divNode as any), false);
    });

    it('TAB_SHORTCUT_KEYS and useLiveVoice constants are defined correctly', () => {
      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
      assert.equal(TAB_SHORTCUT_KEYS.docs, '5');
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);
      assert.equal(WORKLET_MODULE_URL, '/pcm-capture-worklet.js');
    });
  });

  describe('3. server.ts edge cases, security headers & error handling', () => {
    it('server app and helper functions initialize and handle edge inputs', async () => {
      const serverModule = await import('../server.ts');
      assert.ok(serverModule.app);
      assert.equal(typeof serverModule.isUpstreamTimeoutError, 'function');
      assert.equal(typeof serverModule.cancelResponseBodySafe, 'function');

      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'NetworkError' }), false);
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);

      serverModule.cancelResponseBodySafe(null);
      serverModule.cancelResponseBodySafe({});
      assert.ok(true);
    });
  });
});
