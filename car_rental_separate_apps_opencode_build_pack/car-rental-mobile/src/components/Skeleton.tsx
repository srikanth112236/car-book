import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { colors, radii, spacing } from '../theme/tokens';

const p = colors.light;

const ShimmerClockContext = createContext<SharedValue<number> | null>(null);

/**
 * Optional single-clock provider so an entire screen's skeleton blocks
 * sweep in perfect lockstep using 1 GPU animation loop instead of N.
 */
export function ShimmerProvider({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const clock = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    clock.value = withRepeat(
      withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => cancelAnimation(clock);
  }, [reducedMotion, clock]);

  return <ShimmerClockContext.Provider value={clock}>{children}</ShimmerClockContext.Provider>;
}

function useShimmerClock(): SharedValue<number> {
  const sharedClock = useContext(ShimmerClockContext);
  const reducedMotion = useReducedMotion();
  const localClock = useSharedValue(0);

  useEffect(() => {
    if (sharedClock || reducedMotion) return;
    localClock.value = withRepeat(
      withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => cancelAnimation(localClock);
  }, [sharedClock, reducedMotion, localClock]);

  return sharedClock ?? localClock;
}

export function SkeletonBlock({
  width = '100%',
  height = 16,
  radius = radii.sm,
  tone = 'light',
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  tone?: 'light' | 'dark';
}) {
  const reducedMotion = useReducedMotion();
  const clock = useShimmerClock();

  const sheenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -140 + clock.value * 480 }, { skewX: '-18deg' }],
  }));

  const isDark = tone === 'dark';

  return (
    <View
      style={[
        styles.blockBase,
        isDark ? styles.blockDark : styles.blockLight,
        { width, height, borderRadius: radius },
      ]}
    >
      {reducedMotion ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sheen,
            isDark ? styles.sheenDark : styles.sheenLight,
            sheenStyle,
          ]}
        />
      )}
    </View>
  );
}

/** 1:1 card skeleton matching Home Rebook / Loyalty / Earnings summary cards. */
export function CardSkeleton({ lines = 2 }: { lines?: number }) {
  return (
    <ShimmerProvider>
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <SkeletonBlock width={36} height={36} radius={11} />
          <View style={styles.body}>
            <SkeletonBlock width="46%" height={14} radius={6} />
            <SkeletonBlock width="68%" height={11} radius={5} />
          </View>
          <SkeletonBlock width={58} height={26} radius={radii.full} />
        </View>
        {lines >= 2 ? <SkeletonBlock width="100%" height={7} radius={radii.full} /> : null}
        {lines >= 3 ? <SkeletonBlock width="62%" height={11} radius={5} /> : null}
      </View>
    </ShimmerProvider>
  );
}

/** Generic list row skeleton for Bookings, History, and Saved Places. */
export function ListRowSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ShimmerProvider>
      <View style={styles.list}>
        {Array.from({ length: rows }).map((_, i) => (
          <View key={i} style={styles.row}>
            <SkeletonBlock width={40} height={40} radius={12} />
            <View style={styles.body}>
              <SkeletonBlock width={i % 2 === 0 ? '62%' : '48%'} height={14} radius={6} />
              <SkeletonBlock width={i % 3 === 0 ? '82%' : '68%'} height={11} radius={5} />
            </View>
            <SkeletonBlock width={52} height={18} radius={radii.full} />
          </View>
        ))}
      </View>
    </ShimmerProvider>
  );
}

/** Floating map pickup/ETA skeleton pill. */
export function MapOverlaySkeleton() {
  return (
    <ShimmerProvider>
      <View style={styles.mapPill}>
        <SkeletonBlock width={14} height={14} radius={7} />
        <View style={styles.body}>
          <SkeletonBlock width="28%" height={9} radius={4} />
          <SkeletonBlock width="68%" height={13} radius={6} />
        </View>
        <SkeletonBlock width={44} height={12} radius={6} />
      </View>
    </ShimmerProvider>
  );
}

export function SuggestionSkeletonList({ rows = 6 }: { rows?: number }) {
  return (
    <ShimmerProvider>
      <View style={styles.list}>
        {Array.from({ length: rows }).map((_, i) => (
          <View key={i} style={styles.row}>
            <SkeletonBlock width={34} height={34} radius={17} />
            <View style={styles.body}>
              <SkeletonBlock width={i % 2 === 0 ? '68%' : '52%'} height={14} radius={6} />
              <SkeletonBlock width={i % 3 === 0 ? '84%' : '72%'} height={11} radius={5} />
            </View>
            <SkeletonBlock width={40} height={12} radius={6} />
          </View>
        ))}
      </View>
    </ShimmerProvider>
  );
}

export function HomePlaceSkeletonRow() {
  return (
    <ShimmerProvider>
      <View style={styles.placeRow}>
        {Array.from({ length: 3 }).map((_, i) => (
          <View key={i} style={styles.placeCard}>
            <SkeletonBlock width={36} height={36} radius={12} />
            <SkeletonBlock width="82%" height={13} radius={6} />
            <SkeletonBlock width="58%" height={10} radius={5} />
          </View>
        ))}
      </View>
    </ShimmerProvider>
  );
}

const styles = StyleSheet.create({
  blockBase: { overflow: 'hidden' },
  blockLight: { backgroundColor: p.surfaceContainerHigh },
  blockDark: { backgroundColor: '#1C211E' },
  sheen: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 86,
  },
  sheenLight: { backgroundColor: 'rgba(255, 255, 255, 0.48)' },
  sheenDark: { backgroundColor: 'rgba(159, 253, 211, 0.14)' },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: spacing.md,
    gap: 10,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  list: { paddingHorizontal: spacing.pageMargin },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: p.outlineVariant,
  },
  body: { flex: 1, gap: 6 },
  mapPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  placeRow: { flexDirection: 'row', gap: spacing.sm },
  placeCard: {
    width: 134,
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    padding: spacing.md,
    gap: 8,
  },
});
