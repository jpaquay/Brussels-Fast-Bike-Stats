import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSeasonalMultiplier,
  classifySurgeStatus,
} from '../src/services/corridorIntelligence';
import {
  resolveInitialLang,
} from '../src/i18n/useI18n';
import {
  isEditableTarget,
} from '../src/hooks/useKeyboardShortcuts';
import {
  getActiveFocusTrapDepth,
} from '../src/hooks/useFocusTrap';

describe('[BFBS-EDGES-R42] Offline TS edge tests for uncovered pure helpers', () => {
  it('corridorIntelligence seasonal multiplier and surge classification handle edge inputs', () => {
    // Seasonal multiplier index bounds and wrapping
    assert.equal(getSeasonalMultiplier(0), 0.72);
    assert.equal(getSeasonalMultiplier(11), 0.76);
    assert.equal(getSeasonalMultiplier(12), 0.72); // wraps to 0
    assert.equal(getSeasonalMultiplier(-1), 0.76); // wraps to 11
    assert.equal(getSeasonalMultiplier(NaN), 1);
    assert.equal(getSeasonalMultiplier(Infinity), 1);
    assert.equal(getSeasonalMultiplier(3.9), 1.04); // floor truncation to April (3)

    // Surge status classification thresholds
    assert.equal(classifySurgeStatus(30), 'surge');
    assert.equal(classifySurgeStatus(25), 'surge');
    assert.equal(classifySurgeStatus(24.9), 'elevated');
    assert.equal(classifySurgeStatus(10), 'elevated');
    assert.equal(classifySurgeStatus(5), 'normal');
    assert.equal(classifySurgeStatus(0), 'normal');
    assert.equal(classifySurgeStatus(-19.9), 'normal');
    assert.equal(classifySurgeStatus(-20), 'quiet');
    assert.equal(classifySurgeStatus(-50), 'quiet');
    assert.equal(classifySurgeStatus(NaN), 'normal');
    assert.equal(classifySurgeStatus(Infinity), 'normal');
  });

  it('i18n resolveInitialLang handles missing and fallback environments safely', () => {
    // In node test environment without browser globals, defaults to DEFAULT_LANG ('en')
    const lang = resolveInitialLang();
    assert.equal(typeof lang, 'string');
    assert.ok(['en', 'fr', 'nl'].includes(lang));
  });

  it('keyboard shortcuts isEditableTarget detects form controls and editable ARIA roles', () => {
    // Null/undefined target
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);

    // Mock element with editable tagName
    const inputEl = { tagName: 'INPUT', parentElement: null };
    assert.equal(isEditableTarget(inputEl as any), true);

    const textareaEl = { tagName: 'TEXTAREA', parentElement: null };
    assert.equal(isEditableTarget(textareaEl as any), true);

    const selectEl = { tagName: 'SELECT', parentElement: null };
    assert.equal(isEditableTarget(selectEl as any), true);

    // Non-editable element
    const divEl = { tagName: 'DIV', isContentEditable: false, parentElement: null, getAttribute: () => null };
    assert.equal(isEditableTarget(divEl as any), false);

    // Contenteditable element
    const editableDiv = {
      tagName: 'DIV',
      isContentEditable: true,
      parentElement: null,
      getAttribute: () => 'true',
    };
    assert.equal(isEditableTarget(editableDiv as any), true);

    // ARIA textbox role element
    const ariaTextbox = {
      tagName: 'DIV',
      isContentEditable: false,
      parentElement: null,
      getAttribute: (name: string) => (name === 'role' ? 'textbox' : null),
    };
    assert.equal(isEditableTarget(ariaTextbox as any), true);
  });

  it('focusTrap getActiveFocusTrapDepth returns non-negative stack depth', () => {
    const depth = getActiveFocusTrapDepth();
    assert.equal(typeof depth, 'number');
    assert.ok(depth >= 0);
  });
});
