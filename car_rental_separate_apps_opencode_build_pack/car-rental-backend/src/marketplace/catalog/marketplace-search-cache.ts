export interface MarketplaceSearchCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export function marketplaceSearchCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.MARKETPLACE_SEARCH_CACHE_TTL_MS;
  if (raw === undefined || String(raw).trim() === '') return 30_000;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 30_000;
  // 0 explicitly disables caching (useful for debugging/tests); otherwise clamp 1s..5m.
  if (value <= 0) return 0;
  return Math.min(300_000, Math.max(1_000, Math.trunc(value)));
}

let globalInvalidationEpoch = 0;
let invalidationCount = 0;

/**
 * Called after every public-catalog mutation (listing create/update/status,
 * seller/trust changes). Each per-instance cache notices the bumped epoch and
 * lazily flushes so even long-lived catalog singletons never serve stale
 * suggestions/facets. For multi-instance deployments this epoch is pair with
 * the short TTL until Redis pub/sub invalidation lands.
 */
export function invalidateMarketplaceSearchCache(_reason = 'mutation'): number {
  globalInvalidationEpoch += 1;
  invalidationCount += 1;
  return globalInvalidationEpoch;
}

export function marketplaceSearchCacheEpoch(): number {
  return globalInvalidationEpoch;
}

export function marketplaceSearchCacheInvalidationCount(): number {
  return invalidationCount;
}

export class MarketplaceSearchCache {
  private readonly entries = new Map<string, { value: unknown; expiresAt: number }>();
  private epoch = globalInvalidationEpoch;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private hits = 0;
  private misses = 0;
  private flushes = 0;

  constructor(options: MarketplaceSearchCacheOptions = {}) {
    const envTtl = marketplaceSearchCacheTtlMs();
    this.ttlMs = options.ttlMs ?? envTtl;
    this.maxEntries = Math.max(1, Math.min(10_000, Math.trunc(options.maxEntries ?? 500)));
    this.now = options.now ?? (() => Date.now());
  }

  private syncEpoch(): void {
    if (this.epoch === globalInvalidationEpoch) return;
    this.epoch = globalInvalidationEpoch;
    if (this.entries.size > 0) {
      this.entries.clear();
      this.flushes += 1;
    }
  }

  get<T>(key: string): T | undefined {
    this.syncEpoch();
    if (this.ttlMs <= 0) {
      this.misses += 1;
      return undefined;
    }
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    this.syncEpoch();
    if (this.ttlMs <= 0) return;
    if (!this.entries.has(key) && this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  clear(): void {
    this.entries.clear();
    this.epoch = globalInvalidationEpoch;
  }

  stats() {
    this.syncEpoch();
    return {
      size: this.entries.size,
      ttlMs: this.ttlMs,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      flushes: this.flushes,
      epoch: this.epoch,
    };
  }
}

/** Stable JSON key for facet/suggestion query objects (sorted keys, arrays preserved). */
export function canonicalSearchCacheKey(prefix: string, value: unknown): string {
  const stable = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(stable);
    if (input && typeof input === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(input as Record<string, unknown>).sort()) {
        const entry = (input as Record<string, unknown>)[key];
        if (entry === undefined) continue;
        out[key] = stable(entry);
      }
      return out;
    }
    return input;
  };
  return `${prefix}:${JSON.stringify(stable(value ?? {}))}`;
}
