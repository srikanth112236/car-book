import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { API_BASE, getAccessToken } from '../api/client';
import {
  REWARD_POLL_INTERVAL_MS,
  resolveRewardsSocketOrigin,
  rewardQueryKeysForAudience,
  rewardQueryKeysForEvent,
  type RewardsAudience,
  type RewardsSyncStatus,
} from '../lib/rewardsSync';
import { subscribeRewardsRealtime } from '../realtime/rewardsRealtimeClient';
import { playAlert } from '../lib/alertEngine';
import { speakForPushEvent } from '../lib/voiceAlerts';

/**
 * Phase 5 rewards client sync:
 * - socket hint event -> invalidate reward query keys (REST snapshot authoritative)
 * - reconnect -> invalidate to recover hints missed while offline
 * - foreground -> invalidate/refetch
 * - 60s poll while the hook is mounted (rewards screen visible)
 * - no optimistic money updates; callers ignore stale `asOf` snapshots with
 *   `isStaleRewardSnapshot` (via `useRewardsSnapshotQuery`) and show
 *   `formatRewardsAsOf(asOf)`.
 */
export function useRewardsSync(
  audience: RewardsAudience,
  options: { enabled?: boolean } = {},
): { status: RewardsSyncStatus } {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RewardsSyncStatus>('offline');
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!enabled) return undefined;
    const invalidate = (keys: readonly (readonly unknown[])[]) => {
      for (const key of keys) {
        void queryClient.invalidateQueries({ queryKey: key as any });
      }
    };
    const audienceKeys = rewardQueryKeysForAudience(audience);
    const unsubscribe = subscribeRewardsRealtime(
      resolveRewardsSocketOrigin(API_BASE),
      getAccessToken,
      {
        onConnectionChange: setStatus,
        onConnected: () => invalidate(audienceKeys),
        onHint: (hint) => {
          if (audience === 'captain') {
            if (hint.event === 'milestone.unlocked') {
              const amountPaise = Number(
                hint.data?.rewardValuePaise ?? hint.data?.amountPaise ?? 0,
              );
              void playAlert('milestone_bonus', {
                amountPaise: Number.isFinite(amountPaise) && amountPaise > 0 ? amountPaise : undefined,
              });
            } else {
              void speakForPushEvent(hint.event, hint.data ?? {});
            }
          }
          const eventKeys = rewardQueryKeysForEvent(hint.event, audience);
          invalidate(eventKeys.length > 0 ? eventKeys : audienceKeys);
        },
      },
    );
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') invalidate(audienceKeys);
    }, REWARD_POLL_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') invalidate(audienceKeys);
    });
    return () => {
      clearInterval(poll);
      subscription.remove();
      unsubscribe();
    };
  }, [audience, enabled, queryClient]);

  return { status: enabled ? status : 'offline' };
}
