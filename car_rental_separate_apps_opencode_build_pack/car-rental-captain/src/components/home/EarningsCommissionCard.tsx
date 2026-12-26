import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { ChevronRight, Gift, Navigation, TrendingUp } from 'lucide-react-native';
import { memo, useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  useAnimatedStyle,
  cancelAnimation,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { ASSETS_3D } from '../../constants/assets3d';
import { useCaptainI18n } from '../../lib/language';
import {
  commissionNextTripLabel,
  commissionSlabProgress,
  formatCommissionRate,
  type RewardSnapshotView,
} from '../../lib/rewards-view';
import { formatRewardsAsOf } from '../../lib/rewardsSync';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING_SIZE = 48;
const RING_STROKE = 5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

type EarningsCommissionCardProps = {
  loading?: boolean;
  todayNetPaise: number;
  todayGrossPaise: number;
  todayCommissionPaise: number;
  todayTrips: number;
  fallbackRateBps: number;
  hasFinance: boolean;
  commission: RewardSnapshotView['commission'] | undefined;
  freeDayCredits: number;
  asOf?: string;
  syncStatus: string;
  onOpenEarnings: () => void;
  onOpenTrips: () => void;
  onOpenRewards: () => void;
  onUseFreeDay: () => void;
  onEarnCredits: () => void;
};

export const EarningsCommissionCard = memo(function EarningsCommissionCard({
  loading = false,
  todayNetPaise,
  todayGrossPaise,
  todayCommissionPaise,
  todayTrips,
  fallbackRateBps,
  hasFinance,
  commission,
  freeDayCredits,
  asOf,
  syncStatus,
  onOpenEarnings,
  onOpenTrips,
  onOpenRewards,
  onUseFreeDay,
  onEarnCredits,
}: EarningsCommissionCardProps) {
  const { t } = useCaptainI18n();
  const freeDayActive = Boolean(commission?.freeDayActive);
  const slabProgress = commission ? commissionSlabProgress(commission) : null;
  const pct = Math.max(0, Math.min(100, slabProgress?.pct ?? 0));
  const targetOffset = RING_CIRCUMFERENCE * (1 - pct / 100);

  const animatedOffset = useSharedValue(targetOffset);
  useEffect(() => {
    animatedOffset.value = withTiming(targetOffset, {
      duration: 550,
      easing: Easing.out(Easing.cubic),
    });
  }, [animatedOffset, targetOffset]);

  const ringAnimatedProps = useAnimatedProps(() => ({
    strokeDashoffset: animatedOffset.value,
  }));

  const shimmer = useSharedValue(0.5);
  useEffect(() => {
    if (!loading) {
      cancelAnimation(shimmer);
      return;
    }
    shimmer.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 650, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.45, { duration: 650, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    return () => cancelAnimation(shimmer);
  }, [loading, shimmer]);

  const shimmerStyle = useAnimatedStyle(() => ({
    opacity: shimmer.value,
  }));

  const displayTrips = commission ? Number(commission.todayCount ?? todayTrips) : todayTrips;
  const nextRateLabel = freeDayActive
    ? '0%'
    : commission
      ? formatCommissionRate(commission.rateBps)
      : fallbackRateBps > 0
        ? formatCommissionRate(fallbackRateBps)
        : '—';

  const withHaptic = useCallback((fn: () => void) => {
    return () => {
      void Haptics.selectionAsync().catch(() => {});
      fn();
    };
  }, []);

  if (loading) {
    return (
      <View style={styles.card} accessibilityLabel="Loading today's earnings">
        <View style={styles.heroRow}>
          <View style={styles.heroEarnings}>
            <Animated.View style={[styles.skelThumb, shimmerStyle]} />
            <View style={styles.skelCopy}>
              <Animated.View style={[styles.skelLabel, shimmerStyle]} />
              <Animated.View style={[styles.skelValue, shimmerStyle]} />
            </View>
          </View>
          <Animated.View style={[styles.skelRing, shimmerStyle]} />
        </View>
        <View style={styles.metricStrip}>
          <Animated.View style={[styles.skelChip, shimmerStyle]} />
          <Animated.View style={[styles.skelBreakdown, shimmerStyle]} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      {/* Hero Earnings + Custom 3D Accent / Animated SVG Progress Ring */}
      <View style={styles.heroRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Today's earnings ${formatInrPaise(todayNetPaise)}, open earnings`}
          onPress={withHaptic(onOpenEarnings)}
          style={({ pressed }) => [styles.heroEarnings, pressed && styles.pressed]}
        >
          <View style={styles.heroThumbWrap}>
            <Image
              source={
                freeDayActive ? ASSETS_3D.bonus.payoutSuccess : ASSETS_3D.utility.wallet
              }
              style={styles.heroThumb}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          </View>
          <View style={styles.heroCopy}>
            <Text style={styles.heroLabel} maxFontSizeMultiplier={1.2}>
              {t('todayEarnings').toUpperCase()}
            </Text>
            <Text
              style={styles.heroValue}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
            >
              {formatInrPaise(todayNetPaise)}
            </Text>
          </View>
        </Pressable>

        {/* Animated SVG Slab Progress Ring */}
        {commission && slabProgress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Commission slab progress ${Math.round(pct)} percent, next trip fee ${nextRateLabel}. Tap to open rewards`}
            onPress={withHaptic(onOpenRewards)}
            style={({ pressed }) => [styles.ringWrap, pressed && styles.pressed]}
          >
            <Svg width={RING_SIZE} height={RING_SIZE}>
              <Circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                stroke="#E5EBE6"
                strokeWidth={RING_STROKE}
                fill="none"
              />
              <AnimatedCircle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                stroke={freeDayActive ? '#047857' : p.primary}
                strokeWidth={RING_STROKE}
                strokeDasharray={RING_CIRCUMFERENCE}
                animatedProps={ringAnimatedProps}
                strokeLinecap="round"
                fill="none"
                rotation="-90"
                origin={`${RING_SIZE / 2}, ${RING_SIZE / 2}`}
              />
            </Svg>
            <View style={styles.ringCenter}>
              <Text
                style={[styles.ringValue, freeDayActive && styles.freeText]}
                maxFontSizeMultiplier={1.1}
              >
                {nextRateLabel}
              </Text>
              <Text style={styles.ringSub} maxFontSizeMultiplier={1.1}>
                fee
              </Text>
            </View>
          </Pressable>
        ) : null}
      </View>

      {/* Compact Metric Strip */}
      <View style={styles.metricStrip}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${displayTrips} trips today, open job history`}
          onPress={withHaptic(onOpenTrips)}
          style={({ pressed }) => [styles.miniChip, pressed && styles.pressed]}
        >
          <Navigation color={p.primary} size={13} strokeWidth={2.2} />
          <Text style={styles.miniValue}>{displayTrips}</Text>
          <Text style={styles.miniLabel}>trips</Text>
        </Pressable>

        {!commission ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Fee slab ${nextRateLabel}, open rewards`}
            onPress={withHaptic(onOpenRewards)}
            style={({ pressed }) => [styles.miniChip, styles.miniChipFee, pressed && styles.pressed]}
          >
            <TrendingUp color="#B45309" size={13} strokeWidth={2.2} />
            <Text style={styles.miniValue}>{nextRateLabel}</Text>
            <Text style={styles.miniLabel}>fee</Text>
          </Pressable>
        ) : null}

        {hasFinance ? (
          <Text style={styles.breakdown} numberOfLines={1}>
            Gross {formatInrPaise(todayGrossPaise)} · Fee {formatInrPaise(todayCommissionPaise)}
          </Text>
        ) : null}
      </View>

      {/* Commission Slab Hint + Action */}
      {commission && slabProgress ? (
        <View style={styles.slabSection}>
          <View style={styles.slabHead}>
            <Text style={styles.slabSub} numberOfLines={1}>
              {commissionNextTripLabel(commission)}
              {asOf ? ` · ${formatRewardsAsOf(asOf)}` : ''}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={withHaptic(onOpenRewards)}
              hitSlop={8}
              style={styles.rewardsLink}
            >
              <Text style={styles.rewardsLinkText}>Rewards</Text>
              <ChevronRight color={p.primary} size={14} strokeWidth={2.4} />
            </Pressable>
          </View>

          <View style={styles.foot}>
            <Text style={styles.hint} numberOfLines={2}>
              {slabProgress.nextSlabHint}
              {freeDayCredits > 0 && !freeDayActive
                ? ` · ${freeDayCredits} credit${freeDayCredits === 1 ? '' : 's'}`
                : ''}
            </Text>
            {freeDayActive ? (
              <View style={styles.freeDayActive}>
                <Gift color="#047857" size={14} strokeWidth={2.3} />
                <Text style={styles.freeDayActiveText}>Free day on</Text>
              </View>
            ) : freeDayCredits > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Use a free-day credit today"
                onPress={withHaptic(onUseFreeDay)}
                style={({ pressed }) => [styles.freeDayBtn, pressed && styles.pressed]}
              >
                <Gift color={p.primary} size={14} strokeWidth={2.3} />
                <Text style={styles.freeDayBtnText}>Use free day</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="See how to earn free-day credits"
                onPress={withHaptic(onEarnCredits)}
                style={({ pressed }) => [styles.freeDayBtn, pressed && styles.pressed]}
              >
                <Text style={styles.freeDayBtnText}>Earn credits</Text>
                <ChevronRight color={p.primary} size={14} strokeWidth={2.4} />
              </Pressable>
            )}
          </View>

          {syncStatus !== 'live' ? (
            <Text style={styles.syncNote}>
              {syncStatus === 'reconnecting'
                ? 'Reconnecting live updates…'
                : 'Offline — pull to refresh rewards'}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 13,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 8,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroEarnings: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
  },
  heroThumbWrap: {
    width: 42,
    height: 42,
    borderRadius: 13,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E1E8E2',
    backgroundColor: '#071A14',
  },
  heroThumb: { width: '100%', height: '100%' },
  heroCopy: { flex: 1, gap: 0 },
  heroLabel: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  heroValue: {
    color: p.onBackground,
    fontFamily: fonts.extrabold,
    fontSize: 25,
    lineHeight: 29,
    fontVariant: ['tabular-nums'],
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringValue: {
    color: p.onBackground,
    fontFamily: fonts.extrabold,
    fontSize: 12,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  ringSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 9.5, lineHeight: 11 },
  freeText: { color: '#047857' },
  metricStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  miniChip: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 10,
    borderRadius: radii.full,
  },
  miniChipFee: { backgroundColor: '#FFFBEB' },
  miniValue: {
    color: p.onBackground,
    fontFamily: fonts.extrabold,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  miniLabel: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11 },
  breakdown: {
    flex: 1,
    minWidth: 140,
    color: p.onSurfaceVariant,
    fontFamily: fonts.medium,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  slabSection: {
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
    paddingTop: 7,
    gap: 5,
  },
  slabHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  slabSub: { flex: 1, color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11.5 },
  rewardsLink: { flexDirection: 'row', alignItems: 'center', gap: 1, minHeight: 28 },
  rewardsLinkText: { color: p.primary, fontFamily: fonts.bold, fontSize: 12 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  hint: { flex: 1, color: p.onSurfaceVariant, fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16 },
  freeDayBtn: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
    borderRadius: radii.full,
  },
  freeDayBtnText: { color: p.primary, fontFamily: fonts.bold, fontSize: 12 },
  freeDayActive: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 11,
    borderRadius: radii.full,
  },
  freeDayActiveText: { color: '#047857', fontFamily: fonts.bold, fontSize: 12 },
  syncNote: { color: '#B45309', fontFamily: fonts.semibold, fontSize: 11.5 },
  // Cold-start skeleton styles
  skelThumb: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#E5EBE6' },
  skelCopy: { flex: 1, gap: 6 },
  skelLabel: { width: 96, height: 10, borderRadius: 5, backgroundColor: '#E5EBE6' },
  skelValue: { width: 124, height: 24, borderRadius: 7, backgroundColor: '#E5EBE6' },
  skelRing: { width: RING_SIZE, height: RING_SIZE, borderRadius: RING_SIZE / 2, backgroundColor: '#E5EBE6' },
  skelChip: { width: 78, height: 28, borderRadius: radii.full, backgroundColor: '#E5EBE6' },
  skelBreakdown: { flex: 1, height: 14, borderRadius: 7, backgroundColor: '#E5EBE6' },
});
