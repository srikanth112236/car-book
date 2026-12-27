import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  defaultAlertPreferences,
  formatInrPaise,
  getSoundById,
  getVoicePresetById,
  resolveCoreFallbackSoundId,
  resolveEventAlertConfig,
  type AlertEventId,
  type UserAlertPreferences,
} from '../../../wheelhouse-shared';
import { getCachedSoundUri } from './soundPackCache';

const STORAGE_KEY = 'kwiqdo_customer_alert_prefs_v1';
const DEDUPE_WINDOW_MS = 2_000;
const CHANNEL_PREFIX = 'kwiqdo_ev_';
const BOTH_MODE_SPEECH_DELAY_MS = 180;

export interface CustomerAlertPayload {
  amountPaise?: number;
  area?: string;
  pilotName?: string;
  otp?: string;
  text?: string;
  localTimeHHMM?: string;
  systemVoiceId?: string;
}

export interface SystemVoiceOption {
  identifier: string;
  name: string;
  language: string;
}

type SpeechModuleLike = {
  speak: (
    text: string,
    opts?: {
      language?: string;
      rate?: number;
      pitch?: number;
      voice?: string;
    },
  ) => void;
  stop: () => Promise<void> | void;
  getAvailableVoicesAsync?: () => Promise<Array<{ identifier: string; name?: string; language?: string }>>;
};

const lastPlayedAt = new Map<AlertEventId, number>();

function getSpeechModule(): SpeechModuleLike | null {
  try {
    // Lazy require keeps builds working before `expo-speech` is installed.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-speech') as SpeechModuleLike;
    return mod && typeof mod.speak === 'function' ? mod : null;
  } catch {
    return null;
  }
}

function getNotifeeModule(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@notifee/react-native');
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function spaceOtpDigits(otp?: string): string {
  const digits = String(otp ?? '').replace(/\D+/g, '');
  return digits ? digits.split('').join(' ') : '';
}

function currentHHMM(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildCustomerSpokenLine(eventId: AlertEventId, payload?: CustomerAlertPayload): string {
  const pilot = payload?.pilotName?.trim() || 'your pilot';
  const amount =
    typeof payload?.amountPaise === 'number' && Number.isFinite(payload.amountPaise)
      ? formatInrPaise(payload.amountPaise)
      : '';
  const otp = spaceOtpDigits(payload?.otp);

  switch (eventId) {
    case 'ride_booked':
      return 'Your ride is booked. Finding a nearby pilot.';
    case 'pilot_assigned':
      return `${pilot} is on the way to your pickup point.`;
    case 'pilot_arrived':
      return otp
        ? `${pilot} has arrived at your pickup point. Your O T P is ${otp}.`
        : `${pilot} has arrived at your pickup point.`;
    case 'trip_started':
      return 'Your trip has started. Have a safe ride.';
    case 'trip_dropped':
      return 'You have arrived at your destination.';
    case 'payment_received':
      return amount ? `Payment of ${amount} received. Thank you.` : 'Payment received. Thank you.';
    case 'mandatory_online':
      return amount
        ? `Online payment of ${amount} is required for this ride.`
        : 'Online payment is required for this ride.';
    case 'chat_message':
      return payload?.text?.trim()
        ? `New message from ${pilot}: ${payload.text.trim().slice(0, 80)}`
        : `New message from ${pilot}.`;
    case 'parcel_update':
      return payload?.text?.trim() || 'There is a new update on your parcel delivery.';
    case 'promo_deal':
      return payload?.text?.trim() || 'A new Kwiqdo offer is available for you.';
    case 'sos_critical':
      return 'Emergency S O S alert triggered. Kwiqdo safety team has been notified.';
    default:
      return payload?.text?.trim() || 'Kwiqdo ride update.';
  }
}

async function triggerHaptics(isCritical: boolean, strong: boolean): Promise<void> {
  try {
    if (isCritical) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else if (strong) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
  } catch {
    /* haptics are best-effort */
  }
}

async function speakText(
  text: string,
  voicePresetId: string,
  interrupt: boolean,
  systemVoiceId?: string,
): Promise<void> {
  const speech = getSpeechModule();
  if (!speech || !text.trim()) return;
  const preset = getVoicePresetById(voicePresetId);
  try {
    if (interrupt && typeof speech.stop === 'function') {
      await speech.stop();
    }
    speech.speak(text, {
      language: preset?.language || preset?.fallbackLanguage || 'en-IN',
      rate: preset?.rate ?? 1.0,
      pitch: preset?.pitch ?? 1.0,
      ...(systemVoiceId ? { voice: systemVoiceId } : {}),
    });
  } catch {
    /* speech playback is best-effort */
  }
}

function resolveCoreSoundKey(soundId: string, eventId?: AlertEventId): string {
  const item = getSoundById(soundId);
  if (item && item.bundle === 'core') return item.fileKey;
  return resolveCoreFallbackSoundId(eventId);
}

async function displayLocalChime(
  soundId: string,
  title: string,
  isCritical: boolean,
  eventId?: AlertEventId,
): Promise<void> {
  const notifee = getNotifeeModule();
  if (!notifee || Platform.OS !== 'android') return;
  const resolvedSound = resolveCoreSoundKey(soundId, eventId);
  const channelId = isCritical ? 'sos_critical_v3' : `${CHANNEL_PREFIX}preview_${resolvedSound}`;
  try {
    if (!isCritical) {
      await notifee.createChannel({
        id: channelId,
        name: 'Kwiqdo Alert Sound',
        importance: 4, // AndroidImportance.HIGH
        sound: resolvedSound,
        vibration: true,
      });
    }
    await notifee.displayNotification({
      title,
      body: 'Sound alert',
      android: {
        channelId,
        sound: resolvedSound,
        autoCancel: true,
        pressAction: { id: 'default' },
      },
    });
  } catch {
    /* local chime preview is best-effort */
  }
}

export async function loadAlertPreferences(): Promise<UserAlertPreferences> {
  const defaults = defaultAlertPreferences('customer');
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserAlertPreferences>;
    return {
      ...defaults,
      ...parsed,
      app: 'customer',
      quietHours: {
        ...defaults.quietHours,
        ...(parsed.quietHours ?? {}),
      },
      overrides: {
        ...defaults.overrides,
        ...(parsed.overrides ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

export async function saveAlertPreferences(prefs: UserAlertPreferences): Promise<void> {
  const normalized: UserAlertPreferences = { ...prefs, app: 'customer' };
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    /* persistence failure must not crash settings UI */
  }
  await syncEventNotificationChannels(normalized);
}

export async function resetAlertPreferences(): Promise<UserAlertPreferences> {
  const defaults = defaultAlertPreferences('customer');
  await saveAlertPreferences(defaults);
  return defaults;
}

export async function getAvailableSystemVoices(): Promise<SystemVoiceOption[]> {
  const speech = getSpeechModule();
  if (!speech || typeof speech.getAvailableVoicesAsync !== 'function') return [];
  try {
    const voices = await speech.getAvailableVoicesAsync();
    return voices.map((v) => ({
      identifier: v.identifier,
      name: v.name || v.identifier,
      language: v.language || 'en-IN',
    }));
  } catch {
    return [];
  }
}

export async function playAlert(
  eventId: AlertEventId,
  payload?: CustomerAlertPayload,
): Promise<void> {
  const now = Date.now();
  if (eventId !== 'sos_critical') {
    const prev = lastPlayedAt.get(eventId) ?? 0;
    if (now - prev < DEDUPE_WINDOW_MS) return;
  }
  lastPlayedAt.set(eventId, now);

  const prefs = await loadAlertPreferences();
  const resolved = resolveEventAlertConfig(prefs, eventId, {
    localTimeHHMM: payload?.localTimeHHMM ?? currentHHMM(),
  });

  if (resolved.effectiveMode === 'mute' && !resolved.isCritical) return;

  if (resolved.vibrate) {
    void triggerHaptics(resolved.isCritical, resolved.playSound);
  }

  if (resolved.playSound) {
    // Prefer cached CDN sound URI when present; core fallback is always safe.
    void getCachedSoundUri(resolved.soundId).catch(() => null);
    void displayLocalChime(resolved.soundId, 'Kwiqdo update', resolved.isCritical, eventId);
  }

  if (resolved.speakVoice) {
    if (resolved.effectiveMode === 'both') {
      await sleep(BOTH_MODE_SPEECH_DELAY_MS);
    }
    const line = buildCustomerSpokenLine(eventId, payload);
    await speakText(line, resolved.voicePreset.id, resolved.isCritical, payload?.systemVoiceId);
  }
}

export async function previewSound(soundId: string): Promise<void> {
  void triggerHaptics(false, true);
  await displayLocalChime(soundId, 'Sound preview', false);
}

export async function previewVoice(
  voiceProfileId: string,
  systemVoiceId?: string,
): Promise<void> {
  const line = 'Your Kwiqdo pilot has arrived at the pickup point.';
  await speakText(line, voiceProfileId, true, systemVoiceId);
}

export async function syncEventNotificationChannels(prefs: UserAlertPreferences): Promise<void> {
  const notifee = getNotifeeModule();
  if (!notifee || Platform.OS !== 'android') return;

  const activeIds = new Set<string>();
  try {
    const overrides = prefs.overrides ?? {};
    for (const [eventId, override] of Object.entries(overrides)) {
      if (!override?.soundId) continue;
      const safeSound = resolveCoreSoundKey(override.soundId, eventId as AlertEventId);
      const channelId = `${CHANNEL_PREFIX}${eventId}_${safeSound}`;
      activeIds.add(channelId);
      await notifee.createChannel({
        id: channelId,
        name: `Alert: ${eventId.replace(/_/g, ' ')}`,
        importance: eventId === 'sos_critical' ? 4 : 4, // AndroidImportance.HIGH
        sound: safeSound,
        vibration: override.vibrate !== false,
      });
    }

    const existing = (await notifee.getChannels()) as Array<{ id: string }>;
    for (const ch of existing) {
      if (ch.id.startsWith(CHANNEL_PREFIX) && !activeIds.has(ch.id)) {
        await notifee.deleteChannel(ch.id).catch(() => undefined);
      }
    }
  } catch {
    /* channel sync is best-effort */
  }
}
