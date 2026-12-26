import { Image, type ImageProps } from 'expo-image';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

export function AuthBackdropGlow({ accent = '#9FFDD3' }: { accent?: string }) {
  const reducedMotion = Boolean(useReducedMotion());
  const drift = useSharedValue(0);
  const sweep = useSharedValue(-220);

  useEffect(() => {
    if (reducedMotion) return;
    drift.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 4200, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 4200, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    sweep.value = withRepeat(
      withSequence(
        withTiming(460, { duration: 2600, easing: Easing.inOut(Easing.cubic) }),
        withTiming(-220, { duration: 0 }),
        withTiming(-220, { duration: 2200 }),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(drift);
      cancelAnimation(sweep);
    };
  }, [reducedMotion, drift, sweep]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: drift.value * -8 },
      { scale: 0.96 + drift.value * 0.08 },
    ],
    opacity: 0.72 + drift.value * 0.28,
  }));

  const sheenStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: sweep.value }, { skewX: '-22deg' }],
  }));

  return (
    <View style={styles.wrap} pointerEvents="none">
      <Animated.View style={[styles.rings, ringStyle]}>
        <Svg width="280" height="220" viewBox="0 0 280 220" fill="none">
          <Circle cx="220" cy="40" r="105" stroke={accent} strokeOpacity="0.14" strokeWidth="1.2" />
          <Circle cx="220" cy="40" r="152" stroke={accent} strokeOpacity="0.08" strokeWidth="1" strokeDasharray="4 9" />
          <Circle cx="220" cy="40" r="56" stroke="#FBBF24" strokeOpacity="0.12" strokeWidth="1" />
        </Svg>
      </Animated.View>
      <Animated.View
        style={[
          styles.sheen,
          { backgroundColor: accent === '#FBBF24' ? 'rgba(251, 191, 36, 0.09)' : 'rgba(159, 253, 211, 0.08)' },
          sheenStyle,
        ]}
      />
    </View>
  );
}

export function LivePulseDot({ color = '#9FFDD3', size = 6 }: { color?: string; size?: number }) {
  const reducedMotion = Boolean(useReducedMotion());
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [reducedMotion, pulse]);

  const dotStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + pulse.value * 0.55,
    transform: [{ scale: 0.9 + pulse.value * 0.25 }],
  }));

  return (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        },
        dotStyle,
      ]}
    />
  );
}

export function FloatingBadge({ children }: { children: ReactNode }) {
  const reducedMotion = Boolean(useReducedMotion());
  const y = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    y.value = withRepeat(
      withSequence(
        withTiming(-3.5, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(y);
  }, [reducedMotion, y]);

  const floatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }],
  }));

  return <Animated.View style={floatStyle}>{children}</Animated.View>;
}

export function AuthVisualTile({
  source,
  accent = '#9FFDD3',
  size = 66,
}: {
  source: ImageProps['source'];
  accent?: string;
  size?: number;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const float = useSharedValue(0);
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    float.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 2100, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 2100, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    pulse.value = withRepeat(
      withTiming(1, { duration: 2200, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(float);
      cancelAnimation(pulse);
    };
  }, [reducedMotion, float, pulse]);

  const tileStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: float.value * -5 },
      { rotate: `${-2 + float.value * 4}deg` },
    ],
  }));

  const haloStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.92 + pulse.value * 0.34 }],
    opacity: (1 - pulse.value) * 0.45,
  }));

  return (
    <View style={[styles.tileWrap, { width: size + 12, height: size + 12 }]}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.tileHalo,
          { width: size + 6, height: size + 6, borderRadius: 20, borderColor: accent },
          haloStyle,
        ]}
      />
      <Animated.View
        style={[
          styles.tileFrame,
          { width: size, height: size, borderRadius: 18, borderColor: accent },
          tileStyle,
        ]}
      >
        <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={180} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  rings: {
    position: 'absolute',
    right: -40,
    top: -30,
  },
  sheen: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    width: 90,
  },
  tileWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileHalo: {
    position: 'absolute',
    borderWidth: 1.4,
  },
  tileFrame: {
    overflow: 'hidden',
    borderWidth: 1.5,
    backgroundColor: '#0A251B',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.32,
    shadowRadius: 12,
    elevation: 8,
  },
});
