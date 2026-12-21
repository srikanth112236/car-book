import { useEffect, useRef, type RefObject } from 'react';

export interface FocusTrapOptions {
  onEscape?: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  lockScroll?: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return el.getClientRects().length > 0;
  });
}

/**
 * Modal focus trap (Phase 7.5): moves focus into the dialog, keeps Tab /
 * Shift+Tab inside it, handles Escape, restores focus to the invoking element
 * when the dialog closes, and optionally locks background scroll.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  options: FocusTrapOptions = {},
): void {
  const onEscapeRef = useRef(options.onEscape);
  onEscapeRef.current = options.onEscape;
  const initialFocusRef = useRef(options.initialFocusRef);
  initialFocusRef.current = options.initialFocusRef;
  const lockScroll = options.lockScroll !== false;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container || typeof document === 'undefined') return;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = 'hidden';

    const raf =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => {
            if (!containerRef.current) return;
            const initial = initialFocusRef.current?.current;
            const focusables = getFocusableElements(containerRef.current);
            const target =
              initial && containerRef.current.contains(initial)
                ? initial
                : containerRef.current.tabIndex >= 0
                  ? containerRef.current
                  : focusables[0] ?? containerRef.current;
            try {
              target.focus({ preventScroll: true });
            } catch {
              target.focus();
            }
          })
        : window.setTimeout(() => {
            if (!containerRef.current) return;
            const focusables = getFocusableElements(containerRef.current);
            const target =
              initialFocusRef.current?.current ??
              (containerRef.current.tabIndex >= 0
                ? containerRef.current
                : focusables[0] ?? containerRef.current);
            try {
              target.focus({ preventScroll: true });
            } catch {
              target.focus();
            }
          }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      const current = containerRef.current;
      if (!current) return;
      if (event.key === 'Escape') {
        if (onEscapeRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onEscapeRef.current();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusableElements(current);
      if (focusables.length === 0) {
        event.preventDefault();
        try {
          current.focus({ preventScroll: true });
        } catch {
          current.focus();
        }
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (event.shiftKey) {
        if (!activeEl || activeEl === first || activeEl === current || !current.contains(activeEl)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!activeEl || activeEl === last || !current.contains(activeEl)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(raf as number);
      } else {
        window.clearTimeout(raf as number);
      }
      document.removeEventListener('keydown', onKeyDown, true);
      if (lockScroll) document.body.style.overflow = previousOverflow;
      if (previous && previous.isConnected && typeof previous.focus === 'function') {
        try {
          previous.focus({ preventScroll: true });
        } catch {
          try {
            previous.focus();
          } catch {
            /* ignore */
          }
        }
      }
    };
  }, [active, containerRef, lockScroll]);
}
