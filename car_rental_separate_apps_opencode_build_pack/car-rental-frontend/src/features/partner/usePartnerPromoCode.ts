import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

/**
 * Phase 5 harden: partner promo codes are always fetched from the API —
 * never hardcoded in the UI. Returns null until loaded (or on error);
 * callers must render a neutral fallback, not a literal code.
 */
export function usePartnerPromoCode(email?: string): string | null {
  const [promoCode, setPromoCode] = useState<string | null>(null);
  useEffect(() => {
    if (!email) return;
    let live = true;
    (async () => {
      try {
        const q = `?email=${encodeURIComponent(email)}`;
        const res = await api.get<any>(`/superadmin/partner-dashboard${q}`);
        const code = (res as any)?.data?.promoCode;
        if (live && typeof code === 'string' && code.trim()) setPromoCode(code.trim());
      } catch {
        /* stays null — callers render a neutral fallback */
      }
    })();
    return () => {
      live = false;
    };
  }, [email]);
  return promoCode;
}
