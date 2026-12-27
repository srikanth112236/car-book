import {
  getSoundById,
  getVoicePresetById,
  resolveCoreFallbackSoundId,
  type AlertApp,
  type AlertEventId,
  type VoicePreset,
} from './soundCatalog';

export type AlertMode = 'sound' | 'voice' | 'both' | 'vibrate' | 'mute';
export type GlobalAlertMode = 'sound' | 'voice' | 'both' | 'vibrate';

export interface EventAlertOverride {
  mode?: AlertMode;
  soundId?: string;
  voicePresetId?: string;
  vibrate?: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  startHHMM: string;
  endHHMM: string;
  mode: 'vibrate' | 'mute';
}

export interface UserAlertPreferences {
  app: AlertApp;
  globalMode: GlobalAlertMode;
  defaultSoundId: string;
  voicePresetId: string;
  quickPresetId?: string;
  quietHours: QuietHoursConfig;
  overrides: Partial<Record<AlertEventId, EventAlertOverride>>;
}

export interface ResolvedEventAlert {
  eventId: AlertEventId;
  effectiveMode: AlertMode;
  soundId: string;
  playSound: boolean;
  speakVoice: boolean;
  vibrate: boolean;
  voicePreset: VoicePreset;
  isCritical: boolean;
  quietHoursApplied: boolean;
  usedFallbackSound: boolean;
}

const URGENT_EVENTS = new Set<AlertEventId>([
  'sos_critical',
  'new_ride_offer',
  'new_parcel_offer',
  'mandatory_online_warn',
]);

function parseHHMM(value: string): { hour: number; minute: number } | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  if (!m) return null;
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

/**
 * Check whether `(hour, minute)` falls inside `[startHHMM, endHHMM)`.
 * Supports overnight windows (e.g. `22:00` -> `07:00`).
 */
export function isWithinQuietHours(
  hour: number,
  minute: number,
  startHHMM: string,
  endHHMM: string,
): boolean {
  const start = parseHHMM(startHHMM);
  const end = parseHHMM(endHHMM);
  if (!start || !end) return false;
  const current = Math.max(0, Math.min(23, Math.trunc(hour))) * 60 + Math.max(0, Math.min(59, Math.trunc(minute)));
  const startMin = start.hour * 60 + start.minute;
  const endMin = end.hour * 60 + end.minute;
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return current >= startMin && current < endMin;
  }
  return current >= startMin || current < endMin;
}

export function defaultAlertPreferences(app: AlertApp): UserAlertPreferences {
  if (app === 'captain') {
    return {
      app: 'captain',
      globalMode: 'both',
      defaultSoundId: 'kwiqdo_ride_alert',
      voicePresetId: 'en_in_clear',
      quickPresetId: 'loud_road_pilot',
      quietHours: {
        enabled: true,
        startHHMM: '22:30',
        endHHMM: '06:30',
        mode: 'vibrate',
      },
      overrides: {
        sos_critical: { mode: 'both', soundId: 'kwiqdo_urgent_sos', vibrate: true },
        new_ride_offer: { mode: 'both', soundId: 'kwiqdo_ride_alert', vibrate: true },
        new_parcel_offer: { mode: 'both', soundId: 'core_dispatch_horn', vibrate: true },
        payment_received: { mode: 'sound', soundId: 'kwiqdo_cash_in', vibrate: true },
        milestone_bonus: { mode: 'sound', soundId: 'kwiqdo_cash_in', vibrate: true },
      },
    };
  }
  return {
    app: 'customer',
    globalMode: 'sound',
    defaultSoundId: 'kwiqdo_chime',
    voicePresetId: 'en_in_clear',
    quickPresetId: 'standard_kwiqdo',
    quietHours: {
      enabled: true,
      startHHMM: '22:00',
      endHHMM: '08:00',
      mode: 'vibrate',
    },
    overrides: {
      sos_critical: { mode: 'both', soundId: 'kwiqdo_urgent_sos', vibrate: true },
      pilot_arrived: { mode: 'both', soundId: 'kwiqdo_arrived', vibrate: true },
      payment_received: { mode: 'sound', soundId: 'kwiqdo_cash_in', vibrate: true },
    },
  };
}

export function resolveEventAlertConfig(
  prefs: UserAlertPreferences,
  eventId: AlertEventId,
  opts?: { localTimeHHMM?: string },
): ResolvedEventAlert {
  const isCritical = eventId === 'sos_critical';
  const override = prefs.overrides?.[eventId];
  const fallbackSoundId = resolveCoreFallbackSoundId(eventId);
  const requestedSoundId = override?.soundId ?? prefs.defaultSoundId ?? fallbackSoundId;
  const matchedSound = getSoundById(requestedSoundId);
  const usedFallbackSound = !matchedSound;
  const soundId = matchedSound ? matchedSound.id : fallbackSoundId;

  const voicePreset =
    getVoicePresetById(override?.voicePresetId ?? prefs.voicePresetId) ??
    getVoicePresetById('en_in_clear')!;

  let effectiveMode: AlertMode = override?.mode ?? prefs.globalMode ?? 'sound';
  let quietHoursApplied = false;

  if (prefs.quietHours?.enabled && !URGENT_EVENTS.has(eventId) && opts?.localTimeHHMM) {
    const parsed = parseHHMM(opts.localTimeHHMM);
    if (
      parsed &&
      isWithinQuietHours(parsed.hour, parsed.minute, prefs.quietHours.startHHMM, prefs.quietHours.endHHMM)
    ) {
      effectiveMode = prefs.quietHours.mode === 'mute' ? 'mute' : 'vibrate';
      quietHoursApplied = true;
    }
  }

  // Safety lock: SOS critical alerts can NEVER be muted or silent vibrate-only.
  if (isCritical && (effectiveMode === 'mute' || effectiveMode === 'vibrate')) {
    effectiveMode = 'both';
  }

  const playSound = effectiveMode === 'sound' || effectiveMode === 'both';
  const speakVoice = effectiveMode === 'voice' || effectiveMode === 'both';
  const vibrate =
    isCritical ||
    (effectiveMode !== 'mute' && (override?.vibrate ?? (effectiveMode === 'vibrate' || effectiveMode === 'both')));

  return {
    eventId,
    effectiveMode,
    soundId: isCritical ? 'kwiqdo_urgent_sos' : soundId,
    playSound,
    speakVoice,
    vibrate,
    voicePreset,
    isCritical,
    quietHoursApplied,
    usedFallbackSound,
  };
}
