import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';

export interface Entitlements {
  plan?: { code?: string; name?: string } | null;
  limits?: Record<string, number>;
  features?: Record<string, boolean>;
  branchId?: string | null;
}

const cache = new Map<string, Entitlements>();
const inflight = new Map<string, Promise<Entitlements | null>>();

export function useEntitlements() {
  const user = useAuthStore((s) => s.user);
  const activeBranchId = useBranchStore((s) => s.activeBranchId);
  const branchId = activeBranchId && activeBranchId !== 'all' ? activeBranchId : '';
  const cacheKey = `${user?.companyId || 'none'}:${branchId || 'all'}`;
  const [data, setData] = useState<Entitlements | null>(() => cache.get(cacheKey) ?? null);
  const [loading, setLoading] = useState(!cache.has(cacheKey));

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
    const cached = cache.get(cacheKey);
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }
    setLoading(true);
    let pending = inflight.get(cacheKey);
    if (!pending) {
      const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      pending = api<Entitlements>(`/saas/entitlements${query}`)
        .then((res) => {
          cache.set(cacheKey, res);
          return res;
        })
        .catch(() => null)
        .finally(() => {
          inflight.delete(cacheKey);
        });
      inflight.set(cacheKey, pending);
    }
    let active = true;
    pending.then((res) => {
      if (!active) return;
      setData(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user, cacheKey, branchId]);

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
  cache.clear();
  inflight.clear();
}
