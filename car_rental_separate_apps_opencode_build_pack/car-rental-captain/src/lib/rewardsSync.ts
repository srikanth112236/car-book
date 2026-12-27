/**
 * Pure Phase 5 rewards sync helpers shared by the Kwiqdo apps.
 * Socket events are hints only: clients invalidate TanStack Query keys and
 * refetch authoritative REST snapshots (no optimistic money state).
 */

export type RewardsAudience = 'captain' | 'customer';
export type RewardsSyncStatus = 'live' | 'reconnecting' | 'offline';

export const REWARD_POLL_INTERVAL_MS = 60_000;

export const REWARD_REALTIME_EVENTS = [
  'milestone.progress',
  'milestone.unlocked',
  'commission.slab_changed',
  'commission.free_day_activated',
  'savings.progress',
  'savings.unlocked',
  'savings.cashback_applied',
  'savings.discount_applied',
  'inbox.updated',
] as const;

export type RewardRealtimeEvent = (typeof REWARD_REALTIME_EVENTS)[number];

const CAPTAIN_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['captain-rewards'],
  ['captain-rewards', 'history'],
  ['captain-rewards', 'free-days'],
  ['captain-commission'],
  ['captain-milestones'],
  ['captain-incentives'],
  ['captain-finance-summary'],
  ['captain-inbox'],
  ['captain-inbox-unread'],
];

const CUSTOMER_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['customer-rewards'],
  ['customer-rewards', 'cashback'],
  ['customer-rewards', 'discounts'],
  ['portal-rewards'],
  ['portal-rewards', 'discounts'],
  ['portal-rewards', 'history'],
  ['portal-pass'],
  ['portal-pass-receipts'],
];

const CAPTAIN_RIDE_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['captain-active-ride'],
  ['captain-ride-offers-poll'],
  ['captain-offers'],
  ['captain-finance-summary'],
  ['captain-rewards'],
  ['captain-commission'],
  ['captain-milestones'],
  ['captain-inbox'],
  ['captain-inbox-unread'],
];

const CAPTAIN_OFFER_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['captain-offers'],
  ['captain-ride-offers-poll'],
  ['captain-parcel-offers'],
  ['captain-delivery-offers'],
  ['captain-active-ride'],
  ['captain-active-delivery'],
  ['captain-me'],
];

const CAPTAIN_JOB_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['captain-active-delivery'],
  ['captain-delivery-offers'],
  ['captain-parcel-offers'],
  ['captain-active-ride'],
  ['captain-inbox'],
  ['captain-inbox-unread'],
  ['captain-finance-summary'],
];

const CUSTOMER_RIDE_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['customer-active-ride'],
  ['ride-snapshot'],
  ['ride-payment'],
  ['ride-receipt'],
  ['ride-chat'],
  ['customer-rewards'],
  ['customer-rewards', 'discounts'],
  ['portal-rewards'],
  ['portal-rewards', 'discounts'],
  ['portal-rewards', 'history'],
  ['portal-pass'],
  ['portal-pass-receipts'],
  ['customer-inbox'],
  ['customer-inbox-unread'],
];

const CUSTOMER_OFFER_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['customer-active-ride'],
  ['customer-rewards'],
  ['portal-rewards'],
];

const CUSTOMER_JOB_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['customer-active-ride'],
  ['ride-snapshot'],
  ['customer-rewards'],
  ['portal-rewards'],
];

const CAPTAIN_PAYOUT_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['captain-finance-summary'],
  ['captain-payouts'],
  ['captain-statement'],
  ['captain-ledger'],
  ['captain-rewards'],
];

export function isRewardRealtimeEvent(event: unknown): event is RewardRealtimeEvent {
  return (REWARD_REALTIME_EVENTS as readonly string[]).includes(String(event ?? '').trim());
}

/** Strip `/api/v1` from API_BASE to get the Socket.IO origin. */
export function resolveRewardsSocketOrigin(apiBase: string): string {
  return String(apiBase ?? '')
    .trim()
    .replace(/\/api\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

export function rewardQueryKeysForAudience(
  audience: RewardsAudience,
): readonly (readonly unknown[])[] {
  return audience === 'captain' ? CAPTAIN_QUERY_KEYS : CUSTOMER_QUERY_KEYS;
}

export function rewardQueryKeysForEvent(
  event: unknown,
  audience?: RewardsAudience,
): readonly (readonly unknown[])[] {
  const name = String(event ?? '').trim().toLowerCase();
  if (name.startsWith('milestone.') || name.startsWith('commission.')) return CAPTAIN_QUERY_KEYS;
  if (name.startsWith('savings.')) return CUSTOMER_QUERY_KEYS;
  if (name.startsWith('inbox.')) {
    return audience === 'customer' ? CUSTOMER_QUERY_KEYS : CAPTAIN_QUERY_KEYS;
  }
  if (name.startsWith('ride.') || name.startsWith('payment.')) {
    if (audience === 'captain') return CAPTAIN_RIDE_QUERY_KEYS;
    if (audience === 'customer') return CUSTOMER_RIDE_QUERY_KEYS;
    return [...CAPTAIN_RIDE_QUERY_KEYS, ...CUSTOMER_RIDE_QUERY_KEYS];
  }
  if (name.startsWith('offer.')) {
    if (audience === 'customer') return CUSTOMER_OFFER_QUERY_KEYS;
    return CAPTAIN_OFFER_QUERY_KEYS;
  }
  if (name.startsWith('job.')) {
    if (audience === 'customer') return CUSTOMER_JOB_QUERY_KEYS;
    return CAPTAIN_JOB_QUERY_KEYS;
  }
  if (
    name.startsWith('payout.') ||
    name.startsWith('earnings.') ||
    name.startsWith('captain.weekly_recap') ||
    name.startsWith('captain.daily_summary')
  ) {
    return audience === 'customer' ? [] : CAPTAIN_PAYOUT_QUERY_KEYS;
  }
  return [];
}

/** Ignore out-of-order responses whose authoritative `asOf` is older. */
export function isStaleRewardSnapshot(
  incomingAsOf: unknown,
  lastAsOf: unknown,
): boolean {
  const incoming = new Date(String(incomingAsOf ?? '')).getTime();
  if (!Number.isFinite(incoming)) return true;
  if (lastAsOf === undefined || lastAsOf === null || String(lastAsOf).trim() === '') return false;
  const last = new Date(String(lastAsOf)).getTime();
  if (!Number.isFinite(last)) return false;
  return incoming < last;
}

/** Short IST `asOf` label for rewards headers (honest server timestamp). */
export function formatRewardsAsOf(asOf: unknown): string {
  const date = new Date(String(asOf ?? ''));
  if (!Number.isFinite(date.getTime())) return 'As of —';
  const text = date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
  return `As of ${text} IST`;
}
