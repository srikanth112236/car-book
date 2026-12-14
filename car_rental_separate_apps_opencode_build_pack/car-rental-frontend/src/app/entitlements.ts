import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';

export interface Entitlements {
  plan?: { code?: string; name?: string } | null;
  limits?: Record<string, number>;
  features?: Record<string, boolean>;
}

let cached: Entitlements | null = null;
let inflight: Promise<Entitlements | null> | null = null;

export function useEntitlements() {
  const user = useAuthStore((s) => s.user);
  const [data, setData] = useState<Entitlements | null>(cached);
  const [loading, setLoading] = useState(!cached);

  useEffect(() => {
    if (!user) {
      setData(null);
      setLoading(false);
      return;
    }
    if (user.role === 'DRIVER' || Boolean((user as any)?.isDriver)) {
      setData(null);
      setLoading(false);
      return;
    }
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }
    if (!inflight) {
      inflight = api<Entitlements>('/saas/entitlements')
        .then((res) => {
          cached = res;
          return res;
        })
        .catch(() => null)
        .finally(() => {
          inflight = null;
        });
    }
    let active = true;
    inflight.then((res) => {
      if (!active) return;
      setData(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user]);

  // Stable callbacks: the sidebar memoises its filtered nav on these, so a new
  // function every render would make the menu recompute (and close itself).
  const feature = useCallback((key: string) => Boolean(data?.features?.[key]), [data]);
  const limit = useCallback((key: string) => Number(data?.limits?.[key] ?? 0), [data]);

  return {
    entitlements: data,
    loading,
    feature,
    limit,
  };
}

export function clearEntitlementCache() {
  cached = null;
}
