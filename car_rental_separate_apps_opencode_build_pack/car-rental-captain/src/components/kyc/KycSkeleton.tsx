import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { captainTheme, elevation, radii } from '../../theme/tokens';
import { SkeletonBlock } from '../ui/Skeleton';

export const KycSkeleton = memo(function KycSkeleton() {
  return (
    <View style={styles.wrap} accessibilityLabel="Loading KYC verification status">
      <View style={styles.heroCard}>
        <View style={styles.row}>
          <View style={styles.copy}>
            <SkeletonBlock width="42%" height={10} borderRadius={5} tone="dark" />
            <SkeletonBlock width="68%" height={24} borderRadius={8} tone="dark" />
            <SkeletonBlock width="84%" height={12} borderRadius={6} tone="dark" />
          </View>
          <SkeletonBlock width={62} height={62} borderRadius={19} tone="dark" />
        </View>
        <SkeletonBlock width="100%" height={6} borderRadius={radii.full} tone="dark" />
        <SkeletonBlock width="72%" height={28} borderRadius={radii.md} tone="dark" />
      </View>

      {[0, 1].map((idx) => (
        <View key={idx} style={styles.card}>
          <View style={styles.row}>
            <SkeletonBlock width={44} height={44} borderRadius={14} />
            <View style={styles.copy}>
              <SkeletonBlock width="58%" height={15} borderRadius={6} />
              <SkeletonBlock width="40%" height={11} borderRadius={5} />
            </View>
            <SkeletonBlock width={64} height={22} borderRadius={radii.full} />
          </View>
          <SkeletonBlock width="100%" height={46} borderRadius={radii.md} />
          <SkeletonBlock width="100%" height={48} borderRadius={radii.full} />
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    ...elevation.floating,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, gap: 7 },
});
