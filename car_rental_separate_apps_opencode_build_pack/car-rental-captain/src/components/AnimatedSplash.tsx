import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInUp,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { resolveCurrentSplashAtmosphere } from '../../../wheelhouse-shared/utils/splashAtmosphere';
import { fonts, radii, semantic, spacing } from '../theme/tokens';

const SEGMENTS = [0, 1, 2, 3, 4];

export type AnimatedSplashProps = {
  /** Triggers the smooth cockpit handoff exit once fonts + session are ready. */
  exiting?: boolean;
  /** Live boot status label shown inside the bottom command dock. */
  statusText?: string;
  /** Called after the exit transition completes so the overlay can unmount. */
  onExitComplete?: () => void;
};

/**
 * Kwiqdo Pilot — Editorial Ignition Splash Screen.
 * Complete ground-up redesign:
 * - Asymmetric architectural hero (massive wordmark + geometric K-chevron mark)
 * - Perspective vanishing-point road grid + sweeping diagonal light beam
 * - Giant background watermark typography ("PILOT")
 * - Bottom frosted telemetry dock with 5-segment ignition meter
 * - Strictly GPU-only Reanimated 4 (transform & opacity), reduced-motion safe
 */
export function AnimatedSplash({
  exiting = false,
  statusText = 'Initializing cockpit…',
  onExitComplete,
}: AnimatedSplashProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const palette = useMemo(() => resolveCurrentSplashAtmosphere(), []);
  const exitStartedRef = useRef(false);

  const rootOpacity = useSharedValue(1);
  const rootTranslateY = useSharedValue(0);
  const rootScale = useSharedValue(1);

  const markScale = useSharedValue(reducedMotion ? 1 : 0.78);
  const markRotate = useSharedValue(reducedMotion ? 0 : -8);
  const ruleScaleX = useSharedValue(reducedMotion ? 1 : 0);
  const beamX = useSharedValue(-width);
  const watermarkY = useSharedValue(reducedMotion ? 0 : 24);
  const segCycle = useSharedValue(0);
  const liveDot = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) return;

    markScale.value = withSpring(1, { damping: 14, stiffness: 220, mass: 0.85 });
    markRotate.value = withSpring(0, { damping: 16, stiffness: 200 });
    ruleScaleX.value = withDelay(
      140,
      withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) }),
    );
    watermarkY.value = withTiming(0, {
      duration: 700,
      easing: Easing.out(Easing.cubic),
    });
    beamX.value = withRepeat(
      withSequence(
        withTiming(width * 1.2, { duration: 1500, easing: Easing.inOut(Easing.cubic) }),
        withTiming(-width, { duration: 0 }),
        withDelay(450, withTiming(-width, { duration: 0 })),
      ),
      -1,
      false,
    );
    segCycle.value = withRepeat(
      withTiming(SEGMENTS.length + 1, {
        duration: 1200,
        easing: Easing.linear,
      }),
      -1,
      false,
    );
    liveDot.value = withRepeat(
      withSequence(
        withTiming(0.28, { duration: 550, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 550, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );

    return () => {
      cancelAnimation(markScale);
      cancelAnimation(markRotate);
      cancelAnimation(ruleScaleX);
      cancelAnimation(beamX);
      cancelAnimation(watermarkY);
      cancelAnimation(segCycle);
      cancelAnimation(liveDot);
    };
  }, [
    reducedMotion,
    width,
    markScale,
    markRotate,
    ruleScaleX,
    beamX,
    watermarkY,
    segCycle,
    liveDot,
  ]);

  useEffect(() => {
    if (!exiting || exitStartedRef.current) return;
    exitStartedRef.current = true;

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    const duration = reducedMotion ? 140 : 280;
    if (!reducedMotion) {
      rootTranslateY.value = withTiming(-18, {
        duration,
        easing: Easing.out(Easing.cubic),
      });
      rootScale.value = withTiming(1.04, {
        duration,
        easing: Easing.out(Easing.cubic),
      });
    }
    rootOpacity.value = withTiming(
      0,
      { duration, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished && onExitComplete) {
          runOnJS(onExitComplete)();
        }
      },
    );
  }, [exiting, reducedMotion, rootOpacity, rootScale, rootTranslateY, onExitComplete]);

  const rootStyle = useAnimatedStyle(() => ({
    opacity: rootOpacity.value,
    transform: [{ translateY: rootTranslateY.value }, { scale: rootScale.value }],
  }));

  const markStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: markScale.value },
      { rotate: `${markRotate.value}deg` },
    ],
  }));

  const ruleStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: ruleScaleX.value }],
  }));

  const beamStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: beamX.value }, { skewX: '-22deg' }],
  }));

  const watermarkStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: watermarkY.value }],
  }));

  const liveDotStyle = useAnimatedStyle(() => ({
    opacity: exiting ? 1 : liveDot.value,
  }));

  return (
    <Animated.View
      pointerEvents={exiting ? 'none' : 'auto'}
      style={[
        styles.root,
        {
          backgroundColor: palette.bg,
          paddingTop: insets.top + spacing.lg,
          paddingBottom: Math.max(insets.bottom, spacing.lg) + spacing.md,
        },
        rootStyle,
      ]}
      accessibilityLabel="Loading Kwiqdo Pilot"
      accessibilityLiveRegion="polite"
    >
      {/* Perspective highway vanishing-point grid */}
      <View style={styles.gridBackdrop} pointerEvents="none">
        <Svg width={width} height={height * 0.56} viewBox="0 0 390 420" preserveAspectRatio="xMidYMax slice">
          {/* Horizon baseline */}
          <Line x1="0" y1="150" x2="390" y2="150" stroke={palette.accent} strokeOpacity="0.16" strokeWidth="1" />
          {/* Converging road lanes */}
          <Line x1="195" y1="150" x2="-40" y2="420" stroke={palette.accent} strokeOpacity="0.22" strokeWidth="1.2" />
          <Line x1="195" y1="150" x2="72" y2="420" stroke={palette.accent} strokeOpacity="0.14" strokeWidth="1" />
          <Line x1="195" y1="150" x2="195" y2="420" stroke={palette.waypointFill} strokeOpacity="0.32" strokeWidth="1.4" strokeDasharray="10 12" />
          <Line x1="195" y1="150" x2="318" y2="420" stroke={palette.accent} strokeOpacity="0.14" strokeWidth="1" />
          <Line x1="195" y1="150" x2="430" y2="420" stroke={palette.accent} strokeOpacity="0.22" strokeWidth="1.2" />
          {/* Horizontal depth lines */}
          <Line x1="0" y1="186" x2="390" y2="186" stroke={palette.routeSubStroke} strokeWidth="1" />
          <Line x1="0" y1="230" x2="390" y2="230" stroke={palette.routeSubStroke} strokeWidth="1" />
          <Line x1="0" y1="286" x2="390" y2="286" stroke={palette.routeStroke} strokeWidth="1" />
          <Line x1="0" y1="354" x2="390" y2="354" stroke={palette.routeStroke} strokeWidth="1" />
        </Svg>
      </View>

      {/* Diagonal kinetic light sheen sweeping across canvas */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.lightBeam,
          { backgroundColor: palette.accentSoft },
          beamStyle,
        ]}
      />

      {/* Giant editorial watermark behind centerpiece */}
      <Animated.View style={[styles.watermarkWrap, watermarkStyle]} pointerEvents="none">
        <Text style={[styles.watermark, { color: palette.accent }]}>PILOT</Text>
      </Animated.View>

      {/* TOP HUD BAR */}
      <Animated.View entering={FadeIn.duration(260)} style={styles.hudRow}>
        <View style={[styles.hudBadge, { borderColor: palette.emblemBorder, backgroundColor: palette.accentSoft }]}>
          <Animated.View
            style={[
              styles.hudDot,
              { backgroundColor: exiting ? palette.accent : semantic.gold },
              liveDotStyle,
            ]}
          />
          <Text style={[styles.hudText, { color: palette.accent }]}>
            {exiting ? 'SYSTEM READY' : 'DISPATCH LIVE'}
          </Text>
        </View>

        <View style={[styles.phasePill, { borderColor: palette.routeStroke }]}>
          <Text style={styles.phaseText}>{palette.label.toUpperCase()} SHIFT</Text>
        </View>
      </Animated.View>

      {/* CENTERPIECE — Bold Asymmetric Editorial Ignition */}
      <View style={styles.heroBlock}>
        <View style={styles.markRow}>
          <Animated.View
            style={[
              styles.markTile,
              {
                backgroundColor: palette.accent,
                shadowColor: palette.accent,
              },
              markStyle,
            ]}
          >
            <Svg width="40" height="40" viewBox="0 0 40 40" fill="none">
              <Path
                d="M11 7H17.5V18.2L27.8 7H35L23.2 19.6L35.4 33H27.8L17.5 21.3V33H11V7Z"
                fill="#04150F"
              />
              <Rect x="4.5" y="17.5" width="4.5" height="5" rx="1.5" fill="#04150F" />
            </Svg>
          </Animated.View>

          <View style={styles.signalBars}>
            <View style={[styles.sigBar, styles.sigBarTall, { backgroundColor: palette.accent }]} />
            <View style={[styles.sigBar, styles.sigBarMid, { backgroundColor: palette.accent, opacity: 0.65 }]} />
            <View style={[styles.sigBar, styles.sigBarShort, { backgroundColor: semantic.gold }]} />
          </View>
        </View>

        <Animated.View entering={FadeInDown.delay(70).duration(340)} style={styles.wordmarkWrap}>
          <Text style={styles.wordmark}>KWIQDO</Text>
          <View style={styles.sublineRow}>
            <Animated.View
              style={[
                styles.accentRule,
                { backgroundColor: semantic.gold },
                ruleStyle,
              ]}
            />
            <Text style={[styles.subline, { color: semantic.gold }]}>PILOT PARTNER</Text>
          </View>
        </Animated.View>

        <Animated.Text entering={FadeInDown.delay(150).duration(340)} style={styles.heroCaption}>
          {palette.greeting}
        </Animated.Text>
      </View>

      {/* BOTTOM COMMAND DOCK */}
      <Animated.View
        entering={FadeInUp.delay(160).duration(340)}
        style={[
          styles.dock,
          {
            borderColor: palette.emblemBorder,
          },
        ]}
      >
        <View style={styles.dockHeader}>
          <View style={styles.statusRow}>
            <Animated.View
              style={[
                styles.statusDot,
                { backgroundColor: exiting ? palette.accent : semantic.gold },
                liveDotStyle,
              ]}
            />
            <Text style={styles.statusText}>{statusText}</Text>
          </View>
          <View style={[styles.modeChip, { backgroundColor: palette.accentSoft }]}>
            <Text style={[styles.modeText, { color: exiting ? palette.accent : semantic.gold }]}>
              {exiting ? 'READY' : 'SYNC'}
            </Text>
          </View>
        </View>

        <View style={styles.segmentRow}>
          {SEGMENTS.map((idx) => (
            <IgnitionSegment
              key={idx}
              index={idx}
              cycle={segCycle}
              activeColor={palette.accent}
              ready={exiting}
              reducedMotion={Boolean(reducedMotion)}
            />
          ))}
        </View>

        <View style={styles.capRow}>
          <Text style={styles.capItem}>Rides</Text>
          <View style={[styles.capDot, { backgroundColor: palette.accent }]} />
          <Text style={styles.capItem}>Parcels</Text>
          <View style={[styles.capDot, { backgroundColor: palette.accent }]} />
          <Text style={styles.capItem}>Fast Payouts</Text>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

type SegmentProps = {
  index: number;
  cycle: { value: number };
  activeColor: string;
  ready: boolean;
  reducedMotion: boolean;
};

function IgnitionSegment({ index, cycle, activeColor, ready, reducedMotion }: SegmentProps) {
  const animStyle = useAnimatedStyle(() => {
    if (ready) {
      return { opacity: 1, transform: [{ scaleY: 1 }] };
    }
    if (reducedMotion) {
      return { opacity: index < 3 ? 0.9 : 0.25, transform: [{ scaleY: 1 }] };
    }
    const distance = Math.abs(cycle.value - (index + 0.5));
    const lit = Math.max(0.22, Math.min(1, 1.35 - distance * 0.65));
    return {
      opacity: lit,
      transform: [{ scaleY: lit > 0.7 ? 1.2 : 1 }],
    };
  });

  return (
    <Animated.View
      style={[
        styles.segment,
        { backgroundColor: activeColor },
        animStyle,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    overflow: 'hidden',
  },
  gridBackdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  lightBeam: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    width: 110,
    opacity: 0.45,
  },
  watermarkWrap: {
    position: 'absolute',
    left: -14,
    right: -14,
    top: '34%',
    alignItems: 'center',
  },
  watermark: {
    fontFamily: fonts.extrabold,
    fontSize: 122,
    letterSpacing: 12,
    opacity: 0.055,
  },
  hudRow: {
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
  phasePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  phaseText: {
    fontFamily: fonts.semibold,
    fontSize: 10,
    color: 'rgba(237, 242, 237, 0.72)',
    letterSpacing: 1.2,
  },
  heroBlock: {
    gap: 20,
    paddingBottom: spacing.lg,
  },
  markRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 14,
  },
  markTile: {
    width: 72,
    height: 72,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 10,
  },
  signalBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    paddingBottom: 6,
  },
  sigBar: {
    width: 5,
    borderRadius: 3,
  },
  sigBarTall: {
    height: 30,
  },
  sigBarMid: {
    height: 20,
  },
  sigBarShort: {
    height: 11,
  },
  wordmarkWrap: {
    gap: 10,
  },
  wordmark: {
    fontFamily: fonts.extrabold,
    fontSize: 48,
    lineHeight: 50,
    color: '#FFFFFF',
    letterSpacing: -1.4,
  },
  sublineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  accentRule: {
    width: 44,
    height: 3,
    borderRadius: 2,
    transformOrigin: 'left',
  },
  subline: {
    fontFamily: fonts.bold,
    fontSize: 13,
    letterSpacing: 3.4,
  },
  heroCaption: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: 'rgba(237, 242, 237, 0.7)',
    maxWidth: 280,
    lineHeight: 20,
  },
  dock: {
    backgroundColor: 'rgba(4, 22, 16, 0.86)',
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 14,
  },
  dockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  modeChip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  modeText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 1.4,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 7,
    height: 5,
    alignItems: 'center',
  },
  segment: {
    flex: 1,
    height: 4,
    borderRadius: radii.full,
  },
  capRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  capItem: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: 'rgba(237, 242, 237, 0.64)',
    letterSpacing: 0.4,
  },
  capDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    opacity: 0.7,
  },
});
