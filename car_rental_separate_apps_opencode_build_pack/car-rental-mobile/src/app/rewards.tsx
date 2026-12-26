import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  Copy,
  Gift,
  Info,
  RefreshCw,
  Share2,
  Ticket,
  Users,
  Wallet,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../api/client';
import { ScreenHeader } from '../components/ScreenHeader';
import { ShimmerProvider, SkeletonBlock } from '../components/Skeleton';
import { DiscountStampRow } from '../components/engagement/DiscountStampRow';
import { Interactive3DIcon } from '../components/ui/Interactive3DIcon';
import { PrimaryButton, StatusPill } from '../components/ui/Primitives';
import { ASSETS_3D } from '../constants/assets3d';
import { useRewardsSnapshotQuery } from '../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../hooks/useRewardsSync';
import { useI18n } from '../lib/i18n';
import {
  CUSTOMER_DISCOUNT_EXPIRY_NOTE,
  CUSTOMER_DISCOUNT_HEADLINE,
  daysRemainingLabel,
  discountEntriesFrom,
  discountProgress,
  discountStatusLabel,
  formatSavingsAmount,
  savingsLineLabel,
  type CustomerCashbackWalletView,
  type CustomerDiscountEntryView,
  type CustomerDiscountHistoryView,
  type CustomerRewardsView,
} from '../lib/savings-view';
import { formatRewardsAsOf } from '../lib/rewardsSync';
import {
  formatLoyaltyTimeLeft,
  loyaltyBadgeSubtitle,
  loyaltyProgressHeadline,
  loyaltyProgressMeta,
  loyaltyStreakRows,
  loyaltyTierLabel,
  loyaltyTierTone,
  type LoyaltySnapshot,
} from '../lib/loyalty-view';
import {
  isValidReferralCodeInput,
  normalizeReferralCodeInput,
  referralProgressLabel,
  referralStatusLabel,
  referralStatusTone,
  type CustomerReferralEvent,
  type CustomerReferralSummary,
} from '../lib/referral-view';
import { colors, elevation, fonts, radii, semantic, spacing } from '../theme/tokens';

const p = colors.light;
const shortDateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });

type PassStatus = {
  active?: boolean;
  status?: string;
  pricePaise?: number;
  monthlyCapRides?: number;
};

function formatShortDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return shortDateFmt.format(date);
}

function DiscountEntryRow({
  entry,
  onPress,
}: {
  entry: CustomerDiscountEntryView;
  onPress: () => void;
}) {
  const isReversed = entry.status === 'reversed';
  const dateStr = formatShortDate(entry.appliedAt || entry.reservedAt || entry.reversedAt) || entry.monthKey;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View discount details for ride ${entry.rideOrdinal}`}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        onPress();
      }}
      style={({ pressed }) => [styles.entryCard, pressed && styles.pressed]}
    >
      <View style={[styles.entryIcon, isReversed && styles.entryIconMuted]}>
        <Ticket color={isReversed ? p.onSurfaceVariant : p.primary} size={15} strokeWidth={2.2} />
      </View>
      <View style={styles.entryBody}>
        <Text style={styles.historyTitle} numberOfLines={1}>
          Ride #{entry.rideOrdinal} · {dateStr}
        </Text>
        <Text style={styles.historyMeta} numberOfLines={1}>
          {entry.ruleLabel || savingsLineLabel({ code: 'RIDE_DISCOUNT' })}
        </Text>
      </View>
      <View style={styles.entryRight}>
        <Text style={[styles.historyAmount, isReversed && styles.historyAmountMuted]}>
          {isReversed ? '' : '−'}
          {formatSavingsAmount(entry.appliedPaise)}
        </Text>
        <Text style={styles.entryStatus}>{discountStatusLabel(entry.status)}</Text>
      </View>
      <ChevronRight color={p.outline} size={15} strokeWidth={2.2} />
    </Pressable>
  );
}

function LegacyWalletSection({
  wallet,
  historyItems,
}: {
  wallet: CustomerCashbackWalletView | undefined;
  historyItems: CustomerCashbackWalletView[];
}) {
  if (!wallet && historyItems.length === 0) return null;
  const remaining = Math.max(0, Math.floor(Number(wallet?.ridesRemaining ?? 0)));
  const max = Math.max(1, Math.floor(Number(wallet?.maxRides ?? 5)));
  return (
    <View style={styles.legacyCard}>
      <View style={styles.cardHead}>
        <View style={styles.iconBoxMuted}>
          <Wallet color={p.onSurfaceVariant} size={18} strokeWidth={2.2} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>Legacy cashback history</Text>
          <Text style={styles.cardDesc}>
            Read-only. Legacy v2 cashback is no longer granted or redeemed on new rides.
          </Text>
        </View>
        <StatusPill label="Read-only" tone="neutral" />
      </View>
      {wallet ? (
        <>
          <View style={styles.walletStatsRow}>
            <View style={styles.walletStat}>
              <Text style={styles.walletStatValue}>
                {formatSavingsAmount(wallet.totalCashbackPaise ?? 0)}
              </Text>
              <Text style={styles.walletStatLabel}>UNLOCKED</Text>
            </View>
            <View style={styles.walletStat}>
              <Text style={styles.walletStatValue}>
                {formatSavingsAmount(wallet.usedPaise ?? 0)}
              </Text>
              <Text style={styles.walletStatLabel}>USED</Text>
            </View>
            <View style={styles.walletStat}>
              <Text style={styles.walletStatValue}>
                {formatSavingsAmount(
                  Math.max(
                    0,
                    Number(wallet.totalCashbackPaise ?? 0) -
                      Number(wallet.usedPaise ?? 0) -
                      Number(wallet.settledPaise ?? 0),
                  ),
                )}
              </Text>
              <Text style={styles.walletStatLabel}>UNUSED</Text>
            </View>
          </View>
          <Text style={styles.hint}>
            {remaining} of {max} legacy cashback rides left. Unused legacy cashback does not pay out as
            cash.
          </Text>
        </>
      ) : null}
      {historyItems.length > 0 ? (
        <View style={styles.historyList}>
          {historyItems.slice(0, 5).map((entry, idx) => (
            <View key={entry.walletId || entry.monthKey || `legacy-${idx}`} style={styles.historyRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyTitle}>
                  {entry.monthKey || 'Legacy month'}
                  {entry.tierCode ? ` · ${entry.tierCode.replace(/_/g, ' ')}` : ''}
                </Text>
                <Text style={styles.historyMeta}>
                  {String(entry.status || 'active').replace(/_/g, ' ')} · used{' '}
                  {formatSavingsAmount(entry.usedPaise ?? 0)}
                </Text>
              </View>
              <Text style={styles.historyAmount}>
                {formatSavingsAmount(entry.totalCashbackPaise ?? 0)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export default function CustomerRewardsScreen() {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const { status: rewardsSyncStatus } = useRewardsSync('customer');
  const qc = useQueryClient();
  const [applyCode, setApplyCode] = useState('');
  const [referralMsg, setReferralMsg] = useState<string | null>(null);
  const [referralErr, setReferralErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'history' | 'referrals'>('overview');
  const [infoModal, setInfoModal] = useState<'loyalty' | 'discount' | 'cap' | 'how' | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<CustomerDiscountEntryView | null>(null);
  const [referralsModalOpen, setReferralsModalOpen] = useState(false);
  const [selectedReferral, setSelectedReferral] = useState<CustomerReferralEvent | null>(null);

  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );
  const discountHistoryQuery = useQuery({
    queryKey: ['customer-rewards', 'discounts'],
    queryFn: () =>
      api<CustomerDiscountHistoryView>('/portal/rewards/discounts/history?page=1&limit=20').catch(
        () => ({ items: [], total: 0, page: 1, limit: 20, appliedTotalPaise: 0, reversedTotalPaise: 0 }),
      ),
  });
  const legacyHistoryQuery = useQuery({
    queryKey: ['customer-rewards', 'cashback'],
    queryFn: () =>
      api<{ items?: CustomerCashbackWalletView[] }>('/portal/rewards/cashback?page=1&limit=20').catch(
        () => ({ items: [] }),
      ),
  });
  const passQuery = useQuery({
    queryKey: ['portal-pass'],
    queryFn: () => api<PassStatus>('/portal/pass').catch(() => null),
  });
  const referralsQuery = useQuery({
    queryKey: ['customer-referrals'],
    queryFn: () =>
      api<CustomerReferralSummary>('/portal/rewards/referrals').catch(() => null),
  });
  const referrals = referralsQuery.data;
  const myJoiningEvent = referrals?.events.find((event) => event.relation === 'referee');
  const [loyaltyNowMs, setLoyaltyNowMs] = useState(() => Date.now());
  const loyaltyQuery = useQuery({
    queryKey: ['customer-loyalty'],
    queryFn: () => api<LoyaltySnapshot>('/portal/rewards/loyalty'),
    staleTime: 15_000,
  });
  const loyalty = loyaltyQuery.data;
  const loyaltyStreakTiles = useMemo(
    () => (loyalty ? loyaltyStreakRows(loyalty) : []),
    [loyalty],
  );

  const applyReferralMutation = useMutation({
    mutationFn: (code: string) =>
      api<CustomerReferralEvent>('/portal/rewards/referrals/apply', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { code },
      }),
    onSuccess: (res) => {
      setReferralErr(null);
      setApplyCode('');
      setReferralMsg(
        res.status === 'rewarded'
          ? 'Joining bonus credited — it will draw on your rides as extra discount.'
          : 'Code applied. Your joining bonus unlocks after your first completed paid ride.',
      );
      void qc.invalidateQueries({ queryKey: ['customer-referrals'] });
      void qc.invalidateQueries({ queryKey: ['customer-rewards'] });
    },
    onError: (err: Error) => setReferralErr(err.message),
  });

  const snapshot = rewardsQuery.data;
  const discount = snapshot?.discount;
  const progress = useMemo(() => discountProgress(discount), [discount]);
  const entries = useMemo(
    () => discountEntriesFrom(discount?.recentEntries, discountHistoryQuery.data?.items),
    [discount, discountHistoryQuery.data],
  );
  const passActive = Boolean(discount?.passActive ?? snapshot?.passActive ?? passQuery.data?.active);
  const passPricePaise = passQuery.data?.pricePaise ?? 9900;
  const passCap = passQuery.data?.monthlyCapRides ?? 40;
  const legacyWallet = snapshot?.wallet;
  const legacyHistory = Array.isArray(legacyHistoryQuery.data?.items)
    ? legacyHistoryQuery.data!.items!
    : [];

  const refreshAll = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setLoyaltyNowMs(Date.now());
    void rewardsQuery.refetch();
    void discountHistoryQuery.refetch();
    void legacyHistoryQuery.refetch();
    void passQuery.refetch();
    void referralsQuery.refetch();
    void loyaltyQuery.refetch();
  };

  const syncLabel =
    rewardsSyncStatus === 'live'
      ? 'Live'
      : rewardsSyncStatus === 'reconnecting'
        ? 'Reconnecting…'
        : 'Offline — pull to refresh';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('savingsAndDiscounts')}
        subtitle="Instant ride discounts · IST month"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh savings and discounts"
            onPress={refreshAll}
            style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
          >
            <RefreshCw
              color={p.primary}
              size={18}
              strokeWidth={2.2}
              opacity={rewardsQuery.isRefetching ? 0.5 : 1}
            />
          </Pressable>
        }
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={rewardsQuery.isRefetching && !rewardsQuery.isLoading}
            onRefresh={refreshAll}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.compactTopRow}>
          <View style={styles.syncInline}>
            <View style={[styles.syncDot, rewardsSyncStatus !== 'live' && styles.syncDotWarn]} />
            <Text style={styles.syncText} numberOfLines={1}>
              {syncLabel}
              {snapshot?.asOf ? ` · ${formatRewardsAsOf(snapshot.asOf)}` : ''}
            </Text>
          </View>
        </View>

        {rewardsQuery.error && !snapshot ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Could not load your savings</Text>
            <Text style={styles.errorText}>{(rewardsQuery.error as Error).message}</Text>
            <PrimaryButton label="Retry" onPress={() => void rewardsQuery.refetch()} />
          </View>
        ) : null}

        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(220)}
          style={styles.heroCard}
        >
          {rewardsQuery.isLoading && !snapshot ? (
            <ShimmerProvider>
              <View style={styles.heroSkeletonWrap}>
                <SkeletonBlock width="42%" height={28} radius={8} tone="dark" />
                <SkeletonBlock width="72%" height={12} radius={6} tone="dark" />
              </View>
            </ShimmerProvider>
          ) : (
            <>
              <View style={styles.heroAmountRow}>
                <View style={styles.heroAmtCol}>
                  <Text style={styles.heroLabel}>
                    {t('savedThisMonth')}{discount?.monthKey ? ` · ${discount.monthKey}` : ''}
                  </Text>
                  <Text style={styles.heroAmount} maxFontSizeMultiplier={1.15}>
                    {formatSavingsAmount(progress.appliedThisMonthPaise)}
                  </Text>
                </View>
                <View style={styles.heroStatusPill}>
                  <Text style={styles.heroStatusText}>{passActive ? 'PASS ON' : 'NO PASS'}</Text>
                </View>
              </View>
              <View style={styles.heroKpiStrip}>
                <View style={styles.heroKpiCell}>
                  <Text style={styles.heroKpiValue}>{progress.completedRides}</Text>
                  <Text style={styles.heroKpiLabel}>{t('ridesLabel')}</Text>
                </View>
                <View style={styles.heroKpiSep} />
                <View style={styles.heroKpiCell}>
                  <Text style={styles.heroKpiValue}>
                    {formatSavingsAmount(progress.monthlyRemainingPaise)}
                  </Text>
                  <Text style={styles.heroKpiLabel}>{t('capLeft')}</Text>
                </View>
                <View style={styles.heroKpiSep} />
                <View style={styles.heroKpiCell}>
                  <Text style={styles.heroKpiValue}>#{progress.nextRideOrdinal}</Text>
                  <Text style={styles.heroKpiLabel}>
                    {progress.nextRideEligible ? 'DISCOUNT' : 'NEXT RIDE'}
                  </Text>
                </View>
              </View>
            </>
          )}
        </Animated.View>

        {/* Compact 3-Tab Organizer */}
        <View style={styles.tabBar} accessibilityRole="tablist">
          {(
            [
              { key: 'overview', label: t('overview') },
              { key: 'history', label: `${t('history')}${entries.length > 0 ? ` (${entries.length})` : ''}` },
              {
                key: 'referrals',
                label: `${t('refer')}${(referrals?.invitedCount ?? 0) > 0 ? ` (${referrals?.invitedCount})` : ''}`,
              },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setActiveTab(tab.key);
                }}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text
                  style={[styles.tabPillText, active && styles.tabPillTextActive]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* OVERVIEW TAB: Loyalty, Discount Rules & Monthly Cap */}
        {activeTab === 'overview' && loyalty ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInDown.delay(40).duration(240)}
            style={styles.card}
            testID="customer-loyalty-card"
          >
            <View style={styles.cardHead}>
              <View style={styles.iconBox}>
                <Award color={p.primary} size={16} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Loyalty · {loyaltyTierLabel(loyalty.tier)}</Text>
                <Text style={styles.cardDesc} numberOfLines={1}>
                  {loyaltyProgressHeadline(loyalty.tierProgress)}
                </Text>
              </View>
              <StatusPill
                label={loyalty.tier.name}
                tone={loyaltyTierTone(loyalty.tier.code)}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="View loyalty streaks and perks"
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setInfoModal('loyalty');
                }}
                style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
              >
                <Info color={p.primary} size={16} strokeWidth={2.2} />
              </Pressable>
            </View>

            <View
              style={styles.track}
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: loyalty.tierProgress.progressPct }}
            >
              <View
                style={[
                  styles.fill,
                  { width: `${Math.max(0, Math.min(100, loyalty.tierProgress.progressPct))}%` },
                ]}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.meta}>{loyaltyProgressMeta(loyalty.tierProgress)}</Text>
              <Text style={styles.meta}>
                {loyalty.badges.length > 0 ? `${loyalty.badges.length} badges` : `${loyalty.perks.length} perks`}
              </Text>
            </View>
          </Animated.View>
        ) : null}

        {/* Discount rules (compact with info button) */}
        {activeTab === 'overview' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Ticket color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Your instant discount</Text>
              <Text style={styles.cardDesc} numberOfLines={1}>
                {passActive ? 'Kwiqdo Pass active' : 'Tap Pass to save 10% every ride'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="How instant discounts work"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('discount');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={16} strokeWidth={2.2} />
            </Pressable>
          </View>
          <View style={styles.tierBentoRow}>
            <View style={[styles.tierTile, !passActive && styles.tierTileActive]}>
              <Text style={[styles.tierTileTag, !passActive && styles.tierTileTagActive]}>
                NO PASS
              </Text>
              <Text style={styles.tierTileRate}>5% off</Text>
              <Text style={styles.tierTileSub}>Rides 1,3,5 · ₹149/mo cap</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                router.push('/pass');
              }}
              style={({ pressed }) => [
                styles.tierTile,
                passActive && styles.tierTileActive,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.tierTileTag, passActive && styles.tierTileTagActive]}>
                  WITH PASS
                </Text>
                <ChevronRight color={passActive ? '#065F46' : p.outline} size={13} />
              </View>
              <Text style={[styles.tierTileRate, passActive && styles.tierTitleActive]}>
                10% off
              </Text>
              <Text style={styles.tierTileSub}>
                Every ride · {formatSavingsAmount(passPricePaise)}/mo
              </Text>
            </Pressable>
          </View>
        </View>
        ) : null}

        {/* Monthly cap progress (compact with info button) */}
        {activeTab === 'overview' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>This month&apos;s cap</Text>
              <Text style={styles.cardDesc} numberOfLines={1}>
                {formatSavingsAmount(progress.appliedThisMonthPaise)} of{' '}
                {formatSavingsAmount(progress.monthlyCapPaise)} used
              </Text>
            </View>
            <StatusPill
              label={`${formatSavingsAmount(progress.monthlyRemainingPaise)} left`}
              tone={progress.pct >= 100 ? 'emerald' : 'amber'}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View monthly cap details"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('cap');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={16} strokeWidth={2.2} />
            </Pressable>
          </View>
          <View
            style={styles.track}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: progress.pct }}
          >
            <View
              style={[
                styles.fill,
                { width: `${progress.pct}%` },
                progress.pct >= 100 && styles.fillDone,
              ]}
            />
          </View>
          <View style={styles.rowBetween}>
            <Text style={styles.meta}>
              {progress.nextRideEligible
                ? `Ride #${progress.nextRideOrdinal} eligible`
                : `Next: Ride #${progress.nextRideOrdinal}`}
            </Text>
            <Text style={styles.meta}>
              {daysRemainingLabel(discount?.monthEnd || snapshot?.monthEnd)}
            </Text>
          </View>
        </View>
        ) : null}

        {/* HISTORY TAB: Modern tappable discount cards + info button */}
        {activeTab === 'history' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Gift color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Discount history</Text>
              <Text style={styles.cardDesc} numberOfLines={1}>
                Tap any record for full breakdown
              </Text>
            </View>
            <StatusPill label={`${entries.length}`} tone={entries.length > 0 ? 'emerald' : 'neutral'} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="How ride discounts work"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('how');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={16} strokeWidth={2.2} />
            </Pressable>
          </View>
          {discountHistoryQuery.isLoading && entries.length === 0 ? (
            <View style={{ gap: 8 }}>
              <SkeletonBlock width="80%" height={14} />
              <SkeletonBlock width="60%" height={14} />
            </View>
          ) : entries.length === 0 ? (
            <Text style={styles.hint}>
              No ride discounts yet. Complete a qualifying ride to see instant savings here.
            </Text>
          ) : (
            <View style={styles.entryList}>
              {entries.slice(0, 15).map((entry, idx) => (
                <DiscountEntryRow
                  key={entry.discountId || `${entry.rideId}-${idx}`}
                  entry={entry}
                  onPress={() => setSelectedEntry(entry)}
                />
              ))}
            </View>
          )}
        </View>
        ) : null}

        {/* REFERRALS TAB (compact) */}
        {activeTab === 'referrals' ? (
        <View style={styles.card} testID="customer-referrals-card">
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Users color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{t('referAndEarn')}</Text>
              <Text style={styles.cardDesc} numberOfLines={1}>
                Share your code · both earn bonus
              </Text>
            </View>
            <StatusPill
              label={`${referrals?.invitedCount ?? 0} invited`}
              tone={(referrals?.invitedCount ?? 0) > 0 ? 'emerald' : 'neutral'}
            />
          </View>
          {referralsQuery.isLoading ? (
            <View style={{ gap: 8 }}>
              <SkeletonBlock width="70%" height={14} />
              <SkeletonBlock width="50%" height={14} />
            </View>
          ) : referrals ? (
            <>
              <View style={styles.compactCodeBar}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.compactCodeLabel}>INVITE CODE</Text>
                  <Text style={styles.compactCodeValue}>{referrals.code}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy referral code"
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                    void Clipboard.setStringAsync(referrals.code).catch(() => undefined);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  style={({ pressed }) => [styles.codeIconBtn, pressed && styles.pressed]}
                >
                  <Copy color={p.primary} size={15} strokeWidth={2.3} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Share referral invite"
                  onPress={() =>
                    void Share.share({
                      title: 'Ride with Kwiqdo',
                      message: referrals.share?.message ?? referrals.shareMessage,
                    }).catch(() => undefined)
                  }
                  style={({ pressed }) => [styles.codeShareBtn, pressed && styles.pressed]}
                >
                  <Share2 color="#FFFFFF" size={14} strokeWidth={2.3} />
                  <Text style={styles.codeShareText}>{copied ? 'Copied' : t('share')}</Text>
                </Pressable>
              </View>
              <View style={styles.walletStatsRow}>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>{referrals.invitedCount}</Text>
                  <Text style={styles.walletStatLabel}>Invited</Text>
                </View>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>{referrals.rewardedCount}</Text>
                  <Text style={styles.walletStatLabel}>Rewarded</Text>
                </View>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>
                    {formatSavingsAmount(referrals.totalRewardedPaise)}
                  </Text>
                  <Text style={styles.walletStatLabel}>Earned</Text>
                </View>
              </View>
              {myJoiningEvent ? (
                <View style={styles.unlockedBox}>
                  <CheckCircle2 color="#047857" size={15} strokeWidth={2.4} />
                  <Text style={styles.unlockedText}>
                    Joining bonus: {referralProgressLabel(myJoiningEvent)} ·{' '}
                    {formatSavingsAmount(myJoiningEvent.refereeRewardPaise)}
                  </Text>
                </View>
              ) : (
                <View style={styles.applyRow}>
                  <TextInput
                    accessibilityLabel="Referral code to apply"
                    placeholder="Have a friend's code?"
                    placeholderTextColor={p.outline}
                    value={applyCode}
                    onChangeText={setApplyCode}
                    autoCapitalize="characters"
                    style={styles.applyInput}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={!isValidReferralCodeInput(applyCode) || applyReferralMutation.isPending}
                    onPress={() => {
                      setReferralMsg(null);
                      setReferralErr(null);
                      applyReferralMutation.mutate(normalizeReferralCodeInput(applyCode));
                    }}
                    style={({ pressed }) => [
                      styles.applyBtn,
                      (!isValidReferralCodeInput(applyCode) || applyReferralMutation.isPending) &&
                        styles.applyBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.applyBtnText}>
                      {applyReferralMutation.isPending ? '…' : t('apply')}
                    </Text>
                  </Pressable>
                </View>
              )}
              {referralMsg ? (
                <Text style={styles.unlockedText}>{referralMsg}</Text>
              ) : null}
              {referralErr ? <Text style={styles.errorText}>{referralErr}</Text> : null}
              {(() => {
                const referredEvents = (referrals.events ?? []).filter(
                  (event) => event.relation === 'referrer',
                );
                return (
                  <View style={styles.referredSection}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.referredHeading}>
                        {t('referredPersons')} ({referredEvents.length})
                      </Text>
                      {referredEvents.length > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="View all referred persons"
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setReferralsModalOpen(true);
                          }}
                          style={({ pressed }) => [styles.viewAllPill, pressed && styles.pressed]}
                        >
                          <Text style={styles.viewAllText}>{t('viewAll')}</Text>
                          <ChevronRight color={p.primary} size={13} strokeWidth={2.5} />
                        </Pressable>
                      ) : null}
                    </View>
                    {referredEvents.length === 0 ? (
                      <Text style={styles.hint}>
                        No referrals yet. Share your code to track sign-ups, rides, and bonuses here.
                      </Text>
                    ) : (
                      <View style={styles.entryList}>
                        {referredEvents.slice(0, 3).map((event) => {
                          const req = Math.max(1, Number(event.qualificationRequired) || 1);
                          const prog = Math.max(0, Number(event.qualificationProgress) || 0);
                          return (
                            <Pressable
                              key={event.eventId}
                              accessibilityRole="button"
                              onPress={() => {
                                void Haptics.selectionAsync().catch(() => undefined);
                                setSelectedReferral(event);
                              }}
                              style={({ pressed }) => [styles.entryCard, pressed && styles.pressed]}
                            >
                              <View style={styles.entryIcon}>
                                <Users color={p.primary} size={14} strokeWidth={2.2} />
                              </View>
                              <View style={styles.entryBody}>
                                <Text style={styles.historyTitle} numberOfLines={1}>
                                  {event.refereeType === 'captain' ? 'Pilot invite' : 'Customer invite'}
                                  {formatShortDate(event.createdAt)
                                    ? ` · ${formatShortDate(event.createdAt)}`
                                    : ''}
                                </Text>
                                <Text style={styles.historyMeta} numberOfLines={1}>
                                  {Math.min(prog, req)}/{req} rides ·{' '}
                                  {formatSavingsAmount(event.referrerRewardPaise)}
                                </Text>
                              </View>
                              <StatusPill
                                label={referralStatusLabel(event.status)}
                                tone={referralStatusTone(event.status)}
                              />
                              <ChevronRight color={p.outline} size={14} strokeWidth={2.2} />
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })()}
            </>
          ) : (
            <Text style={styles.hint}>
              Referrals are unavailable right now. Pull to refresh.
            </Text>
          )}
        </View>
        ) : null}

        {/* Legacy v2 cashback history */}
        {activeTab === 'history' ? (
          <LegacyWalletSection wallet={legacyWallet} historyItems={legacyHistory} />
        ) : null}

        <Text style={styles.footNote}>
          Figures come from your server-tracked discount ledger. Pull to refresh anytime.
        </Text>
      </ScrollView>

      {/* Shared Info Bottom Modal (Loyalty / Instant Discount / Monthly Cap / How it works) */}
      <Modal
        visible={infoModal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoModal(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setInfoModal(null)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>
                {infoModal === 'loyalty'
                  ? 'Loyalty Streaks & Perks'
                  : infoModal === 'discount'
                    ? 'How Instant Discounts Work'
                    : infoModal === 'cap'
                      ? 'Monthly Cap Details'
                      : 'Ride Discount Rules'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close info modal"
                onPress={() => setInfoModal(null)}
                style={styles.modalCloseBtn}
              >
                <X color={p.onBackground} size={16} strokeWidth={2.4} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              {infoModal === 'loyalty' && loyalty ? (
                <View style={{ gap: 12 }}>
                  <View style={styles.loyaltyGrid}>
                    {loyaltyStreakTiles.map((row) => (
                      <View key={row.key} style={styles.loyaltyTile}>
                        <Text style={styles.loyaltyTileLabel}>{row.label.toUpperCase()}</Text>
                        <Text style={styles.loyaltyTileValue}>{row.currentLabel}</Text>
                        <Text style={styles.meta}>{row.bestLabel}</Text>
                        {row.graceNote ? <Text style={styles.loyaltyGrace}>{row.graceNote}</Text> : null}
                        <Text style={styles.loyaltyReset}>
                          {formatLoyaltyTimeLeft(row.resetsAt, loyaltyNowMs)}
                        </Text>
                      </View>
                    ))}
                  </View>
                  <Text style={styles.meta}>TIER PERKS</Text>
                  {loyalty.perks.length === 0 ? (
                    <Text style={styles.hint}>
                      Complete more rides to unlock Silver perks (priority support, free cancellations)
                      and higher tiers.
                    </Text>
                  ) : (
                    <View style={styles.loyaltyPerkRow}>
                      {loyalty.perks.map((perk) => (
                        <View key={perk.code} style={styles.loyaltyPerkChip}>
                          <Text style={styles.loyaltyPerkText}>{perk.valueLabel || perk.label}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {loyalty.badges.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      <Text style={styles.meta}>MILESTONE BADGES ({loyalty.badges.length})</Text>
                      <View style={styles.loyaltyPerkRow}>
                        {loyalty.badges.map((badge) => (
                          <View key={badge.code} style={styles.loyaltyBadgeChip}>
                            <Text style={styles.loyaltyBadgeTitle}>{badge.title}</Text>
                            <Text style={styles.loyaltyBadgeSub}>{loyaltyBadgeSubtitle(badge)}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  ) : null}
                  <Text style={styles.hint}>{loyalty.disclosure}</Text>
                </View>
              ) : infoModal === 'discount' ? (
                <View style={{ gap: 10 }}>
                  {discount ? (
                    <DiscountStampRow
                      completedRides={progress.completedRides}
                      passActive={passActive}
                    />
                  ) : null}
                  <Text style={styles.ruleText}>
                    Without Pass: 5% off completed rides 1, 3, 5 each IST month (up to ₹30/ride, ₹149/month).
                  </Text>
                  <Text style={styles.ruleText}>
                    With Kwiqdo Pass ({formatSavingsAmount(passPricePaise)}/mo): 10% off every ride (up to ₹50/ride, ₹349/month).
                  </Text>
                  <Text style={styles.hint}>
                    Platform-funded, applied before tax/fees. Pilot commission stays on original gross fare.
                  </Text>
                </View>
              ) : infoModal === 'cap' ? (
                <View style={{ gap: 10 }}>
                  <Text style={styles.ruleText}>
                    Applied this month: {formatSavingsAmount(progress.appliedThisMonthPaise)} of{' '}
                    {formatSavingsAmount(progress.monthlyCapPaise)}.
                  </Text>
                  <Text style={styles.ruleText}>
                    Reserved on active rides: {formatSavingsAmount(progress.monthlyReservedPaise)} · Per-ride cap:{' '}
                    {formatSavingsAmount(discount?.perRideCapPaise ?? 0)}.
                  </Text>
                  <Text style={styles.hint}>{CUSTOMER_DISCOUNT_EXPIRY_NOTE}</Text>
                </View>
              ) : infoModal === 'how' ? (
                <View style={{ gap: 10 }}>
                  {[
                    'Only completed, payment-settled, non-test rides with a non-zero fare count toward your monthly ride sequence.',
                    'Without Pass: 5% off completed rides 1, 3, 5 each IST month (up to ₹30/ride, ₹149/month). With Pass: 10% off every ride (up to ₹50/ride, ₹349/month).',
                    'Discounts are platform-funded and shown as a separate line on quotes, payments and receipts before tax/fees.',
                    'Reserved at booking, committed on completion and reversed on cancellation, refund or dispute. Unused monthly cap expires at month end.',
                  ].map((line) => (
                    <View key={line} style={styles.ruleRow}>
                      <View style={styles.ruleDot} />
                      <Text style={styles.ruleText}>{line}</Text>
                    </View>
                  ))}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setInfoModal(null);
                      router.push('/pass');
                    }}
                    style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
                  >
                    <Ticket color={p.primary} size={15} strokeWidth={2.2} />
                    <Text style={styles.linkText}>
                      {passActive ? 'Manage Kwiqdo Pass' : 'Explore Kwiqdo Pass'}
                    </Text>
                    <ChevronRight color={p.primary} size={15} strokeWidth={2.4} />
                  </Pressable>
                </View>
              ) : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* History Record Detail Modal */}
      <Modal
        visible={selectedEntry !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedEntry(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedEntry(null)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            {selectedEntry ? (
              <>
                <View style={styles.modalHead}>
                  <Text style={styles.modalTitle}>Discount Record</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close record details"
                    onPress={() => setSelectedEntry(null)}
                    style={styles.modalCloseBtn}
                  >
                    <X color={p.onBackground} size={16} strokeWidth={2.4} />
                  </Pressable>
                </View>
                <View style={styles.detailHero}>
                  <Text style={styles.detailHeroAmt}>
                    {selectedEntry.status === 'reversed' ? '' : '−'}
                    {formatSavingsAmount(selectedEntry.appliedPaise)}
                  </Text>
                  <StatusPill
                    label={discountStatusLabel(selectedEntry.status)}
                    tone={selectedEntry.status === 'reversed' ? 'neutral' : 'emerald'}
                  />
                </View>
                <View style={styles.detailTable}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Ride sequence</Text>
                    <Text style={styles.detailVal}>#{selectedEntry.rideOrdinal}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Month (IST)</Text>
                    <Text style={styles.detailVal}>{selectedEntry.monthKey}</Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Date</Text>
                    <Text style={styles.detailVal}>
                      {formatShortDate(
                        selectedEntry.appliedAt || selectedEntry.reservedAt || selectedEntry.reversedAt,
                      ) || '—'}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailKey}>Rule</Text>
                    <Text style={styles.detailVal} numberOfLines={2}>
                      {selectedEntry.ruleLabel || savingsLineLabel({ code: 'RIDE_DISCOUNT' })}
                    </Text>
                  </View>
                  {selectedEntry.discountId ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Reference</Text>
                      <Text style={styles.detailVal} numberOfLines={1}>
                        {selectedEntry.discountId.slice(-10).toUpperCase()}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
      {/* Full Referred Persons Tracking Modal */}
      <Modal
        visible={referralsModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setReferralsModalOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setReferralsModalOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Referred Persons</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close referred persons list"
                onPress={() => setReferralsModalOpen(false)}
                style={styles.modalCloseBtn}
              >
                <X color={p.onBackground} size={16} strokeWidth={2.4} />
              </Pressable>
            </View>
            {referrals ? (
              <View style={styles.walletStatsRow}>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>{referrals.invitedCount}</Text>
                  <Text style={styles.walletStatLabel}>Invited</Text>
                </View>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>{referrals.pendingCount}</Text>
                  <Text style={styles.walletStatLabel}>In progress</Text>
                </View>
                <View style={styles.walletStat}>
                  <Text style={styles.walletStatValue}>{referrals.rewardedCount}</Text>
                  <Text style={styles.walletStatLabel}>Rewarded</Text>
                </View>
              </View>
            ) : null}
            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              <View style={styles.entryList}>
                {(referrals?.events ?? [])
                  .filter((event) => event.relation === 'referrer')
                  .map((event) => {
                    const req = Math.max(1, Number(event.qualificationRequired) || 1);
                    const prog = Math.max(0, Number(event.qualificationProgress) || 0);
                    const pct = Math.min(100, Math.round((prog / req) * 100));
                    return (
                      <Pressable
                        key={event.eventId}
                        accessibilityRole="button"
                        onPress={() => {
                          setReferralsModalOpen(false);
                          setSelectedReferral(event);
                        }}
                        style={({ pressed }) => [styles.refDetailCard, pressed && styles.pressed]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={styles.historyTitle}>
                            {event.refereeType === 'captain' ? 'Pilot invite' : 'Customer invite'}
                          </Text>
                          <StatusPill
                            label={referralStatusLabel(event.status)}
                            tone={referralStatusTone(event.status)}
                          />
                        </View>
                        <View style={styles.rowBetween}>
                          <Text style={styles.historyMeta}>
                            Referred {formatShortDate(event.createdAt) || '—'} ·{' '}
                            {Math.min(prog, req)} of {req} rides
                          </Text>
                          <Text style={styles.historyAmount}>
                            {formatSavingsAmount(event.referrerRewardPaise)}
                          </Text>
                        </View>
                        <View style={styles.track}>
                          <View style={[styles.fill, { width: `${pct}%` }]} />
                        </View>
                      </Pressable>
                    );
                  })}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Single Referral Tracking Detail Modal */}
      <Modal
        visible={selectedReferral !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedReferral(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedReferral(null)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            {selectedReferral ? (() => {
              const req = Math.max(1, Number(selectedReferral.qualificationRequired) || 1);
              const prog = Math.max(0, Number(selectedReferral.qualificationProgress) || 0);
              const pct = Math.min(100, Math.round((prog / req) * 100));
              return (
                <>
                  <View style={styles.modalHead}>
                    <Text style={styles.modalTitle}>Referral Tracking</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Close referral tracking"
                      onPress={() => setSelectedReferral(null)}
                      style={styles.modalCloseBtn}
                    >
                      <X color={p.onBackground} size={16} strokeWidth={2.4} />
                    </Pressable>
                  </View>
                  <View style={styles.detailHero}>
                    <View>
                      <Text style={styles.compactCodeLabel}>YOUR BONUS</Text>
                      <Text style={styles.detailHeroAmt}>
                        {formatSavingsAmount(selectedReferral.referrerRewardPaise)}
                      </Text>
                    </View>
                    <StatusPill
                      label={referralStatusLabel(selectedReferral.status)}
                      tone={referralStatusTone(selectedReferral.status)}
                    />
                  </View>
                  <View style={{ gap: 5 }}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.meta}>Ride progress</Text>
                      <Text style={styles.historyTitle}>
                        {Math.min(prog, req)} of {req} completed
                      </Text>
                    </View>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${pct}%` }]} />
                    </View>
                  </View>
                  <View style={styles.detailTable}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Invite type</Text>
                      <Text style={styles.detailVal}>
                        {selectedReferral.refereeType === 'captain' ? 'Kwiqdo Pilot' : 'Customer'}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Referred on</Text>
                      <Text style={styles.detailVal}>
                        {formatShortDate(selectedReferral.createdAt) || '—'}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Friend bonus</Text>
                      <Text style={styles.detailVal}>
                        {formatSavingsAmount(selectedReferral.refereeRewardPaise)}
                      </Text>
                    </View>
                    {selectedReferral.qualifiedAt ? (
                      <View style={styles.detailRow}>
                        <Text style={styles.detailKey}>Qualified on</Text>
                        <Text style={styles.detailVal}>
                          {formatShortDate(selectedReferral.qualifiedAt)}
                        </Text>
                      </View>
                    ) : null}
                    {selectedReferral.rewardedAt ? (
                      <View style={styles.detailRow}>
                        <Text style={styles.detailKey}>Credited on</Text>
                        <Text style={styles.detailVal}>
                          {formatShortDate(selectedReferral.rewardedAt)}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Code</Text>
                      <Text style={styles.detailVal}>{selectedReferral.code}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Status note</Text>
                      <Text style={styles.detailVal} numberOfLines={2}>
                        {referralProgressLabel(selectedReferral)}
                      </Text>
                    </View>
                  </View>
                </>
              );
            })() : null}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  infoIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryList: { gap: 8 },
  entryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    borderRadius: radii.md,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  entryIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryIconMuted: {
    backgroundColor: p.surfaceContainerHigh,
    borderColor: p.outlineVariant,
  },
  entryBody: { flex: 1, gap: 1 },
  entryRight: { alignItems: 'flex-end', gap: 1 },
  entryStatus: {
    fontFamily: fonts.semibold,
    fontSize: 10,
    color: p.onSurfaceVariant,
  },
  historyAmountMuted: { color: p.onSurfaceVariant },
  compactCodeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  compactCodeLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    color: p.primary,
    letterSpacing: 0.8,
  },
  compactCodeValue: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: p.onBackground,
    letterSpacing: 1.5,
    fontVariant: ['tabular-nums'],
  },
  codeIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: p.primary,
    borderRadius: radii.full,
    paddingHorizontal: 13,
    height: 36,
  },
  codeShareText: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  applyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  applyInput: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    fontFamily: fonts.bold,
    fontSize: 13,
    color: p.onBackground,
  },
  applyBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: radii.md,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnDisabled: { opacity: 0.45 },
  applyBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: '#FFFFFF',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 22, 16, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
    gap: 14,
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    color: p.onBackground,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailHero: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  detailHeroAmt: {
    fontFamily: fonts.extrabold,
    fontSize: 24,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  detailTable: {
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: p.outlineVariant,
  },
  detailKey: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  detailVal: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  referredSection: { gap: 8, paddingTop: 2 },
  referredHeading: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.onBackground,
  },
  viewAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  viewAllText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.primary,
  },
  refDetailCard: {
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 7,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.full,
    padding: 4,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    gap: 4,
  },
  tabPill: {
    flex: 1,
    minHeight: 38,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  tabPillActive: {
    backgroundColor: p.primary,
    ...elevation.floating,
  },
  tabPillText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  tabPillTextActive: {
    color: p.onPrimary,
  },
  scroll: { paddingHorizontal: spacing.pageMargin, paddingBottom: 32, gap: 10 },
  compactTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 2,
  },
  syncInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  syncDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#10B981' },
  syncDotWarn: { backgroundColor: '#F59E0B' },
  syncText: { flex: 1, fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 14,
    gap: 8,
  },
  errorTitle: { fontFamily: fonts.extrabold, color: semantic.danger.fg, fontSize: 14 },
  errorText: { fontFamily: fonts.semibold, color: semantic.danger.fg, fontSize: 12.5 },
  heroSkeletonWrap: { gap: 8, paddingVertical: 4 },
  heroCard: {
    backgroundColor: semantic.darkSurface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.22)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  heroAmtCol: { flex: 1 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.28)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  heroBadgeText: {
    fontFamily: fonts.extrabold,
    color: '#FDE68A',
    fontSize: 10,
    letterSpacing: 1,
  },
  heroAmountRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroStatusPill: {
    backgroundColor: 'rgba(159, 253, 211, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.28)',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 4,
  },
  heroStatusText: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#9FFDD3',
  },
  heroLabel: {
    fontFamily: fonts.bold,
    color: p.onPrimaryContainer,
    fontSize: 10.5,
    letterSpacing: 1.1,
  },
  heroAmount: {
    fontFamily: fonts.extrabold,
    color: p.onPrimary,
    fontSize: 29,
    lineHeight: 34,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  heroSub: {
    fontFamily: fonts.medium,
    color: 'rgba(209, 250, 229, 0.85)',
    fontSize: 11.5,
    lineHeight: 16,
  },
  heroKpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.16)',
    borderRadius: radii.md,
    paddingVertical: 7,
  },
  heroKpiCell: { flex: 1, alignItems: 'center', gap: 2 },
  heroKpiValue: {
    fontFamily: fonts.extrabold,
    color: '#FFFFFF',
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  heroKpiLabel: {
    fontFamily: fonts.bold,
    color: '#A7F3D0',
    fontSize: 9.5,
    letterSpacing: 0.6,
  },
  heroKpiSep: { width: 1, height: 24, backgroundColor: 'rgba(159, 253, 211, 0.2)' },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 15,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    gap: 10,
    ...elevation.floating,
  },
  legacyCard: {
    backgroundColor: '#FAFAF8',
    borderRadius: radii.xl,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    gap: 10,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxMuted: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#F1F5F4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 14.5 },
  cardDesc: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 12, lineHeight: 17, marginTop: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  track: { height: 7, borderRadius: 99, backgroundColor: '#E5EAE6', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: p.primary, borderRadius: 99 },
  fillDone: { backgroundColor: '#047857' },
  meta: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 11.5 },
  loyaltyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  loyaltyTile: {
    flex: 1,
    minWidth: 120,
    backgroundColor: '#F4F8F5',
    borderRadius: radii.md,
    padding: 10,
    gap: 2,
  },
  loyaltyTileLabel: {
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    fontSize: 9.5,
    letterSpacing: 0.5,
  },
  loyaltyTileValue: {
    fontFamily: fonts.extrabold,
    color: p.onSurface,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  loyaltyGrace: { fontFamily: fonts.medium, color: '#92400E', fontSize: 11, lineHeight: 15 },
  loyaltyReset: { fontFamily: fonts.semibold, color: p.primary, fontSize: 11 },
  loyaltyPerkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  loyaltyPerkChip: {
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  loyaltyPerkText: { fontFamily: fonts.bold, color: '#065F46', fontSize: 11.5 },
  loyaltyBadgeChip: {
    borderRadius: radii.md,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  loyaltyBadgeTitle: { fontFamily: fonts.bold, color: '#92400E', fontSize: 11.5 },
  loyaltyBadgeSub: { fontFamily: fonts.medium, color: '#B45309', fontSize: 10.5 },
  hint: { fontFamily: fonts.regular, color: p.onSurfaceVariant, fontSize: 12, lineHeight: 17 },
  unlockedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#F0FDF4',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  unlockedText: {
    flex: 1,
    fontFamily: fonts.bold,
    color: '#047857',
    fontSize: 12.5,
    lineHeight: 17,
  },
  tierBentoRow: { flexDirection: 'row', gap: 8 },
  tierTile: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E5ECE7',
    backgroundColor: '#FAFCFA',
    padding: 11,
    gap: 3,
  },
  tierTileActive: { borderColor: '#6EE7B7', backgroundColor: '#ECFDF5' },
  tierTileTag: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
    color: p.onSurfaceVariant,
  },
  tierTileTagActive: { color: '#065F46' },
  tierTileRate: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  tierTileSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  tierTileCap: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.primary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E5ECE7',
    backgroundColor: '#FAFCFA',
    padding: 11,
  },
  tierRowActive: { borderColor: '#A7F3D0', backgroundColor: '#F0FDF4' },
  tierTitle: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 12.5, flexShrink: 1 },
  tierTitleActive: { color: '#065F46' },
  tierDesc: { fontFamily: fonts.regular, color: p.onSurfaceVariant, fontSize: 11.5, lineHeight: 16 },
  walletStatsRow: { flexDirection: 'row', gap: 8 },
  walletStat: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: '#F4F8F5',
    borderRadius: radii.md,
    padding: 10,
    gap: 2,
  },
  walletStatValue: {
    fontFamily: fonts.extrabold,
    color: p.onSurface,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  walletStatLabel: {
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    fontSize: 9.5,
    letterSpacing: 0.5,
  },
  historyList: { gap: 0 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF1EF',
  },
  historyTitle: { fontFamily: fonts.semibold, color: p.onSurface, fontSize: 12.5 },
  historyMeta: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11, marginTop: 1 },
  historyAmount: {
    fontFamily: fonts.extrabold,
    color: p.primary,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  ruleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  ruleDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: p.primary,
    marginTop: 6,
  },
  ruleText: { flex: 1, fontFamily: fonts.regular, color: p.onSurfaceVariant, fontSize: 12.5, lineHeight: 18 },
  linkRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    paddingHorizontal: 12,
  },
  linkText: { flex: 1, fontFamily: fonts.bold, color: p.primary, fontSize: 13 },
  footNote: {
    fontFamily: fonts.regular,
    color: p.onSurfaceVariant,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 8,
    paddingTop: 2,
  },
  referralTicket: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.lg,
    backgroundColor: '#F0FDF4',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#34D399',
  },
  referralTicketLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 1,
    color: '#065F46',
  },
  referralCode: {
    fontFamily: fonts.extrabold,
    color: '#051610',
    fontSize: 26,
    letterSpacing: 2.5,
    fontVariant: ['tabular-nums'],
  },
  referralTicketHint: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: '#047857',
  },
  referralActionBtn: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.md,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
  },
  referralActionText: { fontFamily: fonts.bold, color: p.primary, fontSize: 12.5 },
  referralInput: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F6F4',
    paddingHorizontal: 14,
    fontFamily: fonts.bold,
    fontSize: 15,
    letterSpacing: 1,
    color: p.onSurface,
  },
});
