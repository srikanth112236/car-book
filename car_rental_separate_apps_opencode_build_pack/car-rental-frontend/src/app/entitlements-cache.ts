export interface Entitlements {
  plan?: { code?: string; name?: string } | null;
  limits?: Record<string, number>;
  features?: Record<string, boolean>;
  branchId?: string | null;
}

const cache = new Map<string, Entitlements>();
const inflight = new Map<string, Promise<Entitlements | null>>();

export function entitlementCacheKey(companyId: string | undefined, branchId: string): string {
  return `${companyId || 'none'}:${branchId || 'all'}`;
}

export function getCachedEntitlements(key: string): Entitlements | undefined {
  return cache.get(key);
}

export function setCachedEntitlements(key: string, value: Entitlements): void {
  cache.set(key, value);
}

export function getInflightEntitlements(key: string): Promise<Entitlements | null> | undefined {
  return inflight.get(key);
}

export function setInflightEntitlements(
  key: string,
  value: Promise<Entitlements | null>,
): void {
  inflight.set(key, value);
}

export function clearInflightEntitlements(key: string): void {
  inflight.delete(key);
}

export function clearEntitlementCache(): void {
  cache.clear();
  inflight.clear();
}
