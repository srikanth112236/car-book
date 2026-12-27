import type { RemoteMessage } from '@react-native-firebase/messaging';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform, TurboModuleRegistry } from 'react-native';
import { api } from '../api/client';
import { submitEngagementFeedback } from './engagement';
import {
  notificationActionCategory,
  planNotificationResponse,
  pushFeedbackTarget,
} from './engagement-view';
import {
  loadNotificationPreferences,
  shouldDisplayForEvent,
  syncNotificationPreferences,
} from './notificationPrefs';
import { showForegroundPushBanner } from '../components/notifications/ForegroundPushBanner';
import { renderRichNotification } from './richPushRenderer';
import {
  pushEventName,
  resolveNotificationRoute,
  shouldDisplayPush,
  type PushAudience,
} from './pushPolicy';

const DEVICE_ID_KEY = 'wh_customer_device_id';
const PUSH_TOKEN_KEY = 'wh_customer_push_token';
export const CUSTOMER_ALERT_CHANNEL_ID = 'wheelhouse-customer-alerts';

let backgroundHandlerRegistered = false;
let alertChannelReady = false;

async function ensureCustomerAlertChannel(): Promise<void> {
  if (alertChannelReady || Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(CUSTOMER_ALERT_CHANNEL_ID, {
      name: 'Ride Alerts & Sound',
      importance: AndroidImportance.MAX,
      vibrationPattern: [0, 200, 100, 200],
      enableVibrate: true,
      lightColor: '#005D42',
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
    alertChannelReady = true;
  } catch {
    /* ignore */
  }
}

function rideNotificationStyle(data: Record<string, unknown>): {
  subtitle: string;
  color: string;
  priority: Notifications.AndroidNotificationPriority;
} {
  const ev = pushEventName(data).toLowerCase();
  const tier = String(data.tier ?? '').toUpperCase();
  if (ev.includes('cancel') || ev.includes('failed') || ev.includes('sos')) {
    return {
      subtitle: ev.includes('sos') ? 'Kwiqdo · Safety' : 'Kwiqdo · Alert',
      color: '#DC2626',
      priority: Notifications.AndroidNotificationPriority.MAX,
    };
  }
  if (ev.includes('arrived')) {
    return {
      subtitle: ev.includes('drop') ? 'Kwiqdo · Reached Drop' : 'Kwiqdo · Pilot Arrived',
      color: '#005D42',
      priority: Notifications.AndroidNotificationPriority.MAX,
    };
  }
  if (ev.includes('payment')) {
    return {
      subtitle: 'Kwiqdo · Payment',
      color: '#D97706',
      priority: Notifications.AndroidNotificationPriority.HIGH,
    };
  }
  if (ev.includes('delivery') || ev.includes('parcel')) {
    return {
      subtitle: 'Kwiqdo · Parcel',
      color: '#0F766E',
      priority: tier === 'T4' ? Notifications.AndroidNotificationPriority.MAX : Notifications.AndroidNotificationPriority.HIGH,
    };
  }
  if (ev.includes('driver_assigned') || ev.includes('en_route')) {
    return {
      subtitle: 'Kwiqdo · Pilot On The Way',
      color: '#005D42',
      priority: Notifications.AndroidNotificationPriority.HIGH,
    };
  }
  if (ev.includes('completed')) {
    return {
      subtitle: 'Kwiqdo · Ride Completed',
      color: '#005D42',
      priority: Notifications.AndroidNotificationPriority.HIGH,
    };
  }
  return {
    subtitle: 'Kwiqdo · Ride Update',
    color: '#005D42',
    priority: tier === 'T4' ? Notifications.AndroidNotificationPriority.MAX : Notifications.AndroidNotificationPriority.HIGH,
  };
}

function buildCustomerNotifContent(
  title: string,
  body: string,
  data: Record<string, unknown>,
  categoryIdentifier?: string,
): Notifications.NotificationContentInput {
  const style = rideNotificationStyle(data);
  return {
    title,
    subtitle: style.subtitle,
    body,
    data,
    ...(Platform.OS === 'ios' ? { sound: 'default' } : { sound: true }),
    ...(Platform.OS === 'android'
      ? {
          channelId: CUSTOMER_ALERT_CHANNEL_ID,
          color: style.color,
          priority: style.priority,
        }
      : {}),
    ...(categoryIdentifier ? { categoryIdentifier } : {}),
  };
}

/**
 * Registers the Firebase background/killed-app FCM handler (dev/prod builds;
 * safe in Expo Go because the native module is loaded lazily). Data-only FCM
 * messages are presented through the single `expo-notifications` presenter,
 * mirroring the captain app. Call once at app boot in `_layout.tsx`.
 */
export function registerBackgroundPushHandler(): void {
  if (backgroundHandlerRegistered || (Platform.OS !== 'android' && Platform.OS !== 'ios')) {
    return;
  }
  const firebase = getFirebaseMessagingModule();
  if (!firebase) return;
  try {
    const messaging = firebase.getMessaging();
    firebase.setBackgroundMessageHandler(messaging, async (remoteMessage) => {
      const data = (remoteMessage.data ?? {}) as Record<string, unknown>;
      if (!shouldDisplayPush(data)) return;
      if (!shouldDisplayForEvent(pushEventName(data))) return;
      // Notification+data messages are presented by the OS itself.
      if (remoteMessage.notification?.title || remoteMessage.notification?.body) return;
      if (data.pushEngine === 'notifee_v2' || typeof data.richPayload === 'string') {
        const rendered = await renderRichNotification(data).catch(() => null);
        if (rendered) return;
      }
      await ensureCustomerAlertChannel();
      const title = String(data.title ?? remoteMessage.notification?.title ?? 'Kwiqdo update');
      const body = String(data.body ?? '');
      const categoryIdentifier = notificationActionCategory(data) ?? undefined;
      await Notifications.scheduleNotificationAsync({
        content: buildCustomerNotifContent(title, body, data, categoryIdentifier),
        trigger: null,
      }).catch(() => undefined);
    });
    backgroundHandlerRegistered = true;
  } catch {
    /* FCM unavailable in this runtime */
  }
}

type FirebaseMessagingModule = typeof import('@react-native-firebase/messaging');

let firebaseMessagingModule: FirebaseMessagingModule | null | undefined;

/**
 * React Native Firebase needs a development/production build. Expo Go does
 * not ship `NativeRNFBTurboApp`, so a static import crashes the app before
 * any screen renders. Load it lazily only when the native modules exist.
 */
function getFirebaseMessagingModule(): FirebaseMessagingModule | null {
  if (firebaseMessagingModule !== undefined) return firebaseMessagingModule;
  try {
    const appModule = TurboModuleRegistry.get('NativeRNFBTurboApp');
    const messagingModule = TurboModuleRegistry.get('NativeRNFBTurboMessaging');
    if (!appModule || !messagingModule) {
      firebaseMessagingModule = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    firebaseMessagingModule = require('@react-native-firebase/messaging') as FirebaseMessagingModule;
  } catch {
    firebaseMessagingModule = null;
  }
  return firebaseMessagingModule;
}

let registerInFlight: Promise<void> | null = null;
let tokenRefreshUnsub: (() => void) | null = null;
let engagementCategoriesRegistered: Promise<void> | null = null;

const ENGAGEMENT_NOTIFICATION_CATEGORIES = [
  {
    categoryId: 'COMMUTE_SUGGESTION',
    actions: [
      { identifier: 'BOOK_NOW', buttonTitle: 'Book Now' },
      { identifier: 'IN_15_MINS', buttonTitle: 'In 15 mins' },
      { identifier: 'SKIP_TODAY', buttonTitle: 'Skip Today' },
    ],
  },
  {
    categoryId: 'FAVORITE_CAPTAIN',
    actions: [
      { identifier: 'REQUEST_RIDE', buttonTitle: 'Request Ride' },
      { identifier: 'LATER', buttonTitle: 'Later' },
    ],
  },
  {
    categoryId: 'CAPTAIN_SLAB_NUDGE',
    actions: [
      { identifier: 'GO_ONLINE', buttonTitle: 'Go Online' },
      { identifier: 'VIEW_PROGRESS', buttonTitle: 'View Progress' },
    ],
  },
] as const;

function registerEngagementNotificationCategories(): Promise<void> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return Promise.resolve();
  if (!engagementCategoriesRegistered) {
    engagementCategoriesRegistered = Promise.all(
      ENGAGEMENT_NOTIFICATION_CATEGORIES.map((category) =>
        Notifications.setNotificationCategoryAsync(
          category.categoryId,
          category.actions.map((action) => ({
            identifier: action.identifier,
            buttonTitle: action.buttonTitle,
            options: { opensAppToForeground: true },
          })),
        ),
      ),
    )
      .then(() => undefined)
      .catch(() => undefined);
  }
  return engagementCategoriesRegistered;
}

function withQuickSchedule15m(data: Record<string, unknown>): Record<string, unknown> {
  const raw = typeof data.deepLink === 'string' ? data.deepLink.trim() : '';
  if (!raw) return data;
  const separator = raw.includes('?') ? '&' : '?';
  const deepLink = /[?&]schedule=15m\b/.test(raw) ? raw : `${raw}${separator}schedule=15m`;
  return { ...data, deepLink };
}

type PermissionState = 'granted' | 'denied' | 'undetermined';

function normalizePermission(status: string | undefined): PermissionState {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY).catch(() => null);
  if (existing && existing.length >= 8) return existing;
  const generated = `customer-${Crypto.randomUUID()}`;
  await SecureStore.setItemAsync(DEVICE_ID_KEY, generated).catch(() => undefined);
  return generated;
}

async function syncPushToken(pushToken: string): Promise<void> {
  const deviceId = await getOrCreateDeviceId();
  let permission: PermissionState = 'undetermined';
  try {
    const perms = await Notifications.getPermissionsAsync();
    permission = normalizePermission(perms.status);
  } catch {
    /* permission lookup is best-effort */
  }
  await api('/push/devices', {
    method: 'POST',
    body: {
      deviceId,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      pushToken,
      notificationPermission: permission,
      ...(Constants.expoConfig?.version ? { appVersion: String(Constants.expoConfig.version) } : {}),
      osVersion: String(Platform.Version ?? ''),
    },
  });
  await SecureStore.setItemAsync(PUSH_TOKEN_KEY, pushToken).catch(() => undefined);
}

/**
 * Register this device for FCM push alerts (customer app). Safe to call after
 * every sign-in / app start: duplicate calls coalesce and failures never break
 * the session flow.
 */
export function registerPushDevice(options?: { requestPermission?: boolean }): Promise<void> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return Promise.resolve();
  if (registerInFlight) return registerInFlight;
  registerInFlight = (async () => {
    try {
      let perms = await Notifications.getPermissionsAsync();
      if (perms.status !== 'granted') {
        if (!options?.requestPermission) return;
        perms = await Notifications.requestPermissionsAsync();
        if (perms.status !== 'granted') return;
      }
      const firebase = getFirebaseMessagingModule();
      if (!firebase) return;
      const messaging = firebase.getMessaging();
      if (Platform.OS === 'ios') {
        await firebase.registerDeviceForRemoteMessages(messaging).catch(() => undefined);
      }
      const pushToken = await firebase.getToken(messaging);
      if (!pushToken) return;
      await syncPushToken(pushToken);
      void syncNotificationPreferences();
      if (!tokenRefreshUnsub) {
        tokenRefreshUnsub = firebase.onTokenRefresh(messaging, (nextToken) => {
          if (nextToken) void syncPushToken(nextToken).catch(() => undefined);
        });
      }
    } catch {
      /* push registration is best-effort and never blocks sign-in */
    }
  })().finally(() => {
    registerInFlight = null;
  });
  return registerInFlight;
}

/** Revoke this device's push registration on logout. */
export async function unregisterPushDevice(): Promise<void> {
  const pushToken = await SecureStore.getItemAsync(PUSH_TOKEN_KEY).catch(() => null);
  if (tokenRefreshUnsub) {
    try {
      tokenRefreshUnsub();
    } catch {
      /* ignore */
    }
    tokenRefreshUnsub = null;
  }
  if (!pushToken) return;
  try {
    await api('/push/devices/unregister', {
      method: 'POST',
      body: { pushToken },
      skipAuthRefresh: true,
    });
  } catch {
    /* local logout still proceeds offline */
  }
  await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY).catch(() => undefined);
}

function routeFromRemoteMessage(message: RemoteMessage | null | undefined): string | null {
  if (!message) return null;
  const data = (message.data ?? {}) as Record<string, unknown>;
  return resolveNotificationRoute('customer', data);
}

/**
 * Wire notification tap routing + foreground FCM display through the single
 * expo-notifications presenter. Returns an unsubscribe function.
 */
export function setupNotificationObservers(
  onRoute: (route: string) => void,
  onForegroundPush?: (data: Record<string, unknown>) => void,
): () => void {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return () => undefined;
  const audience: PushAudience = 'customer';
  const cleanups: (() => void)[] = [];
  void loadNotificationPreferences();
  void registerEngagementNotificationCategories();

  const handleData = (data: unknown) => {
    const route = resolveNotificationRoute(audience, data);
    if (route) onRoute(route);
  };

  const handleResponse = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    const rawData = response.notification.request.content.data;
    const data =
      rawData && typeof rawData === 'object' && !Array.isArray(rawData)
        ? (rawData as Record<string, unknown>)
        : {};
    const plan = planNotificationResponse(response.actionIdentifier);
    const target = pushFeedbackTarget(data);
    if (target) {
      void submitEngagementFeedback({
        templateId: target.templateId,
        dedupeKey: target.dedupeKey,
        action: plan.action,
      }).catch(() => undefined);
    }
    if (plan.navigate === 'none') return;
    handleData(plan.navigate === 'quick15' ? withQuickSchedule15m(data) : data);
  };

  try {
    const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      handleResponse(response);
    });
    cleanups.push(() => responseSub.remove());
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => handleResponse(response))
      .catch(() => undefined);
  } catch {
    /* expo-notifications unavailable */
  }

  const cleanup = () => {
    for (const run of cleanups) {
      try {
        run();
      } catch {
        /* ignore */
      }
    }
  };

  const firebase = getFirebaseMessagingModule();
  if (!firebase) return cleanup;

  try {
    const messaging = firebase.getMessaging();
    const openedUnsub = firebase.onNotificationOpenedApp(messaging, (message) => {
      const route = routeFromRemoteMessage(message);
      if (route) onRoute(route);
    });
    cleanups.push(() => openedUnsub());
    void firebase
      .getInitialNotification(messaging)
      .then((message) => {
        const route = routeFromRemoteMessage(message);
        if (route) onRoute(route);
      })
      .catch(() => undefined);
    const messageUnsub = firebase.onMessage(messaging, (message) => {
      const data = (message.data ?? {}) as Record<string, unknown>;
      if (!shouldDisplayPush(data)) return;
      try {
        onForegroundPush?.(data);
      } catch {
        /* foreground refresh is best-effort */
      }
      if (!shouldDisplayForEvent(pushEventName(data))) return;
      // Android FCM payloads are data-only; read data.title/data.body first.
      const title = String(data.title || message.notification?.title || 'Kwiqdo update');
      const body = String(data.body || message.notification?.body || '');
      if (AppState.currentState === 'active') {
        // App is open in foreground: show rich in-app banner only (no OS push duplicate).
        showForegroundPushBanner({ title, body, data });
      } else if (data.pushEngine === 'notifee_v2' || typeof data.richPayload === 'string') {
        void renderRichNotification(data).catch(() => undefined);
      } else {
        void ensureCustomerAlertChannel().then(() =>
          Notifications.scheduleNotificationAsync({
            content: buildCustomerNotifContent(title, body, data),
            trigger: null,
          }),
        ).catch(() => undefined);
      }
    });
    cleanups.push(() => messageUnsub());
  } catch {
    /* FCM unavailable in this runtime */
  }

  return cleanup;
}
