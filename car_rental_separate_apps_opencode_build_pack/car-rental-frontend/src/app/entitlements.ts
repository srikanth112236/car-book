import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { registerFeatureCatalogue } from '@/app/feature-labels';
import { useBranchStore } from '@/app/branch-store';
import {
  clearEntitlementCache,
  clearInflightEntitlements,
  entitlementCacheKey,
  getCachedEntitlements,
  getEntitlementRevision,
  getInflightEntitlements,
  setCachedEntitlements,
  setInflightEntitlements,
  subscribeEntitlementRevision,
  type Entitlements,
} from '@/app/entitlements-cache';

export type { Entitlements } from '@/app/entitlements-cache';

export function useEntitlements() {
  const user = useAuthStore((s) => s.user);
  const activeBranchId = useBranchStore((s) => s.activeBranchId);
  const revision = useSyncExternalStore(
    subscribeEntitlementRevision,
    getEntitlementRevision,
    () => 0,
  );
  const branchId = activeBranchId && activeBranchId !== 'all' ? activeBranchId : '';
  const cacheKey = entitlementCacheKey(user?.companyId, branchId);
  const viewKey = `${cacheKey}@${revision}`;
  const [state, setState] = useState<{ key: string; data: Entitlements | null }>(() => ({
    key: viewKey,
    data: getCachedEntitlements(cacheKey) ?? null,
  }));
  const [loading, setLoading] = useState(!getCachedEntitlements(cacheKey));

  useEffect(() => {
    if (!user) {
      setState({ key: viewKey, data: null });
      setLoading(false);
      return;
    }
    if (user.role === 'DRIVER' || Boolean((user as any)?.isDriver)) {
      setState({ key: viewKey, data: null });
      setLoading(false);
      return;
    }
    const cached = getCachedEntitlements(cacheKey);
    if (cached) {
      setState({ key: viewKey, data: cached });
      setLoading(false);
      return;
    }
    setState({ key: viewKey, data: null });
    setLoading(true);
    let pending = getInflightEntitlements(cacheKey);
    if (!pending) {
      const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      pending = api<Entitlements>(`/saas/entitlements${query}`)
        .then((res) => {
          registerFeatureCatalogue(res?.catalogue);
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
      setState({ key: viewKey, data: res });
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user, cacheKey, branchId, viewKey, revision]);

  // On a branch switch or server invalidation, never expose stale data even
  // for the one render before the effect runs. Read the target key's cache
  // entry (or null while loading) synchronously.
  const data =
    state.key === viewKey
      ? state.data
      : getCachedEntitlements(cacheKey) ?? null;
  const effectiveLoading = loading || state.key !== viewKey;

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
