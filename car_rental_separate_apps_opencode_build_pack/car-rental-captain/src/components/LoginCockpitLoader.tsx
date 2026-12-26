import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { CheckCircle2, MapPin, ShieldCheck, Zap } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { fonts, radii } from '../theme/tokens';

const DURATION_MS = 3200;
const PREVIEW_LOCK = false;

const EQ_BARS = [0, 1, 2, 3, 4];
const IGNITION_SEGMENTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const ROAD_DASHES = [0, 1, 2, 3, 4, 5];

const STAGES = [
  {
    key: 'auth',
    code: '01',
    label: 'Auth',
    watermark: 'SYNC',
    headline: 'Verifying\nyour shift',
    sub: 'Encrypted pilot handshake in progress',
    accent: '#9FFDD3',
    soft: 'rgba(159, 253, 211, 0.14)',
  },
  {
    key: 'radar',
    code: '02',
    label: 'Radar',
    watermark: 'ZONE',
    headline: 'Mapping\nlive zones',
    sub: 'Connecting city demand & offers',
    accent: '#FBBF24',
    soft: 'rgba(251, 191, 36, 0.14)',
  },
  {
    key: 'live',
    code: '03',
    label: 'Live',
    watermark: 'LIVE',
    headline: 'Ready to\nroll, Pilot',
    sub: 'Opening Captain Dashboard',
    accent: '#6EE7B7',
    soft: 'rgba(110, 231, 183, 0.16)',
  },
] as const;

function SideStreak({
  side,
  delay,
  cycle,
  color,
}: {
  side: 'left' | 'right';
  delay: number;
  cycle: { value: number };
  color: string;
}) {
  const streakStyle = useAnimatedStyle(() => {
    const t = (cycle.value + delay) % 1;
    const eased = t * t;
    const dir = side === 'left' ? -1 : 1;
    return {
      transform: [
        { translateY: eased * 240 },
        { translateX: dir * (18 + eased * 135) },
        { scaleY: 0.4 + eased * 1.9 },
        { rotate: `${dir * -28}deg` },
      ],
      opacity: t < 0.1 ? t * 6 : (1 - t) * 0.55,
    };
  });

  return <Animated.View style={[styles.sideStreak, { backgroundColor: color }, streakStyle]} />;
}

function HighwayDash({
  index,
  cycle,
  color,
}: {
  index: number;
  cycle: { value: number };
  color: string;
}) {
  const dashStyle = useAnimatedStyle(() => {
    const t = (cycle.value + index / ROAD_DASHES.length) % 1;
    // Perspective acceleration: slow near horizon, fast near bottom.
    const eased = t * t;
    return {
      transform: [
        { translateY: eased * 250 },
        { scaleY: 0.35 + eased * 1.65 },
        { scaleX: 0.55 + eased * 1.15 },
      ],
      opacity: t < 0.08 ? t * 8 : (1 - t * 0.25) * 0.82,
    };
  });

  return <Animated.View style={[styles.roadDash, { backgroundColor: color }, dashStyle]} />;
}

function EqualizerBar({
  index,
  cycle,
  color,
  boosted,
}: {
  index: number;
  cycle: { value: number };
  color: string;
  boosted: boolean;
}) {
  const barStyle = useAnimatedStyle(() => {
    const wave = Math.sin(cycle.value * Math.PI * 2 + index * 0.95);
    const scaleY = 0.28 + ((wave + 1) / 2) * (boosted ? 0.95 : 0.72);
    return {
      transform: [{ scaleY }],
      opacity: 0.45 + ((wave + 1) / 2) * 0.55,
    };
  });

  return <Animated.View style={[styles.eqBar, { backgroundColor: color }, barStyle]} />;
}

function IgnitionSegment({
  index,
  percent,
  color,
}: {
  index: number;
  percent: number;
  color: string;
}) {
  const threshold = (index + 1) * 10;
  const active = percent >= threshold - 8;
  const isHead = active && percent < threshold + 6;
  return (
    <View
      style={[
        styles.seg,
        active && { backgroundColor: color },
        isHead && styles.segHead,
      ]}
    />
  );
}

export function LoginCockpitLoader({
  pilotName,
  onDone,
}: {
  pilotName?: string;
  onDone: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = Boolean(useReducedMotion());
  const [percent, setPercent] = useState(0);
  const [stageIdx, setStageIdx] = useState(0);
  const [boosted, setBoosted] = useState(false);
  const exitingRef = useRef(false);

  const rootOpacity = useSharedValue(1);
  const rootScale = useSharedValue(1);
  const markScale = useSharedValue(reducedMotion ? 1 : 0.82);
  const markTilt = useSharedValue(reducedMotion ? 0 : -6);
  const beamX = useSharedValue(-width);
  const eqCycle = useSharedValue(0);
  const roadCycle = useSharedValue(0);
  const dotPulse = useSharedValue(1);
  const waterY = useSharedValue(0);

  useEffect(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    if (!reducedMotion) {
      markScale.value = withSpring(1, { damping: 14, stiffness: 210 });
      markTilt.value = withSpring(0, { damping: 16, stiffness: 190 });
      beamX.value = withRepeat(
        withSequence(
          withTiming(width * 1.3, { duration: 1500, easing: Easing.inOut(Easing.cubic) }),
          withTiming(-width, { duration: 0 }),
          withTiming(-width, { duration: 480 }),
        ),
        -1,
        false,
      );
      eqCycle.value = withRepeat(
        withTiming(1, { duration: 1100, easing: Easing.linear }),
        -1,
        false,
      );
      roadCycle.value = withRepeat(
        withTiming(1, { duration: 1450, easing: Easing.linear }),
        -1,
        false,
      );
      dotPulse.value = withRepeat(
        withSequence(
          withTiming(0.32, { duration: 520, easing: Easing.inOut(Easing.quad) }),
          withTiming(1, { duration: 520, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
      waterY.value = withRepeat(
        withSequence(
          withTiming(-10, { duration: 2400, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 2400, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        false,
      );
    }

    const start = Date.now();
    const tick = setInterval(() => {
      const elapsed = PREVIEW_LOCK ? (Date.now() - start) % DURATION_MS : Date.now() - start;
      const pct = Math.min(100, Math.round((elapsed / DURATION_MS) * 100));
      setPercent(pct);
      if (pct >= 72) {
        setStageIdx(2);
      } else if (pct >= 34) {
        setStageIdx(1);
      } else {
        setStageIdx(0);
      }
    }, 50);

    const exitTimer = PREVIEW_LOCK
      ? undefined
      : setTimeout(() => {
          if (exitingRef.current) return;
          exitingRef.current = true;
          setPercent(100);
          setStageIdx(2);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          // Hand off directly while opaque so native stack cross-fade reveals
          // the dashboard immediately with zero blank screen gap.
          onDone();
        }, DURATION_MS);

    return () => {
      clearInterval(tick);
      if (exitTimer) clearTimeout(exitTimer);
      cancelAnimation(rootOpacity);
      cancelAnimation(rootScale);
      cancelAnimation(markScale);
      cancelAnimation(markTilt);
      cancelAnimation(beamX);
      cancelAnimation(eqCycle);
      cancelAnimation(roadCycle);
      cancelAnimation(dotPulse);
      cancelAnimation(waterY);
    };
  }, [
    onDone,
    reducedMotion,
    width,
    rootOpacity,
    rootScale,
    markScale,
    markTilt,
    beamX,
    eqCycle,
    roadCycle,
    dotPulse,
    waterY,
  ]);

  const stage = STAGES[stageIdx];

  const rootStyle = useAnimatedStyle(() => ({
    opacity: rootOpacity.value,
    transform: [{ scale: rootScale.value }],
  }));

  const markStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: markScale.value * (boosted ? 1.08 : 1) },
      { rotate: `${markTilt.value}deg` },
    ],
  }));

  const beamStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: beamX.value }, { skewX: '-22deg' }],
  }));

  const dotStyle = useAnimatedStyle(() => ({
    opacity: dotPulse.value,
  }));

  const waterStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: waterY.value }],
  }));

  const renderStageIcon = (idx: number, active: boolean) => {
    const color = active ? '#04150F' : 'rgba(255,255,255,0.62)';
    if (idx === 0) return <ShieldCheck color={color} size={13} strokeWidth={2.5} />;
    if (idx === 1) return <MapPin color={color} size={13} strokeWidth={2.5} />;
    return <Zap color={color} size={13} strokeWidth={2.5} />;
  };

  return (
    <Animated.View style={[styles.root, styles.overlay, rootStyle]}>
      <Pressable
        style={[
          styles.pressFill,
          {
            paddingTop: insets.top + 16,
            paddingBottom: Math.max(insets.bottom, 20) + 14,
          },
        ]}
        onPressIn={() => {
          setBoosted(true);
          void Haptics.selectionAsync().catch(() => {});
        }}
        onPressOut={() => setBoosted(false)}
        accessibilityLabel="Launching Captain Dashboard"
      >
        <StatusBar style="light" />

        {/* Perspective Highway Horizon Grid + Animated Center Dashes + Side Speed Streaks */}
        <View style={styles.gridBackdrop} pointerEvents="none">
          <Svg width={width} height={height * 0.54} viewBox="0 0 390 420" preserveAspectRatio="xMidYMax slice">
            <Line x1="0" y1="150" x2="390" y2="150" stroke={stage.accent} strokeOpacity="0.28" strokeWidth="1.2" />
            <Line x1="195" y1="150" x2="-45" y2="420" stroke={stage.accent} strokeOpacity="0.26" strokeWidth="1.3" />
            <Line x1="195" y1="150" x2="72" y2="420" stroke={stage.accent} strokeOpacity="0.16" strokeWidth="1" />
            <Line x1="195" y1="150" x2="318" y2="420" stroke={stage.accent} strokeOpacity="0.16" strokeWidth="1" />
            <Line x1="195" y1="150" x2="435" y2="420" stroke={stage.accent} strokeOpacity="0.26" strokeWidth="1.3" />
            <Line x1="0" y1="190" x2="390" y2="190" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <Line x1="0" y1="242" x2="390" y2="242" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
            <Line x1="0" y1="308" x2="390" y2="308" stroke="rgba(255,255,255,0.11)" strokeWidth="1" />
          </Svg>
          <View style={[styles.roadLane, { top: height * 0.54 * (150 / 420) }]}>
            <View style={[styles.horizonGlow, { backgroundColor: stage.accent }]} />
            {ROAD_DASHES.map((idx) => (
              <HighwayDash
                key={idx}
                index={idx}
                cycle={roadCycle}
                color={boosted ? stage.accent : '#FBBF24'}
              />
            ))}
            <SideStreak side="left" delay={0} cycle={roadCycle} color={stage.accent} />
            <SideStreak side="right" delay={0.22} cycle={roadCycle} color={stage.accent} />
            <SideStreak side="left" delay={0.5} cycle={roadCycle} color="#FBBF24" />
            <SideStreak side="right" delay={0.72} cycle={roadCycle} color="#FBBF24" />
          </View>
        </View>

        {/* Sweeping Diagonal Kinetic Light Beam */}
        <Animated.View
          pointerEvents="none"
          style={[styles.beam, { backgroundColor: stage.soft }, beamStyle]}
        />

        {/* Oversized Editorial Watermark */}
        <Animated.View style={[styles.watermarkWrap, waterStyle]} pointerEvents="none">
          <Text style={[styles.watermark, { color: stage.accent }]}>{stage.watermark}</Text>
        </Animated.View>

        {/* TOP HUD BAR */}
        <Animated.View entering={FadeIn.duration(260)} style={styles.topRow}>
          <View style={[styles.hudBadge, { borderColor: stage.accent, backgroundColor: stage.soft }]}>
            <Animated.View style={[styles.hudDot, { backgroundColor: stage.accent }, dotStyle]} />
            <Text style={[styles.hudText, { color: stage.accent }]}>
              {boosted ? 'BOOST ACTIVE' : 'SHIFT IGNITION'}
            </Text>
          </View>

          <View style={styles.pilotChip}>
            <Text style={styles.pilotText}>
              PILOT · {pilotName ? pilotName.toUpperCase() : 'KWIQDO'}
            </Text>
          </View>
        </Animated.View>

        {/* ASYMMETRIC EDITORIAL HERO */}
        <View style={styles.hero}>
          <View style={styles.markRow}>
            <Animated.View
              style={[
                styles.markTile,
                { backgroundColor: stage.accent, shadowColor: stage.accent },
                markStyle,
              ]}
            >
              {percent >= 94 ? (
                <CheckCircle2 color="#04150F" size={29} strokeWidth={2.7} />
              ) : (
                <Svg width="28" height="28" viewBox="0 0 40 40" fill="none">
                  <Path
                    d="M11 7H17.5V18.2L27.8 7H35L23.2 19.6L35.4 33H27.8L17.5 21.3V33H11V7Z"
                    fill="#04150F"
                  />
                  <Rect x="4.5" y="17.5" width="4.5" height="5" rx="1.5" fill="#04150F" />
                </Svg>
              )}
            </Animated.View>

            <View style={styles.eqWrap}>
              {EQ_BARS.map((idx) => (
                <EqualizerBar
                  key={idx}
                  index={idx}
                  cycle={eqCycle}
                  color={stage.accent}
                  boosted={boosted}
                />
              ))}
            </View>
          </View>

          <Animated.View entering={FadeInDown.delay(60).duration(320)} style={styles.counterBlock}>
            <View style={styles.pctLine}>
              <Text style={[styles.pctHero, { color: stage.accent }]}>{percent}</Text>
              <Text style={styles.pctSym}>%</Text>
            </View>
            <View style={[styles.accentRule, { backgroundColor: stage.accent }]} />
            <Text style={styles.heroTitle}>{stage.headline}</Text>
            <Text style={styles.heroSub}>{stage.sub}</Text>
          </Animated.View>
        </View>

        {/* BOTTOM COMMAND DOCK */}
        <View style={[styles.dock, { borderColor: stage.soft }]}>
          <View style={styles.telemetryBar}>
            <View style={styles.teleCell}>
              <Text style={styles.teleKey}>GPS</Text>
              <Text style={[styles.teleVal, { color: stageIdx >= 1 ? stage.accent : '#FFFFFF' }]}>
                {stageIdx >= 1 ? 'LOCKED' : 'SCAN'}
              </Text>
            </View>
            <View style={styles.teleDiv} />
            <View style={styles.teleCell}>
              <Text style={styles.teleKey}>LINK</Text>
              <Text style={[styles.teleVal, { color: stage.accent }]}>
                {boosted ? 'TURBO' : 'LIVE'}
              </Text>
            </View>
            <View style={styles.teleDiv} />
            <View style={styles.teleCell}>
              <Text style={styles.teleKey}>MODE</Text>
              <Text style={[styles.teleVal, { color: stageIdx >= 2 ? '#6EE7B7' : '#FFFFFF' }]}>
                DUAL
              </Text>
            </View>
          </View>

          <View style={styles.segRow}>
            {IGNITION_SEGMENTS.map((idx) => (
              <IgnitionSegment key={idx} index={idx} percent={percent} color={stage.accent} />
            ))}
          </View>

          <View style={styles.stageRow}>
            {STAGES.map((item, idx) => {
              const reached = idx <= stageIdx;
              return (
                <View
                  key={item.key}
                  style={[
                    styles.stageChip,
                    reached && { backgroundColor: item.accent, borderColor: item.accent },
                  ]}
                >
                  {renderStageIcon(idx, reached)}
                  <Text style={[styles.stageChipText, reached && styles.stageChipTextActive]}>
                    {item.code} {item.label}
                  </Text>
                </View>
              );
            })}
          </View>

          <Text style={styles.hint}>Hold anywhere for turbo telemetry pulse</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#04140E',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 99,
  },
  pressFill: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    overflow: 'hidden',
  },
  gridBackdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  beam: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    width: 112,
    opacity: 0.45,
  },
  watermarkWrap: {
    position: 'absolute',
    left: -16,
    right: -16,
    top: '30%',
    alignItems: 'center',
  },
  watermark: {
    fontFamily: fonts.extrabold,
    fontSize: 132,
    letterSpacing: 12,
    opacity: 0.055,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  hudBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  hudDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  hudText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 1.5,
  },
  pilotChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  pilotText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: 'rgba(255,255,255,0.85)',
    letterSpacing: 1.2,
  },
  hero: {
    gap: 18,
  },
  roadLane: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 260,
    alignItems: 'center',
  },
  roadDash: {
    position: 'absolute',
    top: 0,
    width: 3.5,
    height: 22,
    borderRadius: 2,
  },
  horizonGlow: {
    position: 'absolute',
    top: -12,
    width: 140,
    height: 24,
    borderRadius: 12,
    opacity: 0.14,
  },
  sideStreak: {
    position: 'absolute',
    top: 6,
    width: 2.5,
    height: 20,
    borderRadius: 2,
  },
  telemetryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  teleCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  teleKey: {
    fontFamily: fonts.semibold,
    fontSize: 9,
    color: 'rgba(255,255,255,0.46)',
    letterSpacing: 1.4,
  },
  teleVal: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    letterSpacing: 0.9,
  },
  teleDiv: {
    width: 1,
    height: 20,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  markRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 14,
  },
  markTile: {
    width: 54,
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 9,
  },
  eqWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    height: 36,
    paddingBottom: 4,
  },
  eqBar: {
    width: 5,
    height: 28,
    borderRadius: 3,
  },
  counterBlock: {
    gap: 6,
  },
  pctLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  pctHero: {
    fontFamily: fonts.extrabold,
    fontSize: 44,
    lineHeight: 46,
    letterSpacing: -1.6,
    fontVariant: ['tabular-nums'],
  },
  pctSym: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: 'rgba(255,255,255,0.68)',
    marginLeft: 3,
  },
  accentRule: {
    width: 36,
    height: 3,
    borderRadius: 2,
    marginVertical: 2,
  },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    lineHeight: 30,
    color: '#FFFFFF',
    letterSpacing: -0.6,
  },
  heroSub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(218, 245, 232, 0.72)',
  },
  dock: {
    backgroundColor: 'rgba(4, 20, 14, 0.86)',
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 13,
  },
  segRow: {
    flexDirection: 'row',
    gap: 5,
    height: 8,
    alignItems: 'center',
  },
  seg: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  segHead: {
    height: 8,
  },
  stageRow: {
    flexDirection: 'row',
    gap: 7,
  },
  stageChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  stageChipText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: 'rgba(255,255,255,0.72)',
  },
  stageChipTextActive: {
    color: '#04150F',
  },
  hint: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: 'rgba(255,255,255,0.44)',
    textAlign: 'center',
    letterSpacing: 0.3,
  },
});
