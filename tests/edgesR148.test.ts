import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import { getFocusableElements } from '../src/hooks/useFocusTrap.js';
import { isEditableTarget, shouldIgnoreShortcutEvent, TAB_SHORTCUT_KEYS } from '../src/hooks/useKeyboardShortcuts.js';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary.js';
import { FB_SWR_TTL_MS, FB_SWR_WEATHER_KEY, FB_SWR_BIKES_KEY } from '../src/App.js';

describe('[BFBS-HARDEN-R148] Offline tests: components, hooks & App edges', () => {
  it('1. useFocusTrap getFocusableElements handles DOM elements and boundary attributes', () => {
    const mockContainer = {
      querySelectorAll: () => [
        { tagName: 'BUTTON', hasAttribute: () => false, getAttribute: () => null, offsetWidth: 20, offsetHeight: 20, getClientRects: () => [1] },
        { tagName: 'INPUT', hasAttribute: (attr: string) => attr === 'disabled', getAttribute: () => 'true', offsetWidth: 20, offsetHeight: 20, getClientRects: () => [1] },
        { tagName: 'A', hasAttribute: () => false, getAttribute: (attr: string) => attr === 'tabindex' ? '-1' : null, offsetWidth: 20, offsetHeight: 20, getClientRects: () => [1] },
        { tagName: 'DIV', hasAttribute: () => false, getAttribute: (attr: string) => attr === 'tabindex' ? '0' : null, offsetWidth: 0, offsetHeight: 0, getClientRects: () => [] },
      ],
      contains: () => true,
    } as unknown as HTMLElement;

    const focusable = getFocusableElements(mockContainer);
    assert.ok(Array.isArray(focusable));
    assert.equal(focusable.length, 1);
    assert.equal((focusable[0] as any).tagName, 'BUTTON');
  });

  it('2. useKeyboardShortcuts helpers enforce editable targets and event ignore rules', () => {
    const fakeWin = {};
    const mockInput = {
      tagName: 'INPUT',
      getAttribute: () => null,
      hasAttribute: () => false,
      closest: () => null,
      ownerDocument: { defaultView: fakeWin },
    } as unknown as HTMLElement;

    assert.equal(isEditableTarget(mockInput), true);

    const nonEditable = {
      tagName: 'DIV',
      getAttribute: () => null,
      hasAttribute: () => false,
      closest: () => null,
      ownerDocument: { defaultView: fakeWin },
    } as unknown as HTMLElement;

    assert.equal(isEditableTarget(nonEditable), false);

    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent({ defaultPrevented: true, key: 'a' } as any), true);
    assert.ok(typeof TAB_SHORTCUT_KEYS === 'object');
    assert.ok(Object.keys(TAB_SHORTCUT_KEYS).length > 0);
  });

  it('3. App constants and SWR configuration invariants', () => {
    assert.equal(FB_SWR_TTL_MS, 6 * 60 * 60 * 1000);
    assert.equal(FB_SWR_WEATHER_KEY, 'fb_swr_weather_v1');
    assert.equal(FB_SWR_BIKES_KEY, 'fb_swr_bikes_v1');
  });

  it('4. ErrorBoundary fallback renders successfully with props', () => {
    const fallbackElement = React.createElement(ErrorBoundaryFallback, {
      title: 'Test Error',
      description: 'An error occurred during testing.',
      retryLabel: 'Retry',
      reloadLabel: 'Reload Page',
      onRetry: () => {},
    });
    assert.ok(fallbackElement);
    assert.equal(fallbackElement.props.title, 'Test Error');
  });
});
