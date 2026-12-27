import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QUICK_ALERT_PRESETS,
  SOUND_CATALOG,
  SOUND_CATEGORIES,
  VOICE_PRESETS,
} from './soundCatalog.ts';
import {
  defaultAlertPreferences,
  isWithinQuietHours,
  resolveEventAlertConfig,
} from './alertPreferences.ts';

test('sound catalog has 56 unique sounds (16 core + 40 cdn) across 8 categories', () => {
  assert.equal(SOUND_CATEGORIES.length, 8);
  assert.equal(SOUND_CATALOG.length, 56);
  const ids = new Set(SOUND_CATALOG.map((s) => s.id));
  assert.equal(ids.size, 56);
  const core = SOUND_CATALOG.filter((s) => s.bundle === 'core');
  const cdn = SOUND_CATALOG.filter((s) => s.bundle === 'cdn');
  assert.equal(core.length, 16);
  assert.equal(cdn.length, 40);
  assert.equal(VOICE_PRESETS.length, 6);
  assert.equal(QUICK_ALERT_PRESETS.length, 5);
});

test('global mode vs per-event override precedence and fallback sound', () => {
  const prefs = defaultAlertPreferences('customer');
  prefs.globalMode = 'sound';
  prefs.overrides = {
    chat_message: { mode: 'vibrate', soundId: 'non_existent_tone' },
  };

  const booked = resolveEventAlertConfig(prefs, 'ride_booked', { localTimeHHMM: '12:00' });
  assert.equal(booked.effectiveMode, 'sound');
  assert.equal(booked.playSound, true);
  assert.equal(booked.speakVoice, false);

  const chat = resolveEventAlertConfig(prefs, 'chat_message', { localTimeHHMM: '12:00' });
  assert.equal(chat.effectiveMode, 'vibrate');
  assert.equal(chat.playSound, false);
  assert.equal(chat.vibrate, true);
  assert.equal(chat.usedFallbackSound, true);
  assert.equal(chat.soundId, 'kwiqdo_chime');
});

test('quiet hours suppress non-urgent alerts but preserve sos_critical safety lock', () => {
  assert.equal(isWithinQuietHours(23, 15, '22:00', '08:00'), true);
  assert.equal(isWithinQuietHours(7, 30, '22:00', '08:00'), true);
  assert.equal(isWithinQuietHours(12, 0, '22:00', '08:00'), false);

  const prefs = defaultAlertPreferences('captain');
  prefs.quietHours = { enabled: true, startHHMM: '22:30', endHHMM: '06:30', mode: 'mute' };
  prefs.overrides = {
    sos_critical: { mode: 'mute', vibrate: false },
  };

  const promo = resolveEventAlertConfig(prefs, 'promo_deal', { localTimeHHMM: '23:00' });
  assert.equal(promo.quietHoursApplied, true);
  assert.equal(promo.effectiveMode, 'mute');
  assert.equal(promo.playSound, false);

  const sos = resolveEventAlertConfig(prefs, 'sos_critical', { localTimeHHMM: '23:00' });
  assert.equal(sos.isCritical, true);
  assert.equal(sos.effectiveMode, 'both');
  assert.equal(sos.playSound, true);
  assert.equal(sos.vibrate, true);
  assert.equal(sos.soundId, 'kwiqdo_urgent_sos');
});
