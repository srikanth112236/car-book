import * as SecureStore from 'expo-secure-store';

export type AlertSoundProfileId = 'default' | 'chime' | 'urgent' | 'silent';

export interface AlertSoundProfile {
  id: AlertSoundProfileId;
  label: string;
  subtitle: string;
  silent: boolean;
  vibration: number[];
}

export const ALERT_SOUND_PROFILES: AlertSoundProfile[] = [
  {
    id: 'default',
    label: 'System Default',
    subtitle: 'OS alert sound · crisp vibration · MAX banner',
    silent: false,
    vibration: [0, 200, 100, 200],
  },
  {
    id: 'chime',
    label: 'Gentle Double-Tap',
    subtitle: 'Soft double pulse · ideal for quiet shifts',
    silent: false,
    vibration: [0, 110, 70, 110],
  },
  {
    id: 'urgent',
    label: 'High Alert (Triple)',
    subtitle: 'Strong triple vibration · best for incoming rides',
    silent: false,
    vibration: [0, 280, 90, 280, 90, 280],
  },
  {
    id: 'silent',
    label: 'Vibrate Only',
    subtitle: 'Banner & vibration only · zero sound',
    silent: true,
    vibration: [0, 180, 80, 180],
  },
];

const KEY = 'kwiqdo_captain_alert_sound_profile_v1';
let cachedProfile: AlertSoundProfileId | null = null;

export function getAlertSoundProfileMeta(id: AlertSoundProfileId): AlertSoundProfile {
  return ALERT_SOUND_PROFILES.find((p) => p.id === id) ?? ALERT_SOUND_PROFILES[0];
}

export async function getAlertSoundProfile(): Promise<AlertSoundProfileId> {
  if (cachedProfile) return cachedProfile;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw === 'default' || raw === 'chime' || raw === 'urgent' || raw === 'silent') {
      cachedProfile = raw;
      return raw;
    }
  } catch {
    /* ignore */
  }
  return 'default';
}

export async function setAlertSoundProfile(id: AlertSoundProfileId): Promise<void> {
  cachedProfile = id;
  try {
    await SecureStore.setItemAsync(KEY, id);
  } catch {
    /* ignore */
  }
}
