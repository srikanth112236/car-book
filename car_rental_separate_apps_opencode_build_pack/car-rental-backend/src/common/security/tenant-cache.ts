import { TtlCache } from '../utils/ttl-cache';

/**
 * Shared tenant-status cache used by the request guard. Superadmin/billing
 * mutations call invalidateTenantCache so suspension or reactivation is
 * visible on the next request instead of waiting for TTL expiry.
 */
export const tenantCache = new TtlCache<any>(5_000);

/**
 * Resolved feature bundle per company (plan matrix, tenant/branch overrides,
 * legacy flags). Cleared by the same invalidateTenantCache() call sites, so a
 * plan or override change is visible on the next request.
 */
export const entitlementsCache = new TtlCache<any>(30_000);

let publishInvalidation: ((companyId?: string) => void) | null = null;

/** Registered by RedisService when a shared Redis connection is active. */
export function registerTenantCachePublisher(publisher: (companyId?: string) => void): void {
  publishInvalidation = publisher;
}

export function invalidateTenantCache(companyId?: string): void {
  if (companyId) {
    tenantCache.delete(String(companyId));
    entitlementsCache.delete(String(companyId));
  } else {
    tenantCache.clear();
    entitlementsCache.clear();
  }
  try {
    publishInvalidation?.(companyId ? String(companyId) : undefined);
  } catch {
    /* cache invalidation must never break the caller */
  }
}
