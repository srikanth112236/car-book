import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Bell, ChevronRight, Moon, Settings, ShieldCheck, Volume2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AlertSoundPicker } from '../../components/AlertSoundPicker';
import { useI18n } from '../../lib/i18n';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  loadSavingsNotificationsPref,
  saveNotificationPreferences,
  setSavingsNotificationsPref,
  syncNotificationPreferences,
  type NotificationCategory,
  type NotificationPreferences,
} from '../../lib/notificationPrefs';
import { useUiStore } from '../../store/uiStore';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type NotifTab = 'alerts' | 'quiet' | 'health';

export default function NotificationHealthScreen() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<NotifTab>('alerts');
  const [notifStatus, setNotifStatus] = useState<string>('checking');
  const [savingsEnabled, setSavingsEnabled] = useState(true);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [quietStart, setQuietStart] = useState<string | null>(null);
  const [quietEnd, setQuietEnd] = useState<string | null>(null);
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);
  const [prefsErr, setPrefsErr] = useState<string | null>(null);
  const enqueueBanner = useUiStore((s) => s.enqueueBanner);

  useEffect(() => {
    void Notifications.getPermissionsAsync().then((res) => setNotifStatus(res.status));
    let mounted = true;
    void loadSavingsNotificationsPref().then((enabled) => {
      if (mounted) setSavingsEnabled(enabled);
    });
    void syncNotificationPreferences().then((next) => {
      if (mounted) setPrefs(next);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const switchTab = (next: NotifTab) => {
    if (next === activeTab) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setActiveTab(next);
  };

  const updateCategory = (
    category: NotificationCategory,
    channel: 'push' | 'inApp',
    value: boolean,
  ) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setPrefsErr(null);
    setPrefsMsg(null);
    void saveNotificationPreferences({ categories: { [category]: { [channel]: value } } }).then(
      (next) => {
        setPrefs(next);
        if (category === 'rewards' && channel === 'push') {
          setSavingsEnabled(next.categories.rewards.push);
        }
      },
    );
  };

  const saveQuiet = () => {
    const start = quietStart ?? prefs?.quietHours.start ?? '22:00';
    const end = quietEnd ?? prefs?.quietHours.end ?? '07:00';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) {
      setPrefsErr('Enter times as HH:MM (24-hour), e.g. 22:00.');
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setPrefsErr(null);
    void saveNotificationPreferences({ quietHours: { start, end } }).then((next) => {
      setPrefs(next);
      setQuietStart(null);
      setQuietEnd(null);
      setPrefsMsg('Quiet hours saved.');
    });
  };

  const triggerTestAlert = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    enqueueBanner({
      id: `test_${Date.now()}`,
      tier: 'T4',
      title: 'Your pilot has arrived (Test)',
      body: 'Critical ride alerts appear like this inside Kwiqdo.',
    });
  };

  const granted = notifStatus === 'granted';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('notificationsAlerts')}
        subtitle={t('notificationsAlertsSub')}
      />

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroRow}>
            <Image
              source={ASSETS_3D.bonus.noInternet}
              style={styles.heroImage}
              contentFit="contain"
            />
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>OS Alert Status</Text>
              <Text style={styles.heroSub}>
                {granted ? 'Lock-screen & push active' : 'Enable notifications in Settings'}
              </Text>
            </View>
            <View style={[styles.statusBadge, granted ? styles.statusOn : styles.statusWarn]}>
              <Text style={styles.statusText}>{notifStatus.toUpperCase()}</Text>
            </View>
          </View>

          <View style={styles.tabRail} accessibilityRole="tablist">
            {(
              [
                { key: 'alerts', label: 'Alerts', Icon: Bell },
                { key: 'quiet', label: 'Quiet Hours', Icon: Moon },
                { key: 'health', label: 'Health', Icon: ShieldCheck },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => switchTab(tab.key)}
                  style={[styles.tabBtn, selected && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, selected && styles.tabTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Sound and Voice Studio"
          onPress={() => router.push('/settings/sound-voice' as never)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            minHeight: 56,
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: radii.lg,
            backgroundColor: p.primaryContainer,
            marginBottom: spacing.xs,
          }}
        >
          <Volume2 color={p.onPrimaryContainer} size={20} strokeWidth={2.4} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.extrabold, fontSize: 14, color: p.onPrimaryContainer }}>
              Sound & Voice Studio
            </Text>
            <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: p.onPrimaryContainer }}>
              56 sounds, voice callouts, and per-event alerts
            </Text>
          </View>
          <ChevronRight color={p.onPrimaryContainer} size={18} strokeWidth={2.4} />
        </Pressable>
        {prefsMsg ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{prefsMsg}</Text>
          </View>
        ) : null}
        {prefsErr ? (
          <View style={styles.errBox}>
            <Text role="alert" style={styles.errText}>
              {prefsErr}
            </Text>
          </View>
        ) : null}

        {activeTab === 'alerts' ? (
          <View style={styles.stack}>
            <View style={styles.card}>
              <View style={styles.switchRow}>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>Savings &amp; discount alerts</Text>
                  <Text style={styles.hint}>
                    Instant discounts applied &amp; monthly cap progress.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Savings and discount notifications"
                  value={savingsEnabled}
                  onValueChange={(next) => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSavingsEnabled(next);
                    void setSavingsNotificationsPref(next);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                  thumbColor={savingsEnabled ? p.primary : '#FFFFFF'}
                />
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionLabel}>ENGAGEMENT TOPICS</Text>
              {(
                [
                  {
                    key: 'commuteReminders',
                    title: 'Commute reminders',
                    hint: 'Scheduled pickups & daily suggestions',
                  },
                  {
                    key: 'offersAndSavings',
                    title: 'Offers & savings',
                    hint: 'Discount nudges & Pass offers',
                  },
                  {
                    key: 'milestoneAlerts',
                    title: 'Milestone alerts',
                    hint: 'Loyalty tiers & streak progress',
                  },
                ] as const
              ).map((row, idx) => {
                const value = prefs?.[row.key] ?? true;
                return (
                  <View
                    key={row.key}
                    style={[styles.switchRow, idx < 2 && styles.rowBorder]}
                  >
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{row.title}</Text>
                      <Text style={styles.hint}>{row.hint}</Text>
                    </View>
                    <Switch
                      accessibilityLabel={`${row.title} notifications`}
                      testID={`engagement-topic-${row.key}`}
                      value={value}
                      onValueChange={(next) => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setPrefsErr(null);
                        setPrefsMsg(null);
                        void saveNotificationPreferences({ [row.key]: next }).then((updated) => {
                          setPrefs(updated);
                          setPrefsMsg(`${row.title} ${next ? 'enabled' : 'muted'}.`);
                        });
                      }}
                      trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                      thumbColor={value ? p.primary : '#FFFFFF'}
                    />
                  </View>
                );
              })}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionLabel}>CHANNEL MATRIX</Text>
              <View style={styles.matrixHeader}>
                <Text style={[styles.hint, styles.flex]}>Category</Text>
                <Text style={styles.matrixCol}>PUSH</Text>
                <Text style={styles.matrixCol}>IN-APP</Text>
              </View>
              {(
                [
                  { key: 'rides', title: 'Rides & payments', critical: true },
                  { key: 'rewards', title: 'Rewards & discounts' },
                  { key: 'offers', title: 'Offers & promos' },
                  { key: 'marketing', title: 'Marketing' },
                ] as const
              ).map((row, idx) => {
                const categoryPrefs = prefs?.categories[row.key] ?? {
                  push: row.key !== 'marketing',
                  inApp: true,
                };
                return (
                  <View
                    key={row.key}
                    style={[styles.matrixRow, idx < 3 && styles.rowBorder]}
                  >
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowTitle}>{row.title}</Text>
                      {'critical' in row && row.critical ? (
                        <Text style={styles.criticalHint}>Always on for safety</Text>
                      ) : null}
                    </View>
                    <View style={styles.matrixSwitchWrap}>
                      <Switch
                        accessibilityLabel={`${row.title} push notifications`}
                        value={categoryPrefs.push}
                        disabled={'critical' in row && row.critical === true}
                        onValueChange={(value) => updateCategory(row.key, 'push', value)}
                        trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                        thumbColor={categoryPrefs.push ? p.primary : '#FFFFFF'}
                      />
                    </View>
                    <View style={styles.matrixSwitchWrap}>
                      <Switch
                        accessibilityLabel={`${row.title} in-app notifications`}
                        value={categoryPrefs.inApp}
                        onValueChange={(value) => updateCategory(row.key, 'inApp', value)}
                        trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                        thumbColor={categoryPrefs.inApp ? p.primary : '#FFFFFF'}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {activeTab === 'quiet' ? (
          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>Quiet hours (IST)</Text>
                <Text style={styles.hint}>
                  Pause non-critical pushes overnight. Ride safety alerts always break through.
                </Text>
              </View>
              <Switch
                accessibilityLabel="Quiet hours"
                value={prefs?.quietHours.enabled ?? false}
                onValueChange={(value) => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  void saveNotificationPreferences({ quietHours: { enabled: value } }).then(
                    setPrefs,
                  );
                }}
                trackColor={{ false: '#CBD5E1', true: '#A7F3D0' }}
                thumbColor={(prefs?.quietHours.enabled ?? false) ? p.primary : '#FFFFFF'}
              />
            </View>

            <View style={styles.timeRow}>
              <View style={styles.timeCol}>
                <Text style={styles.sectionLabel}>FROM (HH:MM)</Text>
                <TextInput
                  accessibilityLabel="Quiet hours start"
                  value={quietStart ?? prefs?.quietHours.start ?? '22:00'}
                  onChangeText={setQuietStart}
                  placeholder="22:00"
                  placeholderTextColor={p.outline}
                  autoCapitalize="none"
                  style={styles.timeInput}
                />
              </View>
              <View style={styles.timeCol}>
                <Text style={styles.sectionLabel}>UNTIL (HH:MM)</Text>
                <TextInput
                  accessibilityLabel="Quiet hours end"
                  value={quietEnd ?? prefs?.quietHours.end ?? '07:00'}
                  onChangeText={setQuietEnd}
                  placeholder="07:00"
                  placeholderTextColor={p.outline}
                  autoCapitalize="none"
                  style={styles.timeInput}
                />
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={saveQuiet}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
            >
              <Text style={styles.ctaText}>Save quiet hours</Text>
            </Pressable>
          </View>
        ) : null}

        {activeTab === 'health' ? (
          <View style={styles.stack}>
            <View style={styles.card}>
              <Text style={styles.rowTitle}>
                {Platform.OS === 'android'
                  ? 'Full-screen & Lock-screen Alerts'
                  : 'Time-Sensitive & Live Activities'}
              </Text>
              <Text style={styles.hint}>
                {Platform.OS === 'android'
                  ? 'Enable Full-screen notifications and set Battery to Unrestricted. Force-stopping stops alerts until you reopen Kwiqdo.'
                  : 'Enable Time Sensitive notifications in iOS Settings so arrivals break through Focus and show live ETA.'}
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionLabel}>ANDROID OEM CHECKLIST</Text>
              <Text style={styles.hint}>
                • Xiaomi / Redmi / POCO: Autostart &amp; No restrictions{'\n'}
                • OPPO / Realme / OnePlus: Allow background activity{'\n'}
                • Vivo / iQOO: Allow high background power usage{'\n'}
                • Samsung: Remove Kwiqdo from Sleeping apps
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={triggerTestAlert}
              style={({ pressed }) => [styles.btnSecondary, pressed && styles.pressed]}
            >
              <Text style={styles.btnSecondaryText}>Preview critical in-app alert</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => void Linking.openSettings()}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
            >
              <Settings color={p.onPrimary} size={16} strokeWidth={2.3} />
              <Text style={styles.ctaText}>Open System Settings</Text>
            </Pressable>
          </View>
        ) : null}
        <AlertSoundPicker />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 12,
    ...elevation.floating,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroImage: { width: 42, height: 42, borderRadius: 11 },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  statusBadge: {
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  statusOn: { backgroundColor: 'rgba(16,185,129,0.2)', borderColor: 'rgba(159,253,211,0.4)' },
  statusWarn: { backgroundColor: 'rgba(245,158,11,0.2)', borderColor: 'rgba(252,211,77,0.4)' },
  statusText: { fontFamily: fonts.extrabold, fontSize: 9.5, letterSpacing: 0.6, color: '#FFFFFF' },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  tabBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#D1FAE5' },
  tabTextActive: { color: '#051610' },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 10, paddingBottom: 36 },
  stack: { gap: 10 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 10,
  },
  sectionLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: p.outline,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  rowCopy: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  criticalHint: { fontFamily: fonts.semibold, fontSize: 10.5, color: p.primary },
  matrixHeader: { flexDirection: 'row', alignItems: 'center', paddingBottom: 2 },
  matrixCol: {
    width: 62,
    textAlign: 'center',
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: p.outline,
  },
  matrixRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 4 },
  matrixSwitchWrap: { width: 62, alignItems: 'center' },
  timeRow: { flexDirection: 'row', gap: 10 },
  timeCol: { flex: 1, gap: 5 },
  timeInput: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 14,
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: p.onSurface,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  okBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    padding: 10,
  },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#065F46' },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
  },
  errText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  btnSecondary: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: p.secondaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryText: { fontFamily: fonts.bold, fontSize: 14, color: p.onSecondaryContainer },
  cta: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 14, color: p.onPrimary },
  pressed: { opacity: 0.78 },
});
