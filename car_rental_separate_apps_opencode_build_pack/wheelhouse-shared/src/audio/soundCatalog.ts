/**
 * Kwiqdo Sound & Voice Catalog (56 curated tones: 16 core bundled + 40 CDN,
 * 8 categories, 6 voice presets, 5 quick marketable presets).
 * Dependency-free so Customer, Pilot, Backend, and Web can share one source.
 */

export const SOUND_CATEGORIES = [
  'chimes',
  'modern',
  'payment',
  'urgent',
  'calm',
  'tech',
  'indian',
  'voice_stings',
] as const;
export type SoundCategory = (typeof SOUND_CATEGORIES)[number];

export type SoundBundle = 'core' | 'cdn';
export type AlertApp = 'customer' | 'captain';

export const ALERT_EVENT_IDS = [
  'ride_booked',
  'pilot_assigned',
  'pilot_arrived',
  'trip_started',
  'trip_dropped',
  'payment_received',
  'mandatory_online',
  'new_ride_offer',
  'new_parcel_offer',
  'offer_accepted',
  'arrived_drop',
  'mandatory_online_warn',
  'milestone_bonus',
  'morning_kickoff',
  'peak_zone',
  'chat_message',
  'parcel_update',
  'promo_deal',
  'sos_critical',
] as const;
export type AlertEventId = (typeof ALERT_EVENT_IDS)[number];

export interface SoundCatalogItem {
  id: string;
  label: string;
  category: SoundCategory;
  durationMs: number;
  bundle: SoundBundle;
  fileKey: string;
  recommendedFor: AlertEventId[];
}

export interface VoicePreset {
  id: string;
  label: string;
  language: string;
  rate: number;
  pitch: number;
  fallbackLanguage: string;
}

export interface QuickAlertPreset {
  id: string;
  label: string;
  description: string;
  defaultSoundId: string;
  voicePresetId: string;
  globalMode: 'sound' | 'voice' | 'both' | 'vibrate';
}

export const SOUND_CATALOG: readonly SoundCatalogItem[] = [
  // 16 CORE BUNDLED (includes existing 5 kwiqdo_* keys + 11 new core keys)
  { id: 'kwiqdo_chime', label: 'Kwiqdo Chime', category: 'chimes', durationMs: 650, bundle: 'core', fileKey: 'kwiqdo_chime', recommendedFor: ['ride_booked', 'pilot_assigned', 'morning_kickoff'] },
  { id: 'kwiqdo_ride_alert', label: 'Kwiqdo Ride Alert', category: 'urgent', durationMs: 1400, bundle: 'core', fileKey: 'kwiqdo_ride_alert', recommendedFor: ['new_ride_offer', 'new_parcel_offer', 'peak_zone'] },
  { id: 'kwiqdo_arrived', label: 'Kwiqdo Arrived', category: 'chimes', durationMs: 900, bundle: 'core', fileKey: 'kwiqdo_arrived', recommendedFor: ['pilot_arrived', 'arrived_drop', 'trip_dropped'] },
  { id: 'kwiqdo_cash_in', label: 'Kwiqdo Cash In', category: 'payment', durationMs: 850, bundle: 'core', fileKey: 'kwiqdo_cash_in', recommendedFor: ['payment_received', 'milestone_bonus'] },
  { id: 'kwiqdo_urgent_sos', label: 'Kwiqdo Urgent SOS', category: 'urgent', durationMs: 1800, bundle: 'core', fileKey: 'kwiqdo_urgent_sos', recommendedFor: ['sos_critical'] },
  { id: 'core_soft_bell', label: 'Soft Bell', category: 'chimes', durationMs: 550, bundle: 'core', fileKey: 'core_soft_bell', recommendedFor: ['chat_message', 'promo_deal'] },
  { id: 'core_pulse_ping', label: 'Pulse Ping', category: 'modern', durationMs: 500, bundle: 'core', fileKey: 'core_pulse_ping', recommendedFor: ['offer_accepted', 'trip_started'] },
  { id: 'core_coin_drop', label: 'Coin Drop', category: 'payment', durationMs: 700, bundle: 'core', fileKey: 'core_coin_drop', recommendedFor: ['payment_received', 'milestone_bonus'] },
  { id: 'core_upi_spark', label: 'UPI Spark', category: 'payment', durationMs: 750, bundle: 'core', fileKey: 'core_upi_spark', recommendedFor: ['mandatory_online', 'mandatory_online_warn'] },
  { id: 'core_dispatch_horn', label: 'Dispatch Horn', category: 'urgent', durationMs: 1200, bundle: 'core', fileKey: 'core_dispatch_horn', recommendedFor: ['new_ride_offer', 'new_parcel_offer'] },
  { id: 'core_gentle_wave', label: 'Gentle Wave', category: 'calm', durationMs: 800, bundle: 'core', fileKey: 'core_gentle_wave', recommendedFor: ['parcel_update', 'promo_deal'] },
  { id: 'core_radar_blip', label: 'Radar Blip', category: 'tech', durationMs: 450, bundle: 'core', fileKey: 'core_radar_blip', recommendedFor: ['peak_zone', 'pilot_assigned'] },
  { id: 'core_tabla_tap', label: 'Tabla Tap', category: 'indian', durationMs: 650, bundle: 'core', fileKey: 'core_tabla_tap', recommendedFor: ['ride_booked', 'morning_kickoff'] },
  { id: 'core_bansuri_note', label: 'Bansuri Note', category: 'indian', durationMs: 950, bundle: 'core', fileKey: 'core_bansuri_note', recommendedFor: ['trip_dropped', 'promo_deal'] },
  { id: 'core_sting_ready', label: 'Ready Sting', category: 'voice_stings', durationMs: 600, bundle: 'core', fileKey: 'core_sting_ready', recommendedFor: ['offer_accepted', 'trip_started'] },
  { id: 'core_sting_alert', label: 'Alert Sting', category: 'voice_stings', durationMs: 750, bundle: 'core', fileKey: 'core_sting_alert', recommendedFor: ['mandatory_online_warn', 'new_ride_offer'] },

  // 40 CDN DOWNLOADABLE (5 per category)
  // chimes (5)
  { id: 'chime_morning_dew', label: 'Morning Dew', category: 'chimes', durationMs: 600, bundle: 'cdn', fileKey: 'chime_morning_dew', recommendedFor: ['morning_kickoff'] },
  { id: 'chime_glass_drop', label: 'Glass Drop', category: 'chimes', durationMs: 520, bundle: 'cdn', fileKey: 'chime_glass_drop', recommendedFor: ['chat_message'] },
  { id: 'chime_double_tinkle', label: 'Double Tinkle', category: 'chimes', durationMs: 700, bundle: 'cdn', fileKey: 'chime_double_tinkle', recommendedFor: ['pilot_assigned'] },
  { id: 'chime_crystal_arc', label: 'Crystal Arc', category: 'chimes', durationMs: 820, bundle: 'cdn', fileKey: 'chime_crystal_arc', recommendedFor: ['ride_booked'] },
  { id: 'chime_bright_ding', label: 'Bright Ding', category: 'chimes', durationMs: 480, bundle: 'cdn', fileKey: 'chime_bright_ding', recommendedFor: ['pilot_arrived'] },

  // modern (5)
  { id: 'modern_pop_step', label: 'Pop Step', category: 'modern', durationMs: 500, bundle: 'cdn', fileKey: 'modern_pop_step', recommendedFor: ['offer_accepted'] },
  { id: 'modern_neo_glow', label: 'Neo Glow', category: 'modern', durationMs: 680, bundle: 'cdn', fileKey: 'modern_neo_glow', recommendedFor: ['trip_started'] },
  { id: 'modern_swift_snap', label: 'Swift Snap', category: 'modern', durationMs: 420, bundle: 'cdn', fileKey: 'modern_swift_snap', recommendedFor: ['chat_message'] },
  { id: 'modern_marimba_hop', label: 'Marimba Hop', category: 'modern', durationMs: 720, bundle: 'cdn', fileKey: 'modern_marimba_hop', recommendedFor: ['promo_deal'] },
  { id: 'modern_metro_pulse', label: 'Metro Pulse', category: 'modern', durationMs: 780, bundle: 'cdn', fileKey: 'modern_metro_pulse', recommendedFor: ['peak_zone'] },

  // payment (5)
  { id: 'pay_rupee_shimmer', label: 'Rupee Shimmer', category: 'payment', durationMs: 800, bundle: 'cdn', fileKey: 'pay_rupee_shimmer', recommendedFor: ['payment_received'] },
  { id: 'pay_vault_click', label: 'Vault Click', category: 'payment', durationMs: 650, bundle: 'cdn', fileKey: 'pay_vault_click', recommendedFor: ['mandatory_online'] },
  { id: 'pay_gold_triad', label: 'Gold Triad', category: 'payment', durationMs: 900, bundle: 'cdn', fileKey: 'pay_gold_triad', recommendedFor: ['milestone_bonus'] },
  { id: 'pay_register_zing', label: 'Register Zing', category: 'payment', durationMs: 740, bundle: 'cdn', fileKey: 'pay_register_zing', recommendedFor: ['payment_received'] },
  { id: 'pay_bonus_fanfare', label: 'Bonus Fanfare', category: 'payment', durationMs: 1100, bundle: 'cdn', fileKey: 'pay_bonus_fanfare', recommendedFor: ['milestone_bonus'] },

  // urgent (5)
  { id: 'urgent_beacon_hi', label: 'Beacon High', category: 'urgent', durationMs: 1300, bundle: 'cdn', fileKey: 'urgent_beacon_hi', recommendedFor: ['new_ride_offer'] },
  { id: 'urgent_double_beep', label: 'Double Beep', category: 'urgent', durationMs: 950, bundle: 'cdn', fileKey: 'urgent_double_beep', recommendedFor: ['new_parcel_offer'] },
  { id: 'urgent_road_buzz', label: 'Road Buzz', category: 'urgent', durationMs: 1250, bundle: 'cdn', fileKey: 'urgent_road_buzz', recommendedFor: ['peak_zone'] },
  { id: 'urgent_siren_short', label: 'Siren Short', category: 'urgent', durationMs: 1500, bundle: 'cdn', fileKey: 'urgent_siren_short', recommendedFor: ['sos_critical'] },
  { id: 'urgent_alarm_triad', label: 'Alarm Triad', category: 'urgent', durationMs: 1150, bundle: 'cdn', fileKey: 'urgent_alarm_triad', recommendedFor: ['mandatory_online_warn'] },

  // calm (5)
  { id: 'calm_breeze_chime', label: 'Breeze Chime', category: 'calm', durationMs: 900, bundle: 'cdn', fileKey: 'calm_breeze_chime', recommendedFor: ['trip_dropped'] },
  { id: 'calm_mist_pad', label: 'Mist Pad', category: 'calm', durationMs: 1050, bundle: 'cdn', fileKey: 'calm_mist_pad', recommendedFor: ['promo_deal'] },
  { id: 'calm_harp_pluck', label: 'Harp Pluck', category: 'calm', durationMs: 700, bundle: 'cdn', fileKey: 'calm_harp_pluck', recommendedFor: ['parcel_update'] },
  { id: 'calm_warm_hum', label: 'Warm Hum', category: 'calm', durationMs: 880, bundle: 'cdn', fileKey: 'calm_warm_hum', recommendedFor: ['ride_booked'] },
  { id: 'calm_night_soft', label: 'Night Soft', category: 'calm', durationMs: 760, bundle: 'cdn', fileKey: 'calm_night_soft', recommendedFor: ['chat_message'] },

  // tech (5)
  { id: 'tech_sonar_ping', label: 'Sonar Ping', category: 'tech', durationMs: 620, bundle: 'cdn', fileKey: 'tech_sonar_ping', recommendedFor: ['pilot_assigned'] },
  { id: 'tech_cyber_tick', label: 'Cyber Tick', category: 'tech', durationMs: 400, bundle: 'cdn', fileKey: 'tech_cyber_tick', recommendedFor: ['offer_accepted'] },
  { id: 'tech_circuit_up', label: 'Circuit Up', category: 'tech', durationMs: 680, bundle: 'cdn', fileKey: 'tech_circuit_up', recommendedFor: ['trip_started'] },
  { id: 'tech_telemetry_ok', label: 'Telemetry OK', category: 'tech', durationMs: 540, bundle: 'cdn', fileKey: 'tech_telemetry_ok', recommendedFor: ['arrived_drop'] },
  { id: 'tech_orbit_blip', label: 'Orbit Blip', category: 'tech', durationMs: 580, bundle: 'cdn', fileKey: 'tech_orbit_blip', recommendedFor: ['peak_zone'] },

  // indian (5)
  { id: 'indian_sitar_spark', label: 'Sitar Spark', category: 'indian', durationMs: 920, bundle: 'cdn', fileKey: 'indian_sitar_spark', recommendedFor: ['ride_booked'] },
  { id: 'indian_temple_bell', label: 'Temple Bell', category: 'indian', durationMs: 1100, bundle: 'cdn', fileKey: 'indian_temple_bell', recommendedFor: ['morning_kickoff'] },
  { id: 'indian_santoor_run', label: 'Santoor Run', category: 'indian', durationMs: 980, bundle: 'cdn', fileKey: 'indian_santoor_run', recommendedFor: ['milestone_bonus'] },
  { id: 'indian_dhol_beat', label: 'Dhol Beat', category: 'indian', durationMs: 850, bundle: 'cdn', fileKey: 'indian_dhol_beat', recommendedFor: ['new_ride_offer'] },
  { id: 'indian_ghungroo', label: 'Ghungroo Tap', category: 'indian', durationMs: 740, bundle: 'cdn', fileKey: 'indian_ghungroo', recommendedFor: ['promo_deal'] },

  // voice_stings (5)
  { id: 'sting_welcome_in', label: 'Welcome Sting', category: 'voice_stings', durationMs: 720, bundle: 'cdn', fileKey: 'sting_welcome_in', recommendedFor: ['morning_kickoff'] },
  { id: 'sting_arrived_cue', label: 'Arrived Cue', category: 'voice_stings', durationMs: 680, bundle: 'cdn', fileKey: 'sting_arrived_cue', recommendedFor: ['pilot_arrived'] },
  { id: 'sting_cash_cue', label: 'Cash Cue', category: 'voice_stings', durationMs: 700, bundle: 'cdn', fileKey: 'sting_cash_cue', recommendedFor: ['payment_received'] },
  { id: 'sting_bonus_cue', label: 'Bonus Cue', category: 'voice_stings', durationMs: 860, bundle: 'cdn', fileKey: 'sting_bonus_cue', recommendedFor: ['milestone_bonus'] },
  { id: 'sting_parcel_cue', label: 'Parcel Cue', category: 'voice_stings', durationMs: 660, bundle: 'cdn', fileKey: 'sting_parcel_cue', recommendedFor: ['new_parcel_offer'] },
];

export const VOICE_PRESETS: readonly VoicePreset[] = [
  { id: 'en_in_clear', label: 'English (India) Clear', language: 'en-IN', rate: 0.98, pitch: 1.0, fallbackLanguage: 'en-US' },
  { id: 'en_in_warm', label: 'English (India) Warm', language: 'en-IN', rate: 0.92, pitch: 0.95, fallbackLanguage: 'en-US' },
  { id: 'en_in_crisp', label: 'English (India) Crisp', language: 'en-IN', rate: 1.06, pitch: 1.04, fallbackLanguage: 'en-US' },
  { id: 'hi_in_standard', label: 'Hindi Standard', language: 'hi-IN', rate: 0.96, pitch: 1.0, fallbackLanguage: 'en-IN' },
  { id: 'te_in_standard', label: 'Telugu Standard', language: 'te-IN', rate: 0.96, pitch: 1.0, fallbackLanguage: 'en-IN' },
  { id: 'ta_in_standard', label: 'Tamil Standard', language: 'ta-IN', rate: 0.96, pitch: 1.0, fallbackLanguage: 'en-IN' },
];

export const QUICK_ALERT_PRESETS: readonly QuickAlertPreset[] = [
  { id: 'standard_kwiqdo', label: 'Standard Kwiqdo', description: 'Balanced chimes and clear cues', defaultSoundId: 'kwiqdo_chime', voicePresetId: 'en_in_clear', globalMode: 'sound' },
  { id: 'loud_road_pilot', label: 'Loud Road Pilot', description: 'High-cut alerts plus voice callouts for traffic', defaultSoundId: 'kwiqdo_ride_alert', voicePresetId: 'en_in_crisp', globalMode: 'both' },
  { id: 'quiet_night', label: 'Quiet Night', description: 'Soft tones and vibrate-first for late hours', defaultSoundId: 'core_gentle_wave', voicePresetId: 'en_in_warm', globalMode: 'vibrate' },
  { id: 'voice_assistant', label: 'Voice Assistant', description: 'Spoken event announcements hands-free', defaultSoundId: 'core_sting_ready', voicePresetId: 'en_in_clear', globalMode: 'voice' },
  { id: 'indian_signature', label: 'Indian Signature', description: 'Warm tabla and bansuri notification cues', defaultSoundId: 'core_tabla_tap', voicePresetId: 'hi_in_standard', globalMode: 'both' },
];

const SOUND_BY_ID = new Map<string, SoundCatalogItem>(SOUND_CATALOG.map((item) => [item.id, item]));
const VOICE_BY_ID = new Map<string, VoicePreset>(VOICE_PRESETS.map((item) => [item.id, item]));

export function getSoundById(soundId?: string | null): SoundCatalogItem | undefined {
  if (!soundId) return undefined;
  return SOUND_BY_ID.get(String(soundId).trim());
}

export function getVoicePresetById(voicePresetId?: string | null): VoicePreset | undefined {
  if (!voicePresetId) return undefined;
  return VOICE_BY_ID.get(String(voicePresetId).trim());
}

export function resolveCoreFallbackSoundId(eventId?: AlertEventId): string {
  if (eventId === 'sos_critical') return 'kwiqdo_urgent_sos';
  if (eventId === 'new_ride_offer' || eventId === 'new_parcel_offer' || eventId === 'peak_zone') {
    return 'kwiqdo_ride_alert';
  }
  if (eventId === 'payment_received' || eventId === 'milestone_bonus') return 'kwiqdo_cash_in';
  if (eventId === 'pilot_arrived' || eventId === 'arrived_drop' || eventId === 'trip_dropped') {
    return 'kwiqdo_arrived';
  }
  return 'kwiqdo_chime';
}
