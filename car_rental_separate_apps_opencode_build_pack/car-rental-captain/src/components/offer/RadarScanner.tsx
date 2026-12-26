import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { memo, useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { ASSETS_3D } from '../../constants/assets3d';
import { fonts, radii } from '../../theme/tokens';

const SIZE = 264;
const CENTER = SIZE / 2;

type RadarScannerProps = {
  active?: boolean;
  onRefresh?: () => void;
};

/**
 * Clean 3D-perspective orbital sonar radar with tilted floor plane,
 * expanding emerald waves, rotating sweep cone, and floating mascot pedestal.
 */
export const RadarScanner = memo(function RadarScanner({
  active = true,
  onRefresh,
}: RadarScannerProps) {
  const sweep = useSharedValue(0);
  const ring1 = useSharedValue(0);
  const ring2 = useSharedValue(0);
  const ring3 = useSharedValue(0);
  const floatY = useSharedValue(0);

  useEffect(() => {
    if (!active) {
      cancelAnimation(sweep);
      cancelAnimation(ring1);
      cancelAnimation(ring2);
      cancelAnimation(ring3);
      cancelAnimation(floatY);
      return;
    }

    sweep.value = withRepeat(
      withTiming(360, { duration: 2600, easing: Easing.linear }),
      -1,
      false,
    );

    const pulseCfg = { duration: 2550, easing: Easing.out(Easing.cubic) };
    ring1.value = withRepeat(withTiming(1, pulseCfg), -1, false);
    ring2.value = withDelay(850, withRepeat(withTiming(1, pulseCfg), -1, false));
    ring3.value = withDelay(1700, withRepeat(withTiming(1, pulseCfg), -1, false));

    floatY.value = withRepeat(
      withSequence(
        withTiming(-8, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );

    return () => {
      cancelAnimation(sweep);
      cancelAnimation(ring1);
      cancelAnimation(ring2);
      cancelAnimation(ring3);
      cancelAnimation(floatY);
    };
  }, [active, floatY, ring1, ring2, ring3, sweep]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${sweep.value}deg` }],
  }));

  const ring1Style = useAnimatedStyle(() => ({
    transform: [{ scale: 0.34 + ring1.value * 0.66 }],
    opacity: (1 - ring1.value) * 0.68,
  }));

  const ring2Style = useAnimatedStyle(() => ({
    transform: [{ scale: 0.34 + ring2.value * 0.66 }],
    opacity: (1 - ring2.value) * 0.68,
  }));

  const ring3Style = useAnimatedStyle(() => ({
    transform: [{ scale: 0.34 + ring3.value * 0.66 }],
    opacity: (1 - ring3.value) * 0.68,
  }));

  const pedestalFloatStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: floatY.value }],
  }));

  const handlePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onRefresh?.();
  }, [onRefresh]);

  return (
    <View style={styles.wrap}>
      <View style={styles.stage}>
        {/* 3D tilted radar floor plane */}
        <View pointerEvents="none" style={styles.tiltedPlane}>
          <Svg width={SIZE} height={SIZE} style={styles.absFill}>
            <Defs>
              <RadialGradient id="radarFloor" cx="50%" cy="50%" rx="50%" ry="50%">
                <Stop offset="0" stopColor="#10B981" stopOpacity="0.22" />
                <Stop offset="0.65" stopColor="#10B981" stopOpacity="0.06" />
                <Stop offset="1" stopColor="#071A14" stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Circle cx={CENTER} cy={CENTER} r={CENTER - 2} fill="url(#radarFloor)" />
            <Circle
              cx={CENTER}
              cy={CENTER}
              r={CENTER - 6}
              stroke="rgba(167, 243, 208, 0.16)"
              strokeWidth={1.2}
              fill="none"
            />
            <Circle
              cx={CENTER}
              cy={CENTER}
              r={CENTER * 0.72}
              stroke="rgba(167, 243, 208, 0.12)"
              strokeWidth={1}
              strokeDasharray="4 6"
              fill="none"
            />
            <Circle
              cx={CENTER}
              cy={CENTER}
              r={CENTER * 0.44}
              stroke="rgba(110, 231, 183, 0.22)"
              strokeWidth={1}
              fill="none"
            />
          </Svg>

          {/* Expanding sonar waves */}
          <Animated.View style={[styles.pulseRing, ring1Style]} />
          <Animated.View style={[styles.pulseRing, ring2Style]} />
          <Animated.View style={[styles.pulseRing, ring3Style]} />

          {/* Rotating sweep beam */}
          <Animated.View style={[styles.absFill, sweepStyle]}>
            <Svg width={SIZE} height={SIZE}>
              <Defs>
                <LinearGradient id="sweepCone" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#34D399" stopOpacity="0.46" />
                  <Stop offset="1" stopColor="#34D399" stopOpacity="0" />
                </LinearGradient>
              </Defs>
              <Path
                d={`M ${CENTER} ${CENTER} L ${CENTER} 6 A ${CENTER - 6} ${CENTER - 6} 0 0 1 ${SIZE - 28} ${CENTER * 0.56} Z`}
                fill="url(#sweepCone)"
              />
            </Svg>
          </Animated.View>

          {/* Glowing zone blips */}
          <View style={[styles.blip, styles.blipAmber]} />
          <View style={[styles.blip, styles.blipEmerald]} />
          <View style={[styles.blip, styles.blipSmall]} />
        </View>

        {/* Ground contact shadow under floating pedestal */}
        <View pointerEvents="none" style={styles.groundShadow} />

        {/* Floating 3D Captain Mascot Pedestal */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Rescan nearby ride offers"
          onPress={handlePress}
        >
          <Animated.View style={[styles.pedestal, pedestalFloatStyle]}>
            <Image
              source={ASSETS_3D.mascot.onlineHelmet}
              style={styles.mascotImg}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
            <View pointerEvents="none" style={styles.pedestalRim} />
          </Animated.View>
        </Pressable>
      </View>

      <Text style={styles.title}>Scanning nearby demand</Text>
      <Text style={styles.sub}>
        Stay online in your active zone. Incoming rides alert with sound, voice &amp; haptics.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={handlePress}
        style={({ pressed }) => [styles.hintPill, pressed && styles.pressed]}
      >
        <View style={styles.hintDot} />
        <Text style={styles.hintText}>Live Radar · Tap to rescan</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 11,
  },
  stage: {
    width: SIZE,
    height: SIZE - 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tiltedPlane: {
    position: 'absolute',
    width: SIZE,
    height: SIZE,
    top: 8,
    transform: [{ perspective: 850 }, { rotateX: '54deg' }],
    alignItems: 'center',
    justifyContent: 'center',
  },
  absFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  pulseRing: {
    position: 'absolute',
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    borderColor: '#34D399',
  },
  blip: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  blipAmber: {
    top: 44,
    right: 62,
    backgroundColor: '#FCD34D',
    shadowColor: '#FCD34D',
    shadowOpacity: 0.9,
    shadowRadius: 8,
    elevation: 4,
  },
  blipEmerald: {
    bottom: 66,
    left: 48,
    backgroundColor: '#34D399',
    shadowColor: '#34D399',
    shadowOpacity: 0.9,
    shadowRadius: 8,
    elevation: 4,
  },
  blipSmall: {
    bottom: 44,
    right: 78,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#6EE7B7',
  },
  groundShadow: {
    position: 'absolute',
    bottom: 72,
    width: 76,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(16, 185, 129, 0.35)',
    transform: [{ scaleX: 1.25 }],
  },
  pedestal: {
    width: 104,
    height: 104,
    borderRadius: 32,
    marginBottom: 40,
    overflow: 'hidden',
    backgroundColor: '#0F2921',
    shadowColor: '#10B981',
    shadowOpacity: 0.65,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  mascotImg: { width: '100%', height: '100%' },
  pedestalRim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: 'rgba(110, 231, 183, 0.78)',
  },
  title: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 21,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  sub: {
    color: 'rgba(167, 243, 208, 0.78)',
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 300,
  },
  hintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    minHeight: 38,
    paddingHorizontal: 15,
    borderRadius: radii.full,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.3)',
  },
  hintDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#34D399' },
  hintText: { color: '#A7F3D0', fontFamily: fonts.bold, fontSize: 12 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.96 }] },
});
