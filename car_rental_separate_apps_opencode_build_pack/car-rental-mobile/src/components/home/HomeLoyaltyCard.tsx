import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ChevronRight, Gift, Ticket } from 'lucide-react-native';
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
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';
import { CardSkeleton } from '../Skeleton';
import { DiscountStampRow } from '../engagement/DiscountStampRow';

const p = colors.light;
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
    ? 'Kwiqdo Pass · Trial active'
    : passActive
      ? 'Kwiqdo Pass · Active'
      : passTrialEligible
        ? `Try Pass: ${passTrial?.trialDays ?? 7} days for ${formatInrPaise(passTrial?.pricePaise ?? 100)}`
        : `Kwiqdo Pass · ${formatInrPaise(passMonthlyPricePaise)}/mo`;

  const passSub = passIsTrial
    ? `Until ${formatPeriodEnd(passTrial?.periodEnd)} · 5%–10% off`
    : passActive
      ? `Until ${formatPeriodEnd(passData?.periodEnd)} · ${passFeeRides} fee-waived rides`
      : `5%–10% off every ride + ${passFeeRides} fee-waived rides`;

  const handleOpenRewards = () => {
    void Haptics.selectionAsync();
    router.push('/rewards');
  };

  const handleOpenPass = () => {
    void Haptics.selectionAsync();
    router.push('/pass');
  };

  const showPassRow = passFeatureEnabled || passActive;

  if (rewardsQuery.isLoading && !rewards) {
    return <CardSkeleton lines={3} />;
  }

  if (!rewards && !showPassRow) {
    return null;
  }

  return (
    <View style={styles.card}>
      {rewards ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open savings and ride discounts"
          onPress={handleOpenRewards}
          style={({ pressed }) => [styles.sectionBtn, pressed && styles.pressed]}
        >
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <Gift color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={styles.titleWrap}>
              <Text style={styles.eyebrow}>YOUR SAVINGS</Text>
              <Text style={styles.heroValue} numberOfLines={1}>
                {formatSavingsAmount(savedThisMonth)}
                <Text style={styles.heroSub}>
                  {' '}
                  · {Number((discount ? discountView.completedRides : rewards.ridesCount) ?? 0)}{' '}
                  rides
                </Text>
              </Text>
            </View>
            <View style={styles.linkPill}>
              <Text style={styles.linkText}>Rewards</Text>
              <ChevronRight color={p.primary} size={13} strokeWidth={2.5} />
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
                { width: `${savingsProgress.pct}%` },
                savingsProgress.pct >= 100 && styles.fillComplete,
              ]}
            />
          </View>

          <View style={styles.footRow}>
            <Text style={styles.meta} numberOfLines={1}>
              {savingsProgress.headline}
            </Text>
            {discount ? (
              <View style={styles.chip}>
                <Text style={styles.chipText}>
                  {discountView.nextRideEligible
                    ? `Next: ${nextDiscountPct}`
                    : discountView.nextEligibleRideOrdinal
                      ? `Ride #${discountView.nextEligibleRideOrdinal}`
                      : `${formatSavingsAmount(discountView.monthlyRemainingPaise)} left`}
                </Text>
              </View>
            ) : rewards.nextRideCashbackPaise ? (
              <View style={styles.chip}>
                <Text style={styles.chipText}>
                  −{formatSavingsAmount(rewards.nextRideCashbackPaise)}
                </Text>
              </View>
            ) : rewards.wallet && walletView.ridesRemaining > 0 ? (
              <View style={styles.chip}>
                <Text style={styles.chipText}>
                  {walletView.ridesRemaining} left
                </Text>
              </View>
            ) : null}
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
        onPress={handleOpenPass}
        style={({ pressed }) => [
          styles.passRow,
          passTrialEligible && styles.passRowHighlight,
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.passIconBox, passTrialEligible && styles.passIconBoxHighlight]}>
          <Ticket color={passTrialEligible ? p.primary : p.onPrimary} size={15} strokeWidth={2.2} />
        </View>
        <View style={styles.titleWrap}>
          <Text style={[styles.passTitle, passTrialEligible && styles.passTitleHighlight]} numberOfLines={1}>
            {passTitle}
          </Text>
          <Text style={[styles.passSub, passTrialEligible && styles.passSubHighlight]} numberOfLines={1}>
            {passSub}
          </Text>
        </View>
        <ChevronRight
          color={passTrialEligible ? p.onPrimary : p.primary}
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
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 12,
    gap: 10,
  },
  sectionBtn: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  skeletonCol: { flex: 1, gap: 6 },
  iconBox: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: { flex: 1, gap: 1 },
  eyebrow: {
    fontFamily: fonts.bold,
    fontSize: 11,
    letterSpacing: 0.8,
    color: p.onSurfaceVariant,
  },
  heroValue: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.2,
  },
  heroSub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurfaceVariant,
  },
  linkPill: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
  },
  linkText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  track: {
    height: 5,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerHigh,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radii.full, backgroundColor: p.primary },
  fillComplete: { backgroundColor: p.primaryContainer },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  meta: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  chip: {
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  chipText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  stampWrap: {
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: p.outlineVariant,
  },
  passRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  passRowHighlight: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  passIconBox: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passIconBoxHighlight: { backgroundColor: p.surfaceContainerLowest },
  passTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  passTitleHighlight: { color: p.onPrimary },
  passSub: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  passSubHighlight: { color: p.onPrimaryContainer },
  pressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
});
