import { TtlCache } from '../utils/ttl-cache';

/**
 * Shared tenant-status cache used by the request guard. Superadmin/billing
 * mutations call invalidateTenantCache so suspension or reactivation is
 * visible on the next request instead of waiting for TTL expiry.
 */
export const tenantCache = new TtlCache<any>(5_000);

/**
 * Resolved feature bundle per company (plan matrix, tenant overrides, legacy
 * flags). Cleared by the same invalidateTenantCache() call sites, so a plan or
 * override change is visible on the next request.
 */
export const entitlementsCache = new TtlCache<any>(30_000);

let publishInvalidation: ((companyId?: string) => void) | null = null;
const invalidationListeners = new Set<(companyId?: string) => void>();

/** Registered by RedisService when a shared Redis connection is active. */
export function registerTenantCachePublisher(publisher: (companyId?: string) => void): void {
  publishInvalidation = publisher;
}

/**
 * Register an in-process listener (e.g. realtime gateway pushing
 * `entitlements:changed` to signed-in clients). Returns an unsubscribe fn.
 */
export function onTenantCacheInvalidated(listener: (companyId?: string) => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

/**
 * Apply an invalidation locally: clear caches and notify in-process listeners
 * (realtime push). Called directly on mutation and by the Redis subscriber on
 * other replicas. Does not republish, avoiding an invalidation loop.
 */
export function applyTenantCacheInvalidation(companyId?: string): void {
  const normalized = companyId ? String(companyId) : undefined;
  if (normalized) {
    tenantCache.delete(normalized);
    entitlementsCache.delete(normalized);
  } else {
    tenantCache.clear();
    entitlementsCache.clear();
  }
  for (const listener of invalidationListeners) {
    try {
      listener(normalized);
    } catch {
      /* listeners are best-effort */
    }
  }
}

export function invalidateTenantCache(companyId?: string): void {
  const normalized = companyId ? String(companyId) : undefined;
  applyTenantCacheInvalidation(normalized);
  try {
    publishInvalidation?.(normalized);
  } catch {
    /* cache invalidation must never break the caller */
  }
}
