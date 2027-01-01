import { useEffect, useRef } from 'react';
import { getActiveFocusTrapDepth } from './useFocusTrap';

export type ShortcutTab = 'dashboard' | 'hotspots' | 'analytics' | 'help' | 'docs';

export type AppShortcutAction =
  | { type: 'tab'; tab: ShortcutTab; key: string }
  | { type: 'toggle-theme'; key: 't' }
  | { type: 'toggle-chat'; key: 'g' }
  | { type: 'open-share'; key: 's' };

export const TAB_SHORTCUT_KEYS: Readonly<Record<ShortcutTab, string>> = {
  dashboard: '1',
  hotspots: '2',
  analytics: '3',
  help: '4',
  docs: '5',
};

const KEY_TO_TAB: Readonly<Record<string, ShortcutTab>> = {
  '1': 'dashboard',
  '2': 'hotspots',
  '3': 'analytics',
  '4': 'help',
  '5': 'docs',
};

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_ROLES = new Set(['textbox', 'combobox', 'searchbox', 'spinbutton']);
const NON_CONTENTEDITABLE_SELECTOR =
  'input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]';

export interface KeyboardEventLike {
  key: string;
  keyCode?: number;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
  composedPath?: () => EventTarget[];
  getModifierState?: (keyArg: string) => boolean;
}

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  parentElement?: EventTarget | null;
  parentNode?: EventTarget | null;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

function hasExplicitContentEditableFalse(node: EventTarget | null | undefined): boolean {
  if (!node || typeof node !== 'object') return false;
  const el = node as ElementLike;
  if (typeof el.getAttribute !== 'function') return false;
  try {
    const contentEditable = el.getAttribute('contenteditable');
    return typeof contentEditable === 'string' && contentEditable.trim().toLowerCase() === 'false';
  } catch {
    return false;
  }
}

/**
 * Return true when the keyboard event originated from a form control, editable
 * region, or ARIA text-entry widget where single-key shortcuts must not fire.
 */
export function isEditableTarget(
  target: EventTarget | null | undefined,
  options?: { ignoreContentEditable?: boolean },
): boolean {
  let current: EventTarget | null | undefined = target;
  const visited = new Set<object>();
  let sawContentEditableFalse = Boolean(options?.ignoreContentEditable);

  while (current && typeof current === 'object') {
    if (visited.has(current)) return false;
    visited.add(current);

    const el = current as ElementLike;

    try {
      if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
        return true;
      }
    } catch {
      // Ignore hostile or cross-origin tagName getters
    }
    try {
      if (el.isContentEditable === true && !sawContentEditableFalse) {
        return true;
      }
    } catch {
      // Ignore hostile or cross-origin isContentEditable getters
    }
    if (typeof el.getAttribute === 'function') {
      try {
        const contentEditable = el.getAttribute('contenteditable');
        if (typeof contentEditable === 'string') {
          const normalized = contentEditable.trim().toLowerCase();
          if (normalized === 'false') {
            sawContentEditableFalse = true;
          } else if (
            !sawContentEditableFalse &&
            (normalized === '' || normalized === 'true' || normalized === 'plaintext-only')
          ) {
            return true;
          }
        }
        const role = el.getAttribute('role');
        if (typeof role === 'string' && EDITABLE_ROLES.has(role.trim().toLowerCase())) {
          return true;
        }
      } catch {
        // Ignore getAttribute errors in synthetic or cross-origin DOM nodes
      }
    }
    const nextParent = (() => {
      try {
        return el.parentElement ?? el.parentNode;
      } catch {
        return undefined;
      }
    })();

    if (typeof el.closest === 'function') {
      try {
        if (el.closest(NON_CONTENTEDITABLE_SELECTOR)) return true;
        // Only fall back to closest(EDITABLE_SELECTOR) when we cannot continue
        // walking parent nodes ourselves, so a contenteditable="false" island
        // nested inside contenteditable="true" is never bypassed.
        if (!sawContentEditableFalse && !nextParent && el.closest(EDITABLE_SELECTOR)) {
          return true;
        }
      } catch {
        // Ignore selector errors in synthetic DOM mocks
      }
    }
    // Continue walking parentElement (falling back to parentNode for non-Element
    // nodes in synthetic mocks) and case/whitespace-padded attributes that CSS
    // attribute selectors may miss.
    current = nextParent;
  }

  return false;
}

/**
 * Guard helper for single-key shortcuts so browser combos, IME composition,
 * repeated keys, already-handled events, Shadow DOM inputs, and text inputs
 * are never hijacked.
 */
export function shouldIgnoreShortcutEvent(
  event: KeyboardEventLike | null | undefined,
  options?: { allowShift?: boolean },
): boolean {
  if (!event || typeof event !== 'object') return true;
  if (event.defaultPrevented) return true;
  if (event.isComposing || event.keyCode === 229) return true;
  if (event.repeat) return true;
  if (event.ctrlKey || event.metaKey || event.altKey) return true;
  if (typeof event.getModifierState === 'function') {
    try {
      if (event.getModifierState('AltGraph')) return true;
    } catch {
      // Ignore getModifierState errors in synthetic DOM mocks
    }
  }
  if (!options?.allowShift && event.shiftKey) return true;

  let sawContentEditableFalseInPath = false;
  if (typeof event.composedPath === 'function') {
    try {
      const path = event.composedPath();
      if (Array.isArray(path)) {
        for (const node of path) {
          if (node === event.target) break;
          if (
            node &&
            isEditableTarget(node, { ignoreContentEditable: sawContentEditableFalseInPath })
          ) {
            return true;
          }
          if (hasExplicitContentEditableFalse(node)) {
            sawContentEditableFalseInPath = true;
          }
        }
      }
    } catch {
      // Ignore composedPath errors in synthetic DOM mocks
    }
  }
  return isEditableTarget(event.target, { ignoreContentEditable: sawContentEditableFalseInPath });
}

/**
 * Map a keyboard event to a global application shortcut action, or null when
 * the event should be ignored or has no binding.
 */
export function resolveAppShortcut(event: KeyboardEventLike): AppShortcutAction | null {
  if (shouldIgnoreShortcutEvent(event)) return null;
  if (typeof event.key !== 'string' || event.key.length !== 1) return null;

  const key = event.key.toLowerCase();
  const tab = Object.prototype.hasOwnProperty.call(KEY_TO_TAB, key) ? KEY_TO_TAB[key] : undefined;
  if (tab) {
    return { type: 'tab', tab, key };
  }
  if (key === 't') {
    return { type: 'toggle-theme', key: 't' };
  }
  if (key === 'g') {
    return { type: 'toggle-chat', key: 'g' };
  }
  if (key === 's') {
    return { type: 'open-share', key: 's' };
  }
  return null;
}

export interface UseAppKeyboardShortcutsOptions {
  enabled: boolean;
  onAction: (action: AppShortcutAction, event: KeyboardEvent) => void;
}

/**
 * Attach global keyboard navigation shortcuts when no modal/focus-trap owns
 * input focus.
 */
export function useAppKeyboardShortcuts({
  enabled,
  onAction,
}: UseAppKeyboardShortcutsOptions): void {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (getActiveFocusTrapDepth() > 0) return;
      const action = resolveAppShortcut(event);
      if (!action) return;
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      onActionRef.current(action, event);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', handleKeyDown);
      }
    };
  }, [enabled]);
}
