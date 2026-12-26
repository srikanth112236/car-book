import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { ChevronRight } from 'lucide-react-native';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ASSETS_3D } from '../../constants/assets3d';
import { formatRewardRupees, type RewardSnapshotView } from '../../lib/rewards-view';
import { formatRewardsAsOf } from '../../lib/rewardsSync';
import { colors, fonts, radii } from '../../theme/tokens';
import { StatusPill } from '../ui/Primitives';

const p = colors.light;

type RewardsSummaryCardProps = {
  rewards: RewardSnapshotView | undefined;
  freeDayActive: boolean;
  freeDayCredits: number;
  onOpenMilestones: () => void;
  onOpenFreeDay: () => void;
  onOpenReferrals: () => void;
};

export const RewardsSummaryCard = memo(function RewardsSummaryCard({
  rewards,
  freeDayActive,
  freeDayCredits,
  onOpenMilestones,
  onOpenFreeDay,
  onOpenReferrals,
}: RewardsSummaryCardProps) {
  const withHaptic = useCallback((fn: () => void) => {
    return () => {
      void Haptics.selectionAsync().catch(() => {});
      fn();
    };
  }, []);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.trophyWrap}>
          <Image
            source={ASSETS_3D.mascot.trophy}
            style={styles.trophyImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <View pointerEvents="none" style={styles.artVignette} />
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Rewards &amp; Savings</Text>
          <Text style={styles.sub}>
            {rewards ? formatRewardsAsOf(rewards.asOf) : 'Loading rewards…'}
          </Text>
        </View>
        <StatusPill
          label={
            freeDayActive
              ? '0% free day'
              : `${freeDayCredits} credit${freeDayCredits === 1 ? '' : 's'}`
          }
          tone={freeDayActive || freeDayCredits > 0 ? 'emerald' : 'neutral'}
        />
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metric}>
          <Text style={styles.metricValue}>
            {formatRewardRupees(rewards?.bonusEarnedPaise ?? 0)}
          </Text>
          <Text style={styles.metricLabel} maxFontSizeMultiplier={1.15}>
            BONUSES
          </Text>
        </View>
        <View style={styles.metricDivider} />
        <View style={styles.metric}>
          <Text style={styles.metricValue}>
            {formatRewardRupees(rewards?.commissionSavedPaise ?? 0)}
          </Text>
          <Text style={styles.metricLabel} maxFontSizeMultiplier={1.15}>
            FREE-DAY SAVED
          </Text>
        </View>
        <View style={styles.metricDivider} />
        <View style={styles.metric}>
          <Text style={[styles.metricValue, styles.metricAccent]}>
            {formatRewardRupees(rewards?.totalEarnedPaise ?? 0)}
          </Text>
          <Text style={styles.metricLabel} maxFontSizeMultiplier={1.15}>
            TOTAL
          </Text>
        </View>
      </View>

      <View style={styles.linksGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open rewards and milestones"
          onPress={withHaptic(onOpenMilestones)}
          style={({ pressed }) => [styles.linkRow, styles.linkDivider, pressed && styles.pressed]}
        >
          <Text style={styles.linkText}>Rewards, slabs &amp; history</Text>
          <ChevronRight color={p.outline} size={17} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open free-day wallet"
          onPress={withHaptic(onOpenFreeDay)}
          style={({ pressed }) => [styles.linkRow, styles.linkDivider, pressed && styles.pressed]}
        >
          <Text style={styles.linkText}>
            Free-day wallet{freeDayCredits > 0 ? ` (${freeDayCredits})` : ''}
          </Text>
          <ChevronRight color={p.outline} size={17} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open referrals and joining bonus"
          onPress={withHaptic(onOpenReferrals)}
          style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
        >
          <Text style={styles.linkText}>Referrals &amp; joining bonus</Text>
          <ChevronRight color={p.outline} size={17} />
        </Pressable>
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
    gap: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  trophyWrap: {
    width: 48,
    height: 48,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    shadowColor: '#D97706',
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  trophyImg: { width: '100%', height: '100%' },
  artVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
  },
  headerCopy: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.bold, fontSize: 15, color: p.onBackground },
  sub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    paddingVertical: 11,
    paddingHorizontal: 8,
  },
  metric: { flex: 1, alignItems: 'center', gap: 2 },
  metricValue: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  metricAccent: { color: p.primary },
  metricLabel: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.4,
  },
  metricDivider: { width: 1, height: 28, backgroundColor: '#DAE3DC' },
  linksGroup: {
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#EEF2EF',
    overflow: 'hidden',
  },
  linkRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
    backgroundColor: '#FAFDFB',
  },
  linkDivider: { borderBottomWidth: 1, borderBottomColor: '#EEF2EF' },
  linkText: { fontFamily: fonts.semibold, fontSize: 13.5, color: p.onBackground },
  pressed: { backgroundColor: '#EFF5F1' },
});
