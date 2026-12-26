import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { CheckCircle2, MapPin, ShieldCheck, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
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
import Svg, { Circle } from 'react-native-svg';
import { fonts, radii } from '../theme/tokens';

const HERO_PORTAL = require('../../assets/splash/app_splash_hero_logo_3d.jpg');
const DURATION_MS = 3000;

const STAGES = [
  {
    key: 'welcome',
    label: 'Account',
    title: 'Preparing your journey…',
    sub: 'Personalizing saved places & offers',
    accent: '#F6D28B',
  },
  {
    key: 'fleet',
    label: 'Fleet',
    title: 'Finding nearby rides…',
    sub: 'Checking instant pickup ETAs',
    accent: '#A7E8CC',
  },
  {
    key: 'ready',
    label: 'Ready',
    title: 'All set. Where to?',
    sub: 'Opening Kwiqdo Home',
    accent: '#99F6E4',
  },
] as const;

/**
 * Kwiqdo Customer App — "Silk Horizon" 3-Second Arrival Loader.
 * Distinct luxury hospitality aesthetic (warm champagne + botanical velvet + floating 3D portal),
 * completely separate from Captain's highway ignition cockpit.
 */
export function LoginJourneyLoader({
  customerName,
  onDone,
}: {
  customerName?: string;
  onDone: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = Boolean(useReducedMotion());
  const [percent, setPercent] = useState(0);
  const [stageIdx, setStageIdx] = useState(0);
  const [glowing, setGlowing] = useState(false);
  const exitingRef = useRef(false);

  const trackWidth = Math.max(200, width - 64);

  const rootOpacity = useSharedValue(1);
  const rootScale = useSharedValue(1);
  const portalScale = useSharedValue(reducedMotion ? 1 : 0.86);
  const progress = useSharedValue(0);
  const waveA = useSharedValue(0);
  const waveB = useSharedValue(0);
  const orbitSpin = useSharedValue(0);

  useEffect(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    progress.value = withTiming(1, {
      duration: DURATION_MS,
      easing: Easing.inOut(Easing.cubic),
    });

    if (!reducedMotion) {
      portalScale.value = withSpring(1, { damping: 16, stiffness: 180 });
      orbitSpin.value = withRepeat(
        withTiming(360, { duration: 14000, easing: Easing.linear }),
        -1,
        false,
      );
      waveA.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 2400, easing: Easing.out(Easing.cubic) }),
          withTiming(0, { duration: 0 }),
        ),
        -1,
        false,
      );
      waveB.value = withDelay(
        1200,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 2400, easing: Easing.out(Easing.cubic) }),
            withTiming(0, { duration: 0 }),
          ),
          -1,
          false,
        ),
      );
    }

    const start = Date.now();
    const tick = setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min(100, Math.round((elapsed / DURATION_MS) * 100));
      setPercent(pct);
      if (pct >= 72) setStageIdx(2);
      else if (pct >= 34) setStageIdx(1);
    }, 55);

    const exitTimer = setTimeout(() => {
      if (exitingRef.current) return;
      exitingRef.current = true;
      setPercent(100);
      setStageIdx(2);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const dur = reducedMotion ? 120 : 260;
      if (!reducedMotion) {
        rootScale.value = withTiming(1.04, { duration: dur, easing: Easing.out(Easing.cubic) });
      }
      rootOpacity.value = withTiming(
        0,
        { duration: dur, easing: Easing.out(Easing.cubic) },
        (finished) => {
          if (finished) runOnJS(onDone)();
        },
      );
    }, DURATION_MS - 260);

    return () => {
      clearInterval(tick);
      clearTimeout(exitTimer);
      cancelAnimation(rootOpacity);
      cancelAnimation(rootScale);
      cancelAnimation(portalScale);
      cancelAnimation(progress);
      cancelAnimation(waveA);
      cancelAnimation(waveB);
      cancelAnimation(orbitSpin);
    };
  }, [onDone, reducedMotion, rootOpacity, rootScale, portalScale, progress, waveA, waveB, orbitSpin]);

  const stage = STAGES[stageIdx];

  const rootStyle = useAnimatedStyle(() => ({
    opacity: rootOpacity.value,
    transform: [{ scale: rootScale.value }],
  }));

  const portalStyle = useAnimatedStyle(() => ({
    transform: [{ scale: portalScale.value * (glowing ? 1.05 : 1) }],
  }));

  const orbitStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${orbitSpin.value}deg` }],
  }));

  const waveAStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.9 + waveA.value * (glowing ? 0.95 : 0.72) }],
    opacity: (1 - waveA.value) * (glowing ? 0.48 : 0.28),
  }));

  const waveBStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.9 + waveB.value * (glowing ? 0.95 : 0.72) }],
    opacity: (1 - waveB.value) * (glowing ? 0.4 : 0.22),
  }));

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.01, progress.value) }],
  }));

  const renderIcon = (idx: number, active: boolean) => {
    const color = active ? '#071612' : 'rgba(255,255,255,0.6)';
    if (idx === 0) return <Sparkles color={color} size={12} strokeWidth={2.4} />;
    if (idx === 1) return <MapPin color={color} size={12} strokeWidth={2.4} />;
    return <ShieldCheck color={color} size={12} strokeWidth={2.4} />;
  };

  return (
    <Animated.View style={[styles.root, rootStyle]}>
      <Pressable
        style={[
          styles.inner,
          {
            paddingTop: insets.top + 24,
            paddingBottom: Math.max(insets.bottom, 24) + 14,
          },
        ]}
        onPressIn={() => {
          setGlowing(true);
          void Haptics.selectionAsync().catch(() => {});
        }}
        onPressOut={() => setGlowing(false)}
        accessibilityLabel="Opening Kwiqdo Home"
      >
        <StatusBar style="light" />

        {/* Top Luxury Header */}
        <Animated.View entering={FadeIn.duration(280)} style={styles.topBar}>
          <View style={styles.brandChip}>
            <View style={[styles.dot, { backgroundColor: stage.accent }]} />
            <Text style={styles.brandText}>KWIQDO</Text>
          </View>
          <Text style={[styles.pctText, { color: stage.accent }]}>{percent}%</Text>
        </Animated.View>

        {/* Center Silk Portal Artwork */}
        <View style={styles.center}>
          <Animated.View
            pointerEvents="none"
            style={[styles.silkWave, { borderColor: stage.accent }, waveAStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[styles.silkWave, { borderColor: stage.accent }, waveBStyle]}
          />

          <Animated.View style={[styles.orbitWrap, orbitStyle]} pointerEvents="none">
            <Svg width="224" height="224" viewBox="0 0 224 224" fill="none">
              <Circle
                cx="112"
                cy="112"
                r="106"
                stroke={stage.accent}
                strokeOpacity="0.28"
                strokeWidth="1"
                strokeDasharray="3 10"
              />
              <Circle cx="112" cy="6" r="4" fill={stage.accent} />
            </Svg>
          </Animated.View>

          <Animated.View style={[styles.portalFrame, { borderColor: stage.accent }, portalStyle]}>
            <Image source={HERO_PORTAL} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
            {percent >= 96 ? (
              <View style={styles.checkOverlay}>
                <CheckCircle2 color={stage.accent} size={46} strokeWidth={2.3} />
              </View>
            ) : null}
          </Animated.View>

          <View style={styles.greetingWrap}>
            <Text style={styles.greeting}>
              {customerName ? `Welcome, ${customerName}` : 'Welcome aboard'}
            </Text>
            <Text style={styles.subTitle}>{stage.title}</Text>
            <Text style={styles.subHint}>{stage.sub}</Text>
          </View>
        </View>

        {/* Bottom Refined Silk Progress Footer */}
        <View style={styles.footer}>
          <View style={[styles.track, { width: trackWidth }]}>
            <Animated.View style={[styles.fill, { backgroundColor: stage.accent }, fillStyle]} />
          </View>

          <View style={styles.pills}>
            {STAGES.map((item, idx) => {
              const reached = idx <= stageIdx;
              return (
                <View
                  key={item.key}
                  style={[
                    styles.pill,
                    reached && { backgroundColor: item.accent, borderColor: item.accent },
                  ]}
                >
                  {renderIcon(idx, reached)}
                  <Text style={[styles.pillText, reached && styles.pillTextActive]}>
                    {item.label}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#071612' },
  inner: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 28 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.25)',
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  brandText: { fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF', letterSpacing: 2.2 },
  pctText: { fontFamily: fonts.extrabold, fontSize: 18, fontVariant: ['tabular-nums'] },
  center: { alignItems: 'center', justifyContent: 'center', gap: 28 },
  silkWave: { position: 'absolute', width: 170, height: 170, borderRadius: 85, borderWidth: 1.2 },
  orbitWrap: { position: 'absolute', width: 224, height: 224, alignItems: 'center', justifyContent: 'center' },
  portalFrame: {
    width: 152,
    height: 152,
    borderRadius: 76,
    overflow: 'hidden',
    borderWidth: 1.5,
    backgroundColor: '#0C241D',
  },
  checkOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(7, 22, 18, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  greetingWrap: { alignItems: 'center', gap: 5 },
  greeting: { fontFamily: fonts.extrabold, fontSize: 24, color: '#FFFFFF', letterSpacing: -0.5 },
  subTitle: { fontFamily: fonts.semibold, fontSize: 14, color: '#F6D28B' },
  subHint: { fontFamily: fonts.medium, fontSize: 12.5, color: 'rgba(233, 245, 238, 0.65)' },
  footer: { alignItems: 'center', gap: 16 },
  track: {
    height: 3.5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  fill: { width: '100%', height: '100%', borderRadius: radii.full, transformOrigin: 'left center' },
  pills: { flexDirection: 'row', gap: 8 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  pillText: { fontFamily: fonts.bold, fontSize: 11.5, color: 'rgba(255,255,255,0.72)' },
  pillTextActive: { color: '#071612' },
});
