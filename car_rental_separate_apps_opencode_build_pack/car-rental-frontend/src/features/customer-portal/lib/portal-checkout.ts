import { useMemo } from 'react';
import { usePortalStore } from '../store';

export type PortalCheckoutIdentity = {
  signedIn: boolean;
  name?: string;
  phone?: string;
  email?: string;
  display?: string;
};

/**
 * Reads the cached customer-portal identity so the public marketplace checkout
 * can prefill the signed-in customer and route the booking through the
 * authenticated portal endpoint (appearing in /customer/marketplace).
 */
export function readPortalCheckoutIdentity(): PortalCheckoutIdentity {
  try {
    if (typeof localStorage === 'undefined') return { signedIn: false };
    const rawIdentity = localStorage.getItem('wh-customer-identity');
    const portalValue = String(localStorage.getItem('wh-portal') || '').trim();
    if (!rawIdentity && !portalValue) return { signedIn: false };
    const parsed = rawIdentity ? JSON.parse(rawIdentity) : null;
    const user = parsed?.user || {};
    const portalIsEmail = portalValue.includes('@');
    const phone = String(user.phone || parsed?.phone || (portalIsEmail ? '' : portalValue) || '').trim();
    const email = String(user.email || (portalIsEmail ? portalValue : '') || '').trim();
    const name = String(user.name || '').trim();
    return {
      signedIn: true,
      name: name || undefined,
      phone: phone || undefined,
      email: email || undefined,
      display: name || email || phone || 'your account',
    };
  } catch {
    return { signedIn: false };
  }
}

export function usePortalCheckoutIdentity(): PortalCheckoutIdentity {
  const portalPhone = usePortalStore((state) => state.phone);
  return useMemo(() => {
    const identity = readPortalCheckoutIdentity();
    if (portalPhone) {
      identity.signedIn = true;
      if (portalPhone.includes('@')) identity.email = identity.email || portalPhone;
      else identity.phone = identity.phone || portalPhone;
      identity.display = identity.display || identity.name || identity.email || identity.phone || portalPhone;
    }
    return identity;
  }, [portalPhone]);
}

export function isPortalAuthFailure(message?: string): boolean {
  return /sign in|session|unauthori[sz]ed|invalid or expired|401/i.test(String(message || ''));
}
