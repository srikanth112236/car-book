import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Lock,
  Mic,
  Moon,
  Play,
  Search,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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

const MASTER_MODES: readonly {
  key: GlobalAlertMode;
  label: string;
  hint: string;
}[] = [
  { key: 'sound', label: 'Sound', hint: 'Chimes only' },
  { key: 'voice', label: 'Voice', hint: 'Spoken cues' },
  { key: 'both', label: 'Both', hint: 'Chime + voice' },
  { key: 'vibrate', label: 'Vibrate', hint: 'Silent buzz' },
];

const OVERRIDE_MODES: readonly { key: 'default' | AlertMode; label: string }[] = [
  { key: 'default', label: 'Use Default' },
  { key: 'sound', label: 'Sound' },
  { key: 'voice', label: 'Voice' },
  { key: 'both', label: 'Both' },
  { key: 'vibrate', label: 'Vibrate' },
  { key: 'mute', label: 'Mute' },
];

const CAPTAIN_EVENTS: readonly { id: AlertEventId; label: string; hint: string }[] = (
  [
    { id: 'new_ride_offer', label: 'New Ride Offer', hint: 'Area & fare readout' },
    { id: 'new_parcel_offer', label: 'New Parcel Offer', hint: 'Pickup & payout cue' },
    { id: 'offer_accepted', label: 'Offer Accepted', hint: 'Confirmation tone' },
    { id: 'trip_started', label: 'Trip Started', hint: 'After pickup OTP' },
    { id: 'arrived_drop', label: 'Arrived at Drop', hint: 'Drop-off arrival' },
    { id: 'payment_received', label: 'Payment Received', hint: 'Amount & mode' },
    { id: 'mandatory_online_warn', label: 'Mandatory Online', hint: 'No-cash warning' },
    { id: 'milestone_bonus', label: 'Milestone Bonus', hint: 'Bonus unlocked' },
    { id: 'morning_kickoff', label: 'Morning Kickoff', hint: 'Shift start nudge' },
    { id: 'peak_zone', label: 'Peak Demand Zone', hint: 'High-demand area' },
    { id: 'chat_message', label: 'Passenger Chat', hint: 'Incoming message' },
    { id: 'parcel_update', label: 'Parcel Update', hint: 'Delivery status' },
    { id: 'promo_deal', label: 'Promotions & Tips', hint: 'Optional news' },
    { id: 'sos_critical', label: 'SOS / Critical Safety', hint: 'Always audible' },
  ] as readonly { id: AlertEventId; label: string; hint: string }[]
).filter((item) => (ALERT_EVENT_IDS as readonly string[]).includes(item.id));

const SPEED_OPTIONS: readonly { key: SpeedChoice; label: string; rate: number }[] = [
  { key: 'slow', label: 'Slow · 0.85×', rate: 0.85 },
  { key: 'normal', label: 'Normal · 1.0×', rate: 1.0 },
  { key: 'fast', label: 'Fast · 1.15×', rate: 1.15 },
];

const PITCH_OPTIONS: readonly { key: string; label: string; pitch: number }[] = [
  { key: 'low', label: 'Low', pitch: 0.9 },
  { key: 'normal', label: 'Normal', pitch: 1.0 },
  { key: 'bright', label: 'Bright', pitch: 1.1 },
];

function categoryLabel(cat: SoundCategory | 'all'): string {
  if (cat === 'all') return `All (${SOUND_CATALOG.length})`;
  return cat.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const SoundRow = memo(function SoundRow({
  item,
  selected,
  playing,
  onPreview,
  onSelect,
}: {
  item: SoundCatalogItem;
  selected: boolean;
  playing: boolean;
  onPreview: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const isCore = item.bundle === 'core';
  return (
    <View style={[styles.soundRow, selected && styles.soundRowSelected]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Preview ${item.label}`}
        hitSlop={6}
        onPress={() => onPreview(item.id)}
        style={({ pressed }) => [
          styles.previewBtn,
          playing && styles.previewBtnPlaying,
          pressed && styles.pressed,
        ]}
      >
        <Play
          color={playing ? '#FFFFFF' : p.primary}
          size={15}
          fill={playing ? '#FFFFFF' : p.primary}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Select ${item.label} as default sound`}
        accessibilityState={{ selected }}
        onPress={() => onSelect(item.id)}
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
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Use ${item.label}`}
          hitSlop={8}
          onPress={() => onSelect(item.id)}
          style={styles.radioIdle}
        />
      )}
    </View>
  );
});

export default function CaptainSoundVoiceStudioScreen() {
  const insets = useSafeAreaInsets();
  const [prefs, setPrefs] = useState<UserAlertPreferences | null>(null);
  const [tab, setTab] = useState<StudioTab>('sounds');
  const [category, setCategory] = useState<SoundCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [systemVoices, setSystemVoices] = useState<SystemVoiceInfo[]>([]);
  const [selectedSystemVoiceId, setSelectedSystemVoiceId] = useState<string | undefined>(undefined);
  const [speed, setSpeed] = useState<SpeedChoice>('normal');
  const [pitchKey, setPitchKey] = useState<string>('normal');
  const [editingEventId, setEditingEventId] = useState<AlertEventId | null>(null);
  const [playingSoundId, setPlayingSoundId] = useState<string | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
    };
  }, []);

  const persistPrefs = useCallback(async (next: UserAlertPreferences) => {
    setPrefs(next);
    const saved = await saveAlertPreferences(next);
    void syncEventNotificationChannels(saved);
  }, []);

  const handlePreviewSound = useCallback((soundId: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setPlayingSoundId(soundId);
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => {
      setPlayingSoundId((curr) => (curr === soundId ? null : curr));
    }, 1100);
    void previewSound(soundId);
  }, []);

  const handlePickDefaultSound = useCallback(
    (soundId: string) => {
      void Haptics.selectionAsync().catch(() => undefined);
      setPrefs((curr) => {
        if (!curr) return curr;
        const next: UserAlertPreferences = {
          ...curr,
          defaultSoundId: soundId,
          quickPresetId: undefined,
        };
        void saveAlertPreferences(next).then((saved) => {
          void syncEventNotificationChannels(saved);
        });
        return next;
      });
      handlePreviewSound(soundId);
    },
    [handlePreviewSound],
  );

  const handleMasterMode = useCallback(
    (globalMode: GlobalAlertMode) => {
      if (!prefs) return;
      void Haptics.selectionAsync().catch(() => undefined);
      void persistPrefs({ ...prefs, globalMode, quickPresetId: undefined });
    },
    [prefs, persistPrefs],
  );

  const handleQuickPreset = useCallback(
    (presetId: string) => {
      if (!prefs) return;
      const preset = QUICK_ALERT_PRESETS.find((item) => item.id === presetId);
      if (!preset) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      void persistPrefs({
        ...prefs,
        quickPresetId: preset.id,
        globalMode: preset.globalMode,
        defaultSoundId: preset.defaultSoundId,
        voicePresetId: preset.voicePresetId,
      });
    },
    [prefs, persistPrefs],
  );

  const handleTestVoice = useCallback(() => {
    if (!prefs) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setTestingVoice(true);
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => setTestingVoice(false), 1800);
    previewVoice(prefs.voicePresetId, selectedSystemVoiceId);
  }, [prefs, selectedSystemVoiceId]);

  const handlePickEventOverride = useCallback(
    (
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
    },
    [prefs, persistPrefs],
  );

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

  const activeSoundLabel = useMemo(() => {
    if (!prefs) return '';
    return getSoundById(prefs.defaultSoundId)?.label ?? prefs.defaultSoundId;
  }, [prefs]);

  const activeVoiceLabel = useMemo(() => {
    if (!prefs) return '';
    return VOICE_PRESETS.find((v) => v.id === prefs.voicePresetId)?.label ?? prefs.voicePresetId;
  }, [prefs]);

  const overrideCount = useMemo(
    () => (prefs?.overrides ? Object.keys(prefs.overrides).length : 0),
    [prefs?.overrides],
  );

  const editingEventMeta = editingEventId
    ? CAPTAIN_EVENTS.find((ev) => ev.id === editingEventId) ?? null
    : null;
  const editingIsCritical = editingEventId === 'sos_critical';

  const renderSoundItem = useCallback(
    ({ item }: { item: SoundCatalogItem }) => (
      <SoundRow
        item={item}
        selected={prefs?.defaultSoundId === item.id}
        playing={playingSoundId === item.id}
        onPreview={handlePreviewSound}
        onSelect={handlePickDefaultSound}
      />
    ),
    [prefs?.defaultSoundId, playingSoundId, handlePreviewSound, handlePickDefaultSound],
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Compact Sticky Header */}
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
          <Text style={styles.title}>Sound &amp; Voice</Text>
          {prefs ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {prefs.globalMode.toUpperCase()} · {activeSoundLabel} · {activeVoiceLabel}
            </Text>
          ) : (
            <Text style={styles.subtitle}>56 tones &amp; pilot voice cues</Text>
          )}
        </View>
      </View>

      {!prefs ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={p.primary} size="large" />
        </View>
      ) : (
        <View style={styles.body}>
          {/* Top Control Deck: Master Mode + Presets */}
          <View style={styles.topDeck}>
            <View style={styles.segmentBar}>
              {MASTER_MODES.map((m) => {
                const active = prefs.globalMode === m.key;
                return (
                  <Pressable
                    key={m.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Master mode ${m.label}, ${m.hint}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => handleMasterMode(m.key)}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                  >
                    <Text
                      style={[styles.segmentText, active && styles.segmentTextActive]}
                      numberOfLines={1}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.horizontalStrip}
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
                      size={12}
                      strokeWidth={2.4}
                    />
                    <Text style={[styles.presetText, active && styles.presetTextActive]}>
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Primary Studio Tabs */}
            <View style={styles.tabRow}>
              {(
                [
                  { key: 'sounds', label: `Sounds (${SOUND_CATALOG.length})` },
                  { key: 'voices', label: 'Voices (6)' },
                  {
                    key: 'events',
                    label: overrideCount > 0 ? `Events (${overrideCount})` : 'Per-Event',
                  },
                ] as const
              ).map((t) => {
                const active = tab === t.key;
                return (
                  <Pressable
                    key={t.key}
                    accessibilityRole="tab"
                    accessibilityLabel={t.label}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      Keyboard.dismiss();
                      setTab(t.key);
                    }}
                    style={[styles.tabBtn, active && styles.tabBtnActive]}
                  >
                    <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* SOUNDS TAB */}
          {tab === 'sounds' ? (
            <View style={styles.tabContent}>
              <View style={styles.searchSection}>
                <View style={styles.searchWrap}>
                  <Search color={p.onSurfaceVariant} size={16} />
                  <TextInput
                    accessibilityLabel="Search 56 notification sounds"
                    value={search}
                    onChangeText={setSearch}
                    placeholder="Search 56 tones…"
                    placeholderTextColor={p.outline}
                    returnKeyType="search"
                    style={styles.searchInput}
                  />
                  {search.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear search"
                      hitSlop={8}
                      onPress={() => setSearch('')}
                      style={styles.clearBtn}
                    >
                      <X color={p.onSurfaceVariant} size={15} />
                    </Pressable>
                  ) : null}
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.horizontalStrip}
                  contentContainerStyle={styles.catRow}
                >
                  {(['all', ...SOUND_CATEGORIES] as const).map((cat) => {
                    const active = category === cat;
                    return (
                      <Pressable
                        key={cat}
                        accessibilityRole="button"
                        accessibilityLabel={`Category ${categoryLabel(cat)}`}
                        accessibilityState={{ selected: active }}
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
              </View>

              <FlatList
                data={filteredSounds}
                keyExtractor={(item) => item.id}
                renderItem={renderSoundItem}
                initialNumToRender={12}
                windowSize={7}
                removeClippedSubviews
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[styles.listPad, { paddingBottom: 16 }]}
                ListEmptyComponent={
                  <View style={styles.emptyCard}>
                    <Volume2 color={p.onSurfaceVariant} size={24} />
                    <Text style={styles.emptyTitle}>No matching sounds</Text>
                    <Text style={styles.hintText}>Try another keyword or clear filters.</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Reset sound filters"
                      onPress={() => {
                        setSearch('');
                        setCategory('all');
                      }}
                      style={styles.emptyBtn}
                    >
                      <Text style={styles.emptyBtnText}>Show all 56 tones</Text>
                    </Pressable>
                  </View>
                }
              />
            </View>
          ) : null}

          {/* VOICES TAB */}
          {tab === 'voices' ? (
            <ScrollView
              contentContainerStyle={styles.scrollPad}
              showsVerticalScrollIndicator={false}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Test offer and payment voice"
                onPress={handleTestVoice}
                style={({ pressed }) => [
                  styles.primaryCta,
                  testingVoice && styles.primaryCtaActive,
                  pressed && styles.pressed,
                ]}
              >
                <Mic color="#FFFFFF" size={18} strokeWidth={2.4} />
                <Text style={styles.primaryCtaText}>
                  {testingVoice ? 'Playing Voice Sample…' : 'Test Offer & Payment Voice'}
                </Text>
              </Pressable>

              <Text style={styles.groupHeading}>Curated Voice Presets</Text>
              {VOICE_PRESETS.map((voice) => {
                const active = prefs.voicePresetId === voice.id;
                return (
                  <Pressable
                    key={voice.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Select voice preset ${voice.label}`}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      void persistPrefs({ ...prefs, voicePresetId: voice.id });
                      previewVoice(voice.id, selectedSystemVoiceId);
                    }}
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
                    ) : (
                      <View style={styles.radioIdle} />
                    )}
                  </Pressable>
                );
              })}

              <View style={styles.tuneCard}>
                <Text style={styles.groupHeading}>Voice Tuning (Preview)</Text>
                <View style={styles.chipGrid}>
                  {SPEED_OPTIONS.map((opt) => (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Speech speed ${opt.label}`}
                      onPress={() => setSpeed(opt.key)}
                      style={[styles.tuneChip, speed === opt.key && styles.catChipActive]}
                    >
                      <Text style={[styles.catText, speed === opt.key && styles.catTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <View style={[styles.chipGrid, { marginTop: 8 }]}>
                  {PITCH_OPTIONS.map((opt) => (
                    <Pressable
                      key={opt.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Speech pitch ${opt.label}`}
                      onPress={() => setPitchKey(opt.key)}
                      style={[styles.tuneChip, pitchKey === opt.key && styles.catChipActive]}
                    >
                      <Text style={[styles.catText, pitchKey === opt.key && styles.catTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <Text style={styles.groupHeading}>Device System Voices</Text>
              {systemVoices.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.hintText}>
                    Device TTS voices load automatically on Android/iOS dev builds.
                  </Text>
                </View>
              ) : (
                systemVoices.slice(0, 12).map((sv) => {
                  const active = selectedSystemVoiceId === sv.identifier;
                  return (
                    <Pressable
                      key={sv.identifier}
                      accessibilityRole="button"
                      accessibilityLabel={`Use device voice ${sv.name}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setSelectedSystemVoiceId(sv.identifier);
                        previewVoice(prefs.voicePresetId, sv.identifier);
                      }}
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
                      ) : (
                        <View style={styles.radioIdle} />
                      )}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          ) : null}

          {/* PER-EVENT TAB */}
          {tab === 'events' ? (
            <ScrollView
              contentContainerStyle={styles.scrollPad}
              showsVerticalScrollIndicator={false}
            >
              {CAPTAIN_EVENTS.map((ev) => {
                const resolved = resolveEventAlertConfig(prefs, ev.id);
                const soundLabel = getSoundById(resolved.soundId)?.label ?? resolved.soundId;
                const locked = ev.id === 'sos_critical';
                const hasCustom = Boolean(prefs.overrides?.[ev.id]);
                return (
                  <Pressable
                    key={ev.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Configure ${ev.label} alert`}
                    onPress={() => setEditingEventId(ev.id)}
                    style={({ pressed }) => [
                      styles.eventRow,
                      hasCustom && styles.eventRowCustom,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.soundCopy}>
                      <View style={styles.eventTitleRow}>
                        <Text style={styles.soundLabel}>{ev.label}</Text>
                        {locked ? (
                          <View style={styles.lockBadge}>
                            <Lock color="#991B1B" size={11} />
                            <Text style={styles.lockText}>Locked</Text>
                          </View>
                        ) : hasCustom ? (
                          <View style={styles.customBadge}>
                            <Text style={styles.customText}>Custom</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.soundCat} numberOfLines={1}>
                        {resolved.effectiveMode.toUpperCase()} · {soundLabel}
                      </Text>
                    </View>
                    <ChevronRight color={p.onSurfaceVariant} size={18} />
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Sticky Quiet Hours Footer */}
          <View style={[styles.quietBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
            <View style={styles.quietLeft}>
              <View style={styles.moonBadge}>
                <Moon color={p.primary} size={17} strokeWidth={2.4} />
              </View>
              <View style={styles.soundCopy}>
                <Text style={styles.soundLabel}>Quiet Hours · 22:30–06:30</Text>
                <Text style={styles.soundCat}>Ride offers &amp; SOS always ring</Text>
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

      {/* Per-Event Override Modal Sheet */}
      <Modal
        visible={Boolean(editingEventId && editingEventMeta)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingEventId(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close override sheet"
            style={styles.backdropDismiss}
            onPress={() => setEditingEventId(null)}
          />
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.modalHead}>
              <View style={styles.soundCopy}>
                <Text style={styles.modalTitle}>{editingEventMeta?.label}</Text>
                <Text style={editingIsCritical ? styles.lockNote : styles.soundCat}>
                  {editingIsCritical
                    ? 'SOS safety alert cannot be muted or silenced.'
                    : editingEventMeta?.hint}
                </Text>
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
              <ScrollView contentContainerStyle={styles.modalBody} showsVerticalScrollIndicator={false}>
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
                          styles.tuneChip,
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

                <Text style={[styles.groupHeading, { marginTop: 14 }]}>Core Sound Tone</Text>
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
                          handlePreviewSound(s.id);
                          handlePickEventOverride(editingEventId, { soundId: s.id });
                        }}
                        style={[styles.tuneChip, active && styles.catChipActive]}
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
                    value={resolveEventAlertConfig(prefs, editingEventId).speakVoice}
                    onValueChange={(speak) =>
                      handlePickEventOverride(editingEventId, {
                        mode: speak
                          ? prefs.overrides?.[editingEventId]?.mode === 'voice'
                            ? 'voice'
                            : 'both'
                          : 'sound',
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
    paddingVertical: 10,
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
  headerCopy: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 19, color: p.onBackground, letterSpacing: -0.3 },
  subtitle: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  topDeck: {
    backgroundColor: p.surface,
    borderBottomWidth: 1,
    borderBottomColor: p.outlineVariant,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
  },
  segmentBar: {
    flexDirection: 'row',
    marginHorizontal: spacing.pageMargin,
    backgroundColor: '#EBF0EC',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: p.primary,
    shadowColor: '#042F1E',
    shadowOpacity: 0.14,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  segmentText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurfaceVariant },
  segmentTextActive: { color: '#FFFFFF' },
  horizontalStrip: { flexGrow: 0 },
  presetsRow: {
    paddingHorizontal: spacing.pageMargin,
    gap: 8,
    alignItems: 'center',
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: radii.full,
    backgroundColor: '#F6F8F7',
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  presetChipActive: { backgroundColor: '#071A14', borderColor: '#071A14' },
  presetText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onBackground },
  presetTextActive: { color: '#FFFFFF' },
  tabRow: {
    flexDirection: 'row',
    marginHorizontal: spacing.pageMargin,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.lg,
    backgroundColor: '#F6F8F7',
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: p.primary, borderColor: p.primary },
  tabText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurfaceVariant },
  tabTextActive: { color: '#FFFFFF' },
  tabContent: { flex: 1 },
  searchSection: { paddingTop: 10, paddingBottom: 6, gap: 8 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    marginHorizontal: spacing.pageMargin,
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
  clearBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#EBF0EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  catRow: {
    paddingHorizontal: spacing.pageMargin,
    gap: 7,
    alignItems: 'center',
  },
  catChip: {
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: radii.full,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  catText: { fontFamily: fonts.bold, fontSize: 12, color: p.onBackground },
  catTextActive: { color: '#FFFFFF' },
  tuneChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledChip: { opacity: 0.35 },
  listPad: { paddingHorizontal: spacing.pageMargin, paddingTop: 6, gap: 8 },
  scrollPad: { paddingHorizontal: spacing.pageMargin, paddingVertical: 12, gap: 8, paddingBottom: 20 },
  soundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  soundRowSelected: { borderColor: p.primary, backgroundColor: '#ECFDF5' },
  previewBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#E6F7EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBtnPlaying: { backgroundColor: p.primary },
  soundCopy: { flex: 1, gap: 2 },
  soundLabel: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onBackground },
  soundMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  soundCat: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, textTransform: 'capitalize' },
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
  radioIdle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#CBD5E1',
  },
  groupHeading: {
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginTop: 6,
    marginBottom: 2,
  },
  voiceRow: {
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
  tuneCard: {
    backgroundColor: p.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 12,
    gap: 8,
    marginTop: 4,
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
    marginBottom: 6,
    paddingHorizontal: 18,
  },
  primaryCtaActive: { backgroundColor: '#071A14' },
  primaryCtaText: { fontFamily: fonts.extrabold, fontSize: 14.5, color: '#FFFFFF' },
  hintText: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurfaceVariant, textAlign: 'center' },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    marginTop: 8,
  },
  emptyTitle: { fontFamily: fonts.bold, fontSize: 15, color: p.onBackground },
  emptyBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: radii.full,
    backgroundColor: '#E6F7EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  emptyBtnText: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radii.lg,
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  eventRowCustom: { borderColor: p.primary, backgroundColor: '#F6FEFA' },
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
  customBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: '#DCFCE7',
  },
  customText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#166534' },
  quietBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: p.outlineVariant,
    backgroundColor: p.surface,
  },
  quietLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  moonBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E6F7EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 16, 12, 0.52)',
    justifyContent: 'flex-end',
  },
  backdropDismiss: { flex: 1 },
  modalSheet: {
    maxHeight: '80%',
    backgroundColor: p.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 12,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  lockNote: { fontFamily: fonts.semibold, fontSize: 12, color: '#991B1B' },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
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
