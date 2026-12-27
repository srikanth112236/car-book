import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Lock,
  Moon,
  Play,
  Search,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ALERT_EVENT_IDS,
  QUICK_ALERT_PRESETS,
  SOUND_CATALOG,
  SOUND_CATEGORIES,
  VOICE_PRESETS,
  getSoundById,
  resolveEventAlertConfig,
  type AlertEventId,
  type AlertMode,
  type GlobalAlertMode,
  type SoundCatalogItem,
  type SoundCategory,
  type UserAlertPreferences,
} from '../../../../wheelhouse-shared';
import {
  getAvailableSystemVoices,
  loadAlertPreferences,
  previewSound,
  previewVoice,
  saveAlertPreferences,
  syncEventNotificationChannels,
  type SystemVoiceInfo,
} from '../../lib/alertEngine';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type StudioTab = 'sounds' | 'voices' | 'events';
type SpeedChoice = 'slow' | 'normal' | 'fast';

const MASTER_MODES: readonly { key: GlobalAlertMode; label: string }[] = [
  { key: 'sound', label: 'Sound' },
  { key: 'voice', label: 'Voice' },
  { key: 'both', label: 'Both' },
  { key: 'vibrate', label: 'Vibrate' },
];

const OVERRIDE_MODES: readonly { key: 'default' | AlertMode; label: string }[] = [
  { key: 'default', label: 'Use Default' },
  { key: 'sound', label: 'Sound' },
  { key: 'voice', label: 'Voice' },
  { key: 'both', label: 'Both' },
  { key: 'vibrate', label: 'Vibrate' },
  { key: 'mute', label: 'Mute' },
];

const CAPTAIN_EVENTS: readonly { id: AlertEventId; label: string }[] = (
  [
    { id: 'new_ride_offer', label: 'New Ride Offer' },
    { id: 'new_parcel_offer', label: 'New Parcel Offer' },
    { id: 'offer_accepted', label: 'Offer Accepted' },
    { id: 'trip_started', label: 'Trip Started' },
    { id: 'arrived_drop', label: 'Arrived at Drop' },
    { id: 'payment_received', label: 'Payment Received' },
    { id: 'mandatory_online_warn', label: 'Mandatory Online Warning' },
    { id: 'milestone_bonus', label: 'Milestone Bonus' },
    { id: 'morning_kickoff', label: 'Morning Kickoff' },
    { id: 'peak_zone', label: 'Peak Demand Zone' },
    { id: 'chat_message', label: 'Passenger Chat' },
    { id: 'parcel_update', label: 'Parcel Update' },
    { id: 'promo_deal', label: 'Promotions & Tips' },
    { id: 'sos_critical', label: 'SOS / Critical Safety' },
  ] as readonly { id: AlertEventId; label: string }[]
).filter((item) => (ALERT_EVENT_IDS as readonly string[]).includes(item.id));

const SPEED_OPTIONS: readonly { key: SpeedChoice; label: string; rate: number }[] = [
  { key: 'slow', label: 'Slow', rate: 0.85 },
  { key: 'normal', label: 'Normal', rate: 1.0 },
  { key: 'fast', label: 'Fast', rate: 1.15 },
];

const PITCH_OPTIONS: readonly { key: string; label: string; pitch: number }[] = [
  { key: 'low', label: 'Low', pitch: 0.9 },
  { key: 'normal', label: 'Normal', pitch: 1.0 },
  { key: 'bright', label: 'Bright', pitch: 1.1 },
];

function categoryLabel(cat: SoundCategory | 'all'): string {
  if (cat === 'all') return 'All (56)';
  return cat
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function CaptainSoundVoiceStudioScreen() {
  const [prefs, setPrefs] = useState<UserAlertPreferences | null>(null);
  const [tab, setTab] = useState<StudioTab>('sounds');
  const [category, setCategory] = useState<SoundCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [systemVoices, setSystemVoices] = useState<SystemVoiceInfo[]>([]);
  const [selectedSystemVoiceId, setSelectedSystemVoiceId] = useState<string | undefined>(undefined);
  const [speed, setSpeed] = useState<SpeedChoice>('normal');
  const [pitchKey, setPitchKey] = useState<string>('normal');
  const [editingEventId, setEditingEventId] = useState<AlertEventId | null>(null);

  useEffect(() => {
    let active = true;
    void loadAlertPreferences().then((loaded) => {
      if (active) setPrefs(loaded);
    });
    void getAvailableSystemVoices().then((voices) => {
      if (active) setSystemVoices(voices);
    });
    return () => {
      active = false;
    };
  }, []);

  const persistPrefs = useCallback(async (next: UserAlertPreferences) => {
    setPrefs(next);
    const saved = await saveAlertPreferences(next);
    void syncEventNotificationChannels(saved);
  }, []);

  const filteredSounds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return SOUND_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

  const handleMasterMode = (globalMode: GlobalAlertMode) => {
    if (!prefs) return;
    void Haptics.selectionAsync().catch(() => undefined);
    void persistPrefs({ ...prefs, globalMode, quickPresetId: undefined });
  };

  const handleQuickPreset = (presetId: string) => {
    if (!prefs) return;
    const preset = QUICK_ALERT_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    void Haptics.selectionAsync().catch(() => undefined);
    void persistPrefs({
      ...prefs,
      quickPresetId: preset.id,
      globalMode: preset.globalMode,
      defaultSoundId: preset.defaultSoundId,
      voicePresetId: preset.voicePresetId,
    });
  };

  const handlePickDefaultSound = (soundId: string) => {
    if (!prefs) return;
    void Haptics.selectionAsync().catch(() => undefined);
    void persistPrefs({ ...prefs, defaultSoundId: soundId, quickPresetId: undefined });
  };

  const handlePickEventOverride = (
    eventId: AlertEventId,
    patch: { mode?: 'default' | AlertMode; soundId?: string; vibrate?: boolean },
  ) => {
    if (!prefs) return;
    const current = prefs.overrides?.[eventId] ?? {};
    const nextOverride = { ...current };
    if (patch.mode === 'default') {
      delete nextOverride.mode;
    } else if (patch.mode !== undefined) {
      if (eventId === 'sos_critical' && (patch.mode === 'mute' || patch.mode === 'vibrate')) {
        return;
      }
      nextOverride.mode = patch.mode;
    }
    if (patch.soundId !== undefined) nextOverride.soundId = patch.soundId;
    if (patch.vibrate !== undefined) nextOverride.vibrate = patch.vibrate;

    const nextOverrides = { ...(prefs.overrides ?? {}), [eventId]: nextOverride };
    if (Object.keys(nextOverride).length === 0) {
      delete nextOverrides[eventId];
    }
    void persistPrefs({ ...prefs, overrides: nextOverrides });
  };

  const editingEventMeta = editingEventId
    ? CAPTAIN_EVENTS.find((ev) => ev.id === editingEventId) ?? null
    : null;
  const editingIsCritical = editingEventId === 'sos_critical';

  const renderSoundItem = useCallback(
    ({ item }: { item: SoundCatalogItem }) => {
      const selected = prefs?.defaultSoundId === item.id;
      const isCore = item.bundle === 'core';
      return (
        <View style={[styles.soundRow, selected && styles.soundRowSelected]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Preview ${item.label}`}
            onPress={() => void previewSound(item.id)}
            style={({ pressed }) => [styles.previewBtn, pressed && styles.pressed]}
          >
            <Play color={p.primary} size={16} fill={p.primary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Select ${item.label} as default sound`}
            accessibilityState={{ selected }}
            onPress={() => handlePickDefaultSound(item.id)}
            style={styles.soundCopy}
          >
            <Text style={styles.soundLabel} numberOfLines={1}>
              {item.label}
            </Text>
            <View style={styles.soundMetaRow}>
              <Text style={styles.soundCat}>{item.category.replace(/_/g, ' ')}</Text>
              <View style={[styles.bundleBadge, isCore ? styles.coreBadge : styles.cdnBadge]}>
                <Text style={[styles.bundleText, isCore ? styles.coreText : styles.cdnText]}>
                  {isCore ? 'Built-in' : 'Download'}
                </Text>
              </View>
            </View>
          </Pressable>
          {selected ? (
            <View style={styles.checkWrap}>
              <Check color="#FFFFFF" size={14} strokeWidth={3} />
            </View>
          ) : null}
        </View>
      );
    },
    [prefs?.defaultSoundId, handlePickDefaultSound],
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to notification settings"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings/notifications'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onBackground} size={20} strokeWidth={2.4} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Sound &amp; Voice Studio</Text>
          <Text style={styles.subtitle}>56 tones, voice cues &amp; per-event overrides</Text>
        </View>
      </View>

      {!prefs ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={p.primary} />
        </View>
      ) : (
        <View style={styles.body}>
          {/* Master Mode Segmented Control */}
          <View style={styles.sectionPad}>
            <View style={styles.segmentBar}>
              {MASTER_MODES.map((m) => {
                const active = prefs.globalMode === m.key;
                return (
                  <Pressable
                    key={m.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Master alert mode ${m.label}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => handleMasterMode(m.key)}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Quick Presets Horizontal Strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.presetsRow}
          >
            {QUICK_ALERT_PRESETS.map((preset) => {
              const active = prefs.quickPresetId === preset.id;
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Apply preset ${preset.label}`}
                  accessibilityState={{ selected: active }}
                  onPress={() => handleQuickPreset(preset.id)}
                  style={[styles.presetChip, active && styles.presetChipActive]}
                >
                  <Sparkles
                    color={active ? '#FFFFFF' : p.primary}
                    size={13}
                    strokeWidth={2.4}
                  />
                  <Text style={[styles.presetText, active && styles.presetTextActive]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* 3 Studio Tabs */}
          <View style={[styles.sectionPad, styles.tabRow]}>
            {(
              [
                { key: 'sounds', label: `Sounds (${SOUND_CATALOG.length})` },
                { key: 'voices', label: 'Voices' },
                { key: 'events', label: 'Per-Event' },
              ] as const
            ).map((t) => {
              const active = tab === t.key;
              return (
                <Pressable
                  key={t.key}
                  accessibilityRole="button"
                  accessibilityLabel={t.label}
                  accessibilityState={{ selected: active }}
                  onPress={() => setTab(t.key)}
                  style={[styles.tabBtn, active && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Tab Content */}
          {tab === 'sounds' ? (
            <View style={styles.tabContent}>
              <View style={styles.sectionPad}>
                <View style={styles.searchWrap}>
                  <Search color={p.onSurfaceVariant} size={16} />
                  <TextInput
                    accessibilityLabel="Search sounds"
                    value={search}
                    onChangeText={setSearch}
                    placeholder="Search 56 sounds…"
                    placeholderTextColor={p.outline}
                    style={styles.searchInput}
                  />
                </View>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catRow}
              >
                {(['all', ...SOUND_CATEGORIES] as const).map((cat) => {
                  const active = category === cat;
                  return (
                    <Pressable
                      key={cat}
                      accessibilityRole="button"
                      accessibilityLabel={`Filter category ${categoryLabel(cat)}`}
                      onPress={() => setCategory(cat)}
                      style={[styles.catChip, active && styles.catChipActive]}
                    >
                      <Text style={[styles.catText, active && styles.catTextActive]}>
                        {categoryLabel(cat)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <FlatList
                data={filteredSounds}
                keyExtractor={(item) => item.id}
                renderItem={renderSoundItem}
                contentContainerStyle={styles.listPad}
                showsVerticalScrollIndicator={false}
              />
            </View>
          ) : null}

          {tab === 'voices' ? (
            <ScrollView contentContainerStyle={styles.scrollPad} showsVerticalScrollIndicator={false}>
              <Text style={styles.groupHeading}>Curated Voice Presets</Text>
              {VOICE_PRESETS.map((voice) => {
                const active = prefs.voicePresetId === voice.id;
                return (
                  <Pressable
                    key={voice.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Select voice preset ${voice.label}`}
                    onPress={() => void persistPrefs({ ...prefs, voicePresetId: voice.id })}
                    style={[styles.voiceRow, active && styles.soundRowSelected]}
                  >
                    <View style={styles.soundCopy}>
                      <Text style={styles.soundLabel}>{voice.label}</Text>
                      <Text style={styles.soundCat}>
                        {voice.language} · fallback {voice.fallbackLanguage}
                      </Text>
                    </View>
                    {active ? (
                      <View style={styles.checkWrap}>
                        <Check color="#FFFFFF" size={14} strokeWidth={3} />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}

              <Text style={[styles.groupHeading, { marginTop: 12 }]}>Speed</Text>
              <View style={styles.chipGrid}>
                {SPEED_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Speech speed ${opt.label}`}
                    onPress={() => setSpeed(opt.key)}
                    style={[styles.catChip, speed === opt.key && styles.catChipActive]}
                  >
                    <Text style={[styles.catText, speed === opt.key && styles.catTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.groupHeading, { marginTop: 12 }]}>Pitch</Text>
              <View style={styles.chipGrid}>
                {PITCH_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Speech pitch ${opt.label}`}
                    onPress={() => setPitchKey(opt.key)}
                    style={[styles.catChip, pitchKey === opt.key && styles.catChipActive]}
                  >
                    <Text style={[styles.catText, pitchKey === opt.key && styles.catTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Test offer and payment voice"
                onPress={() => previewVoice(prefs.voicePresetId, selectedSystemVoiceId)}
                style={({ pressed }) => [styles.primaryCta, pressed && styles.pressed]}
              >
                <Volume2 color="#FFFFFF" size={18} strokeWidth={2.4} />
                <Text style={styles.primaryCtaText}>Test Offer &amp; Payment Voice</Text>
              </Pressable>

              <Text style={[styles.groupHeading, { marginTop: 16 }]}>Device Voices</Text>
              {systemVoices.length === 0 ? (
                <Text style={styles.hintText}>
                  No additional device TTS voices reported on this runtime.
                </Text>
              ) : (
                systemVoices.slice(0, 12).map((sv) => {
                  const active = selectedSystemVoiceId === sv.identifier;
                  return (
                    <Pressable
                      key={sv.identifier}
                      accessibilityRole="button"
                      accessibilityLabel={`Use device voice ${sv.name}`}
                      onPress={() => setSelectedSystemVoiceId(sv.identifier)}
                      style={[styles.voiceRow, active && styles.soundRowSelected]}
                    >
                      <View style={styles.soundCopy}>
                        <Text style={styles.soundLabel} numberOfLines={1}>
                          {sv.name}
                        </Text>
                        <Text style={styles.soundCat}>{sv.language}</Text>
                      </View>
                      {active ? (
                        <View style={styles.checkWrap}>
                          <Check color="#FFFFFF" size={14} strokeWidth={3} />
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          ) : null}

          {tab === 'events' ? (
            <ScrollView contentContainerStyle={styles.scrollPad} showsVerticalScrollIndicator={false}>
              {CAPTAIN_EVENTS.map((ev) => {
                const resolved = resolveEventAlertConfig(prefs, ev.id);
                const soundLabel = getSoundById(resolved.soundId)?.label ?? resolved.soundId;
                const locked = ev.id === 'sos_critical';
                return (
                  <Pressable
                    key={ev.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Configure ${ev.label} alert`}
                    onPress={() => setEditingEventId(ev.id)}
                    style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}
                  >
                    <View style={styles.soundCopy}>
                      <View style={styles.eventTitleRow}>
                        <Text style={styles.soundLabel}>{ev.label}</Text>
                        {locked ? (
                          <View style={styles.lockBadge}>
                            <Lock color="#991B1B" size={11} />
                            <Text style={styles.lockText}>Safety Lock</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.soundCat}>
                        {resolved.effectiveMode.toUpperCase()} · {soundLabel}
                      </Text>
                    </View>
                    <ChevronRight color={p.onSurfaceVariant} size={18} />
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Quiet Hours Summary Toggle */}
          <View style={styles.quietBar}>
            <View style={styles.quietLeft}>
              <Moon color={p.primary} size={18} strokeWidth={2.4} />
              <View style={styles.soundCopy}>
                <Text style={styles.soundLabel}>Quiet Hours (22:30–06:30)</Text>
                <Text style={styles.soundCat}>Urgent ride offers &amp; SOS always ring</Text>
              </View>
            </View>
            <Switch
              accessibilityLabel="Toggle quiet hours 22:30 to 06:30"
              value={prefs.quietHours.enabled}
              onValueChange={(enabled) =>
                void persistPrefs({
                  ...prefs,
                  quietHours: {
                    ...prefs.quietHours,
                    enabled,
                    startHHMM: '22:30',
                    endHHMM: '06:30',
                  },
                })
              }
              trackColor={{ false: '#CBD5E1', true: p.primary }}
            />
          </View>
        </View>
      )}

      {/* Per-Event Override Sheet Modal */}
      <Modal
        visible={Boolean(editingEventId && editingEventMeta)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingEventId(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <View style={styles.soundCopy}>
                <Text style={styles.modalTitle}>{editingEventMeta?.label}</Text>
                {editingIsCritical ? (
                  <Text style={styles.lockNote}>SOS safety alert cannot be muted.</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close override sheet"
                onPress={() => setEditingEventId(null)}
                style={styles.closeBtn}
              >
                <X color={p.onBackground} size={20} />
              </Pressable>
            </View>

            {editingEventId && prefs ? (
              <ScrollView contentContainerStyle={styles.modalBody}>
                <Text style={styles.groupHeading}>Alert Mode</Text>
                <View style={styles.chipGrid}>
                  {OVERRIDE_MODES.map((m) => {
                    const currentMode = prefs.overrides?.[editingEventId]?.mode ?? 'default';
                    const active = currentMode === m.key;
                    const disabled =
                      editingIsCritical && (m.key === 'mute' || m.key === 'vibrate');
                    return (
                      <Pressable
                        key={m.key}
                        accessibilityRole="button"
                        accessibilityLabel={`Set mode ${m.label}`}
                        disabled={disabled}
                        onPress={() =>
                          handlePickEventOverride(editingEventId, { mode: m.key })
                        }
                        style={[
                          styles.catChip,
                          active && styles.catChipActive,
                          disabled && styles.disabledChip,
                        ]}
                      >
                        <Text style={[styles.catText, active && styles.catTextActive]}>
                          {m.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.groupHeading, { marginTop: 14 }]}>Sound Tone</Text>
                <View style={styles.chipGrid}>
                  {SOUND_CATALOG.filter((s) => s.bundle === 'core').map((s) => {
                    const active =
                      (prefs.overrides?.[editingEventId]?.soundId ?? prefs.defaultSoundId) === s.id;
                    return (
                      <Pressable
                        key={s.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Use sound ${s.label}`}
                        onPress={() => {
                          void previewSound(s.id);
                          handlePickEventOverride(editingEventId, { soundId: s.id });
                        }}
                        style={[styles.catChip, active && styles.catChipActive]}
                      >
                        <Text style={[styles.catText, active && styles.catTextActive]}>
                          {s.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.toggleRow}>
                  <Text style={styles.soundLabel}>Speak amount &amp; voice cue</Text>
                  <Switch
                    accessibilityLabel="Speak amount and voice cue"
                    value={
                      resolveEventAlertConfig(prefs, editingEventId).speakVoice
                    }
                    onValueChange={(speak) =>
                      handlePickEventOverride(editingEventId, {
                        mode: speak ? 'both' : 'sound',
                      })
                    }
                    trackColor={{ false: '#CBD5E1', true: p.primary }}
                  />
                </View>
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: p.outlineVariant,
    backgroundColor: p.surface,
  },
  backBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#F1F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 19, color: p.onBackground },
  subtitle: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  sectionPad: { paddingHorizontal: spacing.pageMargin, paddingTop: 12 },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: '#EBF0EC',
    borderRadius: radii.full,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: { backgroundColor: p.primary },
  segmentText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurfaceVariant },
  segmentTextActive: { color: '#FFFFFF' },
  presetsRow: {
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 12,
    gap: 8,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  presetChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  presetText: { fontFamily: fonts.bold, fontSize: 13, color: p.onBackground },
  presetTextActive: { color: '#FFFFFF' },
  tabRow: { flexDirection: 'row', gap: 8, paddingBottom: 8 },
  tabBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#071A14', borderColor: '#071A14' },
  tabText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurfaceVariant },
  tabTextActive: { color: '#FFFFFF' },
  tabContent: { flex: 1 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 14,
    color: p.onBackground,
    minHeight: 44,
  },
  catRow: { paddingHorizontal: spacing.pageMargin, paddingVertical: 10, gap: 8 },
  catChip: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  catText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onBackground },
  catTextActive: { color: '#FFFFFF' },
  disabledChip: { opacity: 0.4 },
  listPad: { paddingHorizontal: spacing.pageMargin, paddingBottom: 18, gap: 8 },
  scrollPad: { paddingHorizontal: spacing.pageMargin, paddingVertical: 12, gap: 8 },
  soundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    padding: 10,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  soundRowSelected: { borderColor: p.primary, backgroundColor: '#ECFDF5' },
  previewBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#E6F7EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  soundCopy: { flex: 1, gap: 2 },
  soundLabel: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onBackground },
  soundMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  soundCat: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  bundleBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.full },
  coreBadge: { backgroundColor: '#DCFCE7' },
  cdnBadge: { backgroundColor: '#E0F2FE' },
  bundleText: { fontFamily: fonts.bold, fontSize: 10.5 },
  coreText: { color: '#166534' },
  cdnText: { color: '#075985' },
  checkWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupHeading: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  primaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    marginTop: 14,
    paddingHorizontal: 18,
  },
  primaryCtaText: { fontFamily: fonts.extrabold, fontSize: 14.5, color: '#FFFFFF' },
  hintText: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurfaceVariant },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 58,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  eventTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  lockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: '#FEE2E2',
  },
  lockText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#991B1B' },
  quietBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: p.outlineVariant,
    backgroundColor: p.surface,
  },
  quietLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 16, 12, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '78%',
    backgroundColor: p.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: spacing.pageMargin,
    paddingBottom: 28,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  lockNote: { fontFamily: fonts.semibold, fontSize: 12, color: '#991B1B' },
  closeBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#F1F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: { gap: 10, paddingBottom: 12 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: p.outlineVariant,
    paddingTop: 10,
  },
  pressed: { opacity: 0.84 },
});
