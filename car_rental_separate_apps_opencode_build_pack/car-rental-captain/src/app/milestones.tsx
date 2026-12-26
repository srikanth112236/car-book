import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  Gift,
  RefreshCw,
  Sparkles,
  Target,
  Wallet,
} from 'lucide-react-native';
import { memo, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api } from '../api/client';
import { FreeDayActivateSheet } from '../components/ui/FreeDayActivateSheet';
import { LoyaltyPerksModal } from '../components/milestones/LoyaltyPerksModal';
import { MilestoneDetailModal } from '../components/milestones/MilestoneDetailModal';
import { PayoutVerificationBadge } from '../components/KycStatusBadges';
import { MascotStage } from '../components/ui/MascotStage';
import {
  PrimaryButton,
  SecondaryButton,
  StatusPill,
} from '../components/ui/Primitives';
import { SkeletonBlock } from '../components/ui/SkeletonBlock';
import { ASSETS_3D } from '../constants/assets3d';
import { useRewardsSnapshotQuery } from '../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../hooks/useRewardsSync';
import {
  clampRewardPct,
  commissionNextTripLabel,
  commissionSlabProgress,
  formatCommissionRate,
  formatResetCountdownUntil,
  formatRewardAmount,
  formatRuleProgressLabel,
  freeDayExpiryLabel,
  grantStatusLabel,
  partitionRulesByCategory,
  ruleGateStatus,
  slabRangeLabel,
  summarizeFreeDayWallet,
  type FreeDayWalletView,
  type RewardGrantView,
  type RewardRuleProgressView,
  type RewardSnapshotView,
} from '../lib/rewards-view';
import { formatRewardsAsOf } from '../lib/rewardsSync';
import {
  loyaltyProgressHeadline,
  loyaltyProgressMeta,
  loyaltyTierLabel,
  loyaltyTierTone,
  type LoyaltySnapshot,
} from '../lib/loyalty-view';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type TabKey = 'daily' | 'weekly' | 'monthly' | 'long_term' | 'wallet';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'long_term', label: 'Long-term' },
  { key: 'wallet', label: 'Wallet' },
];

const EMPTY_RULES: RewardRuleProgressView[] = [];

type IncentiveEntry = {
  entryId: string;
  amountPaise?: number;
  amount?: number;
  description?: string;
  createdAt?: string;
};

type GrantHistoryResponse = {
  items?: RewardGrantView[];
  total?: number;
  page?: number;
  limit?: number;
};

function humanizeCode(code?: string): string {
  const raw = String(code ?? '').trim();
  if (!raw) return 'Reward unlocked';
  return raw
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function formatShortDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return SHORT_DATE_FMT.format(date);
}

const RuleProgressCard = memo(function RuleProgressCard({
  rule,
  nowMs,
  reduceMotion,
  onPress,
}: {
  rule: RewardRuleProgressView;
  nowMs: number;
  reduceMotion: boolean;
  index: number;
  onPress: () => void;
}) {
  const pct = clampRewardPct(rule.progressPct);
  const achieved = Boolean(rule.achieved);
  const resetLabel = formatResetCountdownUntil(rule.resetsAt, nowMs);
  const grantLabel = rule.grantStatus ? grantStatusLabel(rule.grantStatus) : '';
  const gate = ruleGateStatus(rule);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${rule.title}, ${formatRuleProgressLabel(rule)}, tap for progress badge`}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
    >
      <Animated.View
        entering={reduceMotion ? undefined : FadeIn.duration(160)}
        style={[styles.card, achieved && styles.cardAchieved]}
      >
      <View style={styles.cardHead}>
        <View style={[styles.iconBox, achieved && styles.iconBoxDone]}>
          {achieved ? (
            <CheckCircle2 color="#047857" size={18} strokeWidth={2.4} />
          ) : (
            <Target color={p.primary} size={18} strokeWidth={2.2} />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>{rule.title}</Text>
          {rule.description ? <Text style={styles.cardDesc}>{rule.description}</Text> : null}
        </View>
        <StatusPill label={achieved ? 'Achieved' : `${pct}%`} tone={achieved ? 'emerald' : 'neutral'} />
      </View>

      <View
        style={styles.track}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: pct }}
      >
        <View
          style={[
            styles.fill,
            { width: `${pct}%` },
            achieved && styles.fillDone,
          ]}
        />
      </View>

      <View style={styles.rowBetween}>
        <Text style={styles.progressTxt}>{formatRuleProgressLabel(rule)}</Text>
        <Text style={styles.rewardTxt}>{formatRewardAmount(rule)}</Text>
      </View>

      {gate ? (
        <View style={[styles.gateBox, !gate.met && styles.gateBoxFailed]}>
          <Text style={[styles.gateTitle, !gate.met && styles.gateTitleFailed]}>
            {gate.met ? 'Anti-gaming gates eligible' : gate.failureLabel || 'Anti-gaming gate not met'}
          </Text>
          {gate.acceptanceLabel ? (
            <Text style={styles.gateTxt}>{gate.acceptanceLabel}</Text>
          ) : null}
          {gate.cancelLabel ? <Text style={styles.gateTxt}>{gate.cancelLabel}</Text> : null}
        </View>
      ) : null}

      <View style={styles.rowBetween}>
        <View style={styles.inlineRow}>
          <Clock color={p.outline} size={12} strokeWidth={2.2} />
          <Text style={styles.metaTxt}>{resetLabel || 'Current period'}</Text>
        </View>
        {grantLabel ? (
          <View style={styles.inlineRow}>
            <CheckCircle2 color="#047857" size={12} strokeWidth={2.4} />
            <Text style={[styles.metaTxt, { color: '#047857' }]}>{grantLabel}</Text>
          </View>
        ) : achieved ? (
          <Text style={styles.metaTxt}>Target met · credit after verification</Text>
        ) : null}
      </View>
      </Animated.View>
    </Pressable>
  );
});

export default function CaptainMilestonesScreen() {
  const { t } = useCaptainI18n();
  const reduceMotion = useReducedMotion();
  const { status: rewardsSyncStatus } = useRewardsSync('captain');
  const [activeTab, setActiveTab] = useState<TabKey>('daily');
  const [ruleFilter, setRuleFilter] = useState<'all' | 'active' | 'done'>('all');
  const [sheetVisible, setSheetVisible] = useState(false);
  const [perksModalVisible, setPerksModalVisible] = useState(false);
  const [selectedRule, setSelectedRule] = useState<RewardRuleProgressView | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') setNowMs(Date.now());
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);

  const snapshotQuery = useRewardsSnapshotQuery<RewardSnapshotView>(
    ['captain-rewards'],
    () => api<RewardSnapshotView>('/rider/rewards'),
  );
  const historyQuery = useQuery({
    queryKey: ['captain-rewards', 'history'],
    queryFn: () =>
      api<GrantHistoryResponse>('/rider/rewards/history?page=1&limit=20').catch(() => ({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
      })),
  });
  const incentivesQuery = useQuery({
    queryKey: ['captain-incentives'],
    queryFn: () =>
      api<IncentiveEntry[]>('/rider/incentives?page=1&limit=20').catch(() => []),
  });
  const loyaltyQuery = useQuery({
    queryKey: ['captain-loyalty'],
    queryFn: () => api<LoyaltySnapshot>('/rider/rides/loyalty').catch(() => null),
    staleTime: 15_000,
  });
  const loyalty = loyaltyQuery.data ?? null;

  const snapshot = snapshotQuery.data;
  const commission = snapshot?.commission;
  const rules = snapshot?.rules ?? EMPTY_RULES;
  const groups = useMemo(() => partitionRulesByCategory(rules), [rules]);
  const freeDays: FreeDayWalletView | undefined = snapshot?.freeDays;
  const freeDaySummary = useMemo(() => summarizeFreeDayWallet(freeDays), [freeDays]);
  const availableCredits = Math.max(
    freeDaySummary.availableCount,
    Number(commission?.freeDayCreditsAvailable ?? 0),
  );
  const freeDayActive = Boolean(freeDays?.activeToday) || Boolean(commission?.freeDayActive);
  const slabProgress = commissionSlabProgress(commission);
  const incentives = Array.isArray(incentivesQuery.data) ? incentivesQuery.data : [];
  const grants = Array.isArray(historyQuery.data?.items)
    ? historyQuery.data!.items!
    : Array.isArray(snapshot?.recentGrants)
      ? snapshot!.recentGrants!
      : [];
  const totalGrants = Math.max(grants.length, Number(historyQuery.data?.total ?? 0));

  const refreshAll = () => {
    setNowMs(Date.now());
    void snapshotQuery.refetch();
    void historyQuery.refetch();
    void incentivesQuery.refetch();
    void loyaltyQuery.refetch();
  };

  const syncLabel =
    rewardsSyncStatus === 'live'
      ? 'Live'
      : rewardsSyncStatus === 'reconnecting'
        ? 'Reconnecting…'
        : 'Offline — pull to refresh';

  const ruleTitleForGrant = (grant: RewardGrantView): string =>
    rules.find((rule) => rule.ruleId === grant.ruleId)?.title || humanizeCode(grant.ruleCode);

  const renderRulesPanel = (list: RewardRuleProgressView[], emptyTitle: string, emptyBody: string) => {
    if (snapshotQuery.isLoading) {
      return (
        <View style={styles.stack}>
          {[0, 1, 2].map((idx) => (
            <View key={idx} style={styles.card}>
              <SkeletonBlock width="65%" height={16} />
              <SkeletonBlock width="90%" height={11} />
              <SkeletonBlock width="100%" height={7} radius={99} />
              <View style={styles.rowBetween}>
                <SkeletonBlock width="38%" height={11} />
                <SkeletonBlock width="22%" height={11} />
              </View>
            </View>
          ))}
        </View>
      );
    }
    const filteredList =
      ruleFilter === 'all'
        ? list
        : ruleFilter === 'done'
          ? list.filter((r) => Boolean(r.achieved))
          : list.filter((r) => !r.achieved);

    if (list.length === 0) {
      return (
        <View style={styles.emptyBox}>
          <Award color={p.primary} size={22} strokeWidth={2} />
          <Text style={styles.emptyTitle}>{emptyTitle}</Text>
          <Text style={styles.emptyText}>{emptyBody}</Text>
        </View>
      );
    }
    return (
      <View style={styles.stack}>
        <View style={styles.ruleFilterRow}>
          {(['all', 'active', 'done'] as const).map((rf) => {
            const active = ruleFilter === rf;
            return (
              <Pressable
                key={rf}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setRuleFilter(rf);
                }}
                style={[styles.ruleFilterChip, active && styles.ruleFilterChipActive]}
              >
                <Text style={[styles.ruleFilterText, active && styles.ruleFilterTextActive]}>
                  {rf === 'all' ? `All (${list.length})` : rf === 'active' ? 'In progress' : 'Done'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {filteredList.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>No targets in this filter.</Text>
          </View>
        ) : (
          filteredList.map((rule, idx) => (
            <RuleProgressCard
              key={rule.ruleId || rule.code}
              rule={rule}
              nowMs={nowMs}
              reduceMotion={Boolean(reduceMotion)}
              index={idx}
              onPress={() => setSelectedRule(rule)}
            />
          ))
        )}
      </View>
    );
  };

  const renderDailyPanel = () => {
    if (snapshotQuery.isLoading) {
      return (
        <View style={styles.stack}>
          <View style={styles.card}>
            <SkeletonBlock width="55%" height={16} />
            <SkeletonBlock width="100%" height={7} radius={99} />
            <SkeletonBlock width="80%" height={11} />
          </View>
          <View style={styles.card}>
            <SkeletonBlock width="60%" height={16} />
            <SkeletonBlock width="100%" height={48} radius={9999} />
          </View>
        </View>
      );
    }
    if (!commission) {
      return (
        <View style={styles.emptyBox}>
          <Target color={p.primary} size={22} strokeWidth={2} />
          <Text style={styles.emptyTitle}>Commission data unavailable</Text>
          <Text style={styles.emptyText}>Pull to refresh to load today&apos;s slab progress.</Text>
        </View>
      );
    }
    const slabs = Array.isArray(commission.slabs) ? commission.slabs : [];
    return (
      <View style={styles.stack}>
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Today&apos;s commission slabs</Text>
              <Text style={styles.cardDesc}>
                {commissionNextTripLabel(commission)}
              </Text>
            </View>
            <StatusPill
              label={
                commission.freeDayActive
                  ? '0% free day'
                  : formatCommissionRate(commission.rateBps)
              }
              tone={commission.freeDayActive ? 'emerald' : 'amber'}
            />
          </View>

          <View style={styles.slabSummaryRow}>
            <View style={styles.slabMetric}>
              <Text style={styles.slabMetricValue}>{Number(commission.todayCount ?? 0)}</Text>
              <Text style={styles.slabMetricLabel}>TRIPS TODAY</Text>
            </View>
            <View style={styles.slabMetricDivider} />
            <View style={styles.slabMetric}>
              <Text style={styles.slabMetricValue}>
                {commission.freeDayActive
                  ? '0%'
                  : formatCommissionRate(commission.rateBps)}
              </Text>
              <Text style={styles.slabMetricLabel}>NEXT TRIP RATE</Text>
            </View>
            <View style={styles.slabMetricDivider} />
            <View style={styles.slabMetric}>
              <Text style={styles.slabMetricValue}>
                {commission.slabNumber ? `#${commission.slabNumber}` : '—'}
              </Text>
              <Text style={styles.slabMetricLabel}>SLAB</Text>
            </View>
          </View>

          <View
            style={styles.track}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: slabProgress.pct }}
          >
            <View
              style={[
                styles.fill,
                { width: `${slabProgress.pct}%` },
                commission.freeDayActive && { backgroundColor: '#047857' },
              ]}
            />
          </View>
          <Text style={styles.progressTxt}>{slabProgress.nextSlabHint}</Text>

          <View style={styles.ladder}>
            {slabs.map((tier) => {
              const active = Boolean(tier.current);
              return (
                <View
                  key={tier.slab}
                  style={[styles.ladderChip, active && styles.ladderChipActive]}
                >
                  <Text style={[styles.ladderRange, active && styles.ladderTextActive]}>
                    {slabRangeLabel(tier)}
                  </Text>
                  <Text style={[styles.ladderRate, active && styles.ladderTextActive]}>
                    {formatCommissionRate(tier.rateBps)}
                  </Text>
                </View>
              );
            })}
          </View>

          <View style={styles.inlineRow}>
            <Clock color={p.outline} size={12} strokeWidth={2.2} />
            <Text style={styles.metaTxt}>
              {formatResetCountdownUntil(snapshot?.nextResetAt, nowMs) || 'Resets at IST midnight'}
              {' · '}Marginal per trip — later trips today move to lower commission slabs.
            </Text>
          </View>
        </View>

        {freeDayActive ? (
          <View style={styles.freeDayActiveBox}>
            <View style={styles.iconBoxDone}>
              <CheckCircle2 color="#047857" size={20} strokeWidth={2.4} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.freeDayTitle}>Commission-free day active</Text>
              <Text style={styles.freeDaySub}>
                0% commission on every trip today
                {freeDaySummary.savedTodayPaise > 0
                  ? ` · ${formatInrPaise(freeDaySummary.savedTodayPaise)} saved so far`
                  : ''}
                .
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open free-day wallet"
              onPress={() => router.push('/rewards/free-day')}
              style={({ pressed }) => [styles.arrowBtn, pressed && styles.pressed]}
            >
              <ChevronRight color="#047857" size={18} strokeWidth={2.4} />
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.iconBox}>
                <Gift color={p.primary} size={18} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Activate a commission-free day</Text>
                <Text style={styles.cardDesc}>
                  Covers every trip you complete today at 0% · earlier trips refunded
                </Text>
              </View>
              <StatusPill
                label={`${availableCredits} left`}
                tone={availableCredits > 0 ? 'emerald' : 'neutral'}
              />
            </View>
            {availableCredits > 0 ? (
              <PrimaryButton
                label="Activate today → 0% commission"
                onPress={() => setSheetVisible(true)}
              />
            ) : (
              <>
                <Text style={styles.hint}>
                  No free-day credits yet. Hit your weekly volume and monthly consistency
                  milestones to earn credits — credits expire 90 days after they are granted.
                </Text>
                <SecondaryButton
                  label="View monthly targets"
                  onPress={() => setActiveTab('monthly')}
                />
              </>
            )}
          </View>
        )}
      </View>
    );
  };

  const renderWalletPanel = () => {
    const usedDays = freeDaySummary.usedDays.slice(0, 4);
    return (
      <View style={styles.stack}>
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={[styles.iconBox, freeDayActive && styles.iconBoxDone]}>
              <Gift color={freeDayActive ? '#047857' : p.primary} size={18} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Free-day credits</Text>
              <Text style={styles.cardDesc}>
                {freeDayActive
                  ? 'Active today · 0% commission'
                  : availableCredits > 0
                    ? `${availableCredits} available · ${freeDayExpiryLabel(freeDaySummary.nextExpiresAt, nowMs)}`
                    : 'No credits available'}
              </Text>
            </View>
            <StatusPill
              label={freeDayActive ? 'Active today' : `${availableCredits} available`}
              tone={freeDayActive || availableCredits > 0 ? 'emerald' : 'neutral'}
            />
          </View>

          <View style={styles.walletStatsRow}>
            <View style={styles.walletStat}>
              <Text style={styles.walletStatValue}>
                {formatInrPaise(freeDaySummary.totalSavedPaise)}
              </Text>
              <Text style={styles.walletStatLabel}>COMMISSION SAVED</Text>
            </View>
            <View style={styles.walletStat}>
              <Text style={styles.walletStatValue}>{freeDaySummary.usedDays.length}</Text>
              <Text style={styles.walletStatLabel}>FREE DAYS USED</Text>
            </View>
          </View>

          {usedDays.length > 0 ? (
            <View style={styles.usedList}>
              {usedDays.map((day) => (
                <View key={day.key} style={styles.usedRow}>
                  <Text style={styles.usedDate}>{day.istDate}</Text>
                  <Text style={styles.usedSaved}>
                    saved {formatInrPaise(day.savedPaise)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.hint}>No free days used yet.</Text>
          )}

          {!freeDayActive && availableCredits > 0 ? (
            <PrimaryButton
              label="Activate today → 0% commission"
              onPress={() => setSheetVisible(true)}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open free-day wallet"
            onPress={() => router.push('/rewards/free-day')}
            style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
          >
            <Wallet color={p.primary} size={16} strokeWidth={2.2} />
            <Text style={styles.linkRowText}>Open free-day wallet &amp; history</Text>
            <ChevronRight color={p.primary} size={16} strokeWidth={2.4} />
          </Pressable>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Award color={p.primary} size={18} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Unlocked rewards</Text>
              <Text style={styles.cardDesc}>
                {totalGrants > 0 ? `${totalGrants} recorded on server` : 'Server-verified unlocks'}
              </Text>
            </View>
          </View>
          {historyQuery.isLoading ? (
            <View style={{ gap: 8 }}>
              <SkeletonBlock width="80%" height={13} />
              <SkeletonBlock width="60%" height={13} />
            </View>
          ) : grants.length === 0 ? (
            <Text style={styles.hint}>
              No rewards unlocked yet. Progress on weekly, monthly and long-term targets updates
              automatically after every completed trip.
            </Text>
          ) : (
            <View style={styles.grantList}>
              {grants.slice(0, 10).map((grant) => {
                const grantDate = grant.grantedAt || grant.createdAt;
                return (
                  <View key={grant.grantId} style={styles.grantRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.grantTitle}>{ruleTitleForGrant(grant)}</Text>
                      <Text style={styles.grantMeta}>
                        {grant.periodKey || grant.periodType || ''}
                        {grantDate ? ` · ${formatShortDate(grantDate)}` : ''}
                      </Text>
                    </View>
                    <View style={styles.grantRight}>
                      <Text style={styles.grantAmount}>
                        {formatRewardAmount({
                          rewardType: grant.rewardType,
                          rewardValuePaise: grant.rewardValuePaise,
                          rewardDays: grant.rewardDays,
                        })}
                      </Text>
                      <Text style={styles.grantStatus}>{grantStatusLabel(grant.status)}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Wallet color={p.primary} size={18} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Credited incentives</Text>
              <Text style={styles.cardDesc}>Real bonus credits from your ledger</Text>
            </View>
            <StatusPill label={`${incentives.length}`} tone="neutral" />
          </View>
          {incentives.length === 0 ? (
            <Text style={styles.hint}>
              No bonus payouts credited yet. Weekly and monthly bonuses appear here once credited.
            </Text>
          ) : (
            <View style={styles.grantList}>
              {incentives.map((entry) => {
                const amountPaise =
                  entry.amountPaise !== undefined
                    ? Number(entry.amountPaise)
                    : Math.round(Number(entry.amount ?? 0) * 100);
                return (
                  <View key={entry.entryId} style={styles.grantRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.grantTitle}>
                        {entry.description || 'Milestone bonus'}
                      </Text>
                      {entry.createdAt ? (
                        <Text style={styles.grantMeta}>{formatShortDate(entry.createdAt)}</Text>
                      ) : null}
                    </View>
                    <Text style={styles.incentiveAmount}>+{formatInrPaise(amountPaise)}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={6}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={18} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('milestonesTitle')}</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            IST · {syncLabel}
            {snapshot ? ` · ${formatRewardsAsOf(snapshot.asOf)}` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh rewards"
          hitSlop={6}
          disabled={snapshotQuery.isRefetching}
          onPress={refreshAll}
          style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
        >
          {snapshotQuery.isRefetching ? (
            <ActivityIndicator color={p.primary} size="small" />
          ) : (
            <RefreshCw color={p.primary} size={16} strokeWidth={2.3} />
          )}
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={snapshotQuery.isRefetching && !snapshotQuery.isLoading}
            onRefresh={refreshAll}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {snapshotQuery.error && !snapshot ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Could not load rewards</Text>
            <Text style={styles.errorText}>{(snapshotQuery.error as Error).message}</Text>
            <PrimaryButton label="Retry" onPress={() => void snapshotQuery.refetch()} />
          </View>
        ) : null}

        {/* Merged Dark Emerald Hero Card (Total Rewards + Inline Trips & Credits) */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeIn.duration(180)}
          style={styles.heroCard}
        >
          <View style={styles.heroTop}>
            <View style={styles.heroTitleCol}>
              <View style={styles.heroBadge}>
                <Sparkles color="#FCD34D" size={12} strokeWidth={2.3} />
                <Text style={styles.heroBadgeText}>CAPTAIN REWARDS</Text>
              </View>
              {snapshotQuery.isLoading && !snapshot ? (
                <View style={styles.heroSkelWrap}>
                  <SkeletonBlock width="60%" height={26} />
                  <SkeletonBlock width="78%" height={11} />
                </View>
              ) : (
                <>
                  <Text style={styles.heroMetric}>
                    {formatInrPaise(snapshot?.totalEarnedPaise ?? 0)}
                  </Text>
                  <Text style={styles.heroBreakdown} numberOfLines={1}>
                    {formatInrPaise(snapshot?.bonusEarnedPaise ?? 0)} bonus ·{' '}
                    {formatInrPaise(snapshot?.commissionSavedPaise ?? 0)} saved
                  </Text>
                </>
              )}
            </View>
            <MascotStage
              source={ASSETS_3D.mascot.trophy ?? ASSETS_3D.parcel.confirmedMascot}
              preset="float"
              size={48}
              onPress={refreshAll}
              accessibilityLabel="Pilot rewards trophy mascot"
              testID="captain-rewards-mascot"
            />
          </View>

          <View style={styles.heroStatsBar}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setActiveTab('daily')}
              style={styles.heroStatItem}
            >
              <Text style={styles.heroStatVal}>
                {snapshotQuery.isLoading && !snapshot ? '—' : Number(commission?.todayCount ?? 0)}
              </Text>
              <Text style={styles.heroStatLbl}>
                {commission
                  ? commission.freeDayActive
                    ? 'TRIPS · 0% FREE'
                    : `TRIPS · ${formatCommissionRate(commission.rateBps)}`
                  : 'TRIPS TODAY'}
              </Text>
            </Pressable>
            <View style={styles.heroStatDivider} />
            <Pressable
              accessibilityRole="button"
              onPress={() => setActiveTab('wallet')}
              style={styles.heroStatItem}
            >
              <Text style={styles.heroStatVal}>
                {snapshotQuery.isLoading && !snapshot ? '—' : availableCredits}
              </Text>
              <Text style={styles.heroStatLbl}>
                {freeDayActive ? 'FREE DAY ON' : 'FREE CREDITS'}
              </Text>
            </Pressable>
          </View>
        </Animated.View>

        <View style={styles.badgeStrip}>
          <PayoutVerificationBadge showIdentity onPress={() => router.push('/kyc')} />
        </View>

        {/* Ultra-Compact Loyalty Progress Bar (all streaks, perks & badges in Modal) */}
        {loyalty ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeIn.duration(160)}
            style={styles.loyaltyCompactCard}
            testID="captain-loyalty-card"
          >
            <View style={styles.loyaltyCompactTop}>
              <StatusPill label={loyaltyTierLabel(loyalty.tier)} tone={loyaltyTierTone(loyalty.tier.code)} />
              <Text style={styles.loyaltyCompactHeadline} numberOfLines={1}>
                {loyaltyProgressHeadline(loyalty.tierProgress)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="View loyalty streaks, perks and badges"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setPerksModalVisible(true);
                }}
                hitSlop={6}
                style={({ pressed }) => [styles.viewPerksBtn, pressed && styles.pressed]}
              >
                <Eye color={p.primary} size={14} strokeWidth={2.4} />
                <Text style={styles.viewPerksText}>View</Text>
              </Pressable>
            </View>
            <View style={styles.loyaltyBarRow}>
              <View
                style={[styles.track, styles.flexOne]}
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
              <Text style={styles.meta}>{loyaltyProgressMeta(loyalty.tierProgress)}</Text>
            </View>
          </Animated.View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabRow}
          accessibilityRole="tablist"
        >
          {TABS.map((tab) => {
            const selected = activeTab === tab.key;
            const count =
              tab.key === 'weekly'
                ? groups.weekly.length
                : tab.key === 'monthly'
                  ? groups.monthly.length
                  : tab.key === 'long_term'
                    ? groups.longTerm.length
                    : tab.key === 'wallet'
                      ? grants.length
                      : 0;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${tab.label} rewards tab`}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setRuleFilter('all');
                  setActiveTab(tab.key);
                }}
                style={({ pressed }) => [
                  styles.tabPill,
                  selected && styles.tabPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.tabText, selected && styles.tabTextActive]}>
                  {count > 0 ? `${tab.label} (${count})` : tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.qualifyChip}>
          <Clock color="#005D42" size={12} strokeWidth={2.4} />
          <Text style={styles.qualifyChipText}>
            Only non-flagged rides ≥ ₹200 (Cab) / ₹80 (Auto) / ₹60 (Bike) count toward milestones.
          </Text>
        </View>

        <Animated.View
          key={activeTab}
          entering={reduceMotion ? undefined : FadeIn.duration(160)}
          style={styles.panel}
        >
          {activeTab === 'daily'
            ? renderDailyPanel()
            : activeTab === 'weekly'
              ? renderRulesPanel(
                  groups.weekly,
                  'No weekly targets active',
                  'Weekly trip, rating and streak targets appear here when your company program is active.',
                )
              : activeTab === 'monthly'
                ? renderRulesPanel(
                    groups.monthly,
                    'No monthly targets active',
                    'Monthly trip, consistency and quality targets appear here when your company program is active.',
                  )
                : activeTab === 'long_term'
                  ? renderRulesPanel(
                      groups.longTerm,
                      'No long-term targets active',
                      'Quarterly, half-yearly and yearly free-day credit targets appear here when active.',
                    )
                  : renderWalletPanel()}
        </Animated.View>

        <Text style={styles.footNote}>
          Figures come from your server-tracked rewards ledger. Rewards are verified before they are
          credited — pull to refresh or wait for live updates.
        </Text>
      </ScrollView>

      <FreeDayActivateSheet
        visible={sheetVisible}
        availableCount={availableCredits}
        nextExpiresAt={freeDaySummary.nextExpiresAt}
        istDate={freeDays?.istDate}
        onClose={() => setSheetVisible(false)}
      />
      <LoyaltyPerksModal
        visible={perksModalVisible}
        loyalty={loyalty}
        nowMs={nowMs}
        onClose={() => setPerksModalVisible(false)}
      />
      <MilestoneDetailModal
        rule={selectedRule}
        nowMs={nowMs}
        onClose={() => setSelectedRule(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F4F8F5' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flexOne: { flex: 1 },
  heroTitleCol: { flex: 1, gap: 3 },
  heroSkelWrap: { gap: 6, marginTop: 4 },
  heroStatsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  heroStatItem: { flex: 1, alignItems: 'center', gap: 1 },
  heroStatDivider: { width: 1, height: 22, backgroundColor: 'rgba(255,255,255,0.16)' },
  heroStatVal: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroStatLbl: {
    fontFamily: fonts.bold,
    fontSize: 9,
    color: '#A7F3D0',
    letterSpacing: 0.5,
  },
  badgeStrip: { alignItems: 'flex-start' },
  ruleFilterRow: { flexDirection: 'row', gap: 6 },
  ruleFilterChip: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleFilterChipActive: { backgroundColor: '#EBF5F0', borderColor: p.primary },
  ruleFilterText: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  ruleFilterTextActive: { fontFamily: fonts.bold, color: p.primary },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 16 },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 9,
  },
  heroCard: {
    backgroundColor: '#04281D',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.18)',
  },
  loyaltyCompactCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    gap: 7,
  },
  loyaltyCompactTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loyaltyCompactHeadline: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onBackground,
  },
  loyaltyBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  viewPerksBtn: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  viewPerksText: { color: p.primary, fontFamily: fonts.extrabold, fontSize: 11.5 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  heroBadgeText: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  heroLabel: {
    color: captainTheme.emeraldMist,
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
  },
  heroMetric: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 28,
    lineHeight: 32,
    fontVariant: ['tabular-nums'],
  },
  heroBreakdown: { color: '#D1FAE5', fontFamily: fonts.semibold, fontSize: 11.5 },
  heroSub: { color: captainTheme.emeraldMist, fontFamily: fonts.medium, fontSize: 11.5, lineHeight: 16, marginTop: 1 },
  statRow: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    gap: 1,
  },
  statLabel: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  statValue: {
    color: p.onSurface,
    fontFamily: fonts.extrabold,
    fontSize: 21,
    fontVariant: ['tabular-nums'],
  },
  statSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11, lineHeight: 14 },
  tabRow: { gap: 6, paddingVertical: 1, paddingRight: 8 },
  qualifyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  qualifyChipText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: '#005D42',
    lineHeight: 14,
  },
  tabPill: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE4DE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPillActive: {
    backgroundColor: '#EBF5F0',
    borderColor: p.primary,
  },
  tabText: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 11.5 },
  tabTextActive: { color: p.primary, fontFamily: fonts.extrabold },
  panel: { gap: 8 },
  stack: { gap: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    gap: 7,
  },
  cardAchieved: { borderColor: '#6EE7B7', backgroundColor: '#F3FCF7' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxDone: { backgroundColor: '#D1FAE5', borderColor: '#6EE7B7' },
  cardTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 13.5 },
  cardDesc: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11, lineHeight: 15, marginTop: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  track: {
    height: 5,
    borderRadius: 3,
    backgroundColor: '#E6ECE8',
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: p.primary, borderRadius: 3 },
  fillDone: { backgroundColor: '#047857' },
  progressTxt: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  rewardTxt: {
    color: p.primary,
    fontFamily: fonts.extrabold,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  metaTxt: { color: p.onSurfaceVariant, fontFamily: fonts.semibold, fontSize: 10.5 },
  gateBox: {
    borderRadius: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 9,
    paddingVertical: 6,
    gap: 1,
  },
  gateBoxFailed: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  gateTitle: { color: '#047857', fontFamily: fonts.bold, fontSize: 10.5 },
  gateTitleFailed: { color: '#B91C1C' },
  gateTxt: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 10.5 },
  slabSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F6F9F7',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    paddingVertical: 8,
  },
  slabMetric: { flex: 1, alignItems: 'center', gap: 1 },
  slabMetricValue: {
    color: p.onSurface,
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    fontVariant: ['tabular-nums'],
  },
  slabMetricLabel: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.5,
  },
  slabMetricDivider: { width: 1, height: 22, backgroundColor: '#DCE5DE' },
  ladder: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  ladderChip: {
    flex: 1,
    minWidth: 78,
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    backgroundColor: '#F6F9F7',
    paddingVertical: 7,
    paddingHorizontal: 8,
    gap: 1,
  },
  ladderChipActive: { backgroundColor: '#EBF5F0', borderColor: p.primary },
  ladderRange: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 10 },
  ladderRate: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 14, fontVariant: ['tabular-nums'] },
  ladderTextActive: { color: p.primary },
  freeDayActiveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#EBF5F0',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFE0CE',
    padding: 11,
  },
  freeDayTitle: { color: '#065F46', fontFamily: fonts.extrabold, fontSize: 13 },
  freeDaySub: { color: '#047857', fontFamily: fonts.medium, fontSize: 11, lineHeight: 15, marginTop: 1 },
  arrowBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierTitle: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 12, flex: 1 },
  meta: { color: p.onSurfaceVariant, fontFamily: fonts.semibold, fontSize: 10.5 },
  loyaltyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  loyaltyTile: {
    flex: 1,
    minWidth: 110,
    backgroundColor: '#F6F9F7',
    borderRadius: 9,
    padding: 8,
    gap: 1,
  },
  loyaltyTileLabel: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 9, letterSpacing: 0.4 },
  loyaltyTileValue: {
    color: p.onSurface,
    fontFamily: fonts.extrabold,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  loyaltyGrace: { color: '#92400E', fontFamily: fonts.semibold, fontSize: 10.5, lineHeight: 14 },
  loyaltyReset: { color: p.primary, fontFamily: fonts.bold, fontSize: 10.5 },
  loyaltyPerkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  loyaltyPerkChip: {
    borderRadius: 7,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  loyaltyPerkText: { color: '#065F46', fontFamily: fonts.bold, fontSize: 10.5 },
  loyaltyBadgeChip: {
    borderRadius: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  loyaltyBadgeTitle: { color: '#92400E', fontFamily: fonts.bold, fontSize: 10.5 },
  loyaltyBadgeSub: { color: '#B45309', fontFamily: fonts.semibold, fontSize: 10 },
  hint: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11, lineHeight: 15 },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: '#E2E9E4',
  },
  emptyTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 13.5 },
  emptyText: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11.5, textAlign: 'center', lineHeight: 16 },
  walletStatsRow: { flexDirection: 'row', gap: 7 },
  walletStat: {
    flex: 1,
    backgroundColor: '#F6F9F7',
    borderRadius: 9,
    padding: 9,
    gap: 1,
  },
  walletStatValue: {
    color: p.onSurface,
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    fontVariant: ['tabular-nums'],
  },
  walletStatLabel: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 9,
    letterSpacing: 0.4,
  },
  usedList: { gap: 4 },
  usedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  usedDate: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 12 },
  usedSaved: { color: '#047857', fontFamily: fonts.extrabold, fontSize: 12, fontVariant: ['tabular-nums'] },
  linkRow: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#EBF5F0',
    borderRadius: 9,
    paddingHorizontal: 11,
  },
  linkRowText: { flex: 1, color: p.primary, fontFamily: fonts.bold, fontSize: 12.5 },
  grantList: { gap: 0 },
  grantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  grantTitle: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 12.5 },
  grantMeta: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 10.5, marginTop: 1 },
  grantRight: { alignItems: 'flex-end', gap: 1 },
  grantAmount: { color: p.primary, fontFamily: fonts.extrabold, fontSize: 12.5, fontVariant: ['tabular-nums'] },
  grantStatus: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 10 },
  incentiveAmount: { color: '#047857', fontFamily: fonts.extrabold, fontSize: 13, fontVariant: ['tabular-nums'] },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 11,
    gap: 6,
  },
  errorTitle: { color: '#991B1B', fontFamily: fonts.extrabold, fontSize: 13 },
  errorText: { color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 11.5 },
  footNote: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.medium,
    fontSize: 10.5,
    lineHeight: 14,
    textAlign: 'center',
    paddingHorizontal: 6,
    paddingTop: 2,
  },
});
