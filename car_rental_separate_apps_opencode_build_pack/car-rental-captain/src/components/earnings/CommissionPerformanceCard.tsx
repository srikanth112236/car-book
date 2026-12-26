import { Image } from 'expo-image';
import { memo, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { ASSETS_3D } from '../../constants/assets3d';
import type { CaptainFinanceSummary, CommissionSlabItem } from '../../lib/rider-payment-view';
import { formatCommissionRate } from '../../lib/rewards-view';
import { colors, fonts, radii } from '../../theme/tokens';
import { StatusPill } from '../ui/Primitives';

const p = colors.light;

type CommissionPerformanceCardProps = {
  summary: CaptainFinanceSummary;
  slabPct: number;
  onlineSharePct: number;
  minOnlinePct: number;
  cashBlockReasons: string[];
  rewardsSyncStatus: string;
};

export const CommissionPerformanceCard = memo(function CommissionPerformanceCard({
  summary,
  slabPct,
  onlineSharePct,
  minOnlinePct,
  cashBlockReasons,
  rewardsSyncStatus,
}: CommissionPerformanceCardProps) {
  const clampedSlab = Math.max(0, Math.min(100, slabPct));
  const clampedShare = Math.max(0, Math.min(100, onlineSharePct));
  const shareHealthy = onlineSharePct >= minOnlinePct;

  const slabProgress = useSharedValue(clampedSlab);
  const shareProgress = useSharedValue(clampedShare);

  useEffect(() => {
    slabProgress.value = withTiming(clampedSlab, {
      duration: 500,
      easing: Easing.out(Easing.cubic),
    });
  }, [clampedSlab, slabProgress]);

  useEffect(() => {
    shareProgress.value = withTiming(clampedShare, {
      duration: 500,
      easing: Easing.out(Easing.cubic),
    });
  }, [clampedShare, shareProgress]);

  const slabBarStyle = useAnimatedStyle(() => ({
    width: `${slabProgress.value}%`,
  }));

  const shareBarStyle = useAnimatedStyle(() => ({
    width: `${shareProgress.value}%`,
  }));

  const syncLabel =
    rewardsSyncStatus === 'live'
      ? 'Live'
      : rewardsSyncStatus === 'reconnecting'
        ? 'Reconnecting'
        : 'Offline';
  const slabs = summary.commissionSlabs ?? [];
  const lowestSlab = slabs.reduce<CommissionSlabItem | null>(
    (lowest, slab) => (!lowest || slab.rateBps < lowest.rateBps ? slab : lowest),
    null,
  );
  const lowestSlabHint = lowestSlab
    ? `Lowest marginal slab active today (${formatCommissionRate(lowestSlab.rateBps)}).`
    : 'Lowest marginal slab active today.';

  return (
    <View style={styles.card}>
      {/* Commission Slab Section */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <View style={styles.titleRow}>
            <View style={styles.badgeArtWrap}>
              <Image
                source={ASSETS_3D.utility.streakFlame}
                style={styles.badgeArt}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </View>
            <Text style={styles.title}>Commission Slab #{summary.slabNumber}</Text>
          </View>
          <StatusPill label={formatCommissionRate(summary.rateBps)} tone="emerald" />
        </View>
        <View style={styles.track}>
          <Animated.View style={[styles.fill, slabBarStyle]} />
        </View>
        <Text style={styles.hint}>
          {summary.nextSlabRidesRemaining > 0
            ? `${summary.nextSlabRidesRemaining} more ride${summary.nextSlabRidesRemaining === 1 ? '' : 's'} today to reach next lower slab.`
            : lowestSlabHint}{' '}
          · {syncLabel}
        </Text>
        {(summary.commissionSlabs ?? []).length > 0 ? (
          <View style={styles.slabRow}>
            {(summary.commissionSlabs ?? []).map((s) => (
              <StatusPill
                key={s.slab}
                label={`Slab ${s.slab}: ${s.ratePercent}%`}
                tone={s.current ? 'emerald' : 'neutral'}
              />
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.divider} />

      {/* Rolling Online Share Section */}
      <View style={styles.section}>
        <View style={styles.rowBetween}>
          <Text style={styles.title}>Rolling Online Share</Text>
          <StatusPill
            label={`${onlineSharePct}%`}
            tone={shareHealthy ? 'emerald' : 'amber'}
          />
        </View>
        <View style={styles.track}>
          <Animated.View
            style={[
              styles.fill,
              !shareHealthy && styles.fillAmber,
              shareBarStyle,
            ]}
          />
          <View style={[styles.thresholdMarker, { left: `${minOnlinePct}%` }]} />
        </View>
        <Text style={styles.hint}>
          Target ≥{minOnlinePct}% online/QR over rolling {summary.rollingWindowRides} rides.
        </Text>
        {cashBlockReasons.map((reason) => (
          <Text key={reason} style={styles.warnText}>
            • {reason}
          </Text>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 14,
  },
  section: { gap: 8 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 },
  badgeArtWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#071A14',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.25)',
  },
  badgeArt: { width: '100%', height: '100%' },
  title: { fontFamily: fonts.bold, fontSize: 15, color: p.onBackground },
  track: {
    height: 8,
    borderRadius: radii.full,
    backgroundColor: '#E8EEEA',
    overflow: 'hidden',
    position: 'relative',
  },
  fill: { height: '100%', backgroundColor: p.primary, borderRadius: radii.full },
  fillAmber: { backgroundColor: '#D97706' },
  thresholdMarker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: p.onBackground,
  },
  hint: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  slabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  divider: { height: 1, backgroundColor: '#EEF2EF' },
  warnText: { fontFamily: fonts.semibold, fontSize: 12, color: '#92400E', lineHeight: 17 },
});
