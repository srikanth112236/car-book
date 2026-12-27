import notifee, {
  AndroidCategory,
  AndroidImportance,
  AndroidStyle,
  AndroidVisibility,
  EventType,
  type AndroidAction,
  type Event,
  type NotificationAndroid,
} from '@notifee/react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { API_BASE, getAccessToken } from '../api/client';
import { resolveNotificationRoute } from './pushPolicy';
import { captureException } from './sentry';
import type {
  PushChannelId,
  RichPushResolvedPayload,
} from '../../../wheelhouse-shared/notifications/rich-push';

const DEFAULT_COLOR = '#04A353';
const SMALL_ICON = 'notification_icon';
const APP_LOGO = require('../../assets/icon.png');
const DEFAULT_SOUND = 'default';

const CHANNEL_VERSION = 'v3';
const LEGACY_CHANNEL_IDS = [
  'ride_alerts',
  'chat_messages',
  'parcels',
  'promos',
  'system',
  'ride_alerts_v2',
  'chat_messages_v2',
  'parcels_v2',
  'sos_critical_v2',
  'promos_v2',
  'system_v2',
];

export type ExtendedChannelId = PushChannelId | 'sos_critical' | 'system_default';

const CHANNEL_CUSTOM_SOUNDS: Record<ExtendedChannelId, string> = {
  ride_alerts: 'kwiqdo_ride_alert',
  chat_messages: 'kwiqdo_chat_pop',
  parcels: 'kwiqdo_arrived',
  sos_critical: 'kwiqdo_urgent_sos',
  promos: 'kwiqdo_chime',
  system: 'kwiqdo_chime',
  system_default: DEFAULT_SOUND,
};

function toExtendedChannelId(logicalId?: string): ExtendedChannelId {
  if (
    logicalId === 'ride_alerts' ||
    logicalId === 'chat_messages' ||
    logicalId === 'parcels' ||
    logicalId === 'promos' ||
    logicalId === 'system' ||
    logicalId === 'sos_critical' ||
    logicalId === 'system_default'
  ) {
    return logicalId;
  }
  return 'system';
}

export function resolveAndroidChannelId(logicalId?: string): string {
  return `${toExtendedChannelId(logicalId)}_${CHANNEL_VERSION}`;
}

let channelsReady = false;

export async function ensureRichPushChannels(force = false): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (channelsReady && !force) return;

  // Remove old channels that may have been cached without sound on Android 8+
  await Promise.all(
    LEGACY_CHANNEL_IDS.map((oldId) => notifee.deleteChannel(oldId).catch(() => undefined)),
  );

  const defs: {
    id: string;
    name: string;
    description: string;
    importance: AndroidImportance;
    vibration: boolean;
    vibrationPattern?: number[];
    sound: string;
    bypassDnd?: boolean;
    lightColor: string;
  }[] = [
    {
      id: resolveAndroidChannelId('ride_alerts'),
      name: 'Ride Alerts',
      description: 'New ride requests, arrivals, and trip updates',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [250, 450, 250, 450],
      sound: CHANNEL_CUSTOM_SOUNDS.ride_alerts,
      bypassDnd: true,
      lightColor: '#04A353',
    },
    {
      id: resolveAndroidChannelId('chat_messages'),
      name: 'Chat Messages',
      description: 'Direct messages from customers',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [150, 300],
      sound: CHANNEL_CUSTOM_SOUNDS.chat_messages,
      lightColor: '#0D9488',
    },
    {
      id: resolveAndroidChannelId('parcels'),
      name: 'Parcel Updates',
      description: 'Parcel pickup, transit, and OTP delivery updates',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [200, 350],
      sound: CHANNEL_CUSTOM_SOUNDS.parcels,
      lightColor: '#0284C7',
    },
    {
      id: resolveAndroidChannelId('sos_critical'),
      name: 'Critical & SOS Alerts',
      description: 'Urgent ride offers and safety alerts',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [300, 500, 300, 500],
      sound: CHANNEL_CUSTOM_SOUNDS.sos_critical,
      bypassDnd: true,
      lightColor: '#DC2626',
    },
    {
      id: resolveAndroidChannelId('promos'),
      name: 'Incentives & Bonuses',
      description: 'Peak targets, surge zones, and bonus rewards',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [120, 240],
      sound: CHANNEL_CUSTOM_SOUNDS.promos,
      lightColor: '#D97706',
    },
    {
      id: resolveAndroidChannelId('system'),
      name: 'Payouts & Account',
      description: 'Instant payouts, documents, and daily summary',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [120, 240],
      sound: CHANNEL_CUSTOM_SOUNDS.system,
      lightColor: '#475569',
    },
    {
      id: resolveAndroidChannelId('system_default'),
      name: 'Default Sound Fallback',
      description: 'Standard Android notification sound for comparison',
      importance: AndroidImportance.HIGH,
      vibration: true,
      vibrationPattern: [150, 300],
      sound: CHANNEL_CUSTOM_SOUNDS.system_default,
      lightColor: '#64748B',
    },
  ];

  await Promise.all(
    defs.map((d) =>
      notifee.createChannel({
        id: d.id,
        name: d.name,
        description: d.description,
        importance: d.importance,
        sound: d.sound,
        vibration: d.vibration,
        ...(d.vibrationPattern ? { vibrationPattern: d.vibrationPattern } : {}),
        visibility: AndroidVisibility.PUBLIC,
        ...(d.bypassDnd ? { bypassDnd: true } : {}),
        lights: true,
        lightColor: d.lightColor,
      }),
    ),
  );
  channelsReady = true;
}

export async function getNotifeeChannelSummary(): Promise<
  { id: string; name: string; importance: number; sound?: string; vibration?: boolean }[]
> {
  if (Platform.OS !== 'android') return [];
  const list = await notifee.getChannels();
  return list
    .filter((c) => c.id.endsWith(`_${CHANNEL_VERSION}`))
    .map((c) => ({
      id: c.id,
      name: c.name,
      importance: c.importance ?? -1,
      sound: c.sound,
      vibration: c.vibration,
    }));
}

export function parseRichPushPayload(
  data?: Record<string, unknown>,
): RichPushResolvedPayload | null {
  if (!data) return null;
  const raw = data.richPayload;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as RichPushResolvedPayload;
      if (parsed && typeof parsed === 'object' && parsed.title) {
        return {
          ...parsed,
          actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 3) : [],
          color: parsed.color || DEFAULT_COLOR,
          channelId: parsed.channelId || 'system',
          style: parsed.style || 'text',
        };
      }
    } catch {
      // fall through to minimal payload below
    }
  }
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const body = typeof data.body === 'string' ? data.body.trim() : '';
  if (!title && !body) return null;
  return {
    eventKey: typeof data.eventKey === 'string' ? data.eventKey : 'system',
    title: title || 'Kwiqdo Pilot',
    body,
    style: 'text',
    color: DEFAULT_COLOR,
    channelId: 'system',
    priority: 'default',
    actions: [],
    ...(typeof data.deepLink === 'string' ? { deepLink: data.deepLink } : {}),
  };
}

function buildActions(payload: RichPushResolvedPayload): AndroidAction[] {
  return (payload.actions ?? []).slice(0, 3).map((act) => {
    const isReply =
      payload.style === 'messaging' &&
      (act.id === 'reply' || act.title.toLowerCase().includes('reply'));
    return {
      title: act.title,
      pressAction: {
        id: act.id,
        ...(act.intent === 'open_screen' && !isReply ? { launchActivity: 'default' } : {}),
      },
      ...(isReply
        ? {
            input: {
              allowFreeFormInput: true,
              placeholder: 'Type reply…',
            },
          }
        : {}),
    };
  });
}

function resolveSound(payload: RichPushResolvedPayload, channel: ExtendedChannelId): string {
  if (payload.sound === 'default') return DEFAULT_SOUND;
  if (payload.sound && payload.sound !== 'none') return payload.sound.replace(/\.(wav|mp3|ogg)$/i, '');
  return CHANNEL_CUSTOM_SOUNDS[channel] ?? DEFAULT_SOUND;
}

export async function renderRichNotification(
  data?: Record<string, unknown>,
  options?: { largeIconOverride?: string | number | object; pictureOverride?: string | number | object },
): Promise<string | null> {
  const payload = parseRichPushPayload(data);
  if (!payload) return null;

  await ensureRichPushChannels();

  const metaChannel = payload.meta?.channelOverride;
  const logicalChannel = toExtendedChannelId(metaChannel || payload.channelId || 'system');
  const androidChannelId = resolveAndroidChannelId(logicalChannel);
  const sound = resolveSound(payload, logicalChannel);
  const isOngoing = payload.meta?.ongoing === 'true';
  const loopSound = payload.meta?.loopSound === 'true';
  const timeoutAfterRaw = payload.meta?.timeoutAfterMs ? Number(payload.meta.timeoutAfterMs) : 0;
  const timeoutAfter = Number.isFinite(timeoutAfterRaw) && timeoutAfterRaw > 0 ? Math.round(timeoutAfterRaw) : undefined;

  const safeMax = payload.progress ? Math.max(1, Math.round(payload.progress.max || 100)) : 100;
  const safeCurrent = payload.progress
    ? Math.max(0, Math.min(safeMax, Math.round(payload.progress.current || 0)))
    : 0;

  const android: NotificationAndroid = {
    channelId: androidChannelId,
    smallIcon: SMALL_ICON,
    color: payload.color || DEFAULT_COLOR,
    sound,
    loopSound,
    ...(timeoutAfter ? { timeoutAfter } : {}),
    largeIcon: options?.largeIconOverride ?? payload.largeIconUrl ?? APP_LOGO,
    circularLargeIcon: true,
    importance: AndroidImportance.HIGH,
    pressAction: { id: 'default', launchActivity: 'default' },
    visibility: AndroidVisibility.PUBLIC,
    ongoing: isOngoing,
    autoCancel: !isOngoing,
    ...(payload.actions.length > 0 ? { actions: buildActions(payload) } : {}),
    ...(payload.notificationId ? { tag: payload.notificationId } : {}),
    ...(payload.progress
      ? {
          progress: {
            max: safeMax,
            current: safeCurrent,
            indeterminate:
              payload.progress.variant === 'indeterminate' ||
              Boolean(payload.progress.indeterminate),
          },
          ...(payload.progress.variant === 'countdown' && payload.progress.countdownSeconds
            ? {
                showChronometer: true,
                chronometerDirection: 'down' as const,
                timestamp: Date.now() + Math.max(1, payload.progress.countdownSeconds) * 1000,
              }
            : {}),
        }
      : {}),
    ...(payload.style === 'fullscreen'
      ? {
          fullScreenAction: { id: 'default', launchActivity: 'default' },
          category: AndroidCategory.CALL,
          importance: AndroidImportance.HIGH,
        }
      : {}),
  };

  const displayBody =
    payload.progress?.variant === 'milestones' && payload.progress.steps?.length
      ? `${payload.body}\n${payload.progress.steps
          .map((s, i) =>
            i < Math.round((safeCurrent / safeMax) * payload.progress!.steps!.length)
              ? `● ${s}`
              : `○ ${s}`,
          )
          .join('  →  ')}`
      : payload.htmlBody || payload.body;

  if (payload.style === 'big_text') {
    android.style = {
      type: AndroidStyle.BIGTEXT,
      title: payload.title,
      text: payload.htmlBody || payload.body,
      summary: 'Kwiqdo Pilot',
    };
  } else if (payload.style === 'image' && (options?.pictureOverride || payload.imageUrl)) {
    android.style = {
      type: AndroidStyle.BIGPICTURE,
      picture: (options?.pictureOverride ?? payload.imageUrl) as string,
      summary: payload.body,
    };
  } else if (payload.style === 'inbox' && payload.inboxLines?.length) {
    android.style = {
      type: AndroidStyle.INBOX,
      lines: payload.inboxLines.slice(0, 6),
      summary: `${payload.inboxLines.length} updates · Kwiqdo Pilot`,
    };
  } else if (payload.style === 'messaging') {
    android.style = {
      type: AndroidStyle.MESSAGING,
      person: { name: 'You' },
      messages: [
        {
          text: payload.body,
          timestamp: Date.now(),
          person: {
            name: payload.title || 'Customer',
          },
        },
      ],
    };
  }

  try {
    return await notifee.displayNotification({
      ...(payload.notificationId ? { id: payload.notificationId } : {}),
      title: payload.title,
      body: displayBody,
      data: {
        eventKey: payload.eventKey,
        ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
        ...(payload.meta ?? {}),
      },
      android,
    });
  } catch (err) {
    if (__DEV__) {
      console.warn('[Notifee] Rich render failed, falling back:', err);
    }
    // Graceful fallback: keep sound, logo, actions, and channel
    return await notifee.displayNotification({
      ...(payload.notificationId ? { id: payload.notificationId } : {}),
      title: payload.title,
      body: payload.body,
      data: {
        eventKey: payload.eventKey,
        fallbackUsed: 'true',
        ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
      },
      android: {
        channelId: androidChannelId,
        smallIcon: SMALL_ICON,
        largeIcon: APP_LOGO,
        circularLargeIcon: true,
        color: payload.color || DEFAULT_COLOR,
        sound,
    loopSound,
    ...(timeoutAfter ? { timeoutAfter } : {}),
        importance: AndroidImportance.HIGH,
        pressAction: { id: 'default', launchActivity: 'default' },
        ...(payload.actions.length > 0 ? { actions: buildActions(payload) } : {}),
      },
    });
  }
}

let backgroundEventRegistered = false;

async function postCaptainAction(
  targetPath: string,
  body: Record<string, unknown>,
  source: string,
): Promise<{ ok: boolean; json: Record<string, unknown> | null }> {
  if (!API_BASE) {
    captureException(new Error('Missing EXPO_PUBLIC_API_URL in notification action'), {
      source,
      targetPath,
    });
    return { ok: false, json: null };
  }
  const token =
    getAccessToken() ||
    (await SecureStore.getItemAsync('wh_captain_access_token').catch(() => null));
  if (!token) return { ok: false, json: null };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${API_BASE}${targetPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': Crypto.randomUUID(),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      captureException(new Error(`Notification action failed (${res.status})`), {
        source,
        targetPath,
        status: res.status,
      });
      return { ok: false, json };
    }
    return { ok: true, json };
  } catch (err) {
    captureException(err, { source, targetPath });
    return { ok: false, json: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleOfferNotificationAction(
  actionId: string,
  data: Record<string, string>,
): Promise<{ ok: boolean; rideId?: string }> {
  const normalized = actionId.trim().toLowerCase();
  const offerId = String(data.offerId || data.offer_id || '').trim();
  if (!offerId || (normalized !== 'accept' && normalized !== 'decline')) {
    return { ok: false };
  }
  const result = await postCaptainAction(
    `/rider/rides/offers/${encodeURIComponent(offerId)}/${normalized}`,
    {},
    `offer_${normalized}`,
  );
  const rideId =
    typeof result.json?.rideId === 'string' && result.json.rideId
      ? result.json.rideId
      : data.rideId || data.ride_id;
  return { ok: result.ok, rideId };
}

export async function handleGoOnlineNotificationAction(): Promise<{ ok: boolean }> {
  const result = await postCaptainAction('/rider/availability/online', {}, 'go_online');
  return { ok: result.ok };
}

export function registerRichPushBackgroundHandler(): void {
  if (backgroundEventRegistered || (Platform.OS !== 'android' && Platform.OS !== 'ios')) {
    return;
  }
  backgroundEventRegistered = true;
  notifee.onBackgroundEvent(async ({ type, detail }) => {
    const notificationId = detail.notification?.id;
    const actionId = detail.pressAction?.id;
    const data = (detail.notification?.data ?? {}) as Record<string, string>;
    if (type === EventType.ACTION_PRESS && actionId === 'dismiss' && notificationId) {
      await notifee.cancelNotification(notificationId).catch(() => undefined);
      return;
    }
    if (
      type === EventType.ACTION_PRESS &&
      (actionId === 'accept' || actionId === 'decline') &&
      Boolean(data.offerId || data.offer_id)
    ) {
      const result = await handleOfferNotificationAction(actionId, data);
      if (!result.ok) {
        // Keep notification visible on failure so captain can tap to open /offer.
        return;
      }
    } else if (type === EventType.ACTION_PRESS && actionId === 'go_online') {
      const result = await handleGoOnlineNotificationAction();
      if (!result.ok) {
        // Keep notification visible on failure so captain can tap to open /(tabs)/home.
        return;
      }
    } else if (type === EventType.ACTION_PRESS && detail.input) {
      const text = detail.input.trim();
      const jobId = String(data.jobId || data.job_id || '').trim();
      const rideId = String(data.rideId || data.ride_id || '').trim();
      const targetPath = jobId
        ? `/rider/jobs/${encodeURIComponent(jobId)}/chat`
        : rideId
          ? `/rider/rides/${encodeURIComponent(rideId)}/chat`
          : null;
      if (text && targetPath) {
        await postCaptainAction(targetPath, { text }, 'inline_reply');
      }
    }
    if (
      (type === EventType.PRESS || type === EventType.ACTION_PRESS) &&
      notificationId &&
      detail.notification?.android?.ongoing !== true
    ) {
      await notifee.cancelNotification(notificationId).catch(() => undefined);
    }
  });
}

export function registerRichPushEventHandler(
  onNavigate: (deepLink: string) => void,
  onAction?: (actionId: string, data: Record<string, string>) => void,
): () => void {
  void notifee
    .getInitialNotification()
    .then((initial) => {
      const data = (initial?.notification?.data ?? {}) as Record<string, string>;
      const route = resolveNotificationRoute('captain', data) ?? data.deepLink;
      if (route) {
        onNavigate(route);
      }
    })
    .catch(() => undefined);

  const handle = ({ type, detail }: Event) => {
    const data = (detail.notification?.data ?? {}) as Record<string, string>;
    const route = resolveNotificationRoute('captain', data) ?? data.deepLink;
    if (type === EventType.PRESS && route) {
      onNavigate(route);
    } else if (type === EventType.ACTION_PRESS && detail.pressAction?.id) {
      const actionId = detail.pressAction.id;
      if (actionId === 'dismiss' && detail.notification?.id) {
        void notifee.cancelNotification(detail.notification.id);
        return;
      }
      if (onAction) onAction(actionId, data);
      else if (route) onNavigate(route);
    }
  };
  return notifee.onForegroundEvent(handle);
}
