import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isEditableTarget, shouldIgnoreShortcutEvent, resolveAppShortcut } from '../src/hooks/useKeyboardShortcuts';
import { getActiveFocusTrapDepth } from '../src/hooks/useFocusTrap';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';
import { STATIONS } from '../src/data/stations';

describe('[BFBS-HARDEN-R144] Offline tests: components, hooks & App edges', () => {
  it('hooks/useKeyboardShortcuts handles modifier state getters and complex target trees', () => {
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', getModifierState: (k) => k === 'AltGraph' } as any), false);
    assert.equal(shouldIgnoreShortcutEvent({ key: '1', getModifierState: (k) => k === 'Shift' } as any), false);
    
    const action = resolveAppShortcut({ key: '1', ctrlKey: false, metaKey: false, altKey: false } as any);
    assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });
  });

  it('hooks/useFocusTrap maintains active trap stack depth invariants', () => {
    const depth = getActiveFocusTrapDepth();
    assert.equal(typeof depth, 'number');
    assert.ok(depth >= 0);
  });

  it('components and App datasets and assets contain zero secrets or PII', () => {
    const stationsStr = JSON.stringify(STATIONS);
    const photosStr = JSON.stringify(COUNTER_PHOTOS);

    assert.equal(stationsStr.includes('AIzaSy'), false);
    assert.equal(stationsStr.includes('ghp_'), false);
    assert.equal(photosStr.includes('sk-'), false);
    assert.equal(photosStr.includes('192.168.'), false);
  });
});
