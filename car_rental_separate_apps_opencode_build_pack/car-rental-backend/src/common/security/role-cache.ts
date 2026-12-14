import { TtlCache } from '../utils/ttl-cache';

/**
 * Shared role-permission cache used by JwtAuthGuard. Role mutations call
 * invalidateRoleCache so permission changes take effect across API instances
 * without waiting for the short TTL.
 */
export const roleCache = new TtlCache<any[]>(5_000);

let publishInvalidation: (() => void) | null = null;

/** Registered by RedisService when a shared Redis connection is active. */
export function registerRoleCachePublisher(publisher: () => void): void {
  publishInvalidation = publisher;
}

export function invalidateRoleCache(): void {
  roleCache.clear();
  try {
    publishInvalidation?.();
  } catch {
    /* cache invalidation must never break the caller */
  }
}
