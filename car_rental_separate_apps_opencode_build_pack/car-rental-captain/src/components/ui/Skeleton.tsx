import { createContext, memo, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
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

const ShimmerClockContext = createContext<SharedValue<number> | null>(null);

/**
 * Optional single-clock provider so an entire screen's skeleton blocks
 * sweep in lockstep with 1 GPU animation loop instead of N.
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

type SkeletonBlockProps = {
  width?: number | `${number}%`;
  height: number;
  borderRadius?: number;
  tone?: 'light' | 'dark';
  style?: StyleProp<ViewStyle>;
};

/**
 * GPU-accelerated unidirectional angled shimmer block.
 * Preserves existing Captain API (`width`, `height`, `borderRadius`, `tone`, `style`).
 */
export const SkeletonBlock = memo(function SkeletonBlock({
  width = '100%',
  height,
  borderRadius = 10,
  tone = 'light',
  style,
}: SkeletonBlockProps) {
  const reducedMotion = useReducedMotion();
  const clock = useShimmerClock();
  const [measuredWidth, setMeasuredWidth] = useState(220);

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && w !== measuredWidth) setMeasuredWidth(w);
  };

  const shimmerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -96 + clock.value * (measuredWidth + 192) },
      { skewX: '-18deg' },
    ],
  }));

  const isDark = tone === 'dark';

  return (
    <View
      onLayout={onLayout}
      style={[
        styles.block,
        isDark ? styles.blockDark : styles.blockLight,
        { width, height, borderRadius },
        style,
      ]}
    >
      {reducedMotion ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sheen,
            isDark ? styles.sheenDark : styles.sheenLight,
            shimmerStyle,
          ]}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  block: { overflow: 'hidden', position: 'relative' },
  blockLight: { backgroundColor: '#E7EDE9' },
  blockDark: { backgroundColor: 'rgba(167, 243, 208, 0.12)' },
  sheen: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 86,
  },
  sheenLight: { backgroundColor: 'rgba(255, 255, 255, 0.52)' },
  sheenDark: { backgroundColor: 'rgba(159, 253, 211, 0.2)' },
});
