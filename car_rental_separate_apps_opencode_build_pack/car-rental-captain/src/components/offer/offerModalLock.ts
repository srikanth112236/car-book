type OverlayOwner = 'ride' | 'parcel';

let activeOwner: OverlayOwner | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function claimOfferOverlay(owner: OverlayOwner): boolean {
  if (activeOwner === null || activeOwner === owner) {
    if (activeOwner !== owner) {
      activeOwner = owner;
      notify();
    }
    return true;
  }
  return false;
}

export function releaseOfferOverlay(owner: OverlayOwner): void {
  if (activeOwner === owner) {
    activeOwner = null;
    notify();
  }
}

export function getActiveOfferOverlay(): OverlayOwner | null {
  return activeOwner;
}

export function subscribeOfferOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
