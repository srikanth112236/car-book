import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  LinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
} from 'react-native-svg';
import type { ClimateMode, SplashAtmospherePalette, TimePhase } from '../../../../wheelhouse-shared';

/**
 * 1. DAWN (05:00 – 07:59): Rising 3D sun disc + rotating radial rays behind horizon ridges.
 */
const DawnScene = memo(function DawnScene({ accent }: { accent: string }) {
  const reduced = useReducedMotion();
  const rise = useSharedValue(0);
  const raysSpin = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    rise.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 2800, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 2800, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    raysSpin.value = withRepeat(
      withTiming(360, { duration: 24000, easing: Easing.linear }),
      -1,
      false,
    );
    return () => {
      cancelAnimation(rise);
      cancelAnimation(raysSpin);
    };
  }, [reduced, rise, raysSpin]);

  const sunStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: 6 - rise.value * 12 }, { scale: 0.98 + rise.value * 0.05 }],
  }));

  const raysStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${raysSpin.value}deg` }],
  }));

  return (
    <View style={styles.sceneBox}>
      {/* Refinement #4a: ultra-faint radial shimmer rays rotating behind rising sun */}
      <Animated.View style={[styles.layerAbs, raysStyle]} pointerEvents="none">
        <Svg width="180" height="180" viewBox="0 0 180 180">
          <Path
            d="M90 14 L90 42 M148 56 L124 70 M32 56 L56 70"
            stroke={accent}
            strokeOpacity="0.22"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <Path
            d="M126 24 L112 46 M54 24 L68 46"
            stroke={accent}
            strokeOpacity="0.12"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>

      <Animated.View style={[styles.layerAbs, sunStyle]}>
        <Svg width="180" height="180" viewBox="0 0 180 180">
          <Defs>
            <LinearGradient id="dawnSun" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#FED7AA" stopOpacity="0.98" />
              <Stop offset="1" stopColor="#F97316" stopOpacity="0.72" />
            </LinearGradient>
          </Defs>
          <Circle cx="90" cy="84" r="46" fill={accent} fillOpacity="0.14" />
          <Circle cx="90" cy="84" r="32" fill="url(#dawnSun)" />
        </Svg>
      </Animated.View>
      <Svg width="180" height="180" viewBox="0 0 180 180">
        <Defs>
          <LinearGradient id="ridgeBack" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#1E3A3D" stopOpacity="0.96" />
            <Stop offset="1" stopColor="#0C1A1D" stopOpacity="1" />
          </LinearGradient>
          <LinearGradient id="ridgeFront" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#13292C" stopOpacity="1" />
            <Stop offset="1" stopColor="#081214" stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Path d="M8 124 Q55 88 94 114 T172 104 L172 160 L8 160 Z" fill="url(#ridgeBack)" />
        <Path d="M8 134 Q68 108 118 128 T172 122 L172 164 L8 164 Z" fill="url(#ridgeFront)" />
        <Path
          d="M28 138 Q90 124 152 136"
          stroke={accent}
          strokeOpacity="0.48"
          strokeWidth="1.5"
          strokeDasharray="4 5"
          fill="none"
        />
      </Svg>
    </View>
  );
});

/**
 * 2. DAY (08:00 – 16:59): Floating 3D isometric city map slab + inverse-synced pin shadow.
 */
const DayScene = memo(function DayScene({ accent }: { accent: string }) {
  const reduced = useReducedMotion();
  const hover = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    hover.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 1900, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    return () => cancelAnimation(hover);
  }, [reduced, hover]);

  const pinStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -hover.value * 10 }],
  }));

  // Refinement #4b: inverse ground shadow synced to pin altitude
  const shadowStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1.06 - hover.value * 0.28 }],
    opacity: 0.42 - hover.value * 0.2,
  }));

  return (
    <View style={styles.sceneBox}>
      <Svg width="180" height="180" viewBox="0 0 180 180">
        <Defs>
          <LinearGradient id="slabTop" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#0E4A36" stopOpacity="1" />
            <Stop offset="1" stopColor="#05261B" stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Polygon points="90,148 158,116 90,84 22,116" fill="#000000" fillOpacity="0.32" />
        <Polygon points="22,104 90,136 90,144 22,112" fill="#031C14" />
        <Polygon points="90,136 158,104 158,112 90,144" fill="#052A1E" />
        <Polygon
          points="90,72 158,104 90,136 22,104"
          fill="url(#slabTop)"
          stroke={accent}
          strokeOpacity="0.38"
          strokeWidth="1.2"
        />
        <Path
          d="M44,94 L112,126 M66,83 L134,115 M46,115 L114,83 M68,126 L136,94"
          stroke={accent}
          strokeOpacity="0.2"
          strokeWidth="1"
        />
        <Polygon points="58,92 72,85 86,92 72,99" fill="#177A57" />
        <Polygon points="58,92 72,99 72,109 58,102" fill="#0B4F37" />
        <Polygon points="72,99 86,92 86,102 72,109" fill="#0E6345" />
      </Svg>

      {/* Inverse-synced ground shadow */}
      <Animated.View style={[styles.dayShadowPos, shadowStyle]} pointerEvents="none">
        <View style={[styles.dayShadowOval, { backgroundColor: accent }]} />
      </Animated.View>

      <Animated.View style={[styles.layerAbs, pinStyle]}>
        <Svg width="180" height="180" viewBox="0 0 180 180">
          <Path
            d="M104 46 C92 46 84 55 84 66 C84 82 104 100 104 100 C104 100 124 82 124 66 C124 55 116 46 104 46 Z"
            fill={accent}
          />
          <Circle cx="104" cy="66" r="8" fill="#06291E" />
          <Circle cx="104" cy="66" r="3" fill="#FFFFFF" />
        </Svg>
      </Animated.View>
    </View>
  );
});

/**
 * Refinement #3: Perspective highway lane dash expanding from vanishing point.
 */
const DuskLaneDash = memo(function DuskLaneDash({
  delay,
  color,
}: {
  delay: number;
  color: string;
}) {
  const reduced = useReducedMotion();
  const p = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    p.value = withDelay(
      delay,
      withRepeat(withTiming(1, { duration: 1500, easing: Easing.in(Easing.quad) }), -1, false),
    );
    return () => cancelAnimation(p);
  }, [reduced, delay, p]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -2 + p.value * 64 },
      { scaleX: 0.4 + p.value * 1.15 },
      { scaleY: 0.35 + p.value * 1.45 },
    ],
    opacity: p.value < 0.08 ? p.value * 9 : p.value > 0.86 ? (1 - p.value) * 6 : 0.9,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.duskLaneDash, { backgroundColor: color }, animStyle]}
    />
  );
});

/**
 * 3. DUSK (17:00 – 19:59): 3D perspective golden highway with 3 moving lane dashes.
 */
const DuskScene = memo(function DuskScene({ accent }: { accent: string }) {
  return (
    <View style={styles.sceneBox}>
      <Svg width="180" height="180" viewBox="0 0 180 180">
        <Defs>
          <LinearGradient id="duskSun" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FDE68A" stopOpacity="0.95" />
            <Stop offset="1" stopColor="#F59E0B" stopOpacity="0.25" />
          </LinearGradient>
        </Defs>
        <Circle cx="90" cy="86" r="36" fill="url(#duskSun)" />
        <Rect x="16" y="88" width="148" height="72" fill="#18151C" />
        <Polygon points="82,88 98,88 158,158 22,158" fill="#25202B" />
        <Polygon points="82,88 86,88 30,158 22,158" fill={accent} fillOpacity="0.28" />
        <Polygon points="94,88 98,88 158,158 150,158" fill={accent} fillOpacity="0.28" />
        <Path d="M18 88 L162 88" stroke={accent} strokeOpacity="0.45" strokeWidth="1.2" />
      </Svg>

      <View style={styles.duskLaneAnchor} pointerEvents="none">
        <DuskLaneDash delay={0} color={accent} />
        <DuskLaneDash delay={500} color={accent} />
        <DuskLaneDash delay={1000} color={accent} />
      </View>
    </View>
  );
});

const TILT_RAD = (-18 * Math.PI) / 180;
const COS_T = Math.cos(TILT_RAD);
const SIN_T = Math.sin(TILT_RAD);

/**
 * 4. NIGHT (20:00 – 04:59): 3D crescent moon + satellite tracking exact tilted ellipse with depth.
 */
const NightScene = memo(function NightScene({ accent }: { accent: string }) {
  const reduced = useReducedMotion();
  const angle = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    angle.value = withRepeat(
      withTiming(Math.PI * 2, { duration: 4800, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(angle);
  }, [reduced, angle]);

  // Refinement #2: exact tilted ellipse equation (rx=62, ry=24, -18deg) + depth scale/opacity
  const satStyle = useAnimatedStyle(() => {
    const ex = Math.cos(angle.value) * 62;
    const ey = Math.sin(angle.value) * 24;
    const tx = ex * COS_T - ey * SIN_T;
    const ty = ex * SIN_T + ey * COS_T;
    const depth = (Math.sin(angle.value) + 1) / 2; // 0 = back, 1 = front
    return {
      transform: [
        { translateX: tx },
        { translateY: ty },
        { scale: 0.72 + depth * 0.46 },
      ],
      opacity: 0.48 + depth * 0.52,
    };
  });

  return (
    <View style={styles.sceneBox}>
      <Svg width="180" height="180" viewBox="0 0 180 180">
        <Defs>
          <LinearGradient id="moonGrad" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#ECFDF5" stopOpacity="1" />
            <Stop offset="1" stopColor={accent} stopOpacity="0.65" />
          </LinearGradient>
        </Defs>
        <Circle cx="36" cy="52" r="1.8" fill={accent} fillOpacity="0.65" />
        <Circle cx="144" cy="46" r="1.4" fill="#FFFFFF" fillOpacity="0.55" />
        <Circle cx="152" cy="112" r="1.8" fill="#FCD34D" fillOpacity="0.65" />
        <Circle cx="28" cy="118" r="1.3" fill="#FFFFFF" fillOpacity="0.45" />
        <Ellipse
          cx="90"
          cy="90"
          rx="62"
          ry="24"
          stroke={accent}
          strokeOpacity="0.28"
          strokeWidth="1.2"
          transform="rotate(-18 90 90)"
          fill="none"
        />
        <Circle cx="90" cy="90" r="34" fill="url(#moonGrad)" />
        <Circle cx="104" cy="80" r="29" fill="#05120E" />
      </Svg>

      <View style={[styles.layerAbs, styles.centerFill]} pointerEvents="none">
        <Animated.View style={[styles.orbitSat, satStyle]} />
      </View>
    </View>
  );
});

export const TimeScene3D = memo(function TimeScene3D({
  phase,
  accent,
}: {
  phase: TimePhase;
  accent: string;
}) {
  switch (phase) {
    case 'dawn':
      return <DawnScene accent={accent} />;
    case 'day':
      return <DayScene accent={accent} />;
    case 'dusk':
      return <DuskScene accent={accent} />;
    case 'night':
      return <NightScene accent={accent} />;
  }
});

const RAIN_DROPS = [
  { left: '9%', height: 42, delay: 0, dur: 1120, opacity: 0.16 },
  { left: '22%', height: 54, delay: 240, dur: 1280, opacity: 0.22 },
  { left: '35%', height: 36, delay: 500, dur: 1020, opacity: 0.14 },
  { left: '49%', height: 48, delay: 140, dur: 1200, opacity: 0.18 },
  { left: '62%', height: 56, delay: 400, dur: 1340, opacity: 0.2 },
  { left: '75%', height: 40, delay: 680, dur: 1060, opacity: 0.15 },
  { left: '89%', height: 46, delay: 100, dur: 1160, opacity: 0.18 },
] as const;

const WIND_LINES = [
  { top: '24%', width: 96, delay: 0, dur: 2200 },
  { top: '48%', width: 132, delay: 650, dur: 2500 },
  { top: '72%', width: 84, delay: 1200, dur: 2100 },
] as const;

const RainStreak = memo(function RainStreak({
  left,
  height,
  delay,
  dur,
  opacity,
  color,
}: {
  left: `${number}%`;
  height: number;
  delay: number;
  dur: number;
  opacity: number;
  color: string;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withDelay(
      delay,
      withRepeat(withTiming(1, { duration: dur, easing: Easing.linear }), -1, false),
    );
    return () => cancelAnimation(progress);
  }, [delay, dur, progress]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -80 + progress.value * 920 },
      { translateX: -progress.value * 64 },
      { rotate: '12deg' },
    ],
    opacity: progress.value < 0.08 ? progress.value * 10 * opacity : opacity,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.rainDrop, { left, height, backgroundColor: color }, animStyle]}
    />
  );
});

const WindLine = memo(function WindLine({
  top,
  width,
  delay,
  dur,
  color,
}: {
  top: `${number}%`;
  width: number;
  delay: number;
  dur: number;
  color: string;
}) {
  const slide = useSharedValue(0);
  useEffect(() => {
    slide.value = withDelay(
      delay,
      withRepeat(withTiming(1, { duration: dur, easing: Easing.inOut(Easing.ease) }), -1, false),
    );
    return () => cancelAnimation(slide);
  }, [delay, dur, slide]);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: -140 + slide.value * 560 }],
    opacity: slide.value < 0.2 ? slide.value * 1.4 : (1 - slide.value) * 0.36,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.windLine, { top, width, backgroundColor: color }, style]}
    />
  );
});

const FogBands = memo(function FogBands({ color }: { color: string }) {
  const drift = useSharedValue(0);
  useEffect(() => {
    drift.value = withRepeat(
      withTiming(1, { duration: 7600, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(drift);
  }, [drift]);

  const bandA = useAnimatedStyle(() => ({
    transform: [{ translateX: -32 + drift.value * 64 }],
  }));
  const bandB = useAnimatedStyle(() => ({
    transform: [{ translateX: 36 - drift.value * 72 }],
  }));

  return (
    <View style={styles.fogWrap} pointerEvents="none">
      <Animated.View style={[styles.fogBandA, { backgroundColor: color }, bandA]} />
      <Animated.View style={[styles.fogBandB, { backgroundColor: color }, bandB]} />
    </View>
  );
});

export const ClimateOverlay = memo(function ClimateOverlay({
  climate,
  palette,
}: {
  climate: ClimateMode;
  palette: SplashAtmospherePalette;
}) {
  const reduced = useReducedMotion();
  if (reduced || climate === 'clear') return null;

  if (climate === 'rain' || climate === 'storm') {
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {RAIN_DROPS.map((d) => (
          <RainStreak
            key={d.left}
            left={d.left}
            height={d.height}
            delay={d.delay}
            dur={d.dur}
            opacity={climate === 'storm' ? Math.min(0.32, d.opacity + 0.08) : d.opacity}
            color={palette.accent}
          />
        ))}
      </View>
    );
  }

  if (climate === 'fog') {
    return <FogBands color={palette.accentSoft} />;
  }

  if (climate === 'wind') {
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {WIND_LINES.map((w) => (
          <WindLine
            key={w.top}
            top={w.top}
            width={w.width}
            delay={w.delay}
            dur={w.dur}
            color={palette.accent}
          />
        ))}
      </View>
    );
  }

  return <View style={styles.heatVeil} pointerEvents="none" />;
});

const styles = StyleSheet.create({
  sceneBox: {
    width: 180,
    height: 180,
    alignItems: 'center',
    justifyContent: 'center',
  },
  layerAbs: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  centerFill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayShadowPos: {
    position: 'absolute',
    left: 92,
    top: 98,
    width: 24,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayShadowOval: {
    width: 22,
    height: 8,
    borderRadius: 11,
  },
  duskLaneAnchor: {
    position: 'absolute',
    top: 89,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  duskLaneDash: {
    position: 'absolute',
    width: 3,
    height: 10,
    borderRadius: 2,
  },
  orbitSat: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#FCD34D',
  },
  rainDrop: {
    position: 'absolute',
    top: 0,
    width: 1.2,
    borderRadius: 1,
  },
  windLine: {
    position: 'absolute',
    left: 0,
    height: 1.4,
    borderRadius: 1,
  },
  fogWrap: {
    position: 'absolute',
    left: -60,
    right: -60,
    bottom: 100,
    gap: 24,
  },
  fogBandA: { height: 56, borderRadius: 28, opacity: 0.22 },
  fogBandB: { height: 44, borderRadius: 22, opacity: 0.16 },
  heatVeil: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 260,
    backgroundColor: 'rgba(249, 115, 22, 0.08)',
  },
});
