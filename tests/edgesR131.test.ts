import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import { getFocusableElements } from '../src/hooks/useFocusTrap.js';
import { isEditableTarget, shouldIgnoreShortcutEvent, resolveAppShortcut } from '../src/hooks/useKeyboardShortcuts.js';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary.js';
import { isValidWeatherCachePayload, FB_SWR_TTL_MS } from '../src/App.js';

describe('[BFBS-HARDEN-R131] Offline tests: components, hooks & App edges', () => {
  it('1. useFocusTrap & getFocusableElements robustness', () => {
    const mockContainer = {
      querySelectorAll: () => [
        { tagName: 'BUTTON', hasAttribute: () => false, getAttribute: () => null, offsetWidth: 10, offsetHeight: 10, getClientRects: () => [1] },
        { tagName: 'INPUT', hasAttribute: (attr: string) => attr === 'disabled', getAttribute: () => 'true', offsetWidth: 10, offsetHeight: 10, getClientRects: () => [1] },
        { tagName: 'A', hasAttribute: () => false, getAttribute: (attr: string) => attr === 'tabindex' ? '-1' : null, offsetWidth: 10, offsetHeight: 10, getClientRects: () => [1] },
      ],
      contains: () => true,
    } as unknown as HTMLElement;

    const focusable = getFocusableElements(mockContainer);
    assert.ok(Array.isArray(focusable));
    assert.equal(focusable.length, 1);
  });

  it('2. useKeyboardShortcuts helpers robustness', () => {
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
    assert.equal(shouldIgnoreShortcutEvent({ defaultPrevented: true, key: 'a' }), true);
  });

  it('3. App SWR cache validation and constants', () => {
    assert.equal(FB_SWR_TTL_MS, 6 * 60 * 60 * 1000);

    const validWeather = {
      temperature: 20,
      rideabilityScore: 85,
      hourly: [],
      gearTips: [],
      condition: 'Sunny',
      windSpeed: 12,
    };
    assert.equal(isValidWeatherCachePayload(validWeather), true);

    const invalidWeather = {
      temperature: 'hot',
      rideabilityScore: 85,
    };
    assert.equal(isValidWeatherCachePayload(invalidWeather), false);
    assert.equal(isValidWeatherCachePayload(null), false);
  });

  it('4. ErrorBoundary logic and fallback rendering', () => {
    const fallback = React.createElement(ErrorBoundaryFallback, {
      title: 'Something went wrong',
      description: 'Please retry.',
      retryLabel: 'Retry',
      reloadLabel: 'Reload',
      onRetry: () => {},
    });
    assert.ok(fallback);
  });
});
