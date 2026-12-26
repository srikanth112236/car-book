import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useRef } from 'react';
import { isStaleRewardSnapshot } from '../lib/rewardsSync';

/**
 * Authoritative REST snapshot query with an `asOf` stale-response guard.
 *
 * If a slow in-flight response arrives after a newer snapshot was already
 * accepted, the older payload is ignored and the latest accepted snapshot is
 * returned. No optimistic money state is ever produced here.
 */
export function useRewardsSnapshotQuery<T extends { asOf?: string }>(
  queryKey: readonly unknown[],
  fetcher: () => Promise<T>,
  options: { enabled?: boolean } = {},
): UseQueryResult<T, Error> {
  const latestAsOfRef = useRef<string | null>(null);
  const latestDataRef = useRef<T | undefined>(undefined);
  return useQuery<T, Error>({
    queryKey: queryKey as any,
    enabled: options.enabled,
    staleTime: 15_000,
    queryFn: async () => {
      const next = await fetcher();
      if (isStaleRewardSnapshot(next?.asOf, latestAsOfRef.current)) {
        return latestDataRef.current ?? next;
      }
      latestAsOfRef.current = next?.asOf ?? null;
      latestDataRef.current = next;
      return next;
    },
  });
}
