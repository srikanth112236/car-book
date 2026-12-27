import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ChevronRight, Ticket } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api } from '../../api/client';
import { useRewardsSnapshotQuery } from '../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../hooks/useRewardsSync';
import {
  discountProgress,
  formatSavingsAmount,
  monthlyProgress,
  monthlySavedTotalPaise,
  walletSummary,
  type CustomerRewardsView,
} from '../../lib/savings-view';
import { colors, fonts, radii } from '../../theme/tokens';
import { CardSkeleton } from '../Skeleton';
import { DiscountStampRow } from '../engagement/DiscountStampRow';

const p = colors.light;
const OBSIDIAN = '#062318';
const dateFmt = new Intl.DateTimeFormat('en-IN');

function formatPeriodEnd(value?: string): string {
  if (!value) return 'renewal';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'renewal' : dateFmt.format(date);
}

type PassResponse = {
  enabled?: boolean;
  pricePaise?: number;
  plan?: { pricePaise?: number };
  status?: string;
  active?: boolean;
  periodEnd?: string;
  trial?: {
    eligible?: boolean;
    claimed?: boolean;
    active?: boolean;
    status?: string;
    trialDays?: number;
    pricePaise?: number;
    periodEnd?: string;
  };
  monthlyCapRides?: number;
  feeWaivedRidesLimit?: number;
};

export const HomeLoyaltyCard = memo(function HomeLoyaltyCard() {
  useRewardsSync('customer');

  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );

  const passQuery = useQuery({
    queryKey: ['portal-pass'],
    queryFn: () => api<PassResponse>('/portal/pass').catch(() => null),
    staleTime: 60_000,
  });

  const rewards = rewardsQuery.data;
  const discount = rewards?.discount;
  const discountView = discountProgress(discount);
  const legacyProgress = monthlyProgress(rewards);
  const savingsProgress = discount ? discountView : legacyProgress;
  const savedThisMonth = discount
    ? discountView.appliedThisMonthPaise
    : monthlySavedTotalPaise(rewards);
  const walletView = walletSummary(rewards?.wallet);
  const nextDiscountPct =
    discount?.rateBps && discount.rateBps > 0
      ? `${Math.round(discount.rateBps / 100)}% off`
      : 'a discount';

  const passData = passQuery.data;
  const passFeatureEnabled = passData?.enabled !== false;
  const passPriceRaw = Number(passData?.pricePaise);
  const passPricePaise = Number.isFinite(passPriceRaw) && passPriceRaw > 0 ? passPriceRaw : 9900;
  const passPlanPriceRaw = Number(passData?.plan?.pricePaise);
  const passMonthlyPricePaise =
    Number.isFinite(passPlanPriceRaw) && passPlanPriceRaw > 0 ? passPlanPriceRaw : passPricePaise;
  const passCapRaw = Number(passData?.monthlyCapRides ?? passData?.feeWaivedRidesLimit);
  const passFeeRides = Number.isFinite(passCapRaw) && passCapRaw > 0 ? passCapRaw : 40;
  const passTrial = passData?.trial;
  const passActive = passData?.active === true;
  const passIsTrial = passActive && passTrial?.active === true;
  const passTrialEligible = passTrial?.eligible === true && !passActive;

  const passTitle = passIsTrial
    ? 'Kwiqdo Pass · Trial'
    : passActive
      ? 'Kwiqdo Pass · Active'
      : passTrialEligible
        ? `Pass · ${passTrial?.trialDays ?? 7}d for ${formatInrPaise(passTrial?.pricePaise ?? 100)}`
        : `Kwiqdo Pass · ${formatInrPaise(passMonthlyPricePaise)}/mo`;

  const passSub = passIsTrial
    ? `Until ${formatPeriodEnd(passTrial?.periodEnd)} · 5%–10% off`
    : passActive
      ? `Until ${formatPeriodEnd(passData?.periodEnd)} · ${passFeeRides} fee-free`
      : `5%–10% off + ${passFeeRides} fee-waived rides`;

  const handleOpenRewards = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    router.push('/rewards');
  };

  const handleOpenPass = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    router.push('/pass');
  };

  const showPassRow = passFeatureEnabled || passActive;

  if (rewardsQuery.isLoading && !rewards) {
    return <CardSkeleton lines={3} />;
  }

  if (!rewards && !showPassRow) {
    return null;
  }

  const chipText = discount
    ? discountView.nextRideEligible
      ? `Next: ${nextDiscountPct}`
      : discountView.nextEligibleRideOrdinal
        ? `Ride #${discountView.nextEligibleRideOrdinal}`
        : `${formatSavingsAmount(discountView.monthlyRemainingPaise)} left`
    : rewards?.nextRideCashbackPaise
      ? `−${formatSavingsAmount(rewards.nextRideCashbackPaise)}`
      : rewards?.wallet && walletView.ridesRemaining > 0
        ? `${walletView.ridesRemaining} left`
        : null;

  return (
    <View style={styles.card}>
      {rewards ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open savings and ride discounts"
          onPress={handleOpenRewards}
          style={({ pressed }) => [styles.topSection, pressed && styles.pressed]}
        >
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Text style={styles.eyebrow}>YOUR SAVINGS</Text>
              <View style={styles.amountRow}>
                <Text style={styles.amount} numberOfLines={1}>
                  {formatSavingsAmount(savedThisMonth)}
                </Text>
                <Text style={styles.ridesCount}>
                  {Number((discount ? discountView.completedRides : rewards.ridesCount) ?? 0)} rides
                </Text>
              </View>
            </View>
            <View style={styles.rewardsLink}>
              <Text style={styles.rewardsLinkText}>Rewards</Text>
              <ChevronRight color={p.primary} size={13} strokeWidth={2.6} />
            </View>
          </View>

          <View
            style={styles.track}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: savingsProgress.pct }}
          >
            <View
              style={[
                styles.fill,
                { width: `${Math.max(savingsProgress.pct > 0 ? 4 : 0, savingsProgress.pct)}%` },
                savingsProgress.pct >= 100 && styles.fillComplete,
              ]}
            />
          </View>

          <View style={styles.metaRow}>
            <Text style={styles.metaText} numberOfLines={1}>
              {savingsProgress.headline}
            </Text>
            {chipText ? <Text style={styles.metaBadge}>{chipText}</Text> : null}
          </View>

          {discount && discountView.completedRides > 0 ? (
            <View style={styles.stampWrap} testID="home-discount-stamps">
              <DiscountStampRow
                completedRides={discountView.completedRides}
                passActive={discount.passActive === true}
              />
            </View>
          ) : null}
        </Pressable>
      ) : null}

      {showPassRow ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={passTitle}
          onPress={handleOpenPass}
          style={({ pressed }) => [
            styles.passBar,
            passTrialEligible ? styles.passBarDark : styles.passBarLight,
            pressed && styles.pressed,
          ]}
        >
          <View style={[styles.passIcon, passTrialEligible && styles.passIconDark]}>
            <Ticket
              color={passTrialEligible ? '#34D399' : p.primary}
              size={14}
              strokeWidth={2.4}
            />
          </View>
          <View style={styles.passCopy}>
            <Text
              style={[styles.passTitle, passTrialEligible && styles.passTitleLight]}
              numberOfLines={1}
            >
              {passTitle}
            </Text>
            <Text
              style={[styles.passSub, passTrialEligible && styles.passSubLight]}
              numberOfLines={1}
            >
              {passSub}
            </Text>
          </View>
          <ChevronRight
            color={passTrialEligible ? '#34D399' : '#64748B'}
            size={16}
            strokeWidth={2.4}
          />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  topSection: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 11,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: { flex: 1, gap: 1 },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: '#64748B',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 7,
  },
  amount: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    letterSpacing: -0.5,
    color: OBSIDIAN,
    fontVariant: ['tabular-nums'],
  },
  ridesCount: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#64748B',
    fontVariant: ['tabular-nums'],
  },
  rewardsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
  },
  rewardsLinkText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.primary,
  },
  track: {
    height: 5,
    borderRadius: 3,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  fillComplete: {
    backgroundColor: p.primary,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: '#475569',
  },
  metaBadge: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#065F46',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
    overflow: 'hidden',
  },
  stampWrap: { marginTop: 2 },
  passBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  passBarLight: { backgroundColor: '#F8FAFC' },
  passBarDark: { backgroundColor: OBSIDIAN, borderTopColor: OBSIDIAN },
  passIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  passIconDark: { backgroundColor: 'rgba(16, 185, 129, 0.16)' },
  passCopy: { flex: 1, gap: 1 },
  passTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#0F172A',
  },
  passTitleLight: { color: '#FFFFFF' },
  passSub: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#64748B',
  },
  passSubLight: { color: 'rgba(226, 232, 240, 0.8)' },
  pressed: { opacity: 0.84 },
});
