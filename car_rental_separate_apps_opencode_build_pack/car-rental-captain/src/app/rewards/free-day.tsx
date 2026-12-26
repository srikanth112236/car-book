import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  Gift,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api } from '../../api/client';
import { PayoutVerificationBadge } from '../../components/KycStatusBadges';
import { FreeDayActivateSheet } from '../../components/ui/FreeDayActivateSheet';
import { PrimaryButton, StatusPill } from '../../components/ui/Primitives';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { ASSETS_3D } from '../../constants/assets3d';
import { useRewardsSnapshotQuery } from '../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../hooks/useRewardsSync';
import {
  FREE_DAY_EXPIRING_SOON_DAYS,
  freeDayExpiryLabel,
  summarizeFreeDayWallet,
  type FreeDayWalletView,
} from '../../lib/rewards-view';
import { formatRewardsAsOf } from '../../lib/rewardsSync';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useCaptainI18n } from '../../lib/language';

const p = colors.light;

type FreeDayWalletResponse = FreeDayWalletView & {
  asOf?: string;
  companyId?: string;
  riderId?: string;
};

type WalletTab = 'credits' | 'history' | 'rules';

const WALLET_TABS: { id: WalletTab; label: string }[] = [
  { id: 'credits', label: 'Credits' },
  { id: 'history', label: 'History' },
  { id: 'rules', label: 'Rules' },
];

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDay(istDate?: string): string {
  const raw = String(istDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || 'Free day';
  const [year, month, day] = raw.split('-').map((part) => Number(part));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) return raw;
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const RULES = [
  {
    Icon: Gift,
    title: 'One credit = one 0% fee day',
    body: 'Every trip completed on the activated IST day is charged 0% commission instead of your slab rate.',
  },
  {
    Icon: CalendarClock,
    title: 'Earlier trips today are refunded',
    body: 'Commission already charged on today’s trips is refunded automatically to your ledger.',
  },
  {
    Icon: ShieldCheck,
    title: 'Valid for 90 days from grant',
    body: 'Unused credits expire after 90 days (unless overridden). One credit can be activated per IST day.',
  },
  {
    Icon: Sparkles,
    title: 'Earn credits from milestones',
    body: 'Earn credits from reachable weekly and monthly milestones (volume, consistency & quality).',
  },
];

export default function CaptainFreeDayWalletScreen() {
  const { t } = useCaptainI18n();
  const reduceMotion = useReducedMotion();
  const { status: rewardsSyncStatus } = useRewardsSync('captain');
  const [sheetVisible, setSheetVisible] = useState(false);
  const [tab, setTab] = useState<WalletTab>('credits');

  const walletQuery = useRewardsSnapshotQuery<FreeDayWalletResponse>(
    ['captain-rewards', 'free-days'],
    async () => {
      const wallet = await api<FreeDayWalletResponse>('/rider/rewards/free-days');
      return { ...wallet, asOf: wallet.asOf ?? wallet.generatedAt };
    },
  );
  const wallet = walletQuery.data;
  const summary = useMemo(() => summarizeFreeDayWallet(wallet), [wallet]);
  const activeToday = summary.activeToday;
  const credits = wallet?.availableCredits ?? [];

  const refresh = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    void walletQuery.refetch();
  };

  const syncLabel =
    rewardsSyncStatus === 'live'
      ? 'Live'
      : rewardsSyncStatus === 'reconnecting'
        ? 'Reconnecting…'
        : 'Offline';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/milestones'))}
          style={({ pressed }) => [styles.iconCircle, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('menuFreeDay')}</Text>
          <View style={styles.syncRow}>
            <View
              style={[
                styles.syncDot,
                rewardsSyncStatus === 'live'
                  ? styles.syncDotLive
                  : rewardsSyncStatus === 'reconnecting'
                    ? styles.syncDotWarn
                    : styles.syncDotOff,
              ]}
            />
            <Text style={styles.topSub} numberOfLines={1}>
              {syncLabel}
              {wallet ? ` · ${formatRewardsAsOf(wallet.asOf)}` : ''}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh free-day wallet"
          onPress={refresh}
          style={({ pressed }) => [styles.refreshCircle, pressed && styles.pressed]}
        >
          <RefreshCw
            color={p.primary}
            size={17}
            strokeWidth={2.3}
            opacity={walletQuery.isRefetching ? 0.5 : 1}
          />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={walletQuery.isRefetching && !walletQuery.isLoading}
            onRefresh={refresh}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.kycWrap}>
          <PayoutVerificationBadge showIdentity onPress={() => router.push('/kyc')} />
        </View>

        {walletQuery.error && !wallet ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Could not load your free-day wallet</Text>
            <Text style={styles.errorText}>{(walletQuery.error as Error).message}</Text>
            <PrimaryButton label="Retry" onPress={refresh} />
          </View>
        ) : null}

        {/* Obsidian-Emerald One-Glance Hero Pass */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(250)}
          style={styles.heroCard}
        >
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="fdGlow" cx="88%" cy="18%" rx="70%" ry="78%">
                  <Stop
                    offset="0"
                    stopColor={activeToday ? '#10B981' : '#F59E0B'}
                    stopOpacity="0.34"
                  />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="fdSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                  <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#fdGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#fdSheen)" />
            </Svg>
          </View>

          <View style={styles.heroTopRow}>
            <View style={styles.heroCopy}>
              <View style={[styles.badge, activeToday && styles.badgeActive]}>
                <Gift
                  color={activeToday ? '#6EE7B7' : captainTheme.goldAccent}
                  size={11}
                  strokeWidth={2.5}
                />
                <Text style={[styles.badgeText, activeToday && styles.badgeTextActive]}>
                  {activeToday ? 'ACTIVE TODAY · 0% FEE' : 'COMMISSION-FREE PASS'}
                </Text>
              </View>

              {walletQuery.isLoading && !wallet ? (
                <View style={styles.heroSkel}>
                  <SkeletonBlock tone="dark" width="58%" height={28} />
                  <SkeletonBlock tone="dark" width="82%" height={12} />
                </View>
              ) : activeToday ? (
                <>
                  <Text style={styles.heroMetric}>0% commission</Text>
                  <Text style={styles.heroSub}>
                    {formatDay(wallet?.activeToday?.istDate)}
                    {summary.savedTodayPaise > 0
                      ? ` · ${formatInrPaise(summary.savedTodayPaise)} saved today`
                      : ' · all trips today are free'}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.heroMetric}>
                    {summary.availableCount}{' '}
                    <Text style={styles.heroMetricUnit}>
                      credit{summary.availableCount === 1 ? '' : 's'}
                    </Text>
                  </Text>
                  <Text style={styles.heroSub}>
                    {summary.availableCount > 0
                      ? `${freeDayExpiryLabel(summary.nextExpiresAt)}${
                          summary.expiringSoonCount > 0
                            ? ` · ${summary.expiringSoonCount} due within ${FREE_DAY_EXPIRING_SOON_DAYS}d`
                            : ''
                        }`
                      : 'Hit your weekly milestones to unlock your first 0% fee day.'}
                  </Text>
                </>
              )}
            </View>

            <View style={styles.artWrap}>
              <Image
                source={
                  activeToday
                    ? ASSETS_3D.bonus.paymentSuccess
                    : (ASSETS_3D.mascot.trophy ?? ASSETS_3D.parcel.confirmedMascot)
                }
                style={styles.artImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View pointerEvents="none" style={styles.artRim} />
            </View>
          </View>

          {activeToday ? (
            <View style={styles.activeStrip}>
              <CheckCircle2 color="#6EE7B7" size={16} strokeWidth={2.5} />
              <Text style={styles.activeStripText}>
                Zero commission is locked in until midnight IST.
              </Text>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={summary.availableCount <= 0}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                setSheetVisible(true);
              }}
              style={({ pressed }) => [
                styles.activateBtn,
                summary.availableCount <= 0 && styles.activateBtnDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Sparkles
                color={summary.availableCount > 0 ? captainTheme.obsidian : '#6B7280'}
                size={15}
                strokeWidth={2.5}
              />
              <Text
                style={[
                  styles.activateBtnText,
                  summary.availableCount <= 0 && styles.activateBtnTextDisabled,
                ]}
              >
                {summary.availableCount > 0
                  ? 'Activate Today · 0% Commission'
                  : 'No Credits Ready Yet'}
              </Text>
            </Pressable>
          )}
        </Animated.View>

        {/* Compact Unified 2-Up KPI Strip */}
        <View style={styles.kpiStrip}>
          <View style={styles.kpiCell}>
            <Text style={styles.kpiLabel}>AVAILABLE</Text>
            <Text style={styles.kpiValue}>{summary.availableCount}</Text>
            <Text style={styles.kpiSub}>
              {summary.expiringSoonCount > 0
                ? `${summary.expiringSoonCount} expiring soon`
                : 'ready to use'}
            </Text>
          </View>
          <View style={styles.kpiDivider} />
          <View style={styles.kpiCell}>
            <Text style={styles.kpiLabel}>TOTAL SAVED</Text>
            <Text style={[styles.kpiValue, styles.kpiValueEmerald]}>
              {formatInrPaise(summary.totalSavedPaise)}
            </Text>
            <Text style={styles.kpiSub}>
              {summary.usedDays.length} free day{summary.usedDays.length === 1 ? '' : 's'} used
            </Text>
          </View>
        </View>

        {/* Recessed 3-Tab Switcher */}
        <View style={styles.segment} accessibilityRole="tablist">
          {WALLET_TABS.map((item) => {
            const active = tab === item.id;
            const count =
              item.id === 'credits'
                ? summary.availableCount
                : item.id === 'history'
                  ? summary.usedDays.length
                  : null;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTab(item.id);
                }}
                style={({ pressed }) => [
                  styles.segItem,
                  active && styles.segItemActive,
                  pressed && !active && styles.segPressed,
                ]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {item.label}
                  {count !== null && count > 0 ? ` (${count})` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Tab Content */}
        {tab === 'credits' ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInUp.duration(200)} style={styles.panelCard}>
            <View style={styles.panelHead}>
              <View style={styles.panelHeadLeft}>
                <Gift color={p.primary} size={15} strokeWidth={2.4} />
                <Text style={styles.panelHeadText}>READY CREDITS</Text>
              </View>
              <StatusPill
                label={
                  summary.expiringSoonCount > 0
                    ? `${summary.expiringSoonCount} expiring`
                    : `${summary.availableCount} ready`
                }
                tone={summary.expiringSoonCount > 0 ? 'amber' : summary.availableCount > 0 ? 'emerald' : 'neutral'}
              />
            </View>

            {walletQuery.isLoading && !wallet ? (
              <View style={styles.listPad}>
                <SkeletonBlock width="100%" height={44} borderRadius={radii.md} />
                <SkeletonBlock width="100%" height={44} borderRadius={radii.md} />
              </View>
            ) : credits.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>No credits in wallet yet</Text>
                <Text style={styles.emptySub}>
                  Complete your weekly volume and monthly consistency milestones to earn free-day credits.
                </Text>
              </View>
            ) : (
              credits.map((credit, idx) => (
                <View
                  key={credit.creditId}
                  style={[styles.row, idx < credits.length - 1 && styles.rowBorder]}
                >
                  <View style={styles.rowIcon}>
                    <Gift color={p.primary} size={16} strokeWidth={2.2} />
                  </View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>
                      {credit.sourcePeriodKey
                        ? `Earned · ${credit.sourcePeriodKey}`
                        : 'Free-day credit'}
                    </Text>
                    {credit.grantedAt ? (
                      <Text style={styles.rowMeta}>Granted {formatDate(credit.grantedAt)}</Text>
                    ) : null}
                  </View>
                  <Text style={styles.rowBadgeText}>{freeDayExpiryLabel(credit.expiresAt)}</Text>
                </View>
              ))
            )}
          </Animated.View>
        ) : null}

        {tab === 'history' ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInUp.duration(200)} style={styles.panelCard}>
            <View style={styles.panelHead}>
              <View style={styles.panelHeadLeft}>
                <Clock color={p.primary} size={15} strokeWidth={2.4} />
                <Text style={styles.panelHeadText}>USAGE HISTORY</Text>
              </View>
              <StatusPill
                label={`${summary.usedDays.length} used`}
                tone={summary.usedDays.length > 0 ? 'emerald' : 'neutral'}
              />
            </View>

            {walletQuery.isLoading && !wallet ? (
              <View style={styles.listPad}>
                <SkeletonBlock width="100%" height={44} borderRadius={radii.md} />
                <SkeletonBlock width="100%" height={44} borderRadius={radii.md} />
              </View>
            ) : summary.usedDays.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>No free days used yet</Text>
                <Text style={styles.emptySub}>
                  Activated days and total commission saved will appear here.
                </Text>
              </View>
            ) : (
              summary.usedDays.map((day, idx) => (
                <View
                  key={day.key}
                  style={[styles.row, idx < summary.usedDays.length - 1 && styles.rowBorder]}
                >
                  <View style={styles.rowIcon}>
                    <CheckCircle2 color="#047857" size={16} strokeWidth={2.4} />
                  </View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>{formatDay(day.istDate)}</Text>
                    <Text style={styles.rowMeta}>Commission-free day · 0% fee</Text>
                  </View>
                  <Text style={styles.rowAmount}>+{formatInrPaise(day.savedPaise)}</Text>
                </View>
              ))
            )}
          </Animated.View>
        ) : null}

        {tab === 'rules' ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInUp.duration(200)} style={styles.panelCard}>
            <View style={styles.panelHead}>
              <View style={styles.panelHeadLeft}>
                <Wallet color={p.primary} size={15} strokeWidth={2.4} />
                <Text style={styles.panelHeadText}>HOW IT WORKS</Text>
              </View>
              <Text style={styles.panelMeta}>Server-applied</Text>
            </View>
            {RULES.map((rule, idx) => (
              <View
                key={rule.title}
                style={[styles.ruleRow, idx < RULES.length - 1 && styles.rowBorder]}
              >
                <View style={styles.rowIcon}>
                  <rule.Icon color={p.primary} size={15} strokeWidth={2.3} />
                </View>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{rule.title}</Text>
                  <Text style={styles.ruleBody}>{rule.body}</Text>
                </View>
              </View>
            ))}
          </Animated.View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to rewards and milestones"
          onPress={() => router.replace('/milestones')}
          style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
        >
          <Sparkles color={p.primary} size={15} strokeWidth={2.4} />
          <Text style={styles.linkRowText}>View rewards, slabs &amp; milestones</Text>
        </Pressable>
      </ScrollView>

      <FreeDayActivateSheet
        visible={sheetVisible}
        availableCount={summary.availableCount}
        nextExpiresAt={summary.nextExpiresAt}
        istDate={wallet?.istDate}
        onClose={() => setSheetVisible(false)}
        onActivated={() => refresh()}
      />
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
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 18 },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  syncDot: { width: 6, height: 6, borderRadius: 3 },
  syncDotLive: { backgroundColor: '#10B981' },
  syncDotWarn: { backgroundColor: '#F59E0B' },
  syncDotOff: { backgroundColor: '#9CA3AF' },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 44,
    gap: 12,
  },
  kycWrap: { alignItems: 'flex-start' },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroCopy: { flex: 1, gap: 4 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.36)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  badgeActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    borderColor: 'rgba(110, 231, 183, 0.42)',
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    color: captainTheme.goldAccent,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  badgeTextActive: { color: '#6EE7B7' },
  heroSkel: { gap: 7, marginTop: 4 },
  heroMetric: {
    fontFamily: fonts.extrabold,
    color: '#FFFFFF',
    fontSize: 28,
    fontVariant: ['tabular-nums'],
  },
  heroMetricUnit: { fontFamily: fonts.bold, color: captainTheme.emeraldMist, fontSize: 16 },
  heroSub: {
    fontFamily: fonts.medium,
    color: captainTheme.emeraldMist,
    fontSize: 12.5,
    lineHeight: 17,
  },
  artWrap: {
    width: 60,
    height: 60,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 18,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  activeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.3)',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  activeStripText: {
    flex: 1,
    fontFamily: fonts.semibold,
    color: '#D1FAE5',
    fontSize: 12.5,
  },
  activateBtn: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: captainTheme.goldAccent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  activateBtnDisabled: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  activateBtnText: {
    fontFamily: fonts.extrabold,
    color: captainTheme.obsidian,
    fontSize: 13.5,
  },
  activateBtnTextDisabled: { color: '#9CA3AF' },
  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  kpiCell: { flex: 1, gap: 2 },
  kpiDivider: {
    width: 1,
    height: 36,
    backgroundColor: captainTheme.dividerLight,
    marginHorizontal: 14,
  },
  kpiLabel: {
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  kpiValue: {
    fontFamily: fonts.extrabold,
    color: p.onBackground,
    fontSize: 21,
    fontVariant: ['tabular-nums'],
  },
  kpiValueEmerald: { color: '#047857' },
  kpiSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  segment: {
    flexDirection: 'row',
    backgroundColor: captainTheme.segmentTrack,
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  segItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segPressed: { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  segText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: captainTheme.obsidian },
  panelCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: '#E1EAE3',
  },
  panelHeadLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  panelHeadText: {
    fontFamily: fonts.bold,
    color: p.primary,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  panelMeta: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 11 },
  listPad: { padding: 14, gap: 8 },
  emptyBox: { padding: 20, alignItems: 'center', gap: 4 },
  emptyTitle: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 14 },
  emptySub: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12.5,
    lineHeight: 17.5,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: captainTheme.dividerLight },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: captainTheme.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 13.5 },
  rowMeta: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  ruleBody: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 1,
  },
  rowBadgeText: {
    fontFamily: fonts.bold,
    color: '#047857',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowAmount: {
    fontFamily: fonts.extrabold,
    color: '#047857',
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  linkRow: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 16,
  },
  linkRowText: { fontFamily: fonts.bold, color: p.primary, fontSize: 13.5 },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 14,
    gap: 8,
  },
  errorTitle: { fontFamily: fonts.extrabold, color: '#991B1B', fontSize: 14 },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12.5 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
