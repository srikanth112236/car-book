/**
 * Pure notification-preference rules (P1.4), mirrored with the backend
 * `notification-preferences.rules` so display gating matches push gating.
 */

export const NOTIFICATION_CATEGORIES = ['offers', 'rewards', 'payouts', 'rides', 'marketing'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface NotificationChannelPrefs {
  push: boolean;
  inApp: boolean;
}

export interface NotificationQuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface NotificationPreferences {
  categories: Record<NotificationCategory, NotificationChannelPrefs>;
  quietHours: NotificationQuietHours;
  commuteReminders: boolean;
  offersAndSavings: boolean;
  milestoneAlerts: boolean;
  earningsMotivators: boolean;
}

export type NotificationEngagementTopic =
  | 'commuteReminders'
  | 'offersAndSavings'
  | 'milestoneAlerts'
  | 'earningsMotivators';

export const NOTIFICATION_ENGAGEMENT_TOPICS: readonly NotificationEngagementTopic[] = [
  'commuteReminders',
  'offersAndSavings',
  'milestoneAlerts',
  'earningsMotivators',
];

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  categories: {
    offers: { push: true, inApp: true },
    rewards: { push: true, inApp: true },
    payouts: { push: true, inApp: true },
    rides: { push: true, inApp: true },
    marketing: { push: false, inApp: true },
  },
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  commuteReminders: true,
  offersAndSavings: true,
  milestoneAlerts: true,
  earningsMotivators: true,
};

export const CRITICAL_NOTIFICATION_CATEGORIES: ReadonlySet<NotificationCategory> = new Set([
  'rides',
  'offers',
]);

export function defaultNotificationPreferences(): NotificationPreferences {
  return {
    categories: {
      offers: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories.offers },
      rewards: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories.rewards },
      payouts: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories.payouts },
      rides: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories.rides },
      marketing: { ...DEFAULT_NOTIFICATION_PREFERENCES.categories.marketing },
    },
    quietHours: { ...DEFAULT_NOTIFICATION_PREFERENCES.quietHours },
    commuteReminders: DEFAULT_NOTIFICATION_PREFERENCES.commuteReminders,
    offersAndSavings: DEFAULT_NOTIFICATION_PREFERENCES.offersAndSavings,
    milestoneAlerts: DEFAULT_NOTIFICATION_PREFERENCES.milestoneAlerts,
    earningsMotivators: DEFAULT_NOTIFICATION_PREFERENCES.earningsMotivators,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidQuietTime(value: unknown): boolean {
  return typeof value === 'string' && TIME_RE.test(value.trim());
}

/** Coerce unknown/stored data into valid preferences (defaults on bad data). */
export function coerceNotificationPreferences(raw: unknown): NotificationPreferences {
  const next = defaultNotificationPreferences();
  if (!raw || typeof raw !== 'object') return next;
  const source = raw as Record<string, any>;
  const categories = source.categories;
  if (categories && typeof categories === 'object') {
    for (const category of NOTIFICATION_CATEGORIES) {
      const value = (categories as any)[category];
      if (value && typeof value === 'object') {
        next.categories[category] = {
          push: typeof value.push === 'boolean' ? value.push : next.categories[category].push,
          inApp: typeof value.inApp === 'boolean' ? value.inApp : next.categories[category].inApp,
        };
      }
    }
  }
  const quiet = source.quietHours;
  if (quiet && typeof quiet === 'object') {
    next.quietHours = {
      enabled: typeof quiet.enabled === 'boolean' ? quiet.enabled : next.quietHours.enabled,
      start: isValidQuietTime(quiet.start) ? String(quiet.start).trim() : next.quietHours.start,
      end: isValidQuietTime(quiet.end) ? String(quiet.end).trim() : next.quietHours.end,
    };
  }
  const topics = source.topics && typeof source.topics === 'object' ? source.topics : {};
  for (const topic of NOTIFICATION_ENGAGEMENT_TOPICS) {
    const topLevel = source[topic];
    const nested = (topics as Record<string, unknown>)[topic];
    const value = typeof topLevel === 'boolean' ? topLevel : nested;
    if (typeof value === 'boolean') next[topic] = value;
  }
  return next;
}

export function notificationCategoryForEvent(event: unknown): NotificationCategory | null {
  const name = String(event ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (!name) return null;
  // Parcel/delivery: offers are critical offers; status updates ride the rides category.
  if (name.startsWith('delivery.offer')) return 'offers';
  if (name.startsWith('delivery.')) return 'rides';
  if (
    name.includes('sos') ||
    name.includes('safety') ||
    name.startsWith('ride.') ||
    name.startsWith('payment.') ||
    name.startsWith('dispute.') ||
    name.startsWith('rating.') ||
    name.includes('payment_pending') ||
    name.includes('driver_arrived')
  ) {
    return 'rides';
  }
  if (
    name.startsWith('payout.') ||
    name.startsWith('earnings.') ||
    name.startsWith('advance.') ||
    name.includes('payout')
  ) {
    return 'payouts';
  }
  if (
    name.startsWith('offer.') ||
    name.includes('new_offer') ||
    name === 'job.offer' ||
    name.startsWith('job.offer')
  ) {
    return 'offers';
  }
  if (
    name.startsWith('milestone.') ||
    name.startsWith('commission.') ||
    name.startsWith('savings.') ||
    name.startsWith('discount.') ||
    name.startsWith('pass.') ||
    name.startsWith('referral.') ||
    name.startsWith('tier.') ||
    name.startsWith('loyalty.') ||
    name.startsWith('streak.') ||
    name.startsWith('rewards.') ||
    name.startsWith('captain.weekly_recap') ||
    name.includes('free_day') ||
    name.includes('cashback') ||
    name.includes('discount')
  ) {
    return 'rewards';
  }
  if (name.startsWith('marketing') || name.includes('promo')) return 'marketing';
  if (name.startsWith('job.')) return 'offers';
  return null;
}

export function notificationTopicForEvent(event: unknown): NotificationEngagementTopic | null {
  const name = String(event ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (!name) return null;
  if (
    name.startsWith('commute.') ||
    name.startsWith('favorite_captain.') ||
    name.startsWith('shift.') ||
    name.startsWith('ride.scheduled_') ||
    name.startsWith('ride.recurring_') ||
    name.startsWith('captain.morning_kickoff') ||
    name.startsWith('captain.afternoon_parcels') ||
    name.startsWith('captain.zone_busy')
  ) {
    return 'commuteReminders';
  }
  if (
    name.startsWith('discount.') ||
    name.startsWith('pass.') ||
    name.startsWith('offers.') ||
    name.startsWith('referral.') ||
    name.startsWith('savings.') ||
    name.startsWith('rewards.')
  ) {
    return 'offersAndSavings';
  }
  if (
    name.startsWith('milestone.') ||
    name.startsWith('commission.') ||
    name.startsWith('free_day.') ||
    name.startsWith('loyalty.') ||
    name.startsWith('tier.') ||
    name.startsWith('streak.') ||
    name.startsWith('captain.slab_nudge') ||
    name.startsWith('captain.milestone_nudge') ||
    name.startsWith('captain.free_day_expiry') ||
    name.startsWith('captain.weekly_recap')
  ) {
    return 'milestoneAlerts';
  }
  return null;
}

function minutesOfDayIST(date: Date): number {
  const shifted = new Date(date.getTime() + 330 * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function isInQuietHours(quiet: NotificationQuietHours, date: Date = new Date()): boolean {
  if (!quiet?.enabled) return false;
  if (!isValidQuietTime(quiet.start) || !isValidQuietTime(quiet.end)) return false;
  if (quiet.start === quiet.end) return false;
  const nowMin = minutesOfDayIST(date);
  const startMin = timeToMinutes(quiet.start);
  const endMin = timeToMinutes(quiet.end);
  if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
  return nowMin >= startMin || nowMin < endMin;
}

/** Display decision for a foreground/background push banner under prefs. */
export function shouldDisplayPushForEvent(
  preferences: NotificationPreferences,
  event: unknown,
  now: Date = new Date(),
): boolean {
  const topic = notificationTopicForEvent(event);
  if (topic && preferences[topic] === false) return false;
  const category = notificationCategoryForEvent(event);
  if (!category) return true;
  if (preferences.categories[category]?.push === false) return false;
  if (
    !CRITICAL_NOTIFICATION_CATEGORIES.has(category) &&
    isInQuietHours(preferences.quietHours, now)
  ) {
    return false;
  }
  return true;
}
