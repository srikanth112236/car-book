import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCircle2,
  FlaskConical,
  Gift,
  Info,
  Settings,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { showToast, type ToastTone } from '../../components/ui/FloatingToast';
import { NotificationStyleGallery } from '../../components/notifications/NotificationStyleGallery';
import { NotificationCatalogExplorer } from '../../components/notifications/NotificationCatalogExplorer';
import { NotifeeStyleLab } from '../../components/notifications/NotifeeStyleLab';
import { useUiStore, type UiBanner } from '../../store/uiStore';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

type LabTab = 'catalog' | 'gallery' | 'notifee' | 'toast' | 'banner' | 'push';

const TOAST_SAMPLES: {
  label: string;
  sub: string;
  tone: ToastTone;
  message: string;
}[] = [
  {
    label: 'Success Toast',
    sub: 'Mint check · booking/save confirmation',
    tone: 'success',
    message: 'Ride confirmed! Pilot arriving in 3 mins.',
  },
  {
    label: 'Info Toast',
    sub: 'Blue info · neutral sync/status update',
    tone: 'info',
    message: 'Fare locked for the next 5 minutes.',
  },
  {
    label: 'Error Toast',
    sub: 'Red alert · validation/network failure',
    tone: 'error',
    message: 'Payment failed. Please retry or switch to Cash.',
  },
];

const BANNER_SAMPLES: {
  tier: UiBanner['tier'];
  label: string;
  sub: string;
  title: string;
  body: string;
  accent: string;
}[] = [
  {
    tier: 'T1',
    label: 'T1 · Passive Update',
    sub: 'Low priority · promo / tip',
    title: 'Weekend Saver Active',
    body: 'Save 10% on every ride with Kwiqdo Pass.',
    accent: '#64748B',
  },
  {
    tier: 'T2',
    label: 'T2 · Standard Info',
    sub: 'Normal priority · ride/discount update',
    title: 'Discount Applied (−₹24)',
    body: 'Instant discount locked on your current trip.',
    accent: '#2563EB',
  },
  {
    tier: 'T3',
    label: 'T3 · Attention / Delay',
    sub: 'Amber · pickup / ETA warning',
    title: 'Pilot Delayed by 2 min',
    body: 'Traffic near Hitec City junction. ETA updated.',
    accent: '#D97706',
  },
  {
    tier: 'T4',
    label: 'T4 · Critical Arrival',
    sub: 'High priority · pilot arrived / SOS',
    title: 'Your Pilot Has Arrived',
    body: 'Bike TS 09 AB 4421 is waiting at Pickup Gate 2.',
    accent: '#DC2626',
  },
];

const PUSH_SAMPLES: {
  key: string;
  label: string;
  sub: string;
  title: string;
  body: string;
  delaySec: number;
  data: Record<string, string>;
}[] = [
  {
    key: 'arrived',
    label: 'Pilot Arrived (Instant)',
    sub: 'OS tray push · critical ride alert',
    title: 'Pilot arrived at pickup',
    body: 'TS 09 AB 4421 is waiting outside. Share PIN 4829 to start.',
    delaySec: 0,
    data: { event: 'ride.arrived', route: '/(tabs)/home' },
  },
  {
    key: 'savings',
    label: 'Discount Saved (Instant)',
    sub: 'Savings ledger push notification',
    title: 'You saved ₹32 on your ride!',
    body: 'Instant Pass discount applied. Monthly cap remaining: ₹248.',
    delaySec: 0,
    data: { event: 'rewards.discount', route: '/rewards' },
  },
  {
    key: 'promo',
    label: 'Offer / Pass Push (Instant)',
    sub: 'Promotional pass reminder',
    title: '7-day Pass Trial for ₹1',
    body: 'Unlock ₹0 platform fees + 10% off every ride this week.',
    delaySec: 0,
    data: { event: 'offers.pass', route: '/pass' },
  },
  {
    key: 'lockscreen',
    label: 'Lock-Screen Delay (3s)',
    sub: 'Lock phone now to test background push',
    title: 'Scheduled ride reminder',
    body: 'Pickup in 15 mins from Home to Airport Terminal 1.',
    delaySec: 3,
    data: { event: 'ride.scheduled', route: '/ride/scheduled' },
  },
];

export default function NotificationLabScreen() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<LabTab>('catalog');
  const [permStatus, setPermStatus] = useState<string>('checking');
  const enqueueBanner = useUiStore((s) => s.enqueueBanner);

  useEffect(() => {
    if (!__DEV__) return;
    void Notifications.getPermissionsAsync().then((res) => setPermStatus(res.status));
  }, []);

  if (!__DEV__) return null;

  const ensurePermission = async () => {
    let status = (await Notifications.getPermissionsAsync()).status;
    if (status !== 'granted') {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    setPermStatus(status);
    return status === 'granted';
  };

  const firePush = async (sample: (typeof PUSH_SAMPLES)[number]) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const ok = await ensurePermission();
    if (!ok) {
      showToast('Allow notification permission in Settings', 'error');
      return;
    }
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: sample.title,
          body: sample.body,
          sound: true,
          data: sample.data,
        },
        trigger:
          sample.delaySec > 0
            ? { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: sample.delaySec }
            : null,
      });
      showToast(
        sample.delaySec > 0
          ? `Push scheduled in ${sample.delaySec}s — lock phone to test`
          : `Sent OS push: ${sample.label}`,
        'success',
      );
    } catch (err: any) {
      showToast(err?.message || 'Push failed on this device', 'error');
    }
  };

  const fireBannerSequence = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    enqueueBanner({
      id: `lab_t2_${Date.now()}`,
      tier: 'T2',
      title: 'Step 1 · Ride Booked',
      body: 'Searching nearby pilots in your zone…',
    });
    setTimeout(() => {
      enqueueBanner({
        id: `lab_t3_${Date.now()}`,
        tier: 'T3',
        title: 'Step 2 · Pilot On The Way',
        body: 'ETA 3 mins · TS 09 AB 4421',
      });
    }, 900);
    setTimeout(() => {
      enqueueBanner({
        id: `lab_t4_${Date.now()}`,
        tier: 'T4',
        title: 'Step 3 · Pilot Arrived',
        body: 'Share ride PIN 4829 to start trip.',
      });
    }, 1800);
  };

  const granted = permStatus === 'granted';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('notificationTestLab')}
        subtitle="Preview toasts, alert banners & OS push"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Notification Health"
            onPress={() => router.push('/settings/notifications')}
            style={({ pressed }) => [styles.iconHeaderBtn, pressed && styles.pressed]}
          >
            <Settings color={p.primary} size={17} strokeWidth={2.3} />
          </Pressable>
        }
      />

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroRow}>
            <View style={styles.heroIconWrap}>
              <FlaskConical color="#9FFDD3" size={18} strokeWidth={2.3} />
            </View>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>Test All Alert Styles</Text>
              <Text style={styles.heroSub}>Tap any card below to trigger live</Text>
            </View>
            <View style={[styles.permPill, granted ? styles.permOk : styles.permWarn]}>
              <Text style={styles.permText}>{granted ? 'PUSH ON' : permStatus.toUpperCase()}</Text>
            </View>
          </View>

          <View style={styles.tabRail} accessibilityRole="tablist">
            {(
              [
                { key: 'catalog', label: '84 Lab' },
                { key: 'gallery', label: 'Styles' },
                { key: 'notifee', label: 'Notifee' },
                { key: 'toast', label: 'Toasts' },
                { key: 'push', label: 'Push' },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setActiveTab(tab.key);
                  }}
                  style={[styles.tabBtn, selected && styles.tabBtnActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.tabText, selected && styles.tabTextActive]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {activeTab === 'catalog' ? (
        <View style={styles.catalogWrap}>
          <NotificationCatalogExplorer />
        </View>
      ) : (
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {activeTab === 'gallery' ? <NotificationStyleGallery /> : null}
        {activeTab === 'notifee' ? <NotifeeStyleLab /> : null}
        {activeTab === 'toast' ? (
          <View style={styles.stack}>
            {TOAST_SAMPLES.map((sample) => {
              const Icon =
                sample.tone === 'error'
                  ? AlertTriangle
                  : sample.tone === 'info'
                    ? Info
                    : CheckCircle2;
              const tint =
                sample.tone === 'error'
                  ? '#DC2626'
                  : sample.tone === 'info'
                    ? '#2563EB'
                    : '#059669';
              return (
                <Pressable
                  key={sample.tone}
                  accessibilityRole="button"
                  onPress={() => showToast(sample.message, sample.tone)}
                  style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                >
                  <View style={[styles.iconBox, { backgroundColor: `${tint}18` }]}>
                    <Icon color={tint} size={18} strokeWidth={2.3} />
                  </View>
                  <View style={styles.cardCopy}>
                    <Text style={styles.cardTitle}>{sample.label}</Text>
                    <Text style={styles.cardSub}>{sample.sub}</Text>
                  </View>
                  <View style={styles.firePill}>
                    <Text style={styles.fireText}>Test</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {activeTab === 'banner' ? (
          <View style={styles.stack}>
            {BANNER_SAMPLES.map((sample) => {
              const Icon =
                sample.tier === 'T4'
                  ? ShieldAlert
                  : sample.tier === 'T3'
                    ? AlertTriangle
                    : sample.tier === 'T2'
                      ? Sparkles
                      : Bell;
              return (
                <Pressable
                  key={sample.tier}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    enqueueBanner({
                      id: `lab_${sample.tier}_${Date.now()}`,
                      tier: sample.tier,
                      title: sample.title,
                      body: sample.body,
                    });
                  }}
                  style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                >
                  <View style={[styles.iconBox, { backgroundColor: `${sample.accent}18` }]}>
                    <Icon color={sample.accent} size={18} strokeWidth={2.3} />
                  </View>
                  <View style={styles.cardCopy}>
                    <Text style={styles.cardTitle}>{sample.label}</Text>
                    <Text style={styles.cardSub}>{sample.sub}</Text>
                  </View>
                  <View style={styles.firePill}>
                    <Text style={styles.fireText}>Fire</Text>
                  </View>
                </Pressable>
              );
            })}

            <Pressable
              accessibilityRole="button"
              onPress={fireBannerSequence}
              style={({ pressed }) => [styles.sequenceBtn, pressed && styles.pressed]}
            >
              <Zap color="#051610" size={16} strokeWidth={2.5} />
              <Text style={styles.sequenceText}>Run 3-Step Ride Alert Sequence</Text>
            </Pressable>
          </View>
        ) : null}

        {activeTab === 'push' ? (
          <View style={styles.stack}>
            {PUSH_SAMPLES.map((sample) => {
              const Icon = sample.key === 'savings' ? Gift : BellRing;
              return (
                <Pressable
                  key={sample.key}
                  accessibilityRole="button"
                  onPress={() => void firePush(sample)}
                  style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                >
                  <View style={styles.iconBox}>
                    <Icon color={p.primary} size={18} strokeWidth={2.3} />
                  </View>
                  <View style={styles.cardCopy}>
                    <Text style={styles.cardTitle}>{sample.label}</Text>
                    <Text style={styles.cardSub}>{sample.sub}</Text>
                  </View>
                  <View style={styles.firePill}>
                    <Text style={styles.fireText}>Send</Text>
                  </View>
                </Pressable>
              );
            })}
            <Text style={styles.hint}>
              OS tray pushes use your real Expo Notifications channel. For the 3s delayed test,
              press Send and immediately lock or minimize the app.
            </Text>
          </View>
        ) : null}
      </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  iconHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 12,
    ...elevation.floating,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1, gap: 1 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  permPill: {
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  permOk: { backgroundColor: 'rgba(16,185,129,0.2)', borderColor: 'rgba(159,253,211,0.4)' },
  permWarn: { backgroundColor: 'rgba(245,158,11,0.2)', borderColor: 'rgba(252,211,77,0.4)' },
  permText: { fontFamily: fonts.extrabold, fontSize: 9.5, letterSpacing: 0.6, color: '#FFFFFF' },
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
    paddingHorizontal: 4,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#D1FAE5',
    fontVariant: ['tabular-nums'],
  },
  tabTextActive: { color: '#051610' },
  catalogWrap: { flex: 1, minHeight: 0, paddingHorizontal: spacing.pageMargin },
  scroll: { paddingHorizontal: spacing.pageMargin, paddingBottom: 40 },
  stack: { gap: 9 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 13,
  },
  cardPressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCopy: { flex: 1, gap: 2 },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: p.onSurface },
  cardSub: { fontFamily: fonts.regular, fontSize: 11.5, color: p.onSurfaceVariant },
  firePill: {
    backgroundColor: '#051610',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  fireText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#9FFDD3' },
  sequenceBtn: {
    marginTop: 4,
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: '#9FFDD3',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  sequenceText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#051610' },
  hint: {
    fontFamily: fonts.regular,
    fontSize: 11.5,
    lineHeight: 16,
    color: p.onSurfaceVariant,
    paddingHorizontal: 4,
    marginTop: 2,
  },
  pressed: { opacity: 0.78 },
});
