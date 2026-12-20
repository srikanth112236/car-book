/**
 * Shared-element transitions for marketplace navigation (P7.4).
 * Progressive enhancement: uses document.startViewTransition when available
 * and the user has not asked for reduced motion; otherwise navigates instantly.
 *
 * The update callback must commit the route SYNCHRONOUSLY. Waiting on
 * requestAnimationFrame inside startViewTransition pauses rendering and makes
 * Chrome abort with "DOM update timed out" after a few seconds, which left the
 * old page frozen on screen. React Router's `flushSync` option commits the
 * destination route before the new snapshot is taken, so no wait is needed.
 */
const NAMES = ['mk-hero-img', 'mk-title'] as const;

export type TransitionNavigateOptions = { flushSync?: boolean };

export function startMarketplaceTransition(
  card: HTMLElement | null,
  navigate: (options?: TransitionNavigateOptions) => void,
) {
  const doc = document as any;
  const reduce =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || typeof doc?.startViewTransition !== 'function') {
    navigate();
    return;
  }

  const cleanup: Array<() => void> = [];
  if (card) {
    const hero = card.querySelector<HTMLElement>('[data-hero-img]');
    const title = card.querySelector<HTMLElement>('[data-hero-title]');
    const claim = (el: HTMLElement | null, name: (typeof NAMES)[number]) => {
      if (!el) return;
      const previous = el.style.viewTransitionName;
      const conflicts: Array<{ node: HTMLElement; prev: string }> = [];
      // A previously active transition name (e.g. the detail page h1 when
      // jumping between similar listings) must be cleared or Chrome skips
      // elements with duplicate view-transition-name values.
      document.querySelectorAll<HTMLElement>('[style*="view-transition"]').forEach((node) => {
        if (node === el) return;
        if (node.style.viewTransitionName === name) {
          conflicts.push({ node, prev: node.style.viewTransitionName });
          node.style.viewTransitionName = '';
        }
      });
      el.style.viewTransitionName = name;
      cleanup.push(() => {
        el.style.viewTransitionName = previous;
        for (const c of conflicts) c.node.style.viewTransitionName = c.prev;
      });
    };
    claim(hero, 'mk-hero-img');
    claim(title, 'mk-title');
  }

  const restore = () => {
    for (const fn of cleanup.splice(0)) fn();
  };

  try {
    const transition = doc.startViewTransition(() => {
      navigate({ flushSync: true });
    });
    if (transition?.updateCallbackDone && typeof transition.updateCallbackDone.catch === 'function') {
      // If the update callback fails the transition is aborted; never leave the
      // card's transition names behind.
      transition.updateCallbackDone.catch(() => restore());
    }
    if (transition?.finished && typeof transition.finished.finally === 'function') {
      transition.finished.finally(restore).catch(() => restore());
    } else {
      restore();
    }
  } catch {
    restore();
    navigate();
  }
}
