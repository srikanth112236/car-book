import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowLeft, Bell, ChevronRight, Moon, Volume2 } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { PrimaryButton, SectionLabel } from '../../components/ui/Primitives';
import { AlertSoundPicker } from '../../components/AlertSoundPicker';
import {
  saveNotificationPreferences,
  syncNotificationPreferences,
  type NotificationCategory,
  type NotificationEngagementTopic,
  type NotificationPreferences,
} from '../../lib/notificationPrefs';
import {
  loadVoiceEnabled,
  setVoiceEnabled,
  speakTestVoice,
} from '../../lib/voiceAlerts';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useCaptainI18n } from '../../lib/language';

const p = colors.light;

const CATEGORY_ROWS: { key: NotificationCategory; title: string; hint: string }[] = [
  { key: 'offers', title: 'Ride offers', hint: 'New trip offers and assignments' },
  { key: 'rewards', title: 'Rewards & slabs', hint: 'Milestones, slab changes, free-day expiry' },
  { key: 'payouts', title: 'Payouts', hint: 'Instant payout credited / failed updates' },
  { key: 'rides', title: 'Ride updates', hint: 'Trip status and payment updates' },
  { key: 'marketing', title: 'Offers & promotions', hint: 'Product news and campaigns' },
];

export default function CaptainNotificationSettingsScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [prefsOverride, setPrefsOverride] = useState<NotificationPreferences | null>(null);
  const [quietStart, setQuietStart] = useState<string | null>(null);
  const [quietEnd, setQuietEnd] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const prefsQuery = useQuery({
    queryKey: ['captain-notification-prefs'],
    queryFn: () => syncNotificationPreferences(),
  });
  const voiceQuery = useQuery({
    queryKey: ['captain-voice-enabled'],
    queryFn: () => loadVoiceEnabled(),
  });

  const prefs = prefsOverride ?? prefsQuery.data ?? null;
  const voiceEnabled = voiceQuery.data ?? false;
  const startValue = quietStart ?? prefs?.quietHours.start ?? '22:00';
  const endValue = quietEnd ?? prefs?.quietHours.end ?? '07:00';

  const updateCategory = async (
    category: NotificationCategory,
    channel: 'push' | 'inApp',
    value: boolean,
  ) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setErr(null);
    setMsg(null);
    const next = await saveNotificationPreferences({
      categories: { [category]: { [channel]: value } },
    });
    setPrefsOverride(next);
    void qc.invalidateQueries({ queryKey: ['captain-notification-prefs'] });
  };

  const updateTopic = async (topic: NotificationEngagementTopic, value: boolean) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setErr(null);
    setMsg(null);
    const patch =
      topic === 'commuteReminders'
        ? { commuteReminders: value }
        : topic === 'offersAndSavings'
          ? { offersAndSavings: value }
          : { milestoneAlerts: value };
    const next = await saveNotificationPreferences(patch);
    setPrefsOverride(next);
    void qc.invalidateQueries({ queryKey: ['captain-notification-prefs'] });
  };

  const saveQuietHours = async (patch: { enabled?: boolean; start?: string; end?: string }) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const next = await saveNotificationPreferences({ quietHours: patch });
      setPrefsOverride(next);
      setQuietStart(null);
      setQuietEnd(null);
      setMsg('Quiet hours saved.');
    } catch (error: any) {
      setErr(String(error?.message ?? 'Could not save quiet hours.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>Notifications &amp; Voice</Text>
          <Text style={styles.topSub}>Categories, quiet hours &amp; spoken alerts</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Compact Obsidian-Emerald Voice Hero */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(230)}
          style={styles.heroCard}
        >
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="npGlow" cx="88%" cy="18%" rx="70%" ry="76%">
                  <Stop offset="0" stopColor="#10B981" stopOpacity="0.3" />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="npSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#npGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#npSheen)" />
            </Svg>
          </View>
          <View style={styles.heroRow}>
            <View style={styles.heroIcon}>
              <Bell color={captainTheme.goldAccent} size={20} strokeWidth={2.3} />
            </View>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>Smart Alert Controls</Text>
              <Text style={styles.heroSub}>
                Ride offers &amp; SOS always break through quiet hours.
              </Text>
            </View>
          </View>
        </Animated.View>

        {prefsQuery.isLoading && !prefs ? (
          <View style={styles.groupCard}>
            <ActivityIndicator color={p.primary} style={{ padding: 20 }} />
          </View>
        ) : null}

        <SectionLabel title="Sound & Voice Studio" />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Sound and Voice Studio"
          onPress={() => router.push('/settings/sound-voice')}
          style={({ pressed }) => [styles.groupCardPadded, styles.rowBetweenPlain, pressed && styles.pressed]}
        >
          <View style={styles.rowCopy}>
            <View style={styles.iconTitleRow}>
              <Volume2 color={p.primary} size={15} strokeWidth={2.3} />
              <Text style={styles.rowTitle}>Sound &amp; Voice Studio</Text>
            </View>
            <Text style={styles.hint}>
              56 alert tones, 6 voice presets, quick modes &amp; per-event overrides.
            </Text>
          </View>
          <ChevronRight color={p.onSurfaceVariant} size={18} />
        </Pressable>

        <SectionLabel title={t('menuNotifs')} />
        <View style={styles.groupCard}>
          <Text style={styles.cardHint}>
            Push controls lock-screen alerts. In-app controls banners while driving.
          </Text>
          {CATEGORY_ROWS.map((row) => {
            const categoryPrefs = prefs?.categories[row.key] ?? { push: true, inApp: true };
            return (
              <View key={row.key} style={styles.categoryBlock}>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{row.title}</Text>
                  <Text style={styles.hint}>{row.hint}</Text>
                </View>
                <View style={styles.switchPair}>
                  <View style={styles.switchCell}>
                    <Text style={styles.switchLabel}>Push</Text>
                    <Switch
                      accessibilityLabel={`${row.title} push notifications`}
                      value={categoryPrefs.push}
                      onValueChange={(value) => void updateCategory(row.key, 'push', value)}
                      trackColor={{ false: '#CBD5E1', true: p.primary }}
                    />
                  </View>
                  <View style={styles.switchCell}>
                    <Text style={styles.switchLabel}>In-app</Text>
                    <Switch
                      accessibilityLabel={`${row.title} in-app notifications`}
                      value={categoryPrefs.inApp}
                      onValueChange={(value) => void updateCategory(row.key, 'inApp', value)}
                      trackColor={{ false: '#CBD5E1', true: p.primary }}
                    />
                  </View>
                </View>
              </View>
            );
          })}
        </View>

        <SectionLabel title="Ride Suggestions & Engagement" />
        <View style={styles.groupCard}>
          {(
            [
              {
                key: 'commuteReminders',
                title: 'Commute reminders',
                hint: 'Morning kickoff and afternoon parcel nudges',
              },
              {
                key: 'offersAndSavings',
                title: 'Offers & savings',
                hint: 'Partner offers and savings suggestions',
              },
              {
                key: 'milestoneAlerts',
                title: 'Milestone alerts',
                hint: 'Slab progress, milestone nudges & free-day expiry',
              },
            ] as const
          ).map((row, idx) => {
            const value = prefs?.[row.key] ?? true;
            return (
              <View
                key={row.key}
                style={[styles.rowBetween, idx > 0 && styles.rowTopBorder]}
              >
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{row.title}</Text>
                  <Text style={styles.hint}>{row.hint}</Text>
                </View>
                <Switch
                  accessibilityLabel={`${row.title} notifications`}
                  testID={`engagement-topic-${row.key}`}
                  value={value}
                  onValueChange={(next) => void updateTopic(row.key, next)}
                  trackColor={{ false: '#CBD5E1', true: p.primary }}
                />
              </View>
            );
          })}
        </View>

        <SectionLabel title="Quiet Hours (IST)" />
        <View style={styles.groupCardPadded}>
          <View style={styles.rowBetweenPlain}>
            <View style={styles.rowCopy}>
              <View style={styles.iconTitleRow}>
                <Moon color={p.primary} size={15} strokeWidth={2.3} />
                <Text style={styles.rowTitle}>Quiet hours</Text>
              </View>
              <Text style={styles.hint}>
                Mutes rewards &amp; payout pushes overnight. Offers &amp; SOS always ring.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Quiet hours enabled"
              value={prefs?.quietHours.enabled ?? false}
              onValueChange={(value) => void saveQuietHours({ enabled: value })}
              trackColor={{ false: '#CBD5E1', true: p.primary }}
            />
          </View>
          <View style={styles.timeRow}>
            <View style={styles.timeCol}>
              <Text style={styles.switchLabel}>From (HH:MM)</Text>
              <TextInput
                accessibilityLabel="Quiet hours start"
                value={startValue}
                onChangeText={setQuietStart}
                placeholder="22:00"
                placeholderTextColor={p.outline}
                autoCapitalize="none"
                style={styles.timeInput}
              />
            </View>
            <View style={styles.timeCol}>
              <Text style={styles.switchLabel}>Until (HH:MM)</Text>
              <TextInput
                accessibilityLabel="Quiet hours end"
                value={endValue}
                onChangeText={setQuietEnd}
                placeholder="07:00"
                placeholderTextColor={p.outline}
                autoCapitalize="none"
                style={styles.timeInput}
              />
            </View>
          </View>
          <PrimaryButton
            label="Save Quiet Hours"
            loading={saving}
            onPress={() => {
              if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startValue) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endValue)) {
                setErr('Enter quiet times as HH:MM (24-hour), e.g. 22:00.');
                return;
              }
              void saveQuietHours({ start: startValue, end: endValue });
            }}
          />
        </View>

        <SectionLabel title="Voice Alerts" />
        <View style={styles.groupCardPadded}>
          <View style={styles.rowBetweenPlain}>
            <View style={styles.rowCopy}>
              <View style={styles.iconTitleRow}>
                <Volume2 color={p.primary} size={15} strokeWidth={2.3} />
                <Text style={styles.rowTitle}>Spoken alerts</Text>
              </View>
              <Text style={styles.hint}>
                Speaks new offers, slab changes, free-day expiry &amp; payouts in your app language.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Spoken voice alerts"
              value={voiceEnabled}
              onValueChange={(value) => {
                void Haptics.selectionAsync().catch(() => undefined);
                void setVoiceEnabled(value).then(() =>
                  void qc.invalidateQueries({ queryKey: ['captain-voice-enabled'] }),
                );
              }}
              trackColor={{ false: '#CBD5E1', true: p.primary }}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Test voice alert"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              void speakTestVoice();
            }}
            style={({ pressed }) => [styles.testBtn, pressed && styles.pressed]}
          >
            <Volume2 color={p.primary} size={15} strokeWidth={2.4} />
            <Text style={styles.testBtnText}>Test Voice Alert</Text>
          </Pressable>
        </View>

        {msg ? <Text style={styles.okText}>{msg}</Text> : null}
        {err ? <Text style={styles.errorText}>{err}</Text> : null}
        <PrimaryButton
          label="Open Notifee Style Lab"
          onPress={() => router.push('/settings/notifee-lab' as never)}
        />
        <AlertSoundPicker />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 18 },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 12 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    gap: 10,
    paddingBottom: 40,
  },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 16.5 },
  heroSub: { fontFamily: fonts.medium, color: captainTheme.emeraldMist, fontSize: 12.5 },
  groupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  groupCardPadded: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    padding: 14,
    gap: 12,
  },
  cardHint: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
    lineHeight: 17,
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: captainTheme.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: captainTheme.dividerLight,
  },
  rowCopy: { flex: 1, gap: 2 },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowBetweenPlain: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  rowTopBorder: { borderTopWidth: 1, borderTopColor: captainTheme.dividerLight },
  iconTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground },
  hint: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 16.5 },
  categoryBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: captainTheme.dividerLight,
  },
  switchPair: { flexDirection: 'row', gap: 10 },
  switchCell: { alignItems: 'center', gap: 3, minWidth: 50 },
  switchLabel: { fontFamily: fonts.bold, fontSize: 10.5, color: p.onSurfaceVariant },
  timeRow: { flexDirection: 'row', gap: 10 },
  timeCol: { flex: 1, gap: 5 },
  timeInput: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: captainTheme.surfaceMuted,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingHorizontal: 13,
    fontFamily: fonts.bold,
    fontSize: 15,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  testBtn: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 14,
  },
  testBtnText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.primary },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary, textAlign: 'center' },
  errorText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#B91C1C', textAlign: 'center' },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
