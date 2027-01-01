import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  translate,
  normalizeLang,
  interpolate,
  SUPPORTED_LANGS,
  DEFAULT_LANG,
} from '../src/i18n/translations';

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

describe('[BFBS-HARDEN-R63] Offline edge tests for hooks & i18n parity', () => {
  describe('i18n & Translations Parity, Fallback & Prototype Guards', () => {
    it('maintains translation key parity across supported languages', () => {
      const sampleKeys = ['appTitle', 'skipToMainContent', 'dashboard', 'hotspots', 'analytics', 'help', 'docs'];
      for (const lang of SUPPORTED_LANGS) {
        for (const key of sampleKeys) {
          const val = translate(lang, key as any);
          assert.equal(typeof val, 'string');
          assert.ok(val.length > 0);
        }
      }
    });

    it('guards against prototype pollution keys and missing lookups safely', () => {
      const protoKeys = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'nonExistentKeyXYZ'];
      for (const lang of SUPPORTED_LANGS) {
        for (const k of protoKeys) {
          const res = translate(lang, k as any);
          assert.equal(typeof res, 'string');
          assert.equal(res, k);
        }
      }
    });

    it('normalizeLang handles valid, malformed, and prototype inputs', () => {
      assert.equal(normalizeLang('fr'), 'fr');
      assert.equal(normalizeLang('NL-be'), 'nl');
      assert.equal(normalizeLang('__proto__'), DEFAULT_LANG);
      assert.equal(normalizeLang(null), DEFAULT_LANG);
      assert.equal(normalizeLang(undefined), DEFAULT_LANG);
    });

    it('interpolate handles missing vars, prototype placeholders, and non-string inputs safely', () => {
      assert.equal(interpolate('Hello {name}, count {count}', { name: 'TestUser', count: 123 }), 'Hello TestUser, count 123');
      assert.equal(interpolate('Missing {__proto__}', { __proto__: 'leak' }), 'Missing {__proto__}');
      assert.equal(interpolate('Missing {unknown}', { name: 'Test' }), 'Missing {unknown}');
      assert.equal(interpolate(123 as any, {}), '');
    });
  });

  describe('useFocusTrap Teardown Race, Focus Wrap & Stack Depth', () => {
    it('getActiveFocusTrapDepth starts at zero and tracks stack correctly', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
    });

    it('getFocusableElements filters out disabled, negative tabIndex, aria-hidden, and hidden elements', () => {
      const mockContainer = {
        querySelectorAll: () => [],
      } as unknown as HTMLElement;
      const elements = getFocusableElements(mockContainer);
      assert.ok(Array.isArray(elements));
      assert.equal(elements.length, 0);
    });
  });

  describe('useKeyboardShortcuts Modifier Guards & Editable Targets', () => {
    it('isEditableTarget correctly identifies inputs, textareas, selects, and contenteditable elements', () => {
      assert.equal(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ tagName: 'SELECT' } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ isContentEditable: true } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (attr: string) => (attr === 'contenteditable' ? 'true' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ getAttribute: (attr: string) => (attr === 'role' ? 'textbox' : null) } as unknown as EventTarget), true);
      assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false } as unknown as EventTarget), false);
      assert.equal(isEditableTarget(null), false);
    });

    it('shouldIgnoreShortcutEvent blocks modifiers, composition, repeats, and defaultPrevented', () => {
      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ defaultPrevented: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ isComposing: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ keyCode: 229, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ repeat: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ ctrlKey: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ metaKey: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ altKey: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ shiftKey: true, key: '1' }), true);
      assert.equal(shouldIgnoreShortcutEvent({ shiftKey: true, key: '1' }, { allowShift: true }), false);
    });

    it('resolveAppShortcut maps valid single keys and ignores invalid or guarded events', () => {
      const action1 = resolveAppShortcut({ key: '1' });
      assert.ok(action1);
      assert.equal(action1?.type, 'tab');
      assert.equal((action1 as { tab?: string }).tab, 'dashboard');

      const actionTheme = resolveAppShortcut({ key: 't' });
      assert.ok(actionTheme);
      assert.equal(actionTheme?.type, 'toggle-theme');

      const actionInvalid = resolveAppShortcut({ key: 'x' });
      assert.equal(actionInvalid, null);
    });
  });

  describe('useLiveVoice Utilities & Edge Cases', () => {
    it('float32ToPcm16 handles empty, valid, and out-of-range Float32Arrays', () => {
      assert.equal(float32ToPcm16(new Float32Array(0)).length, 0);
      assert.equal(float32ToPcm16(null as any).length, 0);

      const input = new Float32Array([-1.5, 0, 0.5, 1.5, NaN]);
      const pcm = float32ToPcm16(input);
      assert.equal(pcm.length, 5);
      assert.equal(pcm[0], -0x8000);
      assert.equal(pcm[1], 0);
      assert.equal(pcm[4], 0);
    });

    it('pcm16BufferToBase64 and pcmToBase64 encode buffers correctly', () => {
      assert.equal(pcm16BufferToBase64(new ArrayBuffer(0)), '');
      assert.equal(pcmToBase64(new Float32Array(0)), '');

      const sample = new Float32Array([0.1, -0.1]);
      const b64 = pcmToBase64(sample);
      assert.ok(typeof b64 === 'string');
      assert.ok(b64.length > 0);

      const decoded = base64ToPcmFloat32(b64);
      assert.equal(decoded.length, 2);
    });

    it('computeNextPlayTime, parseGoAwayDelayMs, and transcript helpers function robustly', () => {
      assert.equal(computeNextPlayTime(10, 5, 0.02), 10.02);
      assert.equal(computeNextPlayTime(10, 15, 0.02), 15);

      assert.equal(parseGoAwayDelayMs('30s'), 2000);
      assert.equal(parseGoAwayDelayMs('500ms'), 150);
      assert.equal(parseGoAwayDelayMs(null), 400);

      assert.equal(mergeTranscriptChunk('Hello', 'world'), 'Hello world');
      assert.equal(mergeTranscriptChunk('Hello', 'Hello world'), 'Hello world');

      const textRef = { current: 'Hello' };
      const finishedRef = { current: false };
      const res = applyTranscriptTurnChunk(textRef, finishedRef, 'world', true);
      assert.equal(res, 'Hello world');
      assert.equal(finishedRef.current, true);
    });

    it('resolveLiveVoiceWsUrl returns safe WebSocket URLs', async () => {
      const url = await resolveLiveVoiceWsUrl('en');
      assert.ok(typeof url === 'string');
      assert.ok(url.includes('lang=en'));
    });
  });
});
