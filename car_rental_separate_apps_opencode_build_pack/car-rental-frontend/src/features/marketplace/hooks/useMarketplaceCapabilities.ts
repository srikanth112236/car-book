import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export interface MarketplaceCapabilitiesPayload {
  role: string;
  capabilities: string[];
  isPlatformSuperAdmin: boolean;
}

/**
 * Reads the current staff user's marketplace capabilities from the backend
 * matrix (`GET /marketplace/me/capabilities`). UI gating only; the backend
 * enforces the same capability guard on every request.
 */
export function useMarketplaceCapabilities() {
  const [state, setState] = useState<{
    loaded: boolean;
    loading: boolean;
    role?: string;
    capabilities: string[];
  }>({ loaded: false, loading: true, capabilities: [] });

  useEffect(() => {
    let cancelled = false;
    api<MarketplaceCapabilitiesPayload>('/marketplace/me/capabilities')
      .then((data) => {
        if (cancelled) return;
        setState({
          loaded: true,
          loading: false,
          role: data?.role,
          capabilities: Array.isArray(data?.capabilities) ? data.capabilities : [],
        });
      })
      .catch(() => {
        if (!cancelled) setState({ loaded: false, loading: false, capabilities: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    ...state,
    has: (capability: string) => state.capabilities.includes(capability),
    /** Permissive until loaded or on transient failure; server stays authoritative. */
    allows: (capability: string) => !state.loaded || state.capabilities.includes(capability),
  };
}
