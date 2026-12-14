import { TtlCache } from '../common/utils/ttl-cache';
import type { ResolvedLocale } from './locale-resolver.service';

/**
 * Shared locale/currency resolution cache. Settings and branch-config writes
 * clear it so a currency change is visible on the next request.
 */
export const localeCache = new TtlCache<ResolvedLocale>(30_000);

export function invalidateLocaleCache(): void {
  localeCache.clear();
}
