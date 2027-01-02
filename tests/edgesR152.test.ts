import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// App cache & URL helpers
import {
  FB_SWR_TTL_MS,
  FB_SWR_MAX_FUTURE_SKEW_MS,
  FB_SWR_WEATHER_KEY,
  FB_SWR_BIKES_KEY,
  isValidWeatherCachePayload,
  isValidBikesCachePayload,
  readSwrCache,
  writeSwrCache,
  parseUrlFilterParams,
  parseTabFromUrl,
  sanitizeStationParam,
  resolvePrimaryCompareId,
  parseFilterStateFromUrl,
  isModifiedNavigationClick,
} from '../src/App';

// Hooks helpers
import {
  getActiveFocusTrapDepth,
  getFocusableElements,
} from '../src/hooks/useFocusTrap';
import {
  TAB_SHORTCUT_KEYS,
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
} from '../src/hooks/useKeyboardShortcuts';
import {
  float32ToPcm16,
  pcm16BufferToBase64,
  pcmToBase64,
  base64ToPcmFloat32,
  computeNextPlayTime,
  parseGoAwayDelayMs,
  mergeTranscriptChunk,
  applyTranscriptTurnChunk,
  resolveLiveVoiceWsUrl,
} from '../src/hooks/useLiveVoice';

// Components
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';
import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';

describe('[BFBS-HARDEN-R152] Milestone offline tests: components, hooks & App edges', () => {
  it('1. App SWR cache validation and URL filter/tab parsing edge cases', () => {
    assert.equal(FB_SWR_TTL_MS, 6 * 60 * 60 * 1000);
    assert.equal(FB_SWR_MAX_FUTURE_SKEW_MS, 5 * 60 * 1000);
    assert.equal(FB_SWR_WEATHER_KEY, 'fb_swr_weather_v1');

    // Cache payload validation
    assert.equal(isValidWeatherCachePayload(null), false);
    assert.equal(isValidWeatherCachePayload({ temp: 15 }), false);

    // Valid weather payload shape check
    const validWeather = {
      temperature: 18.5,
      rideabilityScore: 85,
      condition: 'partly-cloudy',
      windSpeed: 12,
    };
    assert.equal(isValidWeatherCachePayload(validWeather), true);

    const validBikes = {
      timestamp: Date.now(),
      data: { ST01: { count: 120 } },
      observedAt: null,
    };
    assert.equal(isValidBikesCachePayload(validBikes), true);
    assert.equal(isValidBikesCachePayload(null), false);

    // URL parameter parsing
    const params = parseUrlFilterParams('?station=CB1101&corridor=pentagon&mode=live');
    assert.equal(params.get('station'), 'CB1101');
    assert.equal(params.get('corridor'), 'pentagon');

    // Tab parsing
    assert.equal(parseTabFromUrl('/analytics', ''), 'analytics');
    assert.equal(parseTabFromUrl('/help', ''), 'help');
    assert.equal(parseTabFromUrl('/docs', ''), 'docs');
    assert.equal(parseTabFromUrl('/', '#hotspots'), 'hotspots');
    assert.equal(parseTabFromUrl('/unknown', ''), 'dashboard');

    // Station sanitization
    assert.equal(sanitizeStationParam('CB1101'), 'CB1101');
    assert.equal(sanitizeStationParam(null), '');
    assert.equal(sanitizeStationParam('   '), '');

    // Primary compare id resolution
    const resolved = resolvePrimaryCompareId('CB1101', 'CB1102');
    assert.equal(resolved, 'CB1101');
    assert.equal(resolvePrimaryCompareId('', 'CB1142'), 'CB1101');

    // Navigation click check
    const clickEvent = {
      button: 0,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
    };
    assert.equal(isModifiedNavigationClick(clickEvent as any), false);
    assert.equal(isModifiedNavigationClick({ ...clickEvent, metaKey: true } as any), true);
  });

  it('2. Hooks/useFocusTrap and useKeyboardShortcuts robustness edges', () => {
    assert.equal(typeof getActiveFocusTrapDepth(), 'number');

    // Focusable elements on null/empty container
    assert.deepEqual(getFocusableElements(null as any), []);

    // Keyboard shortcuts & editable target checks
    assert.equal(isEditableTarget({ tagName: 'INPUT' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as any), true);
    assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false } as any), false);

    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'INPUT' } } as any), true);
    assert.equal(shouldIgnoreShortcutEvent({ target: { tagName: 'BUTTON' } } as any), false);

    assert.ok(TAB_SHORTCUT_KEYS.dashboard);
    assert.ok(TAB_SHORTCUT_KEYS.analytics);

    // Resolve app shortcut
    const shortcutEv = { key: '1', altKey: false, ctrlKey: false, metaKey: false, target: { tagName: 'BUTTON' } };
    const action = resolveAppShortcut(shortcutEv as any);
    assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });
  });

  it('3. Hooks/useLiveVoice audio conversion & chunk merging edges', () => {
    const floatArr = new Float32Array([0.0, 0.5, -0.5, 1.0, -1.0]);
    const pcm16 = float32ToPcm16(floatArr);
    assert.equal(pcm16.length, 5);

    const b64 = pcmToBase64(floatArr);
    assert.ok(typeof b64 === 'string' && b64.length > 0);

    const roundtrip = base64ToPcmFloat32(b64);
    assert.equal(roundtrip.length, floatArr.length);

    // Compute next play time
    const nextTime = computeNextPlayTime(100.0, 1.5, 0.02);
    assert.ok(nextTime >= 100.0);

    // Go away delay parsing
    assert.equal(parseGoAwayDelayMs(null), 400);
    assert.equal(parseGoAwayDelayMs('invalid'), 400);
    assert.ok(parseGoAwayDelayMs('10s') > 0);

    // Transcript merging & chunking
    assert.equal(mergeTranscriptChunk('Hello', ' world'), 'Hello world');
    assert.equal(mergeTranscriptChunk('', 'Start'), 'Start');
  });

  it('4. Components static rendering: ErrorBoundary and static tabs', () => {
    const ebMarkup = renderToStaticMarkup(
      React.createElement(ErrorBoundary, null, React.createElement('div', null, 'Operational'))
    );
    assert.ok(ebMarkup.includes('Operational'));

    const fallbackMarkup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Error Title',
        description: 'Error Description',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        onRetry: () => {},
      })
    );
    assert.ok(fallbackMarkup.includes('Error Title'));
    assert.ok(fallbackMarkup.includes('role="alert"'));

    const helpTabMarkup = renderToStaticMarkup(
      React.createElement(HelpTab, null)
    );
    assert.ok(helpTabMarkup.length > 0);

    const docsTabMarkup = renderToStaticMarkup(
      React.createElement(DocsTab, null)
    );
    assert.ok(docsTabMarkup.length > 0);
  });
});
