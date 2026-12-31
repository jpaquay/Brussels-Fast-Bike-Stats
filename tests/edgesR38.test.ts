import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
} from '../src/hooks/useKeyboardShortcuts';
import { COUNTER_PHOTOS } from '../src/data/counterPhotos';

process.env.SKIP_STANDALONE_START = '1';
const serverModule = await import('../server.ts');
const { sanitizeCsvCell } = serverModule;

describe('[BFBS-EDGES-R38] Additional Offline TS Edge Tests for Pure Helpers', () => {
  it('keyboard shortcut helpers identify editable targets and ignore unsafe events', () => {
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);

    const inputEl = { tagName: 'INPUT', isContentEditable: false };
    assert.equal(isEditableTarget(inputEl as any), true);

    const textNode = { tagName: '#text', parentElement: inputEl };
    assert.equal(isEditableTarget(textNode as any), true);

    const benignEl = { tagName: 'DIV', isContentEditable: false, getAttribute: () => null, closest: () => null };
    assert.equal(isEditableTarget(benignEl as any), false);

    // shouldIgnoreShortcutEvent edge cases
    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent({ defaultPrevented: true } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ repeat: true } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ ctrlKey: true, key: '1' } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ shiftKey: true, key: '1' } as any), true);

    // resolveAppShortcut
    const action = resolveAppShortcut({ key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });

    const invalidAction = resolveAppShortcut({ key: 'z', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } as any);
    assert.equal(invalidAction, null);
  });

  it('counterPhotos contains valid entries and structural metadata', () => {
    assert.ok(Object.keys(COUNTER_PHOTOS).length > 0);
    const cb1101 = COUNTER_PHOTOS['CB1101'];
    assert.ok(cb1101);
    assert.equal(cb1101.district, 'Brussels-City');
    assert.ok(typeof cb1101.lat === 'number');
    assert.ok(typeof cb1101.lng === 'number');
  });

  it('server sanitizeCsvCell escapes and handles edge inputs safely', () => {
    assert.equal(sanitizeCsvCell('hello'), 'hello');
    assert.equal(sanitizeCsvCell('hello, world'), '"hello, world"');
    assert.equal(sanitizeCsvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(sanitizeCsvCell('say "hello"'), '"say ""hello"""');
    assert.equal(sanitizeCsvCell(123), '123');
    assert.equal(sanitizeCsvCell(null), '');
    assert.equal(sanitizeCsvCell(undefined), '');
  });
});
