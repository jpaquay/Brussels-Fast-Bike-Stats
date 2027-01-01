import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

// Track active focus-trap order so nested modals only let the topmost trap handle Escape/Tab.
const activeTrapStack: symbol[] = [];
let trapOpenGeneration = 0;

export function getActiveFocusTrapDepth(): number {
  return activeTrapStack.length;
}

function safeGetAttribute(el: HTMLElement, name: string): string | null {
  if (typeof el.getAttribute !== 'function') return null;
  try {
    return el.getAttribute(name);
  } catch {
    return null;
  }
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('hidden') || el.hasAttribute('inert')) return false;
  if (safeGetAttribute(el, 'aria-hidden') === 'true') return false;
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) {
        return false;
      }
    } catch {
      // Ignore selector errors in synthetic DOM mocks
    }
  }
  let style: CSSStyleDeclaration | null = null;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      style = window.getComputedStyle(el);
    } catch {
      style = null;
    }
  }
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) {
    return false;
  }
  if (typeof el.getClientRects !== 'function') return false;
  const rects = el.getClientRects();
  return Boolean(rects && rects.length > 0);
}

function safeFocus(el: HTMLElement | null | undefined): void {
  if (!el || typeof el.focus !== 'function') return;
  try {
    el.focus();
  } catch {
    // Ignore focus errors on detached or non-focusable nodes
  }
}

function isElementDisabled(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return true;
  if (typeof el.matches === 'function') {
    try {
      if (el.matches(':disabled')) return true;
    } catch {
      // Ignore selector errors in synthetic DOM mocks
    }
  }
  return false;
}

function hasAltGraphModifier(event: KeyboardEvent): boolean {
  if (typeof event.getModifierState !== 'function') return false;
  try {
    return Boolean(event.getModifierState('AltGraph'));
  } catch {
    // Ignore getModifierState errors in synthetic DOM mocks
    return false;
  }
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== 'function') {
    return [];
  }
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      !isElementDisabled(el) &&
      el.tabIndex >= 0 &&
      safeGetAttribute(el, 'tabindex') !== '-1' &&
      safeGetAttribute(el, 'aria-hidden') !== 'true' &&
      isElementVisible(el),
  );
}

export interface UseFocusTrapOptions {
  isOpen: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Trap keyboard focus inside an active modal or drawer, handle Escape dismissal,
 * and restore focus to the previously focused trigger element when closed.
 */
export function useFocusTrap({
  isOpen,
  containerRef,
  onClose,
  initialFocusRef,
}: UseFocusTrapOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreRafRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;

  useEffect(() => {
    return () => {
      if (restoreRafRef.current !== null) {
        if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(restoreRafRef.current);
        }
        restoreRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined' || typeof window === 'undefined') return;

    if (restoreRafRef.current !== null) {
      if (typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(restoreRafRef.current);
      }
      restoreRafRef.current = null;
    }

    const trapToken = Symbol('focus-trap');
    trapOpenGeneration += 1;
    activeTrapStack.push(trapToken);

    const previouslyFocused = document.activeElement;
    if (
      previouslyFocused instanceof HTMLElement &&
      previouslyFocused !== document.body &&
      previouslyFocused !== document.documentElement &&
      !containerRef.current?.contains(previouslyFocused)
    ) {
      previousFocusRef.current = previouslyFocused;
    } else {
      previousFocusRef.current = null;
    }

    const focusInitial = () => {
      if (activeTrapStack[activeTrapStack.length - 1] !== trapToken) return;
      const container = containerRef.current;
      if (!container || container.isConnected === false) return;

      const preferred = initialFocusRefRef.current?.current;
      if (
        preferred &&
        preferred.isConnected !== false &&
        container.contains(preferred) &&
        !isElementDisabled(preferred) &&
        safeGetAttribute(preferred, 'aria-hidden') !== 'true' &&
        isElementVisible(preferred)
      ) {
        safeFocus(preferred);
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        safeFocus(focusables[0]);
      } else {
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        safeFocus(container);
      }
    };

    const rafId =
      typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(focusInitial)
        : null;
    if (rafId === null) {
      focusInitial();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (activeTrapStack[activeTrapStack.length - 1] !== trapToken) return;

      const container = containerRef.current;
      if (!container) return;

      if (event.key === 'Escape') {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.altKey || event.ctrlKey || event.metaKey || hasAltGraphModifier(event)) return;
        if (onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== 'Tab') return;
      if (event.isComposing || event.keyCode === 229) return;
      if (event.altKey || event.ctrlKey || event.metaKey || hasAltGraphModifier(event)) return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        safeFocus(container);
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = (typeof document !== 'undefined' ? document.activeElement : null) as HTMLElement | null;
      const activeIdx = active ? focusables.indexOf(active) : -1;

      if (event.shiftKey) {
        if (activeIdx <= 0) {
          event.preventDefault();
          safeFocus(last);
        }
      } else if (activeIdx === -1 || activeIdx >= focusables.length - 1) {
        event.preventDefault();
        safeFocus(first);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      if (
        rafId !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafId);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', handleKeyDown, true);
      }
      const stackIdx = activeTrapStack.lastIndexOf(trapToken);
      const wasTopmost = stackIdx !== -1 && stackIdx === activeTrapStack.length - 1;
      if (stackIdx !== -1) {
        activeTrapStack.splice(stackIdx, 1);
      }
      const expectedTopToken = activeTrapStack[activeTrapStack.length - 1];
      const closeOpenGen = trapOpenGeneration;
      const restoreTarget = previousFocusRef.current;
      previousFocusRef.current = null;
      if (wasTopmost && restoreTarget && restoreTarget.isConnected) {
        const restoreFocus = () => {
          if (
            typeof document !== 'undefined' &&
            trapOpenGeneration === closeOpenGen &&
            activeTrapStack[activeTrapStack.length - 1] === expectedTopToken &&
            restoreTarget.isConnected &&
            restoreTarget !== document.body &&
            restoreTarget !== document.documentElement &&
            !isElementDisabled(restoreTarget) &&
            isElementVisible(restoreTarget)
          ) {
            safeFocus(restoreTarget);
          }
        };
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          restoreRafRef.current = window.requestAnimationFrame(() => {
            restoreRafRef.current = null;
            restoreFocus();
          });
        } else {
          restoreFocus();
        }
      }
    };
  }, [isOpen, containerRef]);
}
