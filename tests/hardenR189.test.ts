import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { STATIONS, getStationById, isValidCounterId, getStationsByCorridor, BRUSSELS_BOUNDS } from '../src/data/stations';
import { float32ToPcm16, pcm16BufferToBase64 } from '../src/hooks/useLiveVoice';
import { isEditableTarget } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';

describe('[BFBS-HARDEN-R189] Offline tests: data, hooks & server edge cases', () => {
  describe('1. Data Layer Edge Cases (src/data/)', () => {
    it('STATIONS dataset has valid coordinates within Brussels bounds and unique IDs', () => {
      assert.ok(STATIONS.length >= 18);
      const ids = new Set<string>();
      for (const station of STATIONS) {
        assert.ok(!ids.has(station.id), `Duplicate station ID: ${station.id}`);
        ids.add(station.id);
        
        assert.ok(station.coordinates.lat >= BRUSSELS_BOUNDS.minLat && station.coordinates.lat <= BRUSSELS_BOUNDS.maxLat);
        assert.ok(station.coordinates.lng >= BRUSSELS_BOUNDS.minLng && station.coordinates.lng <= BRUSSELS_BOUNDS.maxLng);
      }
    });

    it('Station lookup handles edge cases and invalid prototype keys safely', () => {
      assert.equal(getStationById('CB1101')?.id, 'CB1101');
      assert.equal(getStationById('__proto__' as any), undefined);
      assert.equal(getStationById('toString' as any), undefined);
      assert.equal(getStationById('constructor' as any), undefined);
      assert.equal(getStationById(''), undefined);

      assert.equal(isValidCounterId('CB1142'), true);
      assert.equal(isValidCounterId('__proto__'), false);
      assert.equal(isValidCounterId(''), false);
    });
  });

  describe('2. Hooks Layer Edge Cases (src/hooks/)', () => {
    it('useLiveVoice float32ToPcm16 and pcm16BufferToBase64 handle edge inputs', () => {
      const emptyPcm = float32ToPcm16(new Float32Array(0));
      assert.equal(emptyPcm.length, 0);
      assert.equal(pcm16BufferToBase64(new ArrayBuffer(0)), '');

      const sample = new Float32Array([0, 1, -1, 2, -2, NaN, Infinity]);
      const converted = float32ToPcm16(sample);
      assert.equal(converted.length, 7);
      assert.equal(converted[0], 0);
      assert.equal(converted[1], 32767);
      assert.equal(converted[2], -32768);
      assert.equal(converted[5], 0); // NaN -> 0
      assert.equal(converted[6], 0); // Infinity -> 0

      const buf = converted.buffer;
      const b64 = pcm16BufferToBase64(buf);
      assert.ok(typeof b64 === 'string' && b64.length > 0);
    });

    it('useKeyboardShortcuts isEditableTarget identifies editable elements correctly', () => {
      const inputEl = { tagName: 'INPUT' };
      assert.equal(isEditableTarget(inputEl as any), true);

      const divContentEditable = { tagName: 'DIV', isContentEditable: true };
      assert.equal(isEditableTarget(divContentEditable as any), true);

      const normalDiv = { tagName: 'DIV', getAttribute: () => null, closest: () => null };
      assert.equal(isEditableTarget(normalDiv as any), false);
    });

    it('useFocusTrap tracks active trap depth safely', () => {
      const depth = getActiveFocusTrapDepth();
      assert.equal(typeof depth, 'number');
      assert.ok(depth >= 0);
    });
  });

  describe('3. Server & Data Edge Cases', () => {
    it('server module exports app and constants cleanly', async () => {
      process.env.SKIP_STANDALONE_START = '1';
      const serverMod = await import('../server.ts');
      assert.ok(serverMod.app);
      assert.ok(serverMod.GEMINI_FLASH_MODEL);
    });
  });
});
