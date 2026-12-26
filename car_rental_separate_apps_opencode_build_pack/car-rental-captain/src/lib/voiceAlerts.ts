import * as SecureStore from 'expo-secure-store';
import * as Speech from 'expo-speech';
import { isCaptainLanguage, loadCaptainLanguage } from './language';
import {
  buildVoiceText,
  voiceEventForPush,
  voiceLanguageBcp47,
  type VoiceAlertEvent,
  type VoiceLanguage,
} from './voice-alerts';

/**
 * Local voice alert speaker (P1.4, captain app).
 *
 * Voice is a local-device preference (SecureStore), default OFF until the
 * captain enables it in Settings. Each alert speaks at most once per dedupe
 * key (offer/payout ids), so repeated polls/socket replays stay silent.
 * TTS output follows the device media volume; on platforms that honor the
 * silent switch for speech synthesis it stays silent there too — there is
 * no JS ringer-mode API in Expo, so muting is also available via the toggle.
 */

const VOICE_PREF_KEY = 'wh_captain_voice_alerts_v1';
const MAX_SPOKEN_KEYS = 200;

let cachedEnabled: boolean | null = null;
const spokenKeys = new Set<string>();

export async function loadVoiceEnabled(): Promise<boolean> {
  if (cachedEnabled !== null) return cachedEnabled;
  try {
    const raw = await SecureStore.getItemAsync(VOICE_PREF_KEY);
    cachedEnabled = raw === 'true';
  } catch {
    cachedEnabled = false;
  }
  return cachedEnabled;
}

export async function setVoiceEnabled(enabled: boolean): Promise<void> {
  cachedEnabled = Boolean(enabled);
  try {
    await SecureStore.setItemAsync(VOICE_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    /* in-memory copy still applies for this session */
  }
  if (!enabled) {
    await Speech.stop().catch(() => undefined);
  }
}

function rememberKey(key: string): boolean {
  if (spokenKeys.has(key)) return false;
  spokenKeys.add(key);
  if (spokenKeys.size > MAX_SPOKEN_KEYS) {
    const oldest = spokenKeys.values().next().value;
    if (oldest) spokenKeys.delete(oldest);
  }
  return true;
}

async function resolveLanguage(): Promise<VoiceLanguage> {
  try {
    const language = await loadCaptainLanguage();
    return isCaptainLanguage(language) ? language : 'en';
  } catch {
    return 'en';
  }
}

/** Speak a voice alert once per dedupe key (when enabled, or forced for tests). */
export async function speakVoiceEvent(
  event: VoiceAlertEvent,
  options: { dedupeKey?: string; force?: boolean } = {},
): Promise<boolean> {
  const enabled = await loadVoiceEnabled();
  if (!enabled && !options.force) return false;
  if (options.dedupeKey && !rememberKey(options.dedupeKey)) return false;
  try {
    const language = await resolveLanguage();
    const text = buildVoiceText(event, language);
    if (!text) return false;
    await Speech.stop().catch(() => undefined);
    Speech.speak(text, { language: voiceLanguageBcp47(language), rate: 1.0 });
    return true;
  } catch {
    return false;
  }
}

/** Speak for a foreground push / socket hint event (slab, free-day, payout). */
export async function speakForPushEvent(
  eventName: string,
  data: Record<string, unknown> = {},
): Promise<boolean> {
  const mapped = voiceEventForPush(eventName, data);
  if (!mapped) return false;
  return speakVoiceEvent(mapped.event, { dedupeKey: mapped.dedupeKey });
}

/** Settings-screen test utterance (bypasses the enabled toggle). */
export async function speakTestVoice(): Promise<boolean> {
  return speakVoiceEvent({ kind: 'test' }, { force: true });
}
