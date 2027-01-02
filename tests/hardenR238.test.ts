import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { STATIONS, CORRIDORS, CORRIDOR_MAP, BRUSSELS_BOUNDS, BRUSSELS_CENTER } from '../src/data/stations';
import { openApiSpec } from '../src/data/swaggerDocs';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { isEditableTarget, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts';

process.env.SKIP_STANDALONE_START = '1';
process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';

describe('[BFBS-HARDEN-R238] Offline tests: data, hooks & server edge cases', () => {
  describe('1. src/data/ edge cases', () => {
    it('COUNTER_PHOTOS contains expected keys, valid coordinates, and is frozen', () => {
      assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
      assert.ok(Object.isFrozen(COUNTER_PHOTOS));
      const cb1101 = COUNTER_PHOTOS['CB1101'];
      assert.ok(cb1101);
      assert.equal(typeof cb1101.lat, 'number');
      assert.equal(typeof cb1101.lng, 'number');
      assert.ok(cb1101.lat > 50 && cb1101.lat < 51);
      assert.ok(cb1101.lng > 4 && cb1101.lng < 5);
      assert.ok(Object.isFrozen(cb1101));
    });

    it('STATIONS and CORRIDORS provide complete metadata for Brussels bicycle counters', () => {
      assert.ok(STATIONS.length >= 18);
      for (const station of STATIONS) {
        assert.ok(station.id);
        assert.ok(station.street);
        assert.ok(station.coordinates);
        assert.equal(typeof station.coordinates.lat, 'number');
        assert.equal(typeof station.coordinates.lng, 'number');
        assert.ok(CORRIDOR_MAP[station.corridor]);
      }
      assert.ok(CORRIDORS.length >= 5);
      assert.equal(BRUSSELS_BOUNDS.minLat < BRUSSELS_BOUNDS.maxLat, true);
      assert.equal(BRUSSELS_BOUNDS.minLng < BRUSSELS_BOUNDS.maxLng, true);
      assert.equal(BRUSSELS_CENTER.lat, 50.8467);
    });

    it('openApiSpec defines OpenAPI 3.0 specification for platform APIs', () => {
      assert.equal(openApiSpec.openapi, '3.0.0');
      assert.ok(openApiSpec.info.title.includes('Brussels'));
      assert.ok(openApiSpec.paths['/bike/api/counts/']);
      assert.ok(openApiSpec.paths['/api/bike-data']);
    });
  });

  describe('2. src/hooks/ edge cases', () => {
    it('getActiveFocusTrapDepth returns expected integer depth', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });

    it('isEditableTarget correctly identifies form and editable controls', () => {
      const inputEl = { tagName: 'INPUT', isContentEditable: false };
      assert.equal(isEditableTarget(inputEl as any), true);

      const divEl = { tagName: 'DIV', isContentEditable: false, getAttribute: () => null };
      assert.equal(isEditableTarget(divEl as any), false);
    });

    it('TAB_SHORTCUT_KEYS maps dashboard tabs to keys 1 through 5', () => {
      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
      assert.equal(TAB_SHORTCUT_KEYS.hotspots, '2');
      assert.equal(TAB_SHORTCUT_KEYS.analytics, '3');
      assert.equal(TAB_SHORTCUT_KEYS.help, '4');
      assert.equal(TAB_SHORTCUT_KEYS.docs, '5');
    });
  });

  describe('3. server.ts edge cases', () => {
    it('server helpers and Express app initialize correctly without standalone listen', async () => {
      const serverModule = await import('../server.ts');
      assert.ok(serverModule.app);
      assert.equal(typeof serverModule.isUpstreamTimeoutError, 'function');
      assert.equal(typeof serverModule.cancelResponseBodySafe, 'function');

      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TimeoutError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'AbortError' }), true);
      assert.equal(serverModule.isUpstreamTimeoutError({ name: 'TypeError' }), false);
      assert.equal(serverModule.isUpstreamTimeoutError(null), false);

      // cancelResponseBodySafe with null / non-object
      serverModule.cancelResponseBodySafe(null);
      serverModule.cancelResponseBodySafe({});
      assert.ok(true);
    });
  });
});
