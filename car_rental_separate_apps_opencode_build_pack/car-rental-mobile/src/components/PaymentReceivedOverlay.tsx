import { Check } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts } from '../theme/tokens';

const { width: SW, height: SH } = Dimensions.get('window');

const CONFETTI = Array.from({ length: 24 }, (_, i) => {
  const palette = ['#34D399', '#FBBF24', '#FFFFFF', '#6EE7B7', '#FDE68A', '#10B981'];
  const startX = ((i + 0.5) / 24) * SW;
  const driftX = (i % 2 === 0 ? 1 : -1) * (20 + (i * 17) % 55);
  const endY = SH * (0.48 + ((i * 23) % 45) / 100);
  const delay = (i * 45) % 450;
  const duration = 1700 + ((i * 130) % 900);
  return {
    id: i,
    startX,
    driftX,
    endY,
    delay,
    duration,
    color: palette[i % palette.length],
    rot: (i % 2 === 0 ? 1 : -1) * (140 + (i * 35) % 180),
    w: i % 3 === 0 ? 8 : 6,
    h: i % 2 === 0 ? 5 : 8,
  };
});

function FallingPiece({ p }: { p: (typeof CONFETTI)[number] }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      p.delay,
      withTiming(1, { duration: p.duration, easing: Easing.out(Easing.quad) }),
    );
  }, [p.delay, p.duration, progress]);

  const anim = useAnimatedStyle(() => ({
    opacity: progress.value < 0.65 ? 0.92 : Math.max(0, (1 - progress.value) / 0.35),
    transform: [
      { translateX: p.driftX * progress.value },
      { translateY: -24 + p.endY * progress.value },
      { rotate: `${p.rot * progress.value}deg` },
    ],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.piece,
        {
          left: p.startX,
          width: p.w,
          height: p.h,
          backgroundColor: p.color,
        },
        anim,
      ]}
    />
  );
}

type Props = {
  visible: boolean;
  amountText: string;
  subtitle?: string;
  eyebrow?: string;
  primaryLabel: string;
  autoRedirectSec?: number;
  onPrimary: () => void;
};

export function PaymentReceivedOverlay({
  visible,
  amountText,
  subtitle,
  eyebrow = 'PAYMENT RECEIVED',
  primaryLabel,
  autoRedirectSec = 4,
  onPrimary,
}: Props) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [secondsLeft, setSecondsLeft] = useState(autoRedirectSec);

  const ringScale = useSharedValue(0.84);
  const ringOpacity = useSharedValue(0);
  const haloScale = useSharedValue(0.95);
  const haloOpacity = useSharedValue(0.45);
  const halo2Scale = useSharedValue(0.95);
  const halo2Opacity = useSharedValue(0.3);
  const textOpacity = useSharedValue(0);
  const textY = useSharedValue(10);
  const barProgress = useSharedValue(0);

  useEffect(() => {
    if (!visible) return;
    setSecondsLeft(autoRedirectSec);
    const interval = setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    const timer = setTimeout(() => {
      onPrimary();
    }, autoRedirectSec * 1000);
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
    };
  }, [visible, autoRedirectSec, onPrimary]);

  useEffect(() => {
    if (!visible) return;
    if (reduceMotion) {
      ringScale.value = 1;
      ringOpacity.value = 1;
      haloOpacity.value = 0;
      halo2Opacity.value = 0;
      textOpacity.value = 1;
      textY.value = 0;
      barProgress.value = 1;
      return;
    }
    ringScale.value = 0.84;
    ringOpacity.value = 0;
    haloScale.value = 0.95;
    haloOpacity.value = 0.45;
    halo2Scale.value = 0.95;
    halo2Opacity.value = 0.3;
    textOpacity.value = 0;
    textY.value = 10;
    barProgress.value = 0;

    ringScale.value = withTiming(1, { duration: 360, easing: Easing.out(Easing.cubic) });
    ringOpacity.value = withTiming(1, { duration: 280 });
    haloScale.value = withRepeat(
      withTiming(1.48, { duration: 1850, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
    haloOpacity.value = withRepeat(
      withTiming(0, { duration: 1850, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
    halo2Scale.value = withDelay(
      650,
      withRepeat(withTiming(1.65, { duration: 1850, easing: Easing.out(Easing.cubic) }), -1, false),
    );
    halo2Opacity.value = withDelay(
      650,
      withRepeat(withTiming(0, { duration: 1850, easing: Easing.out(Easing.cubic) }), -1, false),
    );
    textOpacity.value = withDelay(110, withTiming(1, { duration: 300 }));
    textY.value = withDelay(110, withTiming(0, { duration: 300, easing: Easing.out(Easing.cubic) }));
    barProgress.value = withTiming(1, {
      duration: autoRedirectSec * 1000,
      easing: Easing.linear,
    });
  }, [
    visible,
    reduceMotion,
    autoRedirectSec,
    barProgress,
    halo2Opacity,
    halo2Scale,
    haloOpacity,
    haloScale,
    ringOpacity,
    ringScale,
    textOpacity,
    textY,
  ]);

  const checkAnim = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));
  const haloAnim = useAnimatedStyle(() => ({
    opacity: haloOpacity.value,
    transform: [{ scale: haloScale.value }],
  }));
  const halo2Anim = useAnimatedStyle(() => ({
    opacity: halo2Opacity.value,
    transform: [{ scale: halo2Scale.value }],
  }));
  const copyAnim = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
    transform: [{ translateY: textY.value }],
  }));
  const barAnim = useAnimatedStyle(() => ({
    width: `${Math.min(100, Math.max(0, barProgress.value * 100))}%`,
  }));

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent={false} animationType="fade" statusBarTranslucent>
      <View
        style={[
          styles.screen,
          { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 22) },
        ]}
      >
        {!reduceMotion ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {CONFETTI.map((c) => (
              <FallingPiece key={c.id} p={c} />
            ))}
          </View>
        ) : null}

        <View style={styles.center}>
          <View style={styles.checkWrap}>
            <Animated.View pointerEvents="none" style={[styles.pulseHalo, haloAnim]} />
            <Animated.View pointerEvents="none" style={[styles.pulseHalo, halo2Anim]} />
            <Animated.View style={[styles.checkRingOuter, checkAnim]}>
              <View style={styles.checkRingInner}>
                <Check color="#022C22" size={34} strokeWidth={3.2} />
              </View>
            </Animated.View>
          </View>

          <Animated.View style={[styles.copy, copyAnim]}>
            <Text style={styles.eyebrow}>{eyebrow}</Text>
            <Text style={styles.amount}>{amountText}</Text>
            {subtitle ? (
              <View style={styles.subPill}>
                <Text style={styles.subtitle} numberOfLines={2}>
                  {subtitle}
                </Text>
              </View>
            ) : null}
          </Animated.View>
        </View>

        <Animated.View style={[styles.actions, copyAnim]}>
          <View style={styles.progressTrack}>
            <Animated.View style={[styles.progressFill, barAnim]} />
          </View>
          <Text style={styles.autoHint}>
            {secondsLeft > 0 ? `Opening automatically in ${secondsLeft}s…` : 'Opening…'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onPrimary}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>{primaryLabel}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#04281D',
    paddingHorizontal: 22,
    justifyContent: 'space-between',
  },
  piece: {
    position: 'absolute',
    top: 0,
    borderRadius: 2,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
  },
  checkWrap: {
    width: 120,
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseHalo: {
    position: 'absolute',
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1.5,
    borderColor: '#6EE7B7',
  },
  checkRingOuter: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: 'rgba(52, 211, 153, 0.16)',
    borderWidth: 1.5,
    borderColor: 'rgba(110, 231, 183, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkRingInner: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#34D399',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    alignItems: 'center',
    gap: 8,
  },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    letterSpacing: 1.5,
    color: '#6EE7B7',
  },
  amount: {
    fontFamily: fonts.extrabold,
    fontSize: 40,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
  },
  subPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    marginTop: 2,
  },
  subtitle: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.9)',
    textAlign: 'center',
  },
  actions: {
    gap: 8,
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  progressFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: '#34D399',
  },
  autoHint: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: 'rgba(255,255,255,0.68)',
    textAlign: 'center',
    marginBottom: 2,
    fontVariant: ['tabular-nums'],
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: '#04281D',
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
});
