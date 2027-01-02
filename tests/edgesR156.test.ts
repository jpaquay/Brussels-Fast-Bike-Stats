import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  useFocusTrap,
  getActiveFocusTrapDepth,
  getFocusableElements,
} from '../src/hooks/useFocusTrap';
import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
  TAB_SHORTCUT_KEYS,
} from '../src/hooks/useKeyboardShortcuts';
import {
  resolveLiveVoiceWsUrl,
  INPUT_SAMPLE_RATE,
  OUTPUT_SAMPLE_RATE,
  WORKLET_MODULE_URL,
  WORKLET_PROCESSOR_NAME,
} from '../src/hooks/useLiveVoice';

describe('[BFBS-HARDEN-R156] Offline tests: hooks, components & pages edges', () => {
  describe('1. useFocusTrap Hook Edge Invariants', () => {
    it('initial focus trap depth is zero', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
    });

    it('getFocusableElements handles null/undefined/non-element nodes safely', () => {
      assert.doesNotThrow(() => {
        const els = getFocusableElements(null as any);
        assert.deepEqual(els, []);
      });
      assert.doesNotThrow(() => {
        const els = getFocusableElements({} as any);
        assert.deepEqual(els, []);
      });
    });
  });

  describe('2. useKeyboardShortcuts Hook Edge Invariants', () => {
    it('isEditableTarget correctly identifies inputs, textareas, and contenteditable elements', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(isEditableTarget(undefined), false);

      const standardInput = {
        tagName: 'INPUT',
        isContentEditable: false,
        getAttribute: () => null,
        parentElement: null,
      };
      assert.equal(isEditableTarget(standardInput as any), true);

      const contentEditableDiv = {
        tagName: 'DIV',
        isContentEditable: true,
        getAttribute: () => null,
        parentElement: null,
      };
      assert.equal(isEditableTarget(contentEditableDiv as any), true);

      const textboxRole = {
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'role' ? 'textbox' : null),
        parentElement: null,
      };
      assert.equal(isEditableTarget(textboxRole as any), true);
    });

    it('shouldIgnoreShortcutEvent filters modifier keys, composition, and defaultPrevented', () => {
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', isComposing: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', keyCode: 229 }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', repeat: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', metaKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', altKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', shiftKey: true }, { allowShift: false }), true);
    });

    it('resolveAppShortcut maps shortcut keys correctly to tabs and actions', () => {
      assert.deepEqual(resolveAppShortcut({ key: '1' }), { type: 'tab', tab: 'dashboard', key: '1' });
      assert.deepEqual(resolveAppShortcut({ key: '2' }), { type: 'tab', tab: 'hotspots', key: '2' });
      assert.deepEqual(resolveAppShortcut({ key: 't' }), { type: 'toggle-theme', key: 't' });
      assert.deepEqual(resolveAppShortcut({ key: 's' }), { type: 'open-share', key: 's' });
      assert.equal(resolveAppShortcut({ key: 'z' }), null);
      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
      assert.equal(TAB_SHORTCUT_KEYS.hotspots, '2');
    });
  });

  describe('3. useLiveVoice Constants & URL Resolution Edges', () => {
    it('exposes correct sample rates and worklet constants', () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      assert.equal(OUTPUT_SAMPLE_RATE, 24000);
      assert.equal(WORKLET_MODULE_URL, '/pcm-capture-worklet.js');
      assert.equal(WORKLET_PROCESSOR_NAME, 'pcm-capture-processor');
    });

    it('resolveLiveVoiceWsUrl returns correct fallback URLs without network errors', async () => {
      const url = await resolveLiveVoiceWsUrl('en');
      assert.ok(typeof url === 'string');
      assert.ok(url.includes('live'));
      assert.ok(url.includes('lang=en'));
    });
  });
});
