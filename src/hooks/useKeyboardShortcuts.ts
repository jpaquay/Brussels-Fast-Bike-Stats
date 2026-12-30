import { useEffect, useRef } from 'react';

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
const EDITABLE_ROLES = new Set(['textbox', 'combobox', 'searchbox']);
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="combobox"], [role="searchbox"]';

export interface KeyboardEventLike {
  key: string;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
}

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

/**
 * Return true when the keyboard event originated from a form control, editable
 * region, or ARIA text-entry widget where single-key shortcuts must not fire.
 */
export function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ElementLike;

  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === 'function') {
    const contentEditable = el.getAttribute('contenteditable');
    if (contentEditable !== null) {
      const normalized = contentEditable.trim().toLowerCase();
      if (normalized === '' || normalized === 'true' || normalized === 'plaintext-only') {
        return true;
      }
    }
    const role = el.getAttribute('role');
    if (role !== null && EDITABLE_ROLES.has(role.trim().toLowerCase())) {
      return true;
    }
  }
  if (typeof el.closest === 'function') {
    try {
      if (el.closest(EDITABLE_SELECTOR)) return true;
    } catch {
      // Ignore selector errors in synthetic DOM mocks
    }
  }
  return false;
}

/**
 * Guard helper for single-key shortcuts so browser combos, IME composition,
 * repeated keys, already-handled events, and text inputs are never hijacked.
 */
export function shouldIgnoreShortcutEvent(
  event: KeyboardEventLike,
  options?: { allowShift?: boolean },
): boolean {
  if (event.defaultPrevented) return true;
  if (event.isComposing) return true;
  if (event.repeat) return true;
  if (event.ctrlKey || event.metaKey || event.altKey) return true;
  if (!options?.allowShift && event.shiftKey) return true;
  return isEditableTarget(event.target);
}

/**
 * Map a keyboard event to a global application shortcut action, or null when
 * the event should be ignored or has no binding.
 */
export function resolveAppShortcut(event: KeyboardEventLike): AppShortcutAction | null {
  if (shouldIgnoreShortcutEvent(event)) return null;
  if (typeof event.key !== 'string' || event.key.length !== 1) return null;

  const key = event.key.toLowerCase();
  const tab = KEY_TO_TAB[key];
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
    if (!enabled || typeof window === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const action = resolveAppShortcut(event);
      if (!action) return;
      event.preventDefault();
      onActionRef.current(action, event);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}
