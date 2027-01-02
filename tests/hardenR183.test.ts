import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getStationBounds,
  isValidCoordinate,
  isWithinBrusselsBounds,
  calculateDistanceKm,
} from '../src/data/stations';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
} from '../src/hooks/useFocusTrap';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
} from '../src/hooks/useKeyboardShortcuts';

import {
  INPUT_SAMPLE_RATE,
  OUTPUT_SAMPLE_RATE,
  float32ToPcm16,
  pcm16BufferToBase64,
  mergeTranscriptChunk,
  resolveLiveVoiceWsUrl,
} from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R183] Offline tests: data, hooks & server edge cases', () => {
  describe('1. Data Edge Cases (src/data/stations.ts)', () => {
    it('getStationBounds handles non-array and empty array inputs robustly', () => {
      assert.equal(getStationBounds(null as any), null);
      assert.equal(getStationBounds([] as any), null);
      assert.equal(getStationBounds([{ id: 'INVALID' } as any]), null);
    });

    it('isValidCoordinate and isWithinBrusselsBounds handle malformed inputs', () => {
      assert.equal(isValidCoordinate(null), false);
      assert.equal(isValidCoordinate({}), false);
      assert.equal(isValidCoordinate({ lat: NaN, lng: 4.35 }), false);
      assert.equal(isValidCoordinate({ lat: 50.8, lng: 200 }), false);

      assert.equal(isWithinBrusselsBounds(null), false);
      assert.equal(isWithinBrusselsBounds({ lat: 0, lng: 0 }), false);
      assert.equal(isWithinBrusselsBounds({ lat: 50.84, lng: 4.35 }), true);
    });

    it('calculateDistanceKm handles edge cases and extremes', () => {
      const dist = calculateDistanceKm({ lat: 50.84, lng: 4.35 }, { lat: 50.84, lng: 4.35 });
      assert.equal(dist, 0);
    });
  });

  describe('2. Hooks Edge Cases (src/hooks/)', () => {
    it('useFocusTrap handles null/undefined container elements gracefully', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.doesNotThrow(() => {
        const els = getFocusableElements(null as any);
        assert.deepEqual(els, []);
      });
    });

    it('useKeyboardShortcuts evaluates editable targets and ignore rules correctly', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
      assert.deepEqual(resolveAppShortcut({ key: '2' }), { type: 'tab', tab: 'hotspots', key: '2' });
    });

    it('useLiveVoice audio processing and URL resolution edge cases', async () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);

      const emptyPcm = float32ToPcm16(new Float32Array(0));
      assert.equal(emptyPcm.length, 0);

      const badPcm = float32ToPcm16(null as any);
      assert.equal(badPcm.length, 0);

      const normalPcm = float32ToPcm16(new Float32Array([0.0, 0.5, -0.5, 2.0, NaN]));
      assert.equal(normalPcm.length, 5);

      const b64 = pcm16BufferToBase64(new ArrayBuffer(4));
      assert.equal(typeof b64, 'string');

      const merged = mergeTranscriptChunk('hello', '   ');
      assert.equal(merged, 'hello');

      const wsUrl = await resolveLiveVoiceWsUrl('en');
      assert.ok(typeof wsUrl === 'string');
      assert.ok(wsUrl.includes('lang=en'));
    });
  });

  describe('3. Server & Proxy Edge Cases (server.ts)', () => {
    it('server pure helpers and module exports are robust', async () => {
      process.env.SKIP_STANDALONE_START = '1';
      process.env.GEMINI_API_KEY = 'test-placeholder-key-never-called';
      process.env.ADMIN_API_TOKEN = 'test-placeholder-admin-token';

      const serverModule = await import('../server.ts');
      assert.ok(serverModule.app);
      assert.ok(typeof serverModule.getClientIp === 'function');
      assert.ok(typeof serverModule.sanitizeCsvCell === 'function');
      assert.equal(serverModule.sanitizeCsvCell('=cmd|calc'), '"\'=cmd|calc"');
    });
  });
});
