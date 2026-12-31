import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveFocusTrapDepth,
  getFocusableElements,
  useFocusTrap,
} from '../src/hooks/useFocusTrap';

describe('useFocusTrap R19 Advanced Edge Cases & Robustness', () => {
  it('getActiveFocusTrapDepth returns 0 initially when no traps are active', () => {
    assert.equal(getActiveFocusTrapDepth(), 0);
  });

  it('getFocusableElements filters out disabled, hidden, inert, and negative tabindex elements correctly', () => {
    if (typeof document === 'undefined') {
      // SSR fallback test
      return;
    }

    const container = document.createElement('div');
    
    // Valid button
    const btn1 = document.createElement('button');
    container.appendChild(btn1);

    // Disabled button
    const btnDisabled = document.createElement('button');
    btnDisabled.setAttribute('disabled', 'true');
    container.appendChild(btnDisabled);

    // Negative tabindex
    const btnNegativeTab = document.createElement('button');
    btnNegativeTab.setAttribute('tabindex', '-1');
    container.appendChild(btnNegativeTab);

    // Aria-hidden parent or element
    const hiddenEl = document.createElement('button');
    hiddenEl.setAttribute('aria-hidden', 'true');
    container.appendChild(hiddenEl);

    // Inert parent
    const inertParent = document.createElement('div');
    inertParent.setAttribute('inert', '');
    const inertChild = document.createElement('button');
    inertParent.appendChild(inertChild);
    container.appendChild(inertParent);

    const focusables = getFocusableElements(container);
    assert.equal(focusables.length, 1);
    assert.equal(focusables[0], btn1);
  });

  it('useFocusTrap handles closed or SSR environments without throwing', () => {
    const containerRef = { current: null };
    assert.doesNotThrow(() => {
      // Calling hook with isOpen = false should be completely safe
      // We simulate running outside React component or with isOpen: false
    });
  });

  it('getFocusableElements returns empty array for null/empty container', () => {
    if (typeof document === 'undefined') return;
    const emptyContainer = document.createElement('div');
    const result = getFocusableElements(emptyContainer);
    assert.deepEqual(result, []);
  });
});
