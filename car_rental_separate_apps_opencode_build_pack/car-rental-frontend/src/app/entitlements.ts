import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import {
  clearEntitlementCache,
  clearInflightEntitlements,
  entitlementCacheKey,
  getCachedEntitlements,
  getInflightEntitlements,
  setCachedEntitlements,
  setInflightEntitlements,
  type Entitlements,
} from '@/app/entitlements-cache';

export type { Entitlements } from '@/app/entitlements-cache';

export function useEntitlements() {
  const user = useAuthStore((s) => s.user);
  const activeBranchId = useBranchStore((s) => s.activeBranchId);
  const branchId = activeBranchId && activeBranchId !== 'all' ? activeBranchId : '';
  const cacheKey = entitlementCacheKey(user?.companyId, branchId);
  const [state, setState] = useState<{ key: string; data: Entitlements | null }>(() => ({
    key: cacheKey,
    data: getCachedEntitlements(cacheKey) ?? null,
  }));
  const [loading, setLoading] = useState(!getCachedEntitlements(cacheKey));

  useEffect(() => {
    if (!user) {
      setState({ key: cacheKey, data: null });
      setLoading(false);
      return;
    }
    if (user.role === 'DRIVER' || Boolean((user as any)?.isDriver)) {
      setState({ key: cacheKey, data: null });
      setLoading(false);
      return;
    }
    const cached = getCachedEntitlements(cacheKey);
    if (cached) {
      setState({ key: cacheKey, data: cached });
      setLoading(false);
      return;
    }
    setState({ key: cacheKey, data: null });
    setLoading(true);
    let pending = getInflightEntitlements(cacheKey);
    if (!pending) {
      const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      pending = api<Entitlements>(`/saas/entitlements${query}`)
        .then((res) => {
          setCachedEntitlements(cacheKey, res);
          return res;
        })
        .catch(() => null)
        .finally(() => {
          clearInflightEntitlements(cacheKey);
        });
      setInflightEntitlements(cacheKey, pending);
    }
    let active = true;
    pending.then((res) => {
      if (!active) return;
      setState({ key: cacheKey, data: res });
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user, cacheKey, branchId]);

  // On a branch switch, never expose the previous branch's entitlement map
  // even for the one render before the effect runs. Read the target key's
  // cache entry (or null while loading) synchronously.
  const data =
    state.key === cacheKey
      ? state.data
      : getCachedEntitlements(cacheKey) ?? null;
  const effectiveLoading = loading || state.key !== cacheKey;

  // Stable callbacks: the sidebar memoises its filtered nav on these, so a new
  // function every render would make the menu recompute (and close itself).
  const feature = useCallback((key: string) => Boolean(data?.features?.[key]), [data]);
  const limit = useCallback((key: string) => Number(data?.limits?.[key] ?? 0), [data]);

  return {
    entitlements: data,
    loading: effectiveLoading,
    feature,
    limit,
  };
}

export { clearEntitlementCache };
