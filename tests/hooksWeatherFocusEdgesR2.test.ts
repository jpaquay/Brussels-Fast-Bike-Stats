import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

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
  getRideabilityTier,
  computeRideabilityScore,
  computeBestRideWindow,
  computeCyclistGearTips,
  parseOpenMeteoResponse,
  buildDeterministicFallbackWeather,
  getWeatherCacheStatus,
  resetWeatherCache,
} from '../src/services/weatherEngine';

describe('hooksWeatherFocusEdgesR2 comprehensive offline tests', () => {
  describe('useFocusTrap edge cases', () => {
    it('getActiveFocusTrapDepth returns 0 initially', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
    });

    it('getFocusableElements handles empty or DOM environments safely', () => {
      assert.doesNotThrow(() => {
        if (typeof document !== 'undefined') {
          const div = document.createElement('div');
          const focusables = getFocusableElements(div);
          assert.deepEqual(focusables, []);
        }
      });
    });
  });

  describe('useKeyboardShortcuts edge cases', () => {
    it('isEditableTarget guards form controls and ARIA text roles', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(isEditableTarget(undefined), false);
      assert.equal(isEditableTarget({} as unknown as EventTarget), false);

      const inputEl = {
        tagName: 'INPUT',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'type' ? 'text' : null),
        parentElement: null,
      };
      assert.equal(isEditableTarget(inputEl as unknown as EventTarget), true);

      const ceEl = {
        tagName: 'DIV',
        isContentEditable: true,
        getAttribute: () => null,
        parentElement: null,
      };
      assert.equal(isEditableTarget(ceEl as unknown as EventTarget), true);

      const roleEl = {
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'role' ? 'textbox' : null),
        parentElement: null,
      };
      assert.equal(isEditableTarget(roleEl as unknown as EventTarget), true);

      const cyclicEl: any = {
        tagName: 'SPAN',
        isContentEditable: false,
        getAttribute: () => null,
      };
      cyclicEl.parentElement = cyclicEl;
      assert.equal(isEditableTarget(cyclicEl), false);
    });

    it('shouldIgnoreShortcutEvent handles null, defaultPrevented, IME, and modifiers', () => {
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent(undefined), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', isComposing: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', keyCode: 229 }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', repeat: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', metaKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', altKey: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', shiftKey: true }, { allowShift: false }), true);
    });

    it('resolveAppShortcut resolves valid tab and action keys', () => {
      const action1 = resolveAppShortcut({ key: '1' });
      assert.deepEqual(action1, { type: 'tab', tab: 'dashboard', key: '1' });

      const actionT = resolveAppShortcut({ key: 't' });
      assert.deepEqual(actionT, { type: 'toggle-theme', key: 't' });

      const actionInvalid = resolveAppShortcut({ key: 'invalid' });
      assert.equal(actionInvalid, null);
    });
  });

  describe('weatherEngine edge cases', () => {
    it('getRideabilityTier handles non-finite and boundary scores', () => {
      assert.equal(getRideabilityTier(NaN), 'Challenging');
      assert.equal(getRideabilityTier(Infinity), 'Challenging');
      assert.equal(getRideabilityTier(-10), 'Challenging');
      assert.equal(getRideabilityTier(39), 'Challenging');
      assert.equal(getRideabilityTier(40), 'Breezy/Damp');
      assert.equal(getRideabilityTier(59), 'Breezy/Damp');
      assert.equal(getRideabilityTier(60), 'Good');
      assert.equal(getRideabilityTier(79), 'Good');
      assert.equal(getRideabilityTier(80), 'Optimal');
      assert.equal(getRideabilityTier(100), 'Optimal');
    });

    it('computeRideabilityScore defends against extreme, null, and non-finite inputs', () => {
      const resNull = computeRideabilityScore(null as any);
      assert.ok(typeof resNull.score === 'number');
      assert.ok(resNull.tier);

      const resExtreme = computeRideabilityScore({
        temperature: -100,
        precipitation: 500,
        precipitationProbability: 150,
        windSpeed: 300,
        windGusts: 400,
        weatherCode: 95,
        isDay: false,
      });
      assert.equal(resExtreme.score, 0);
      assert.equal(resExtreme.tier, 'Challenging');
    });

    it('computeBestRideWindow handles empty, single-item, and invalid hourly forecasts', () => {
      assert.equal(computeBestRideWindow([]), null);
      assert.equal(computeBestRideWindow(null as any), null);

      const single = [
        {
          time: '2025-06-01T10:00',
          temperature: 20,
          precipitationProbability: 0,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 15,
          weatherCode: 0,
          isDay: true,
          rideabilityScore: 90,
          rideabilityTier: 'Optimal' as const,
        },
      ];
      const windowSingle = computeBestRideWindow(single);
      assert.ok(windowSingle);
      assert.equal(windowSingle.score, 90);
    });

    it('computeCyclistGearTips handles extremes and weather codes', () => {
      const tipsCold = computeCyclistGearTips(
        {
          temperature: 5,
          apparentTemperature: 2,
          rain: 0,
          precipitation: 0,
          windSpeed: 10,
          windGusts: 15,
          cloudCover: 20,
          weatherCode: 0,
          isDay: true,
        },
        []
      );
      assert.ok(tipsCold.some((t) => t.includes('windproof gloves')));

      const tipsHot = computeCyclistGearTips(
        {
          temperature: 32,
          apparentTemperature: 34,
          rain: 0,
          precipitation: 0,
          windSpeed: 5,
          windGusts: 8,
          cloudCover: 0,
          weatherCode: 0,
          isDay: true,
        },
        []
      );
      assert.ok(tipsHot.some((t) => t.includes('Heat & hydration')));
    });

    it('parseOpenMeteoResponse and fallback weather function correctly', () => {
      const report = parseOpenMeteoResponse(null, 'live', false);
      assert.equal(report.city, 'Brussels, Belgium');
      assert.ok(Array.isArray(report.hourly));

      resetWeatherCache();
      const fallback = buildDeterministicFallbackWeather(Date.now());
      assert.equal(fallback.source, 'fallback');
      assert.ok(fallback.rideabilityScore >= 0);

      const cacheStatus = getWeatherCacheStatus();
      assert.equal(cacheStatus.source, 'cold');
    });
  });
});
