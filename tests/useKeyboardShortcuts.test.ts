import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
  useAppKeyboardShortcuts,
  TAB_SHORTCUT_KEYS,
  type KeyboardEventLike,
  type AppShortcutAction,
} from '../src/hooks/useKeyboardShortcuts';

describe('useKeyboardShortcuts helpers & hook', () => {
  describe('isEditableTarget', () => {
    it('returns true for form control tags (INPUT, TEXTAREA, SELECT)', () => {
      assert.equal(isEditableTarget({ tagName: 'input' } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ tagName: 'select' } as unknown as EventTarget), true);
    });

    it('returns true when isContentEditable is true', () => {
      assert.equal(isEditableTarget({ isContentEditable: true } as unknown as EventTarget), true);
    });

    it('returns true for contenteditable attribute variants', () => {
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'contenteditable' ? '' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'contenteditable' ? 'PLAINTEXT-ONLY' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null) } as unknown as EventTarget), false);
    });

    it('returns true for ARIA editable roles', () => {
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'role' ? 'textbox' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'role' ? 'combobox' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'role' ? 'searchbox' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (name: string) => (name === 'role' ? 'spinbutton' : null) } as unknown as EventTarget), true);
    });

    it('returns true when closest() matches editable selector', () => {
      const el = {
        tagName: 'DIV',
        closest: (selector: string) => (selector.includes('input') ? { tagName: 'INPUT' } : null),
      };
      assert.equal(isEditableTarget(el as unknown as EventTarget), true);
    });

    it('handles parentElement traversal for non-Element nodes', () => {
      const parent = { tagName: 'INPUT', parentElement: null };
      const textNode = { parentElement: parent };
      assert.equal(isEditableTarget(textNode as unknown as EventTarget), true);
    });

    it('guards against cyclic parent references and throwing closest()', () => {
      const cyclic: Record<string, unknown> = { tagName: 'DIV' };
      cyclic.parentElement = cyclic;
      assert.equal(isEditableTarget(cyclic as unknown as EventTarget), false);

      const throwingEl = {
        tagName: 'DIV',
        closest: () => {
          throw new Error('Invalid selector');
        },
      };
      assert.equal(isEditableTarget(throwingEl as unknown as EventTarget), false);
    });

    it('returns false for ordinary non-editable elements', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(isEditableTarget(undefined), false);
      assert.equal(isEditableTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
    });
  });

  describe('shouldIgnoreShortcutEvent', () => {
    it('ignores null, undefined, or non-object events', () => {
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent(undefined), true);
      assert.equal(shouldIgnoreShortcutEvent('keydown' as unknown as KeyboardEventLike), true);
    });

    it('ignores defaultPrevented events', () => {
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
    });

    it('ignores IME composition and keyCode 229', () => {
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', isComposing: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', keyCode: 229 }), true);
    });

    it('ignores repeat events', () => {
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', repeat: true }), true);
    });

    it('ignores modifier keys (ctrl, meta, alt)', () => {
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', metaKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', altKey: true }), true);
    });

    it('handles shiftKey according to allowShift option', () => {
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', shiftKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', shiftKey: true }, { allowShift: true }), false);
    });

    it('ignores events originating from editable composedPath origin or target', () => {
      const inputEl = { tagName: 'INPUT' };
      assert.equal(
        shouldIgnoreShortcutEvent({
          key: '1',
          target: { tagName: 'DIV' } as unknown as EventTarget,
          composedPath: () => [inputEl as unknown as EventTarget, { tagName: 'BODY' } as unknown as EventTarget],
        }),
        true,
      );

      assert.equal(
        shouldIgnoreShortcutEvent({
          key: '1',
          target: { tagName: 'INPUT' } as unknown as EventTarget,
        }),
        true,
      );
    });
  });

  describe('resolveAppShortcut', () => {
    it('maps tab shortcut keys 1-5 correctly', () => {
      assert.deepEqual(resolveAppShortcut({ key: '1' }), { type: 'tab', tab: 'dashboard', key: '1' });
      assert.deepEqual(resolveAppShortcut({ key: '2' }), { type: 'tab', tab: 'hotspots', key: '2' });
      assert.deepEqual(resolveAppShortcut({ key: '3' }), { type: 'tab', tab: 'analytics', key: '3' });
      assert.deepEqual(resolveAppShortcut({ key: '4' }), { type: 'tab', tab: 'help', key: '4' });
      assert.deepEqual(resolveAppShortcut({ key: '5' }), { type: 'tab', tab: 'docs', key: '5' });
    });

    it('maps action shortcut keys t, g, s case-insensitively', () => {
      assert.deepEqual(resolveAppShortcut({ key: 't' }), { type: 'toggle-theme', key: 't' });
      assert.deepEqual(resolveAppShortcut({ key: 'T' }), { type: 'toggle-theme', key: 't' });
      assert.deepEqual(resolveAppShortcut({ key: 'g' }), { type: 'toggle-chat', key: 'g' });
      assert.deepEqual(resolveAppShortcut({ key: 's' }), { type: 'open-share', key: 's' });
    });

    it('returns null for multi-character keys or unbound keys', () => {
      assert.equal(resolveAppShortcut({ key: 'Enter' }), null);
      assert.equal(resolveAppShortcut({ key: '' }), null);
      assert.equal(resolveAppShortcut({ key: 'x' }), null);
    });

    it('returns null when event should be ignored', () => {
      assert.equal(resolveAppShortcut({ key: '1', ctrlKey: true }), null);
    });
  });

  describe('TAB_SHORTCUT_KEYS constant', () => {
    it('contains expected tab mappings', () => {
      assert.equal(TAB_SHORTCUT_KEYS.dashboard, '1');
      assert.equal(TAB_SHORTCUT_KEYS.hotspots, '2');
      assert.equal(TAB_SHORTCUT_KEYS.analytics, '3');
      assert.equal(TAB_SHORTCUT_KEYS.help, '4');
      assert.equal(TAB_SHORTCUT_KEYS.docs, '5');
    });
  });
});
