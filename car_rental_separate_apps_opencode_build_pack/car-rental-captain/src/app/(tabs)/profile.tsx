import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image, type ImageProps } from 'expo-image';
import { router } from 'expo-router';
import { ChevronRight, LogOut } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { SectionLabel, StatusPill } from '../../components/ui/Primitives';
import { ASSETS_3D } from '../../constants/assets3d';
import { useCaptainKycStatus } from '../../hooks/useCaptainKycStatus';
import { bankBadge, identityBadge } from '../../lib/kyc-view';
import {
  CAPTAIN_LANGUAGES,
  isCaptainLanguage,
  loadCaptainLanguage,
  saveCaptainLanguage,
  useCaptainI18n,
  type CaptainI18nKey,
  type CaptainLanguage,
} from '../../lib/language';
import type { CaptainFinanceSummary } from '../../lib/rider-payment-view';
import { formatCommissionRate } from '../../lib/rewards-view';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type AssetSource = NonNullable<ImageProps['source']>;

type ProfileItem = {
  titleKey: CaptainI18nKey;
  subKey: CaptainI18nKey;
  asset: AssetSource;
  darkBg?: boolean;
  route:
    | '/kyc'
    | '/documents'
    | '/vehicles'
    | '/health'
    | '/settings/privacy'
    | '/advances'
    | '/rewards'
    | '/rewards/free-day'
    | '/plan'
    | '/inbox'
    | '/settings/notifications'
    | '/support'
    | '/scheduled'
    | '/heatmap'
    | '/training';
};

const ACCOUNT_ITEMS: ProfileItem[] = [
  { titleKey: 'menuKyc', subKey: 'menuKycSub', asset: ASSETS_3D.mascot.kycCheck, route: '/kyc' },
  { titleKey: 'menuDocs', subKey: 'menuDocsSub', asset: ASSETS_3D.mascot.shieldOk, route: '/documents' },
  { titleKey: 'menuVehicles', subKey: 'menuVehiclesSub', asset: ASSETS_3D.vehicles.CAB_PRIME, route: '/vehicles' },
  { titleKey: 'menuHealth', subKey: 'menuHealthSub', asset: ASSETS_3D.utility.garageWrench, route: '/health' },
  { titleKey: 'menuPrivacy', subKey: 'menuPrivacySub', asset: ASSETS_3D.utility.support, route: '/settings/privacy' },
];

const OPS_ITEMS: ProfileItem[] = [
  { titleKey: 'menuAdvances', subKey: 'menuAdvancesSub', asset: ASSETS_3D.utility.wallet, darkBg: true, route: '/advances' },
  { titleKey: 'menuRewards', subKey: 'menuRewardsSub', asset: ASSETS_3D.mascot.trophy, route: '/rewards' },
  { titleKey: 'menuFreeDay', subKey: 'menuFreeDaySub', asset: ASSETS_3D.bonus.paymentSuccess, route: '/rewards/free-day' },
  { titleKey: 'menuPlan', subKey: 'menuPlanSub', asset: ASSETS_3D.utility.payoutVault, darkBg: true, route: '/plan' },
  { titleKey: 'menuInbox', subKey: 'menuInboxSub', asset: ASSETS_3D.utility.inboxBell, route: '/inbox' },
  { titleKey: 'menuNotifs', subKey: 'menuNotifsSub', asset: ASSETS_3D.utility.streakFlame, darkBg: true, route: '/settings/notifications' },
  { titleKey: 'menuSupport', subKey: 'menuSupportSub', asset: ASSETS_3D.utility.sos, darkBg: true, route: '/support' },
  { titleKey: 'menuScheduled', subKey: 'menuScheduledSub', asset: ASSETS_3D.utility.calendar, route: '/scheduled' },
  { titleKey: 'menuHeatmap', subKey: 'menuHeatmapSub', asset: ASSETS_3D.utility.heatmapFire, darkBg: true, route: '/heatmap' },
  { titleKey: 'menuTraining', subKey: 'menuTrainingSub', asset: ASSETS_3D.utility.trainingCap, route: '/training' },
];

function initialsOf(name?: string): string {
  const parts = String(name || 'Captain').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'WH';
  return parts.length === 1
    ? parts[0].slice(0, 2).toUpperCase()
    : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function CaptainProfileScreen() {
  const insets = useSafeAreaInsets();
  const { rider, signOut, updateProfile } = useSession();
  const { t } = useCaptainI18n();

  const { data: finance } = useQuery({
    queryKey: ['captain-finance-summary'],
    queryFn: () => api<CaptainFinanceSummary>('/rider/rides/finance/summary').catch(() => null),
    staleTime: 15_000,
  });

  const { data: kycStatus } = useCaptainKycStatus();
  const identity = identityBadge(kycStatus);
  const bank = bankBadge(kycStatus);
  const displayName = rider?.fullName || rider?.name || 'Kwiqdo Pilot';
  const todayEarn = formatInrPaise(finance?.todayEarningsPaise ?? 0);
  const todayTrips = finance?.todayRideCount ?? 0;
  const slabPct =
    finance?.rateBps !== undefined && finance?.rateBps !== null
      ? formatCommissionRate(finance.rateBps)
      : '—';

  const [deviceLanguage, setDeviceLanguage] = useState<CaptainLanguage>('en');
  const [selectedLanguage, setSelectedLanguage] = useState<CaptainLanguage | null>(null);
  const backendLanguage = isCaptainLanguage(rider?.preferredLanguage)
    ? rider.preferredLanguage
    : null;
  const language = selectedLanguage ?? backendLanguage ?? deviceLanguage;
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState<string | null>(null);

  useEffect(() => {
    const pref = rider?.preferredLanguage;
    if (isCaptainLanguage(pref)) {
      void saveCaptainLanguage(pref);
      return;
    }
    void loadCaptainLanguage().then(setDeviceLanguage);
  }, [rider?.preferredLanguage]);

  const chooseLanguage = useCallback(
    async (next: CaptainLanguage) => {
      if (next === language || savingLanguage) return;
      void Haptics.selectionAsync().catch(() => {});
      setSelectedLanguage(next);
      setLanguageError(null);
      void saveCaptainLanguage(next);
      setSavingLanguage(true);
      try {
        await updateProfile({ preferredLanguage: next });
      } catch (err) {
        setSelectedLanguage(null);
        void saveCaptainLanguage(backendLanguage ?? deviceLanguage);
        setLanguageError(err instanceof Error ? err.message : 'Could not save language');
      } finally {
        setSavingLanguage(false);
      }
    },
    [backendLanguage, deviceLanguage, language, savingLanguage, updateProfile],
  );

  const openRoute = useCallback((route: ProfileItem['route']) => {
    void Haptics.selectionAsync().catch(() => {});
    router.push(route);
  }, []);

  const handleSignOut = useCallback(async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    await signOut();
    router.replace('/(auth)/login');
  }, [signOut]);

  const bottomPad = Math.max(insets.bottom, 12) + 88;

  const renderGroup = (items: ProfileItem[]) => (
    <View style={styles.groupCard}>
      {items.map((item, idx) => (
        <Pressable
          key={item.route}
          accessibilityRole="button"
          accessibilityLabel={`${t(item.titleKey)}, ${t(item.subKey)}`}
          onPress={() => openRoute(item.route)}
          style={({ pressed }) => [
            styles.row,
            idx < items.length - 1 && styles.rowDivider,
            pressed && styles.rowPressed,
          ]}
        >
          <View style={[styles.artWrap, item.darkBg && styles.darkArtBg]}>
            <Image
              source={item.asset}
              style={styles.artImg}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
            <View
              pointerEvents="none"
              style={[styles.artVignette, item.darkBg && styles.darkArtVignette]}
            />
          </View>
          <View style={styles.rowBody}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {t(item.titleKey)}
            </Text>
            <Text style={styles.rowSub} numberOfLines={1}>
              {t(item.subKey)}
            </Text>
          </View>
          <ChevronRight color={p.outline} size={18} />
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: Math.max(insets.top, 8) + 4, paddingBottom: bottomPad },
        ]}
      >
        <Text style={styles.heading}>{t('tabProfile')}</Text>

        {/* Signature Obsidian-Emerald Identity Hero */}
        <Animated.View entering={FadeInDown.duration(260)} style={styles.heroCard}>
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="profileGlow" cx="15%" cy="15%" rx="70%" ry="75%">
                  <Stop offset="0" stopColor="#10B981" stopOpacity="0.28" />
                  <Stop offset="1" stopColor="#071A14" stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="profileSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.09" />
                  <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.18" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#profileGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#profileSheen)" />
            </Svg>
          </View>

          <View style={styles.heroTopRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initialsOf(displayName)}</Text>
            </View>
            <View style={styles.heroBody}>
              <Text style={styles.name} numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={styles.meta} numberOfLines={1}>
                {rider?.phone ? `+91 ${rider.phone}` : 'Verified Kwiqdo Partner'}
                {rider?.city ? ` · ${rider.city}` : ''}
              </Text>
              <View style={styles.badgeRow}>
                <StatusPill label={identity.label} tone={identity.tone} />
                <StatusPill label={bank.label} tone={bank.tone} />
                <StatusPill label="★ 5.0" tone="amber" />
              </View>
            </View>
          </View>

          <View style={styles.statsStrip}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/earnings')}
              style={({ pressed }) => [styles.statTile, pressed && styles.pressed]}
            >
              <Text style={styles.statVal}>{todayEarn}</Text>
              <Text style={styles.statLbl} maxFontSizeMultiplier={1.15}>
                {t('todayLabel')}
              </Text>
            </Pressable>
            <View style={styles.statSep} />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/job-history')}
              style={({ pressed }) => [styles.statTile, pressed && styles.pressed]}
            >
              <Text style={styles.statVal}>{todayTrips}</Text>
              <Text style={styles.statLbl} maxFontSizeMultiplier={1.15}>
                {t('tripsLabel')}
              </Text>
            </Pressable>
            <View style={styles.statSep} />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/earnings')}
              style={({ pressed }) => [styles.statTile, pressed && styles.pressed]}
            >
              <Text style={styles.statVal}>{slabPct}</Text>
              <Text style={styles.statLbl} maxFontSizeMultiplier={1.15}>
                {t('feeSlab')}
              </Text>
            </Pressable>
          </View>
        </Animated.View>

        <SectionLabel title={t('appLanguage')} />
        <View style={styles.flatCard}>
          <Text style={styles.languageHint}>
            {t('languageHint')}
          </Text>
          <View style={styles.languageRow}>
            {CAPTAIN_LANGUAGES.map((item) => {
              const active = language === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.label} (${item.native})`}
                  accessibilityState={{ selected: active, disabled: savingLanguage }}
                  testID={`profile-language-${item.id}`}
                  onPress={() => void chooseLanguage(item.id)}
                  style={({ pressed }) => [
                    styles.languageChip,
                    active && styles.languageChipActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[styles.languageText, active && styles.languageTextActive]}
                    maxFontSizeMultiplier={1.2}
                  >
                    {item.native}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {languageError ? <Text style={styles.languageError}>{languageError}</Text> : null}
        </View>

        <SectionLabel title={t('accountCompliance')} />
        {renderGroup(ACCOUNT_ITEMS)}

        <SectionLabel title={t('operationsGrowth')} />
        {renderGroup(OPS_ITEMS)}

        <View style={styles.legalLinksRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/training', params: { tab: 'faq' } })}
            style={({ pressed }) => [styles.legalLinkBtn, pressed && styles.pressed]}
          >
            <Text style={styles.legalLinkText}>{t('faq')}</Text>
          </Pressable>
          <Text style={styles.legalDot}>·</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/training', params: { tab: 'terms' } })}
            style={({ pressed }) => [styles.legalLinkBtn, pressed && styles.pressed]}
          >
            <Text style={styles.legalLinkText}>{t('terms')}</Text>
          </Pressable>
          <Text style={styles.legalDot}>·</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/training', params: { tab: 'privacy' } })}
            style={({ pressed }) => [styles.legalLinkBtn, pressed && styles.pressed]}
          >
            <Text style={styles.legalLinkText}>{t('privacyPolicy')}</Text>
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign out of Pilot account"
          onPress={() => void handleSignOut()}
          style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
        >
          <LogOut color="#B91C1C" size={18} strokeWidth={2.3} />
          <Text style={styles.signOutText}>{t('signOut')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    gap: 13,
  },
  heading: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: p.onBackground,
    letterSpacing: -0.4,
  },
  heroCard: {
    backgroundColor: '#071A14',
    borderRadius: radii.xl,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.16)',
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#F59E0B',
    borderWidth: 2,
    borderColor: 'rgba(252, 211, 77, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#071A14', fontFamily: fonts.extrabold, fontSize: 20 },
  heroBody: { flex: 1, gap: 3 },
  name: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 18.5 },
  meta: { color: '#A7F3D0', fontFamily: fonts.medium, fontSize: 12.5 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 3 },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radii.lg,
    paddingVertical: 11,
  },
  statTile: { flex: 1, alignItems: 'center', gap: 2 },
  statVal: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  statLbl: {
    color: '#A7F3D0',
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  statSep: { width: 1, height: 26, backgroundColor: 'rgba(255, 255, 255, 0.14)' },
  flatCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 15,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 10,
  },
  languageHint: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    lineHeight: 18,
  },
  languageRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  languageChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#DCE5DE',
    backgroundColor: '#F5F9F6',
    minHeight: 42,
    justifyContent: 'center',
  },
  languageChipActive: { backgroundColor: '#071A14', borderColor: '#071A14' },
  languageText: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 12.5 },
  languageTextActive: { color: '#FCD34D' },
  languageError: { color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 12 },
  groupCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 12,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: '#EEF2EF' },
  rowPressed: { backgroundColor: '#F4F8F5' },
  artWrap: {
    width: 44,
    height: 44,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  darkArtBg: { backgroundColor: '#071A14' },
  artImg: { width: '100%', height: '100%' },
  artVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
  },
  darkArtVignette: { borderColor: 'rgba(167, 243, 208, 0.16)' },
  rowBody: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onBackground },
  rowSub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant },
  legalLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 2,
  },
  legalLinkBtn: { paddingVertical: 4, paddingHorizontal: 4 },
  legalLinkText: {
    color: p.primary,
    fontFamily: fonts.bold,
    fontSize: 12.5,
  },
  legalDot: { color: p.outline, fontFamily: fonts.bold, fontSize: 12 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    gap: 8,
    marginTop: 4,
  },
  signOutText: { fontFamily: fonts.extrabold, fontSize: 14.5, color: '#B91C1C' },
  pressed: { opacity: 0.8 },
});
