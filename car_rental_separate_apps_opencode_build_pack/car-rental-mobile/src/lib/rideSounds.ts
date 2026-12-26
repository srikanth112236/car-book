import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform, Vibration } from 'react-native';
import { getAlertSoundProfile, getAlertSoundProfileMeta } from './alertSoundPref';

export type RideSoundEvent =
  | 'accepted'
  | 'arrived_pickup'
  | 'in_progress'
  | 'arrived_drop'
  | 'payment_paid'
  | 'completed'
  | 'chat';

const CHANNEL_ID = 'wheelhouse-ride-alerts';

const DEFAULT_TITLES: Record<RideSoundEvent, string> = {
  accepted: 'Ride Accepted',
  arrived_pickup: 'Pilot Arrived',
  in_progress: 'Ride Started',
  arrived_drop: 'Reached Drop Location',
  payment_paid: 'Payment Confirmed',
  completed: 'Ride Completed',
  chat: 'New Message',
};

const VIBRATION_PATTERNS: Record<RideSoundEvent, number[]> = {
  accepted: [0, 120, 80, 180],
  arrived_pickup: [0, 220, 100, 220, 100, 220],
  in_progress: [0, 160, 80, 100],
  arrived_drop: [0, 200, 90, 200],
  payment_paid: [0, 120, 60, 260],
  completed: [0, 140, 80, 260],
  chat: [0, 80],
};

let channelReady = false;
let permissionAsked = false;

async function ensureSoundChannel(): Promise<void> {
  if (!permissionAsked) {
    permissionAsked = true;
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') {
        await Notifications.requestPermissionsAsync();
      }
    } catch {
      /* ignore */
    }
  }
  if (channelReady || Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Ride Alerts & Sound',
      importance: AndroidImportance.MAX,
      vibrationPattern: [0, 200, 100, 200],
      enableVibrate: true,
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
    channelReady = true;
  } catch {
    /* ignore */
  }
}

/**
 * Fires audible native sound alert (MAX-importance channel), vibration pattern,
 * and haptic feedback for every ride event on both Rider and Captain apps.
 */
export async function playRideSound(
  event: RideSoundEvent,
  options?: { title?: string; body?: string; silentNotification?: boolean },
): Promise<void> {
  const profileId = await getAlertSoundProfile();
  const profile = getAlertSoundProfileMeta(profileId);

  // Immediate tactile feedback (works even if notifications are muted).
  try {
    Vibration.vibrate(profile.vibration || VIBRATION_PATTERNS[event]);
  } catch {
    /* ignore */
  }

  try {
    if (event === 'accepted' || event === 'payment_paid' || event === 'completed') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (event === 'arrived_pickup' || event === 'arrived_drop') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } else if (event === 'in_progress') {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } else {
      await Haptics.selectionAsync();
    }
  } catch {
    /* ignore */
  }

  if (options?.silentNotification) return;

  try {
    await ensureSoundChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: options?.title || DEFAULT_TITLES[event],
        body: options?.body || 'Kwiqdo ride update',
        data: { localSound: true, event },
        ...(profile.silent
          ? { sound: false }
          : Platform.OS === 'ios'
            ? { sound: 'default' }
            : { sound: true }),
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    /* ignore if notifications unavailable */
  }
}
