import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

const PIECES = [
  { x: -110, y: 82, r: 22, color: '#005D42', delay: 0, w: 7, h: 4 },
  { x: -82, y: 104, r: -35, color: '#10B981', delay: 40, w: 6, h: 6 },
  { x: -54, y: 68, r: 18, color: '#F59E0B', delay: 20, w: 8, h: 4 },
  { x: -26, y: 98, r: -24, color: '#34D399', delay: 60, w: 6, h: 4 },
  { x: -8, y: 74, r: 42, color: '#059669', delay: 10, w: 7, h: 5 },
  { x: 18, y: 102, r: -18, color: '#FBBF24', delay: 50, w: 6, h: 6 },
  { x: 46, y: 72, r: 30, color: '#10B981', delay: 30, w: 8, h: 4 },
  { x: 76, y: 96, r: -40, color: '#005D42', delay: 70, w: 7, h: 4 },
  { x: 104, y: 80, r: 26, color: '#F59E0B', delay: 15, w: 6, h: 5 },
  { x: 122, y: 92, r: -22, color: '#34D399', delay: 55, w: 6, h: 4 },
  { x: -96, y: 58, r: -12, color: '#6EE7B7', delay: 80, w: 5, h: 5 },
  { x: 88, y: 56, r: 16, color: '#FDE68A', delay: 65, w: 5, h: 5 },
] as const;

function ConfettiPiece({ piece }: { piece: (typeof PIECES)[number] }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      piece.delay,
      withTiming(1, { duration: 1050, easing: Easing.out(Easing.cubic) }),
    );
  }, [piece.delay, progress]);

  const anim = useAnimatedStyle(() => ({
    opacity: progress.value < 0.7 ? 1 : Math.max(0, (1 - progress.value) / 0.3),
    transform: [
      { translateX: piece.x * progress.value },
      { translateY: -12 + piece.y * progress.value },
      { rotate: `${piece.r * progress.value}deg` },
      { scale: 1 - 0.15 * progress.value },
    ],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.piece,
        {
          width: piece.w,
          height: piece.h,
          borderRadius: 2,
          backgroundColor: piece.color,
        },
        anim,
      ]}
    />
  );
}

/**
 * Subtle, calm one-shot confetti burst for verified payment confirmations.
 * GPU-only (transform + opacity), zero external deps, respects reduced motion.
 */
export function PaymentConfetti() {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return null;
  return (
    <View pointerEvents="none" style={styles.host}>
      {PIECES.map((piece, idx) => (
        <ConfettiPiece key={idx} piece={piece} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    top: 12,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
    zIndex: 10,
  },
  piece: {
    position: 'absolute',
  },
});
