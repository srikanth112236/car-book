import * as SecureStore from 'expo-secure-store';
import { api } from '../api/client';
import {
  coerceNotificationPreferences,
  defaultNotificationPreferences,
  shouldDisplayPushForEvent as shouldDisplayForPrefs,
  type NotificationCategory,
  type NotificationEngagementTopic,
  type NotificationPreferences,
} from './notification-prefs-rules';

export type {
  NotificationCategory,
  NotificationEngagementTopic,
  NotificationPreferences,
};

const PREFS_KEY = 'wh_customer_notification_prefs_v1';
const LEGACY_SAVINGS_KEY = 'wh_customer_notify_savings';
const API_PATH = '/notifications/preferences';

let cached: NotificationPreferences | null = null;

async function persist(prefs: NotificationPreferences): Promise<void> {
  cached = prefs;
  try {
    await SecureStore.setItemAsync(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* in-memory copy still applies for this session */
  }
}

/** Load cached preferences (SecureStore), migrating the legacy savings toggle. */
export async function loadNotificationPreferences(): Promise<NotificationPreferences> {
  if (cached) return cached;
  try {
    const raw = await SecureStore.getItemAsync(PREFS_KEY);
    if (raw) {
      cached = coerceNotificationPreferences(JSON.parse(raw));
      return cached;
    }
    const legacy = await SecureStore.getItemAsync(LEGACY_SAVINGS_KEY);
    const prefs = defaultNotificationPreferences();
    if (legacy !== null) prefs.categories.rewards.push = legacy !== 'false';
    cached = prefs;
    return cached;
  } catch {
    cached = defaultNotificationPreferences();
    return cached;
  }
}

/** Synchronous cached read for notification handlers. */
export function getNotificationPreferences(): NotificationPreferences {
  return cached ?? defaultNotificationPreferences();
}

/** Fetch server preferences and refresh the local cache (best-effort). */
export async function syncNotificationPreferences(): Promise<NotificationPreferences> {
  try {
    const remote = await api<NotificationPreferences>(API_PATH);
    const prefs = coerceNotificationPreferences(remote);
    await persist(prefs);
    return prefs;
  } catch {
    return loadNotificationPreferences();
  }
}

/** Persist a full/partial update: optimistic local cache + server PATCH. */
export async function saveNotificationPreferences(
  patch: Partial<{
    categories: Partial<Record<NotificationCategory, Partial<{ push: boolean; inApp: boolean }>>>;
    quietHours: Partial<{ enabled: boolean; start: string; end: string }>;
    commuteReminders: boolean;
    offersAndSavings: boolean;
    milestoneAlerts: boolean;
  }>,
): Promise<NotificationPreferences> {
  const current = await loadNotificationPreferences();
  const next = coerceNotificationPreferences({
    ...current,
    ...(patch.commuteReminders !== undefined ? { commuteReminders: patch.commuteReminders } : {}),
    ...(patch.offersAndSavings !== undefined ? { offersAndSavings: patch.offersAndSavings } : {}),
    ...(patch.milestoneAlerts !== undefined ? { milestoneAlerts: patch.milestoneAlerts } : {}),
    categories: {
      ...current.categories,
      ...Object.fromEntries(
        Object.entries(patch.categories ?? {}).map(([category, value]) => [
          category,
          { ...current.categories[category as NotificationCategory], ...(value ?? {}) },
        ]),
      ),
    },
    quietHours: { ...current.quietHours, ...(patch.quietHours ?? {}) },
  });
  await persist(next);
  try {
    const remote = await api<NotificationPreferences>(API_PATH, {
      method: 'PATCH',
      body: patch,
    });
    const synced = coerceNotificationPreferences(remote);
    await persist(synced);
    return synced;
  } catch {
    return next;
  }
}

/** Foreground/background display gate shared by push handlers. */
export function shouldDisplayForEvent(event: unknown, now: Date = new Date()): boolean {
  return shouldDisplayForPrefs(getNotificationPreferences(), event, now);
}

// ---------------------------------------------------------------------------
// Legacy savings-toggle compatibility (maps to the rewards push channel)
// ---------------------------------------------------------------------------

export async function loadSavingsNotificationsPref(): Promise<boolean> {
  const prefs = await loadNotificationPreferences();
  return prefs.categories.rewards.push !== false;
}

export function getSavingsNotificationsPref(): boolean {
  return getNotificationPreferences().categories.rewards.push !== false;
}

export async function setSavingsNotificationsPref(enabled: boolean): Promise<void> {
  await saveNotificationPreferences({ categories: { rewards: { push: Boolean(enabled) } } });
}
