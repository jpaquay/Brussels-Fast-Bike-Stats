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

function safeHasAttribute(el: HTMLElement, name: string): boolean {
  if (typeof el.hasAttribute !== 'function') return false;
  try {
    return Boolean(el.hasAttribute(name));
  } catch {
    return false;
  }
}

function safeContains(container: HTMLElement | null | undefined, target: Node | null | undefined): boolean {
  if (!container || !target || typeof container.contains !== 'function') return false;
  try {
    return Boolean(container.contains(target));
  } catch {
    return false;
  }
}

function hasNegativeTabIndex(el: HTMLElement): boolean {
  try {
    if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return true;
  } catch {
    // Ignore hostile or cross-origin tabIndex getters
  }
  const raw = safeGetAttribute(el, 'tabindex');
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed < 0;
}

function isAriaHiddenTrue(el: HTMLElement): boolean {
  const val = safeGetAttribute(el, 'aria-hidden');
  return typeof val === 'string' && val.trim().toLowerCase() === 'true';
}

function hasHiddenAncestor(el: HTMLElement): boolean {
  if (typeof el.closest === 'function') {
    try {
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) {
        return true;
      }
    } catch {
      // Ignore selector errors in synthetic DOM mocks
    }
  }
  const visited = new Set<HTMLElement>();
  let current: HTMLElement | null | undefined = el;
  while (current && typeof current === 'object') {
    if (visited.has(current)) break;
    visited.add(current);
    let isInertProp = false;
    try {
      isInertProp = (current as { inert?: boolean }).inert === true;
    } catch {
      isInertProp = false;
    }
    if (
      isInertProp ||
      safeHasAttribute(current, 'hidden') ||
      safeHasAttribute(current, 'inert') ||
      isAriaHiddenTrue(current)
    ) {
      return true;
    }
    try {
      current = current.parentElement;
    } catch {
      break;
    }
  }
  return false;
}

function isElementVisible(el: HTMLElement): boolean {
  if (hasHiddenAncestor(el)) {
    return false;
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
  let rects: DOMRectList | null = null;
  if (typeof el.getClientRects !== 'function') return false;
  try {
    rects = el.getClientRects();
  } catch {
    return false;
  }
  return Boolean(rects && rects.length > 0);
}

function safeSetTabIndexNegative(container: HTMLElement): void {
  if (!safeHasAttribute(container, 'tabindex') && typeof container.setAttribute === 'function') {
    try {
      container.setAttribute('tabindex', '-1');
    } catch {
      // Ignore setAttribute errors on read-only or synthetic DOM nodes
    }
  }
}

function safeCancelAnimationFrame(rafId: number): void {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    try {
      window.cancelAnimationFrame(rafId);
    } catch {
      // Ignore cancelAnimationFrame errors in synthetic DOM mocks
    }
  }
}

function safeIsConnected(el: HTMLElement | null | undefined): boolean {
  if (!el || typeof el !== 'object') return false;
  try {
    return el.isConnected !== false;
  } catch {
    return false;
  }
}

function safeGetActiveElement(): Element | null {
  if (typeof document === 'undefined') return null;
  try {
    return document.activeElement ?? null;
  } catch {
    return null;
  }
}

function isHtmlElementInstance(node: unknown): node is HTMLElement {
  if (!node || typeof node !== 'object' || typeof HTMLElement === 'undefined') return false;
  try {
    return node instanceof HTMLElement;
  } catch {
    return false;
  }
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
  if (safeHasAttribute(el, 'disabled')) return true;
  try {
    if ((el as HTMLButtonElement).disabled === true) return true;
  } catch {
    // Ignore hostile disabled property getters in synthetic DOM mocks
  }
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
  let nodes: HTMLElement[];
  try {
    nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  } catch {
    return [];
  }
  return nodes.filter(
    (el) =>
      !isElementDisabled(el) &&
      !hasNegativeTabIndex(el) &&
      !isAriaHiddenTrue(el) &&
      isElementVisible(el),
  );
}

export interface UseFocusTrapOptions {
  isOpen: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Set to false when the caller manages focus restoration externally (e.g. native <dialog> handoff). */
  restoreFocus?: boolean;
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
  restoreFocus = true,
}: UseFocusTrapOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreRafRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRefRef = useRef(initialFocusRef);
  initialFocusRefRef.current = initialFocusRef;
  const restoreFocusRef = useRef(restoreFocus);
  restoreFocusRef.current = restoreFocus;

  useEffect(() => {
    return () => {
      if (restoreRafRef.current !== null) {
        safeCancelAnimationFrame(restoreRafRef.current);
        restoreRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined' || typeof window === 'undefined') return;

    if (restoreRafRef.current !== null) {
      safeCancelAnimationFrame(restoreRafRef.current);
      restoreRafRef.current = null;
    }

    const trapToken = Symbol('focus-trap');
    trapOpenGeneration += 1;
    activeTrapStack.push(trapToken);

    const previouslyFocused = safeGetActiveElement();
    if (
      restoreFocusRef.current &&
      isHtmlElementInstance(previouslyFocused) &&
      previouslyFocused !== document.body &&
      previouslyFocused !== document.documentElement &&
      !safeContains(containerRef.current, previouslyFocused)
    ) {
      previousFocusRef.current = previouslyFocused;
    } else {
      previousFocusRef.current = null;
    }

    const focusInitial = () => {
      if (activeTrapStack[activeTrapStack.length - 1] !== trapToken) return;
      const container = containerRef.current;
      if (!container || !safeIsConnected(container)) return;

      const preferred = initialFocusRefRef.current?.current;
      if (
        preferred &&
        safeIsConnected(preferred) &&
        safeContains(container, preferred) &&
        !isElementDisabled(preferred) &&
        !isAriaHiddenTrue(preferred) &&
        isElementVisible(preferred)
      ) {
        safeFocus(preferred);
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        safeFocus(focusables[0]);
      } else {
        safeSetTabIndexNegative(container);
        safeFocus(container);
      }
    };

    let rafId: number | null = null;
    if (typeof window.requestAnimationFrame === 'function') {
      try {
        rafId = window.requestAnimationFrame(focusInitial);
      } catch {
        rafId = null;
      }
    }
    if (rafId === null) {
      focusInitial();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (activeTrapStack[activeTrapStack.length - 1] !== trapToken) return;

      const container = containerRef.current;
      if (!container || !safeIsConnected(container)) return;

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
        safeSetTabIndexNegative(container);
        safeFocus(container);
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = safeGetActiveElement() as HTMLElement | null;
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

    try {
      window.addEventListener('keydown', handleKeyDown, true);
    } catch {
      if (rafId !== null) {
        safeCancelAnimationFrame(rafId);
      }
      const failIdx = activeTrapStack.lastIndexOf(trapToken);
      if (failIdx !== -1) {
        activeTrapStack.splice(failIdx, 1);
      }
      previousFocusRef.current = null;
      return;
    }

    return () => {
      if (rafId !== null) {
        safeCancelAnimationFrame(rafId);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        try {
          window.removeEventListener('keydown', handleKeyDown, true);
        } catch {
          // Ignore removeEventListener errors in synthetic DOM mocks
        }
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
      if (restoreFocusRef.current && wasTopmost && restoreTarget && safeIsConnected(restoreTarget)) {
        const restore = () => {
          if (
            typeof document !== 'undefined' &&
            trapOpenGeneration === closeOpenGen &&
            activeTrapStack[activeTrapStack.length - 1] === expectedTopToken &&
            safeIsConnected(restoreTarget) &&
            restoreTarget !== document.body &&
            restoreTarget !== document.documentElement &&
            !isElementDisabled(restoreTarget) &&
            isElementVisible(restoreTarget)
          ) {
            safeFocus(restoreTarget);
          }
        };
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          try {
            restoreRafRef.current = window.requestAnimationFrame(() => {
              restoreRafRef.current = null;
              restore();
            });
          } catch {
            restoreRafRef.current = null;
            restore();
          }
        } else {
          restore();
        }
      }
    };
  }, [isOpen, containerRef]);
}
