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

/**
 * Pilot Alert Engine (Sound + Voice + Haptics + Per-Event Android Channels).
 * Persists `UserAlertPreferences` in SecureStore and keeps native dependencies
 * lazy-loaded so startup and unit environments never crash.
 */

const ALERT_PREFS_KEY = 'kwiqdo_captain_alert_prefs_v1';
const CHANNEL_PREFIX = 'kwiqdo_cap_ev_';
const DEDUPE_WINDOW_MS = 2_000;
const PREFIX_CHIME_DELAY_MS = 180;

const URGENT_EVENTS = new Set<AlertEventId>([
  'sos_critical',
  'new_ride_offer',
  'new_parcel_offer',
  'mandatory_online_warn',
]);

const BYPASS_DEDUPE_EVENTS = new Set<AlertEventId>([
  'sos_critical',
  'new_ride_offer',
]);

export interface SystemVoiceInfo {
  identifier: string;
  name: string;
  language: string;
  quality?: string;
}

export interface AlertPayload {
  amountPaise?: number;
  area?: string;
  modeLabel?: string;
  text?: string;
  localTimeHHMM?: string;
  systemVoiceId?: string;
}

type SpeechModule = {
  speak: (
    text: string,
    options?: {
      language?: string;
      voice?: string;
      rate?: number;
      pitch?: number;
    },
  ) => void;
  stop: () => Promise<void>;
  getAvailableVoicesAsync?: () => Promise<SystemVoiceInfo[]>;
};

let cachedPrefs: UserAlertPreferences | null = null;
const lastPlayedAtByEvent = new Map<AlertEventId, number>();

function getSpeech(): SpeechModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-speech') as SpeechModule;
    if (mod && typeof mod.speak === 'function' && typeof mod.stop === 'function') {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

function getNotifee(): typeof import('@notifee/react-native').default | null {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@notifee/react-native');
    return (mod?.default ?? mod) || null;
  } catch {
    return null;
  }
}

function currentLocalHHMM(override?: string): string {
  if (override) return override;
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function coerceAlertPreferences(raw: unknown): UserAlertPreferences {
  const base = defaultAlertPreferences('captain');
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Partial<UserAlertPreferences>;
  return {
    ...base,
    ...src,
    app: 'captain',
    quietHours: {
      ...base.quietHours,
      ...(src.quietHours ?? {}),
    },
    overrides: {
      ...base.overrides,
      ...(src.overrides ?? {}),
    },
  };
}

/** Load persisted pilot alert preferences from SecureStore (defaults when unset). */
export async function loadAlertPreferences(): Promise<UserAlertPreferences> {
  if (cachedPrefs) return cachedPrefs;
  try {
    const raw = await SecureStore.getItemAsync(ALERT_PREFS_KEY);
    cachedPrefs = raw
      ? coerceAlertPreferences(JSON.parse(raw))
      : defaultAlertPreferences('captain');
  } catch {
    cachedPrefs = defaultAlertPreferences('captain');
  }
  return cachedPrefs;
}

/** Persist pilot alert preferences and update in-memory cache. */
export async function saveAlertPreferences(
  prefs: UserAlertPreferences,
): Promise<UserAlertPreferences> {
  const next = coerceAlertPreferences(prefs);
  cachedPrefs = next;
  try {
    await SecureStore.setItemAsync(ALERT_PREFS_KEY, JSON.stringify(next));
  } catch {
    /* keep in-memory copy */
  }
  return next;
}

/** Reset pilot alert preferences back to defaults. */
export async function resetAlertPreferences(): Promise<UserAlertPreferences> {
  const next = defaultAlertPreferences('captain');
  cachedPrefs = next;
  try {
    await SecureStore.deleteItemAsync(ALERT_PREFS_KEY);
  } catch {
    /* best-effort clear */
  }
  return next;
}

/** Return device TTS voices (safe empty array if `expo-speech` is unavailable). */
export async function getAvailableSystemVoices(): Promise<SystemVoiceInfo[]> {
  const speech = getSpeech();
  if (!speech || typeof speech.getAvailableVoicesAsync !== 'function') return [];
  try {
    const voices = await speech.getAvailableVoicesAsync();
    return Array.isArray(voices) ? voices : [];
  } catch {
    return [];
  }
}

function buildPilotSpokenLine(eventId: AlertEventId, payload: AlertPayload = {}): string {
  if (payload.text?.trim()) return payload.text.trim();
  const amount =
    typeof payload.amountPaise === 'number' && Number.isFinite(payload.amountPaise)
      ? formatInrPaise(payload.amountPaise)
      : null;
  const area = payload.area?.trim();
  const modeLabel = payload.modeLabel?.trim();

  switch (eventId) {
    case 'new_ride_offer': {
      const where = area ? ` from ${area}` : '';
      const fare = amount ? ` for ${amount}` : '';
      return `New ride offer${where}${fare}.`;
    }
    case 'new_parcel_offer': {
      const fare = amount ? ` for ${amount}` : '';
      return `New parcel delivery offer${fare}.`;
    }
    case 'offer_accepted':
      return 'Offer accepted. Head to pickup.';
    case 'trip_started':
      return 'Trip started. Drive safely.';
    case 'arrived_drop':
      return 'You have arrived at the drop location.';
    case 'payment_received': {
      const how = modeLabel ? ` via ${modeLabel}` : '';
      return amount ? `Payment of ${amount} received${how}.` : `Payment received${how}.`;
    }
    case 'mandatory_online_warn':
      return 'Mandatory online payment trip. Do not accept cash.';
    case 'milestone_bonus':
      return amount
        ? `Congratulations! Milestone bonus of ${amount} unlocked.`
        : 'Congratulations! You unlocked a milestone bonus.';
    case 'morning_kickoff':
      return 'Good morning Pilot. Go online to catch morning demand.';
    case 'peak_zone':
      return area ? `High demand right now in ${area}.` : 'High demand zone nearby.';
    case 'chat_message':
      return 'New message from your passenger.';
    case 'sos_critical':
      return 'Urgent safety alert triggered. Check your screen immediately.';
    default:
      return 'New Kwiqdo Pilot alert.';
  }
}

async function triggerVibrate(isCritical: boolean): Promise<void> {
  try {
    await Haptics.notificationAsync(
      isCritical
        ? Haptics.NotificationFeedbackType.Error
        : Haptics.NotificationFeedbackType.Warning,
    );
  } catch {
    /* haptics unavailable */
  }
}

async function playToneViaNotifee(soundId: string, isCritical: boolean): Promise<void> {
  const notifee = getNotifee();
  if (!notifee || Platform.OS !== 'android') return;
  const item = getSoundById(soundId);
  const fileKey = item?.fileKey ?? resolveCoreFallbackSoundId(isCritical ? 'sos_critical' : undefined);
  const cachedUri = item?.bundle === 'cdn' ? await getCachedSoundUri(item.id) : null;
  const soundName = cachedUri ? cachedUri : fileKey;
  try {
    const channelId = await notifee.createChannel({
      id: `kwiqdo_preview_${fileKey}`,
      name: item?.label ?? 'Kwiqdo Alert',
      importance: isCritical ? 4 : 3,
      sound: soundName,
    });
    await notifee.displayNotification({
      id: `kwiqdo_alert_tone_${fileKey}`,
      title: isCritical ? 'Urgent Alert' : 'Kwiqdo Pilot',
      body: item?.label ?? 'Alert tone',
      android: {
        channelId,
        sound: soundName,
        autoCancel: true,
        timeoutAfter: 1200,
      },
    });
  } catch {
    /* audio preview is best-effort */
  }
}

function speakLine(
  text: string,
  opts: {
    language: string;
    rate: number;
    pitch: number;
    interrupt: boolean;
    systemVoiceId?: string;
  },
): void {
  const speech = getSpeech();
  if (!speech || !text.trim()) return;
  try {
    if (opts.interrupt) {
      void speech.stop().catch(() => undefined);
    }
    speech.speak(text, {
      language: opts.language,
      rate: opts.rate,
      pitch: opts.pitch,
      ...(opts.systemVoiceId ? { voice: opts.systemVoiceId } : {}),
    });
  } catch {
    /* TTS is best-effort */
  }
}

/**
 * Play a pilot alert according to user preferences, quiet hours, and safety locks.
 * Applies a 2s dedupe window per `eventId` (bypassed for `sos_critical` & `new_ride_offer`).
 */
export async function playAlert(
  eventId: AlertEventId,
  payload: AlertPayload = {},
): Promise<void> {
  const now = Date.now();
  if (!BYPASS_DEDUPE_EVENTS.has(eventId)) {
    const last = lastPlayedAtByEvent.get(eventId) ?? 0;
    if (now - last < DEDUPE_WINDOW_MS) return;
  }
  lastPlayedAtByEvent.set(eventId, now);

  const prefs = await loadAlertPreferences();
  const resolved = resolveEventAlertConfig(prefs, eventId, {
    localTimeHHMM: currentLocalHHMM(payload.localTimeHHMM),
  });

  if (resolved.effectiveMode === 'mute') return;

  if (resolved.vibrate) {
    void triggerVibrate(resolved.isCritical);
  }

  if (resolved.playSound) {
    await playToneViaNotifee(resolved.soundId, resolved.isCritical);
  }

  if (resolved.speakVoice) {
    const line = buildPilotSpokenLine(eventId, payload);
    const interrupt = resolved.isCritical || URGENT_EVENTS.has(eventId);
    const speakNow = () =>
      speakLine(line, {
        language: resolved.voicePreset.language,
        rate: resolved.voicePreset.rate,
        pitch: resolved.voicePreset.pitch,
        interrupt,
        systemVoiceId: payload.systemVoiceId,
      });

    if (resolved.effectiveMode === 'both') {
      setTimeout(speakNow, PREFIX_CHIME_DELAY_MS);
    } else {
      speakNow();
    }
  }
}

/** Preview a sound tone by catalog ID. */
export async function previewSound(soundId: string): Promise<void> {
  await triggerVibrate(false);
  await playToneViaNotifee(soundId, false);
}

/** Preview a voice preset by catalog ID (optional device systemVoiceId). */
export function previewVoice(voiceProfileId: string, systemVoiceId?: string): void {
  const preset = getVoicePresetById(voiceProfileId) ?? getVoicePresetById('en_in_clear');
  if (!preset) return;
  speakLine('New ride offer from Indiranagar for 180 rupees.', {
    language: preset.language,
    rate: preset.rate,
    pitch: preset.pitch,
    interrupt: true,
    systemVoiceId,
  });
}

/**
 * Sync per-event Android notification channels (`kwiqdo_cap_ev_<eventId>_<soundId>`)
 * for overridden events and remove stale unused channels.
 */
export async function syncEventNotificationChannels(
  prefs: UserAlertPreferences,
): Promise<void> {
  const notifee = getNotifee();
  if (!notifee || Platform.OS !== 'android') return;

  const desiredIds = new Set<string>();
  const overrides = prefs.overrides ?? {};

  for (const [eventId, override] of Object.entries(overrides)) {
    const soundId = override?.soundId?.trim();
    if (!soundId) continue;
    const item = getSoundById(soundId);
    const fileKey = item?.fileKey ?? resolveCoreFallbackSoundId(eventId as AlertEventId);
    const channelId = `${CHANNEL_PREFIX}${eventId}_${fileKey}`;
    desiredIds.add(channelId);
    const cachedUri = item?.bundle === 'cdn' ? await getCachedSoundUri(item.id) : null;
    try {
      await notifee.createChannel({
        id: channelId,
        name: `Pilot Alert: ${eventId.replace(/_/g, ' ')}`,
        importance: eventId === 'sos_critical' || eventId === 'new_ride_offer' ? 4 : 3,
        sound: cachedUri ?? fileKey,
        vibration: override?.vibrate !== false,
      });
    } catch {
      /* continue syncing other channels */
    }
  }

  try {
    const existing = await notifee.getChannels();
    for (const channel of existing) {
      if (channel.id.startsWith(CHANNEL_PREFIX) && !desiredIds.has(channel.id)) {
        await notifee.deleteChannel(channel.id).catch(() => undefined);
      }
    }
  } catch {
    /* channel cleanup is best-effort */
  }
}
