import {
  NOTIFICATION_EVENTS,
  notificationEventFor,
  type NotificationChannel,
} from './notification-events';

// Re-exported helpers keep the channel preference key mapping in one place.

export const PREFERENCE_CHANNELS: NotificationChannel[] = [
  'in-app',
  'email',
  'sms',
  'whatsapp',
  'push',
];

export const PREFERENCE_CATEGORIES = [
  ...new Set(NOTIFICATION_EVENTS.map((def) => def.category)),
];

export const CHANNEL_PREFERENCE_KEY: Record<string, string> = {
  'in-app': 'inAppNotify',
  email: 'emailNotify',
  sms: 'smsNotify',
  whatsapp: 'whatsappNotify',
  push: 'pushNotify',
};

export const BOOLEAN_PREFERENCE_KEYS = [
  'inAppNotify',
  'emailNotify',
  'smsNotify',
  'whatsappNotify',
  'pushNotify',
  'marketingNotify',
  'transactionalNotify',
  'dailyDigest',
];

export const DEFAULT_NOTIFICATION_PREFERENCES: Record<string, any> = {
  inAppNotify: true,
  emailNotify: true,
  smsNotify: true,
  whatsappNotify: true,
  pushNotify: true,
  marketingNotify: false,
  transactionalNotify: true,
  dailyDigest: true,
  digestMode: 'instant',
  quietHours: {
    enabled: false,
    start: '22:00',
    end: '07:00',
    timezone: 'Asia/Kolkata',
  },
  categories: {},
};

/** Event/category/channel matrix metadata shared by staff and portal UIs. */
export function notificationPreferenceCatalog() {
  return {
    channels: PREFERENCE_CHANNELS.map((channel) => ({
      key: channel,
      preferenceKey: CHANNEL_PREFERENCE_KEY[channel],
      label:
        channel === 'in-app'
          ? 'In-app'
          : channel === 'email'
            ? 'Email'
            : channel === 'sms'
              ? 'SMS'
              : channel === 'whatsapp'
                ? 'WhatsApp'
                : 'Push',
    })),
    categories: PREFERENCE_CATEGORIES.map((category) => ({
      key: category,
      label: category.charAt(0).toUpperCase() + category.slice(1),
      events: NOTIFICATION_EVENTS.filter((def) => def.category === category).map((def) => ({
        key: def.key,
        title: def.title,
        priority: def.priority,
        protected: isPreferenceProtectedEvent(def.key),
        defaultChannels: [...new Set<NotificationChannel>(['in-app', ...def.defaultChannels])],
      })),
    })),
    protectedEvents: NOTIFICATION_EVENTS.filter((def) =>
      isPreferenceProtectedEvent(def.key),
    ).map((def) => def.key),
    defaults: DEFAULT_NOTIFICATION_PREFERENCES,
  };
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Security and critical safety alerts can never be muted by preferences. */
export function isPreferenceProtectedEvent(event: string): boolean {
  const def = notificationEventFor(event);
  if (!def) return false;
  return def.category === 'security' || def.priority === 'critical';
}

export interface QuietHoursPreference {
  enabled?: boolean;
  start?: string;
  end?: string;
  timezone?: string;
}

export interface NotificationPreferenceOptions {
  audience?: 'user' | 'customer';
  channel: string;
  event: string;
  now?: Date;
}

function minutesOfDay(value?: string): number | null {
  if (!value || !TIME_PATTERN.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function currentMinutesInTimezone(now: Date, timezone?: string): number {
  if (timezone) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const hour = Number(parts.find((part) => part.type === 'hour')?.value);
      const minute = Number(parts.find((part) => part.type === 'minute')?.value);
      if (Number.isFinite(hour) && Number.isFinite(minute)) {
        return (hour % 24) * 60 + minute;
      }
    } catch {
      /* invalid timezone falls back to the server local clock */
    }
  }
  return now.getHours() * 60 + now.getMinutes();
}

export function inQuietHours(
  quietHours: QuietHoursPreference | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!quietHours?.enabled) return false;
  const start = minutesOfDay(quietHours.start || '22:00');
  const end = minutesOfDay(quietHours.end || '07:00');
  if (start === null || end === null || start === end) return false;
  const current = currentMinutesInTimezone(now, quietHours.timezone);
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

/**
 * Single preference engine for users and customers.
 *
 * Order: protected/system events always pass; then channel opt-out; marketing /
 * transactional consent; category matrix; digest mode; quiet hours.
 */
export function allowsChannelByPreferences(
  preferences: Record<string, any> | null | undefined,
  options: NotificationPreferenceOptions,
): boolean {
  const prefs = preferences || {};
  const channel = String(options.channel || 'in-app');
  const event = String(options.event || 'manual');
  if (isPreferenceProtectedEvent(event)) return true;

  const preferenceKey = CHANNEL_PREFERENCE_KEY[channel];
  if (preferenceKey && prefs[preferenceKey] === false) return false;

  const def = notificationEventFor(event);
  const marketing =
    event.includes('marketing') ||
    event.includes('offer') ||
    event === 'superadmin.broadcast_offer';
  if (marketing && prefs.marketingNotify === false) return false;

  const safetyOrSupport = event === 'driver.sos' || event.startsWith('support.');
  if (prefs.transactionalNotify === false && !safetyOrSupport && !marketing) {
    return false;
  }

  const category = def?.category;
  if (category) {
    const categoryPref = prefs.categories?.[category];
    if (categoryPref === false) return false;
    if (categoryPref && typeof categoryPref === 'object') {
      if (categoryPref[channel] === false) return false;
    }
  }

  if (channel !== 'in-app') {
    if (event === 'approval.digest' && prefs.dailyDigest === false) return false;
    if (
      prefs.digestMode === 'daily' &&
      !event.endsWith('.digest') &&
      ['low', 'normal'].includes(String(def?.priority || 'normal'))
    ) {
      return false;
    }
    if (inQuietHours(prefs.quietHours, options.now || new Date())) return false;
  }

  return true;
}

/**
 * Sanitises notification preference patches while preserving unrelated
 * customer preference fields. Unknown keys/channels/categories are dropped.
 */
export function sanitizeNotificationPreferences(
  input: any,
  current: Record<string, any> | null | undefined = {},
): Record<string, any> {
  const base = current && typeof current === 'object' ? { ...current } : {};
  const patch = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const next: Record<string, any> = { ...base };

  for (const key of BOOLEAN_PREFERENCE_KEYS) {
    if (typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  if (patch.digestMode === 'instant' || patch.digestMode === 'daily') {
    next.digestMode = patch.digestMode;
  }
  if (patch.quietHours && typeof patch.quietHours === 'object') {
    const currentQuiet =
      base.quietHours && typeof base.quietHours === 'object' ? base.quietHours : {};
    const quiet: Record<string, any> = { ...currentQuiet };
    if (typeof patch.quietHours.enabled === 'boolean') {
      quiet.enabled = patch.quietHours.enabled;
    }
    if (typeof patch.quietHours.start === 'string' && TIME_PATTERN.test(patch.quietHours.start)) {
      quiet.start = patch.quietHours.start;
    }
    if (typeof patch.quietHours.end === 'string' && TIME_PATTERN.test(patch.quietHours.end)) {
      quiet.end = patch.quietHours.end;
    }
    if (typeof patch.quietHours.timezone === 'string') {
      quiet.timezone = patch.quietHours.timezone.trim().slice(0, 64) || undefined;
    }
    next.quietHours = quiet;
  }
  if (patch.categories && typeof patch.categories === 'object' && !Array.isArray(patch.categories)) {
    const existing =
      base.categories && typeof base.categories === 'object' && !Array.isArray(base.categories)
        ? { ...base.categories }
        : {};
    for (const category of PREFERENCE_CATEGORIES) {
      if (!(category in patch.categories)) continue;
      const value = patch.categories[category];
      if (typeof value === 'boolean') {
        existing[category] = value;
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        const prev =
          existing[category] && typeof existing[category] === 'object'
            ? { ...existing[category] }
            : {};
        for (const channel of PREFERENCE_CHANNELS) {
          if (typeof value[channel] === 'boolean') prev[channel] = value[channel];
        }
        existing[category] = prev;
      }
    }
    next.categories = existing;
  }
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    delete next[bad];
  }
  return next;
}
