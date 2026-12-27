import { useEffect, useMemo, useState } from 'react';
import {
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
import { Check, Lock, Play, Search, Volume2, X } from 'lucide-react-native';
import {
  QUICK_ALERT_PRESETS,
  SOUND_CATALOG,
  SOUND_CATEGORIES,
  VOICE_PRESETS,
  getSoundById,
  resolveEventAlertConfig,
  type AlertEventId,
  type AlertMode,
  type EventAlertOverride,
  type GlobalAlertMode,
  type SoundCatalogItem,
  type SoundCategory,
  type UserAlertPreferences,
} from '../../../../wheelhouse-shared';
import { ScreenHeader } from '../../components/ScreenHeader';
import {
  getAvailableSystemVoices,
  loadAlertPreferences,
  previewSound,
  previewVoice,
  saveAlertPreferences,
  type SystemVoiceOption,
} from '../../lib/alertEngine';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type StudioTab = 'sounds' | 'voices' | 'events';

const MASTER_MODES: Array<{ key: GlobalAlertMode; label: string }> = [
  { key: 'sound', label: 'Sound' },
  { key: 'voice', label: 'Voice' },
  { key: 'both', label: 'Both' },
  { key: 'vibrate', label: 'Vibrate' },
];

const OVERRIDE_MODES: Array<{ key: 'default' | AlertMode; label: string }> = [
  { key: 'default', label: 'Use Default' },
  { key: 'sound', label: 'Sound' },
  { key: 'voice', label: 'Voice' },
  { key: 'both', label: 'Both' },
  { key: 'vibrate', label: 'Vibrate' },
  { key: 'mute', label: 'Mute' },
];

const CUSTOMER_EVENTS: Array<{ id: AlertEventId; label: string; hint: string }> = [
  { id: 'ride_booked', label: 'Ride booked', hint: 'Confirmation when booking starts' },
  { id: 'pilot_assigned', label: 'Pilot assigned', hint: 'When a pilot accepts your ride' },
  { id: 'pilot_arrived', label: 'Pilot arrived', hint: 'Pickup arrival and OTP cue' },
  { id: 'trip_started', label: 'Trip started', hint: 'After pickup OTP is verified' },
  { id: 'trip_dropped', label: 'Arrived at drop', hint: 'Destination reached' },
  { id: 'payment_received', label: 'Payment received', hint: 'Fare payment confirmed' },
  { id: 'mandatory_online', label: 'Online payment required', hint: 'Mandatory UPI / card notice' },
  { id: 'chat_message', label: 'Chat message', hint: 'New message from your pilot' },
  { id: 'parcel_update', label: 'Parcel update', hint: 'Parcel status and delivery OTP' },
  { id: 'promo_deal', label: 'Offers & rewards', hint: 'Discounts and savings deals' },
  { id: 'sos_critical', label: 'Emergency SOS', hint: 'Safety-locked audible alert' },
];

const CATEGORY_LABEL: Record<SoundCategory, string> = {
  chimes: 'Chimes',
  modern: 'Modern',
  payment: 'Payment',
  urgent: 'Urgent',
  calm: 'Calm',
  tech: 'Tech',
  indian: 'Indian',
  voice_stings: 'Stings',
};

function labelForMode(mode: AlertMode): string {
  if (mode === 'both') return 'Sound + Voice';
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

export default function SoundVoiceStudioScreen() {
  const [prefs, setPrefs] = useState<UserAlertPreferences | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>('sounds');
  const [category, setCategory] = useState<'all' | SoundCategory>('all');
  const [search, setSearch] = useState('');
  const [systemVoices, setSystemVoices] = useState<SystemVoiceOption[]>([]);
  const [selectedSystemVoice, setSelectedSystemVoice] = useState<string | undefined>(undefined);
  const [speedChoice, setSpeedChoice] = useState<'slow' | 'normal' | 'fast'>('normal');
  const [pitchChoice, setPitchChoice] = useState<'low' | 'normal' | 'bright'>('normal');
  const [editingEvent, setEditingEvent] = useState<AlertEventId | null>(null);

  useEffect(() => {
    let mounted = true;
    void loadAlertPreferences().then((loaded) => {
      if (mounted) setPrefs(loaded);
    });
    void getAvailableSystemVoices().then((voices) => {
      if (mounted) setSystemVoices(voices);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const persist = (next: UserAlertPreferences) => {
    setPrefs(next);
    void saveAlertPreferences(next);
  };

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

  if (!prefs) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <ScreenHeader title="Sound & Voice Studio" subtitle="Loading preferences…" />
      </SafeAreaView>
    );
  }

  const editingMeta = editingEvent
    ? CUSTOMER_EVENTS.find((ev) => ev.id === editingEvent) ?? null
    : null;
  const editingOverride: EventAlertOverride = editingEvent
    ? prefs.overrides[editingEvent] ?? {}
    : {};
  const isEditingSos = editingEvent === 'sos_critical';

  const updateOverride = (eventId: AlertEventId, patch: EventAlertOverride | null) => {
    const nextOverrides = { ...prefs.overrides };
    if (!patch) {
      delete nextOverrides[eventId];
    } else {
      nextOverrides[eventId] = {
        ...(nextOverrides[eventId] ?? {}),
        ...patch,
      };
    }
    persist({ ...prefs, overrides: nextOverrides });
  };

  const renderSoundItem = ({ item }: { item: SoundCatalogItem }) => {
    const selected = prefs.defaultSoundId === item.id;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Select ${item.label}`}
        accessibilityState={{ selected }}
        onPress={() => persist({ ...prefs, defaultSoundId: item.id })}
        style={[styles.soundRow, selected && styles.soundRowActive]}
      >
        <View style={{ flex: 1, gap: 3 }}>
          <View style={styles.soundTitleRow}>
            <Text style={styles.soundTitle}>{item.label}</Text>
            <View style={[styles.badge, item.bundle === 'core' ? styles.badgeCore : styles.badgeCdn]}>
              <Text
                style={[
                  styles.badgeText,
                  item.bundle === 'core' ? styles.badgeCoreText : styles.badgeCdnText,
                ]}
              >
                {item.bundle === 'core' ? 'Built-in' : 'Download'}
              </Text>
            </View>
          </View>
          <Text style={styles.soundMeta}>
            {CATEGORY_LABEL[item.category]} · {item.durationMs}ms
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Preview ${item.label}`}
          onPress={() => void previewSound(item.id)}
          style={styles.playBtn}
        >
          <Play color={p.primary} size={16} fill={p.primary} />
        </Pressable>
        {selected ? <Check color={p.primary} size={20} strokeWidth={2.6} /> : null}
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title="Sound & Voice Studio"
        subtitle="Customize chimes, voice, and per-event alerts"
      />

      <View style={styles.headerBlock}>
        <Text style={styles.eyebrow}>MASTER MODE</Text>
        <View style={styles.segmented}>
          {MASTER_MODES.map((m) => {
            const active = prefs.globalMode === m.key;
            return (
              <Pressable
                key={m.key}
                accessibilityRole="button"
                accessibilityLabel={`Master mode ${m.label}`}
                accessibilityState={{ selected: active }}
                onPress={() => persist({ ...prefs, globalMode: m.key })}
                style={[styles.segBtn, active && styles.segBtnActive]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.eyebrow}>QUICK PRESETS</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
          {QUICK_ALERT_PRESETS.map((preset) => {
            const active = prefs.quickPresetId === preset.id;
            return (
              <Pressable
                key={preset.id}
                accessibilityRole="button"
                accessibilityLabel={`Apply preset ${preset.label}`}
                accessibilityState={{ selected: active }}
                onPress={() =>
                  persist({
                    ...prefs,
                    quickPresetId: preset.id,
                    globalMode: preset.globalMode,
                    defaultSoundId: preset.defaultSoundId,
                    voicePresetId: preset.voicePresetId,
                  })
                }
                style={[styles.presetChip, active && styles.presetChipActive]}
              >
                <Text style={[styles.presetText, active && styles.presetTextActive]}>
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.tabsRow}>
          {(
            [
              { key: 'sounds', label: `Sounds (${SOUND_CATALOG.length})` },
              { key: 'voices', label: 'Voices' },
              { key: 'events', label: 'Per-Event' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setActiveTab(tab.key)}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {activeTab === 'sounds' ? (
        <View style={{ flex: 1 }}>
          <View style={styles.searchWrap}>
            <Search color={p.onSurfaceVariant} size={18} />
            <TextInput
              accessibilityLabel="Search sounds"
              value={search}
              onChangeText={setSearch}
              placeholder="Search 56 sounds…"
              placeholderTextColor={p.onSurfaceVariant}
              style={styles.searchInput}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: category === 'all' }}
              onPress={() => setCategory('all')}
              style={[styles.filterChip, category === 'all' && styles.filterChipActive]}
            >
              <Text style={[styles.filterText, category === 'all' && styles.filterTextActive]}>
                All
              </Text>
            </Pressable>
            {SOUND_CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <Pressable
                  key={cat}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setCategory(cat)}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                >
                  <Text style={[styles.filterText, active && styles.filterTextActive]}>
                    {CATEGORY_LABEL[cat]}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <FlatList
            data={filteredSounds}
            keyExtractor={(item) => item.id}
            renderItem={renderSoundItem}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          />
        </View>
      ) : null}

      {activeTab === 'voices' ? (
        <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.eyebrow}>CURATED VOICE PROFILES</Text>
          {VOICE_PRESETS.map((voice) => {
            const active = prefs.voicePresetId === voice.id;
            return (
              <Pressable
                key={voice.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => persist({ ...prefs, voicePresetId: voice.id })}
                style={[styles.soundRow, active && styles.soundRowActive]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.soundTitle}>{voice.label}</Text>
                  <Text style={styles.soundMeta}>
                    {voice.language} · rate {voice.rate.toFixed(2)} · pitch {voice.pitch.toFixed(2)}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Preview ${voice.label}`}
                  onPress={() => void previewVoice(voice.id, selectedSystemVoice)}
                  style={styles.playBtn}
                >
                  <Volume2 color={p.primary} size={18} />
                </Pressable>
                {active ? <Check color={p.primary} size={20} strokeWidth={2.6} /> : null}
              </Pressable>
            );
          })}

          <Text style={[styles.eyebrow, { marginTop: spacing.sm }]}>SPEED</Text>
          <View style={styles.segmented}>
            {(['slow', 'normal', 'fast'] as const).map((sp) => (
              <Pressable
                key={sp}
                accessibilityRole="button"
                accessibilityState={{ selected: speedChoice === sp }}
                onPress={() => setSpeedChoice(sp)}
                style={[styles.segBtn, speedChoice === sp && styles.segBtnActive]}
              >
                <Text style={[styles.segText, speedChoice === sp && styles.segTextActive]}>
                  {sp.charAt(0).toUpperCase() + sp.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.eyebrow, { marginTop: spacing.sm }]}>PITCH</Text>
          <View style={styles.segmented}>
            {(['low', 'normal', 'bright'] as const).map((pt) => (
              <Pressable
                key={pt}
                accessibilityRole="button"
                accessibilityState={{ selected: pitchChoice === pt }}
                onPress={() => setPitchChoice(pt)}
                style={[styles.segBtn, pitchChoice === pt && styles.segBtnActive]}
              >
                <Text style={[styles.segText, pitchChoice === pt && styles.segTextActive]}>
                  {pt.charAt(0).toUpperCase() + pt.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Test booking and payment voice"
            onPress={() => void previewVoice(prefs.voicePresetId, selectedSystemVoice)}
            style={styles.primaryBtn}
          >
            <Play color={p.onPrimary} size={16} fill={p.onPrimary} />
            <Text style={styles.primaryBtnText}>Test Booking & Payment Voice</Text>
          </Pressable>

          <Text style={[styles.eyebrow, { marginTop: spacing.md }]}>DEVICE VOICES</Text>
          {systemVoices.length === 0 ? (
            <Text style={styles.infoNote}>
              Device speech voices will appear after installing expo-speech on this build.
            </Text>
          ) : (
            systemVoices.slice(0, 12).map((sv) => {
              const active = selectedSystemVoice === sv.identifier;
              return (
                <Pressable
                  key={sv.identifier}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedSystemVoice(sv.identifier)}
                  style={[styles.soundRow, active && styles.soundRowActive]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.soundTitle}>{sv.name}</Text>
                    <Text style={styles.soundMeta}>{sv.language}</Text>
                  </View>
                  {active ? <Check color={p.primary} size={20} strokeWidth={2.6} /> : null}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      ) : null}

      {activeTab === 'events' ? (
        <ScrollView contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
          {CUSTOMER_EVENTS.map((ev) => {
            const resolved = resolveEventAlertConfig(prefs, ev.id);
            const soundLabel = getSoundById(resolved.soundId)?.label ?? resolved.soundId;
            return (
              <Pressable
                key={ev.id}
                accessibilityRole="button"
                accessibilityLabel={`Configure ${ev.label} alert`}
                onPress={() => setEditingEvent(ev.id)}
                style={styles.soundRow}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.soundTitleRow}>
                    <Text style={styles.soundTitle}>{ev.label}</Text>
                    {ev.id === 'sos_critical' ? (
                      <View style={styles.lockBadge}>
                        <Lock color={p.error} size={12} />
                        <Text style={styles.lockBadgeText}>Always audible</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.soundMeta}>
                    {labelForMode(resolved.effectiveMode)} · {soundLabel}
                  </Text>
                </View>
                <Text style={styles.editLink}>Edit</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <View style={styles.quietFooter}>
        <View style={{ flex: 1 }}>
          <Text style={styles.soundTitle}>Quiet Hours (22:00–08:00)</Text>
          <Text style={styles.soundMeta}>Softens non-urgent alerts; keeps SOS audible</Text>
        </View>
        <Switch
          accessibilityLabel="Toggle quiet hours"
          value={prefs.quietHours.enabled}
          onValueChange={(enabled) =>
            persist({
              ...prefs,
              quietHours: {
                ...prefs.quietHours,
                enabled,
                startHHMM: '22:00',
                endHHMM: '08:00',
              },
            })
          }
          trackColor={{ false: p.outlineVariant, true: p.primary }}
          thumbColor="#FFFFFF"
        />
      </View>

      <Modal
        visible={Boolean(editingEvent)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingEvent(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>{editingMeta?.label ?? 'Event alert'}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close editor"
                onPress={() => setEditingEvent(null)}
                style={styles.playBtn}
              >
                <X color={p.onSurface} size={18} />
              </Pressable>
            </View>
            {isEditingSos ? (
              <Text style={styles.sosNote}>
                Safety lock: Emergency SOS alerts always remain audible and cannot be muted.
              </Text>
            ) : null}
            <Text style={styles.eyebrow}>ALERT MODE</Text>
            <View style={styles.wrapRow}>
              {OVERRIDE_MODES.map((opt) => {
                const current = editingOverride.mode ?? 'default';
                const active = current === opt.key;
                const disabled = isEditingSos && (opt.key === 'mute' || opt.key === 'vibrate');
                return (
                  <Pressable
                    key={opt.key}
                    accessibilityRole="button"
                    disabled={disabled}
                    accessibilityState={{ selected: active, disabled }}
                    onPress={() => {
                      if (!editingEvent) return;
                      if (opt.key === 'default') updateOverride(editingEvent, null);
                      else updateOverride(editingEvent, { mode: opt.key });
                    }}
                    style={[
                      styles.filterChip,
                      active && styles.filterChipActive,
                      disabled && styles.disabled,
                    ]}
                  >
                    <Text style={[styles.filterText, active && styles.filterTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.eyebrow, { marginTop: spacing.sm }]}>EVENT SOUND</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {SOUND_CATALOG.filter((s) => s.bundle === 'core').map((s) => {
                const active = editingOverride.soundId === s.id;
                return (
                  <Pressable
                    key={s.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      if (!editingEvent) return;
                      updateOverride(editingEvent, { soundId: s.id });
                      void previewSound(s.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text style={[styles.filterText, active && styles.filterTextActive]}>
                      {s.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              onPress={() => setEditingEvent(null)}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  headerBlock: { paddingHorizontal: spacing.pageMargin, gap: spacing.xs, paddingBottom: spacing.xs },
  eyebrow: { fontFamily: fonts.bold, fontSize: 11, color: p.onSurfaceVariant, letterSpacing: 0.7 },
  segmented: { flexDirection: 'row', gap: 6, backgroundColor: p.surfaceContainerLow, borderRadius: radii.md, padding: 4 },
  segBtn: { flex: 1, minHeight: 48, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  segBtnActive: { backgroundColor: p.primary },
  segText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  segTextActive: { color: p.onPrimary },
  presetRow: { gap: 8, paddingVertical: 2 },
  presetChip: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, borderWidth: 1, borderColor: p.outlineVariant, backgroundColor: p.surfaceContainerLowest, justifyContent: 'center' },
  presetChipActive: { backgroundColor: p.primaryContainer, borderColor: p.primary },
  presetText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  presetTextActive: { color: p.onPrimaryContainer },
  tabsRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  tabBtn: { flex: 1, minHeight: 48, borderRadius: radii.md, borderWidth: 1, borderColor: p.outlineVariant, alignItems: 'center', justifyContent: 'center', backgroundColor: p.surfaceContainerLowest },
  tabBtnActive: { borderColor: p.primary, backgroundColor: p.primaryContainer },
  tabText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  tabTextActive: { color: p.onPrimaryContainer },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: spacing.pageMargin, marginTop: spacing.xs, paddingHorizontal: 12, minHeight: 48, borderRadius: radii.md, borderWidth: 1, borderColor: p.outlineVariant, backgroundColor: p.surfaceContainerLowest },
  searchInput: { flex: 1, fontFamily: fonts.medium, fontSize: 14, color: p.onSurface, minHeight: 48 },
  chipRow: { gap: 8, paddingHorizontal: spacing.pageMargin, paddingVertical: spacing.xs },
  filterChip: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, borderWidth: 1, borderColor: p.outlineVariant, backgroundColor: p.surfaceContainerLowest, justifyContent: 'center' },
  filterChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  filterText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  filterTextActive: { color: p.onPrimary },
  listContent: { paddingHorizontal: spacing.pageMargin, paddingBottom: spacing.md, gap: 8 },
  soundRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radii.md, borderWidth: 1, borderColor: p.outlineVariant, backgroundColor: p.surfaceContainerLowest },
  soundRowActive: { borderColor: p.primary, backgroundColor: p.primaryContainer },
  soundTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  soundTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface },
  soundMeta: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.full },
  badgeCore: { backgroundColor: p.primaryContainer },
  badgeCdn: { backgroundColor: p.surfaceContainerLow },
  badgeText: { fontFamily: fonts.bold, fontSize: 10.5 },
  badgeCoreText: { color: p.onPrimaryContainer },
  badgeCdnText: { color: p.onSurfaceVariant },
  lockBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: p.errorContainer, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.full },
  lockBadgeText: { fontFamily: fonts.bold, fontSize: 10.5, color: p.error },
  playBtn: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', backgroundColor: p.surfaceContainerLow },
  editLink: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  primaryBtn: { minHeight: 48, marginTop: spacing.sm, borderRadius: radii.full, backgroundColor: p.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: spacing.lg },
  primaryBtnText: { fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onPrimary },
  infoNote: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurfaceVariant, padding: spacing.sm, backgroundColor: p.surfaceContainerLow, borderRadius: radii.md },
  quietFooter: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.pageMargin, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: p.outlineVariant, backgroundColor: p.surfaceContainerLowest, minHeight: 68 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  modalSheet: { backgroundColor: p.background, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, padding: spacing.pageMargin, gap: spacing.xs },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onSurface },
  sosNote: { fontFamily: fonts.bold, fontSize: 12.5, color: p.error, backgroundColor: p.errorContainer, padding: spacing.sm, borderRadius: radii.md },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  disabled: { opacity: 0.4 },
});
