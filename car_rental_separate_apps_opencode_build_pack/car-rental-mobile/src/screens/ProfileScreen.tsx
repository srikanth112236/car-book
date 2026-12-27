import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  Bell,
  Bookmark,
  CalendarClock,
  ChevronRight,
  Clock,
  CreditCard,
  FileText,
  FlaskConical,
  Gift,
  Globe,
  HelpCircle,
  Inbox as InboxIcon,
  Info,
  LifeBuoy,
  LogOut,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Ticket,
  UserCog,
} from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { useSession } from '../auth/SessionContext';
import { ActionRow, AppCard, SectionLabel } from '../components/ui/Primitives';
import { ASSETS_3D } from '../constants/assets3d';
import { useRewardsSnapshotQuery } from '../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../hooks/useRewardsSync';
import { useI18n } from '../lib/i18n';
import {
  discountProgress,
  formatSavingsAmount,
  monthlyProgress,
  monthlySavedTotalPaise,
  type CustomerRewardsView,
} from '../lib/savings-view';
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

function initialsOf(name?: string): string {
  const parts = String(name || 'Kwiqdo').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'WH';
  return parts.length === 1
    ? parts[0].slice(0, 2).toUpperCase()
    : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function ProfileScreen() {
  const { user, signOut } = useSession();
  const { t } = useI18n();
  useRewardsSync('customer');

  const { data: rides = [] } = useQuery({
    queryKey: ['customer-profile-rides'],
    staleTime: 15_000,
    queryFn: async () => {
      const raw = await api<any>('/portal/rides?limit=20');
      return Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.rows)
          ? raw.rows
          : Array.isArray(raw?.items)
            ? raw.items
            : [];
    },
  });

  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );
  const rewards = rewardsQuery.data;
  const discount = rewards?.discount;
  const discountView = discountProgress(discount);
  const savedThisMonth = discount
    ? discountView.appliedThisMonthPaise
    : monthlySavedTotalPaise(rewards);
  const savingsProgress = discount ? discountView : monthlyProgress(rewards);

  const rideCount = rides.length;
  const displayName = user?.name || 'Kwiqdo Rider';

  const tripsMenu = [
    {
      label: t('savingsAndDiscounts'),
      sub: rewards
        ? `${formatSavingsAmount(savedThisMonth)} · ${savingsProgress.headline}`
        : t('savingsMenuSub'),
      Icon: Gift,
      onPress: () => router.push('/rewards'),
    },
    {
      label: t('myRides'),
      sub:
        rideCount > 0
          ? `${rideCount} · ${t('myRidesMenuSub')}`
          : t('myRidesMenuSub'),
      Icon: Clock,
      onPress: () => router.push('/(tabs)/bookings'),
    },
    {
      label: t('rebookARide'),
      sub: t('rebookARideSub'),
      Icon: RotateCcw,
      onPress: () => router.push('/book'),
    },
    {
      label: t('kwiqdoPass'),
      sub: t('kwiqdoPassSub'),
      Icon: Ticket,
      onPress: () => router.push('/pass'),
    },
    {
      label: t('multiStopSchedule'),
      sub: t('scheduledMultiStopSub'),
      Icon: CalendarClock,
      onPress: () => router.push('/ride/scheduled'),
    },
  ];

  const accountMenu = [
    {
      label: t('accountPrivacy'),
      sub: t('accountPrivacySub'),
      Icon: UserCog,
      onPress: () => router.push('/settings/account' as never),
    },
    {
      label: t('paymentsRefunds'),
      sub: t('paymentsRefundsSub'),
      Icon: CreditCard,
      onPress: () => router.push('/settings/payments' as never),
    },
    {
      label: t('languageRegion'),
      sub: t('languageRegionSub'),
      Icon: Globe,
      onPress: () => router.push('/settings/language' as never),
    },
    {
      label: t('inboxMenu'),
      sub: t('inboxMenuSub'),
      Icon: InboxIcon,
      onPress: () => router.push('/inbox'),
    },
    {
      label: t('savedPlaces'),
      sub: t('savedPlacesSub'),
      Icon: Bookmark,
      onPress: () => router.push('/places/saved'),
    },
    {
      label: 'Home screen layout',
      sub: 'Preview, toggle & reorder dashboard sections',
      Icon: Bookmark,
      onPress: () => router.push('/settings/home-layout' as never),
    },
    {
      label: t('notificationsAlerts'),
      sub: t('notificationsAlertsSub'),
      Icon: Bell,
      onPress: () => router.push('/settings/notifications'),
    },
    {
      label: t('notificationTestLab'),
      sub: t('notificationTestLabSub'),
      Icon: FlaskConical,
      onPress: () => router.push('/settings/notification-lab' as never),
    },
    {
      label: t('helpAndSupport'),
      sub: t('helpSupportSub'),
      Icon: LifeBuoy,
      onPress: () => router.push('/support'),
    },
    {
      label: t('safetySupport'),
      sub: t('safetySupportSub'),
      Icon: ShieldCheck,
      onPress: () => router.push('/settings/safety'),
    },
  ];

  const legalMenu = [
    {
      label: t('faqQuickAnswers'),
      sub: t('faqQuickAnswersSub'),
      Icon: HelpCircle,
      onPress: () => router.push('/info?tab=faq' as never),
    },
    {
      label: t('termsConditions'),
      sub: t('termsConditionsSub'),
      Icon: FileText,
      onPress: () => router.push('/info?tab=terms' as never),
    },
    {
      label: t('privacyPolicy'),
      sub: t('privacyPolicySub'),
      Icon: Shield,
      onPress: () => router.push('/info?tab=privacy' as never),
    },
    {
      label: t('aboutKwiqdo'),
      sub: t('aboutKwiqdoSub'),
      Icon: Info,
      onPress: () => router.push('/info?tab=about' as never),
    },
  ];

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.heading}>{t('profile')}</Text>

        {/* Emerald Identity Hero + Clean Stats Strip */}
        <Animated.View entering={FadeInDown.duration(320)} style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initialsOf(displayName)}</Text>
            </View>
            <View style={styles.userBody}>
              <Text style={styles.name} numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={styles.sub} numberOfLines={1}>
                {user?.email || 'Verified Kwiqdo account'}
              </Text>
            </View>
            <View style={styles.verifiedBadge}>
              <Sparkles color="#A7F3D0" size={12} strokeWidth={2.4} />
              <Text style={styles.verifiedText}>{t('member')}</Text>
            </View>
          </View>

          <View style={styles.statsStrip}>
            <Pressable onPress={() => router.push('/(tabs)/bookings')} style={styles.statTile}>
              <Text style={styles.statValue}>{rideCount}</Text>
              <Text style={styles.statLabel}>{t('ridesLabel')}</Text>
            </Pressable>
            <View style={styles.statSep} />
            <Pressable onPress={() => router.push('/rewards')} style={styles.statTile}>
              <Text style={styles.statValue}>{formatSavingsAmount(savedThisMonth)}</Text>
              <Text style={styles.statLabel}>{t('savedLabel')}</Text>
            </Pressable>
            <View style={styles.statSep} />
            <View style={styles.statTile}>
              <Text style={styles.statValue}>★ 5.0</Text>
              <Text style={styles.statLabel}>{t('ratingLabel')}</Text>
            </View>
          </View>
        </Animated.View>

        <Animated.View entering={FadeInUp.delay(60).duration(300)} style={styles.sectionWrap}>
          <SectionLabel title={t('tripsAndSavings')} />
          <AppCard padded={false}>
            {tripsMenu.map((item, idx) => (
              <ActionRow
                key={item.label}
                title={item.label}
                subtitle={item.sub}
                Icon={item.Icon}
                showDivider={idx < tripsMenu.length - 1}
                onPress={item.onPress}
              />
            ))}
          </AppCard>
        </Animated.View>

        <Animated.View entering={FadeInUp.delay(90).duration(300)} style={styles.sectionWrap}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/pass')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              backgroundColor: p.surfaceContainerLowest,
              borderRadius: radii.lg,
              padding: spacing.md,
              borderWidth: 1,
              borderColor: p.outlineVariant,
            }}
          >
            <Image
              source={ASSETS_3D.mascot.referral}
              style={{ width: 54, height: 54, borderRadius: 14 }}
              contentFit="contain"
            />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Image
                  source={ASSETS_3D.utility.gift}
                  style={{ width: 18, height: 18, borderRadius: 5 }}
                  contentFit="contain"
                />
                <Text style={{ fontSize: 14, fontWeight: '800', color: p.onSurface }}>
                  {t('referBannerTitle')}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: p.onSurfaceVariant }}>
                {t('referBannerSub')}
              </Text>
            </View>
            <ChevronRight color={p.outline} size={18} />
          </Pressable>
        </Animated.View>

        <Animated.View entering={FadeInUp.delay(110).duration(300)} style={styles.sectionWrap}>
          <SectionLabel title={t('preferencesAndSafety')} />
          <AppCard padded={false}>
            {accountMenu.map((item, idx) => (
              <ActionRow
                key={item.label}
                title={item.label}
                subtitle={item.sub}
                Icon={item.Icon}
                showDivider={idx < accountMenu.length - 1}
                onPress={item.onPress}
              />
            ))}
          </AppCard>
        </Animated.View>

        <Animated.View entering={FadeInUp.delay(130).duration(300)} style={styles.sectionWrap}>
          <SectionLabel title={t('legalAndAbout')} />
          <AppCard padded={false}>
            {legalMenu.map((item, idx) => (
              <ActionRow
                key={item.label}
                title={item.label}
                subtitle={item.sub}
                Icon={item.Icon}
                showDivider={idx < legalMenu.length - 1}
                onPress={item.onPress}
              />
            ))}
          </AppCard>
        </Animated.View>

        <Pressable
          accessibilityRole="button"
          onPress={async () => {
            await signOut();
            router.replace('/login');
          }}
          style={({ pressed }) => [styles.signOutBtn, pressed && { opacity: 0.78 }]}
        >
          <LogOut color="#B91C1C" size={18} strokeWidth={2.3} />
          <Text style={styles.signOutText}>{t('signOut')}</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { padding: spacing.pageMargin, gap: 12, paddingBottom: 100 },
  heading: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: p.onBackground,
    letterSpacing: -0.5,
  },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.22)',
    padding: 15,
    gap: 13,
    ...elevation.floating,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#9FFDD3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.extrabold, color: '#051610', fontSize: 18 },
  userBody: { flex: 1, gap: 2 },
  name: { fontFamily: fonts.extrabold, fontSize: 17, color: '#FFFFFF' },
  sub: { fontFamily: fonts.medium, fontSize: 12, color: '#A7F3D0' },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(159,253,211,0.14)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  verifiedText: {
    fontFamily: fonts.extrabold,
    color: '#9FFDD3',
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.lg,
    paddingVertical: 9,
  },
  statTile: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: {
    fontFamily: fonts.extrabold,
    color: '#FFFFFF',
    fontSize: 15.5,
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    fontFamily: fonts.bold,
    color: '#A7F3D0',
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  statSep: { width: 1, height: 22, backgroundColor: 'rgba(159,253,211,0.2)' },
  sectionWrap: { gap: 7 },
  captainBanner: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  captainText: { flex: 1, gap: 2 },
  captainTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 15 },
  captainSub: { fontFamily: fonts.medium, color: '#A7F3D0', fontSize: 12 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    gap: 8,
  },
  signOutText: { fontFamily: fonts.extrabold, fontSize: 14, color: '#B91C1C' },
});
