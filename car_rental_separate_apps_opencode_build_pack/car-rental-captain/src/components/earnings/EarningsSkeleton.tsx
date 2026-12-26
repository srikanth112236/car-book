import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, elevation, radii } from '../../theme/tokens';
import { SkeletonBlock } from '../ui/Skeleton';

const p = colors.light;

/**
 * Pixel-matched cold-start skeleton for Captain Earnings screen.
 * Prevents layout shift while finance, rewards, payout, and ledger APIs load.
 */
export const EarningsSkeleton = memo(function EarningsSkeleton() {
  return (
    <View style={styles.wrap} accessibilityLabel="Loading earnings dashboard">
      {/* Obsidian-Emerald Hero Card Skeleton */}
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <View style={styles.heroCopy}>
            <SkeletonBlock width="46%" height={11} borderRadius={6} tone="dark" />
            <SkeletonBlock width="68%" height={36} borderRadius={10} tone="dark" />
            <SkeletonBlock width="58%" height={13} borderRadius={6} tone="dark" />
          </View>
          <SkeletonBlock width={60} height={60} borderRadius={18} tone="dark" />
        </View>
        <SkeletonBlock width={160} height={26} borderRadius={radii.full} tone="dark" />
        <View style={styles.heroFooter}>
          <View style={styles.heroFooterCol}>
            <SkeletonBlock width={54} height={10} borderRadius={5} tone="dark" />
            <SkeletonBlock width={86} height={19} borderRadius={7} tone="dark" />
          </View>
          <View style={styles.darkDivider} />
          <View style={styles.heroFooterCol}>
            <SkeletonBlock width={62} height={10} borderRadius={5} tone="dark" />
            <SkeletonBlock width={72} height={19} borderRadius={7} tone="dark" />
          </View>
        </View>
      </View>

      {/* Commission Performance Card Skeleton */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <SkeletonBlock width="52%" height={16} borderRadius={7} />
          <SkeletonBlock width={56} height={22} borderRadius={radii.full} />
        </View>
        <SkeletonBlock width="100%" height={9} borderRadius={radii.full} />
        <SkeletonBlock width="74%" height={12} borderRadius={6} />
        <View style={styles.lightDivider} />
        <View style={styles.rowBetween}>
          <SkeletonBlock width="48%" height={16} borderRadius={7} />
          <SkeletonBlock width={48} height={22} borderRadius={radii.full} />
        </View>
        <SkeletonBlock width="100%" height={9} borderRadius={radii.full} />
      </View>

      {/* Rewards Card Skeleton */}
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <SkeletonBlock width={44} height={44} borderRadius={14} />
          <View style={styles.headerCopy}>
            <SkeletonBlock width="54%" height={15} borderRadius={6} />
            <SkeletonBlock width="38%" height={11} borderRadius={5} />
          </View>
          <SkeletonBlock width={68} height={22} borderRadius={radii.full} />
        </View>
        <View style={styles.metricsRow}>
          <SkeletonBlock width="30%" height={42} borderRadius={10} />
          <SkeletonBlock width="30%" height={42} borderRadius={10} />
          <SkeletonBlock width="30%" height={42} borderRadius={10} />
        </View>
      </View>

      {/* Instant Payout Hub Skeleton */}
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <SkeletonBlock width={44} height={44} borderRadius={14} />
          <View style={styles.headerCopy}>
            <SkeletonBlock width="48%" height={15} borderRadius={6} />
            <SkeletonBlock width="62%" height={11} borderRadius={5} />
          </View>
          <SkeletonBlock width={66} height={22} borderRadius={radii.full} />
        </View>
        <SkeletonBlock width="100%" height={48} borderRadius={radii.md} />
        <SkeletonBlock width="100%" height={50} borderRadius={radii.full} />
      </View>

      {/* Ledger Rows Skeleton */}
      <View style={styles.ledgerCard}>
        {[0, 1, 2].map((idx) => (
          <View key={idx} style={[styles.ledgerRow, idx < 2 && styles.ledgerBorder]}>
            <SkeletonBlock width={38} height={38} borderRadius={12} />
            <View style={styles.headerCopy}>
              <SkeletonBlock width="56%" height={14} borderRadius={6} />
              <SkeletonBlock width="36%" height={11} borderRadius={5} />
            </View>
            <View style={styles.ledgerRight}>
              <SkeletonBlock width={68} height={15} borderRadius={6} />
              <SkeletonBlock width={52} height={10} borderRadius={5} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 13 },
  heroCard: {
    backgroundColor: '#071A14',
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.16)',
    ...elevation.floating,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  heroCopy: { flex: 1, gap: 8 },
  heroFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  heroFooterCol: { flex: 1, gap: 6 },
  darkDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginHorizontal: 14,
  },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 11,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  lightDivider: { height: 1, backgroundColor: '#EEF2EF', marginVertical: 2 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  headerCopy: { flex: 1, gap: 6 },
  metricsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  ledgerCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    overflow: 'hidden',
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  ledgerBorder: { borderBottomWidth: 1, borderBottomColor: '#EEF2EF' },
  ledgerRight: { alignItems: 'flex-end', gap: 5 },
});
