import { BadRequestException } from '@nestjs/common';
import {
  PRIVACY_CONSENT_PURPOSES,
  type PrivacyConsentPurpose,
} from '../captain-kyc/captain-kyc.constants';

/**
 * Pure notification-preference rules (P1.4).
 *
 * Categories × channels (push / in-app) plus IST quiet hours. Critical
 * categories (`rides`, `offers` — which include safety/SOS and ride/payment
 * criticals) always deliver push regardless of quiet hours; muting a
 * category's push channel never blocks its in-app delivery.
 */

export const NOTIFICATION_CATEGORIES = ['offers', 'rewards', 'payouts', 'rides', 'marketing'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CHANNELS = ['push', 'inApp'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface NotificationChannelPrefs {
  push: boolean;
  inApp: boolean;
}

export interface NotificationQuietHours {
  enabled: boolean;
  /** HH:MM 24h IST */
  start: string;
  /** HH:MM 24h IST; may be <= start for overnight windows */
  end: string;
}

export interface NotificationPurposeConsent {
  granted: boolean;
  withdrawnAt?: string;
}

export interface NotificationPreferences {
  categories: Record<NotificationCategory, NotificationChannelPrefs>;
  quietHours: NotificationQuietHours;
  /** Engagement topic opt-ins (default true unless explicitly opted out). */
  commuteReminders: boolean;
  offersAndSavings: boolean;
  milestoneAlerts: boolean;
  /** Purpose-level consent state (withdrawal stored here; absent = not withdrawn). */
  purposeConsents?: Partial<Record<PrivacyConsentPurpose, NotificationPurposeConsent>>;
}

export const NOTIFICATION_ENGAGEMENT_TOPICS = [
  'commuteReminders',
  'offersAndSavings',
  'milestoneAlerts',
] as const;
export type NotificationEngagementTopic = (typeof NOTIFICATION_ENGAGEMENT_TOPICS)[number];

/** Which notification categories stop when a privacy purpose is withdrawn. */
export const PRIVACY_PURPOSE_NOTIFICATION_CATEGORIES: Record<
  PrivacyConsentPurpose,
  NotificationCategory[]
> = {
  commute_reminders: ['rides'],
  milestone_alerts: ['rewards'],
  offers_and_savings: ['offers', 'marketing'],
  identity_vehicle_check: [],
  payout_bank_check: [],
};

/** Which engagement topic switches off when a privacy purpose is withdrawn. */
export const PRIVACY_PURPOSE_ENGAGEMENT_TOPICS: Partial<
  Record<PrivacyConsentPurpose, NotificationEngagementTopic>
> = {
  commute_reminders: 'commuteReminders',
  milestone_alerts: 'milestoneAlerts',
  offers_and_savings: 'offersAndSavings',
};

export function notificationCategoriesForPrivacyPurpose(
  purpose: PrivacyConsentPurpose,
): NotificationCategory[] {
  return [...(PRIVACY_PURPOSE_NOTIFICATION_CATEGORIES[purpose] ?? [])];
}

export function sanitizeNotificationPurposeConsents(
  raw: unknown,
): Partial<Record<PrivacyConsentPurpose, NotificationPurposeConsent>> {
  const out: Partial<Record<PrivacyConsentPurpose, NotificationPurposeConsent>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const purpose of PRIVACY_CONSENT_PURPOSES) {
    const entry = (raw as Record<string, any>)[purpose];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (typeof entry.granted !== 'boolean') continue;
    out[purpose] = {
      granted: entry.granted,
      ...(typeof entry.withdrawnAt === 'string' && entry.withdrawnAt.trim()
        ? { withdrawnAt: entry.withdrawnAt.trim() }
        : {}),
    };
  }
  return out;
}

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
  purposeConsents: {},
};

/** Categories that bypass quiet hours (ride-critical / casting offers / safety). */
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
    purposeConsents: { ...(DEFAULT_NOTIFICATION_PREFERENCES.purposeConsents ?? {}) },
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidQuietTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value.trim());
}

function invalid(message: string): BadRequestException {
  return new BadRequestException({
    code: 'NOTIFICATION_PREFERENCES_INVALID',
    message,
  });
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readStrictOptionalBool(value: unknown, label: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw invalid(`${label} must be a boolean`);
  return value;
}

/**
 * Merge a partial patch over the current prefs with strict validation:
 * unknown categories/channels or malformed quiet times are rejected.
 */
export function normalizeNotificationPreferencesPatch(
  patch: Record<string, any>,
  current: NotificationPreferences = defaultNotificationPreferences(),
): NotificationPreferences {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw invalid('preferences patch must be an object');
  }
  const next = defaultNotificationPreferences();
  // Start from current (validated shape).
  for (const category of NOTIFICATION_CATEGORIES) {
    next.categories[category] = { ...current.categories[category] };
  }
  next.quietHours = { ...current.quietHours };
  next.commuteReminders = current.commuteReminders !== false;
  next.offersAndSavings = current.offersAndSavings !== false;
  next.milestoneAlerts = current.milestoneAlerts !== false;
  next.purposeConsents = { ...(current.purposeConsents ?? {}) };

  // Accept topic toggles either top-level (canonical) or inside `topics`.
  const topics = (patch as any).topics;
  if (topics !== undefined) {
    if (!topics || typeof topics !== 'object' || Array.isArray(topics)) {
      throw invalid('topics must be an object');
    }
    for (const key of Object.keys(topics as Record<string, unknown>)) {
      if (!(NOTIFICATION_ENGAGEMENT_TOPICS as readonly string[]).includes(key)) {
        throw invalid(`Unknown notification topic: ${key}`);
      }
    }
    for (const topic of NOTIFICATION_ENGAGEMENT_TOPICS) {
      if ((topics as Record<string, unknown>)[topic] !== undefined) {
        next[topic] = readStrictOptionalBool(
          (topics as Record<string, unknown>)[topic],
          `topics.${topic}`,
          next[topic],
        );
      }
    }
  }
  for (const topic of NOTIFICATION_ENGAGEMENT_TOPICS) {
    if ((patch as Record<string, unknown>)[topic] !== undefined) {
      next[topic] = readStrictOptionalBool(
        patch[topic],
        topic,
        next[topic],
      );
    }
  }

  const categories = (patch as any).categories;
  if (categories !== undefined) {
    if (!categories || typeof categories !== 'object' || Array.isArray(categories)) {
      throw invalid('categories must be an object');
    }
    for (const [category, value] of Object.entries(categories)) {
      if (!(NOTIFICATION_CATEGORIES as readonly string[]).includes(category)) {
        throw invalid(`Unknown notification category: ${category}`);
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw invalid(`categories.${category} must be an object`);
      }
      for (const channel of Object.keys(value as Record<string, unknown>)) {
        if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) {
          throw invalid(`Unknown notification channel: ${channel}`);
        }
      }
      const cat = category as NotificationCategory;
      next.categories[cat] = {
        push: asBool((value as any).push, next.categories[cat].push),
        inApp: asBool((value as any).inApp, next.categories[cat].inApp),
      };
    }
  }

  const quiet = (patch as any).quietHours;
  if (quiet !== undefined) {
    if (!quiet || typeof quiet !== 'object' || Array.isArray(quiet)) {
      throw invalid('quietHours must be an object');
    }
    if (quiet.start !== undefined) {
      if (!isValidQuietTime(quiet.start)) throw invalid('quietHours.start must be HH:MM (24h)');
      next.quietHours.start = String(quiet.start).trim();
    }
    if (quiet.end !== undefined) {
      if (!isValidQuietTime(quiet.end)) throw invalid('quietHours.end must be HH:MM (24h)');
      next.quietHours.end = String(quiet.end).trim();
    }
    next.quietHours.enabled = asBool(quiet.enabled, next.quietHours.enabled);
  }
  return next;
}

/** Coerce a stored/unknown shape into valid preferences (defaults on bad data). */
export function coerceNotificationPreferences(raw: unknown): NotificationPreferences {
  try {
    const base = defaultNotificationPreferences();
    if (!raw || typeof raw !== 'object') return base;
    const normalized = normalizeNotificationPreferencesPatch(raw as Record<string, any>, base);
    const rawPurposes = (raw as Record<string, any>).purposeConsents;
    normalized.purposeConsents =
      rawPurposes !== undefined
        ? sanitizeNotificationPurposeConsents(rawPurposes)
        : { ...(base.purposeConsents ?? {}) };
    return normalized;
  } catch {
    return defaultNotificationPreferences();
  }
}

/** Map a push/realtime event name to its preference category (null = unmapped/always allowed). */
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

/**
 * Phase 0: map an event name to its engagement topic opt-in
 * (`commuteReminders | offersAndSavings | milestoneAlerts`; null = not topic-gated).
 * Mirrored verbatim in both mobile apps' `notification-prefs-rules.ts`.
 */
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
  return h * 60 + m;
}

/** True when `date` falls inside the quiet window (IST, overnight wrap supported). */
export function isInQuietHours(quiet: NotificationQuietHours, date: Date = new Date()): boolean {
  if (!quiet?.enabled) return false;
  if (!isValidQuietTime(quiet.start) || !isValidQuietTime(quiet.end)) return false;
  if (quiet.start === quiet.end) return false;
  const nowMin = minutesOfDayIST(date);
  const startMin = timeToMinutes(quiet.start);
  const endMin = timeToMinutes(quiet.end);
  if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
  // Overnight window (e.g. 22:00 -> 07:00).
  return nowMin >= startMin || nowMin < endMin;
}

export interface NotificationDeliveryDecision {
  allowed: boolean;
  category: NotificationCategory | null;
  reason?: 'category_push_disabled' | 'quiet_hours';
}

/**
 * Push-delivery decision for an event under the given preferences.
 * Critical categories bypass quiet hours but still respect an explicit
 * push-channel mute; unmapped events always deliver (legacy behavior).
 */
export function evaluateNotificationDelivery(input: {
  preferences: NotificationPreferences;
  event: unknown;
  now?: Date;
  channel?: NotificationChannel;
}): NotificationDeliveryDecision {
  const channel = input.channel ?? 'push';
  const category = notificationCategoryForEvent(input.event);
  if (!category) return { allowed: true, category: null };
  const channelEnabled = input.preferences.categories[category]?.[channel] !== false;
  if (!channelEnabled) {
    return { allowed: false, category, reason: 'category_push_disabled' };
  }
  if (
    channel === 'push' &&
    !CRITICAL_NOTIFICATION_CATEGORIES.has(category) &&
    isInQuietHours(input.preferences.quietHours, input.now ?? new Date())
  ) {
    return { allowed: false, category, reason: 'quiet_hours' };
  }
  return { allowed: true, category };
}
