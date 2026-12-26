import * as Haptics from 'expo-haptics';
import { Delete } from 'lucide-react-native';
import { useEffect, useRef, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { captainTheme, colors, elevation, fonts, radii } from '../../theme/tokens';

const p = colors.light;
const OTP_LENGTH = 4;

type TileProps = {
  char: string;
  isActive: boolean;
  isAmber: boolean;
  reduceMotion: boolean;
};

function OtpDigitTile({ char, isActive, isAmber, reduceMotion }: TileProps) {
  const isFilled = char.length > 0;
  const scale = useSharedValue(1);
  const cursorOpacity = useSharedValue(1);

  const accent = isAmber ? '#D97706' : '#059669';
  const accentRim = isAmber ? '#B45309' : '#047857';
  const accentSoft = isAmber ? '#FFFBEB' : '#ECFDF5';
  const digitColor = isAmber ? '#92400E' : '#065F46';

  useEffect(() => {
    if (reduceMotion) return;
    scale.value = withTiming(isFilled ? 1.02 : 1, { duration: 110 });
  }, [char, isFilled, reduceMotion, scale]);

  useEffect(() => {
    if (!isActive || reduceMotion) {
      cancelAnimation(cursorOpacity);
      cursorOpacity.value = 1;
      return;
    }
    cursorOpacity.value = withRepeat(
      withSequence(
        withTiming(0.25, { duration: 480, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 480, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    return () => cancelAnimation(cursorOpacity);
  }, [cursorOpacity, isActive, reduceMotion]);

  const tileAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const cursorAnimStyle = useAnimatedStyle(() => ({
    opacity: cursorOpacity.value,
  }));

  return (
    <Animated.View
      style={[
        styles.box,
        isFilled && {
          backgroundColor: accentSoft,
          borderColor: accent,
          borderBottomColor: accentRim,
          borderBottomWidth: 2,
        },
        isActive && {
          borderColor: accent,
          borderBottomColor: accentRim,
          borderWidth: 1.75,
          borderBottomWidth: 2,
          backgroundColor: '#FFFFFF',
        },
        tileAnimStyle,
      ]}
    >
      {isFilled ? (
        <Text style={[styles.digit, { color: digitColor }]} maxFontSizeMultiplier={1.15}>
          {char}
        </Text>
      ) : isActive ? (
        <Animated.View style={[styles.cursorBar, { backgroundColor: accent }, cursorAnimStyle]} />
      ) : (
        <View style={styles.emptyDot} />
      )}
    </Animated.View>
  );
}

type Props = {
  value: string;
  onChange: (next: string) => void;
  onComplete?: (code: string) => void;
  tone?: 'emerald' | 'amber';
  autoFocus?: boolean;
  errorCount?: number;
};

/**
 * Interactive 4-digit 3D tactile OTP pad for Pickup & Drop handover.
 */
export function ActiveRideOtpPad({
  value,
  onChange,
  onComplete,
  tone = 'emerald',
  autoFocus = false,
  errorCount = 0,
}: Props) {
  const reduceMotion = Boolean(useReducedMotion());
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const lastCompletedRef = useRef<string>('');
  const shakeX = useSharedValue(0);
  const digits = value.replace(/[^0-9]/g, '').slice(0, OTP_LENGTH);
  const isAmber = tone === 'amber';
  const showError = errorCount > 0 && digits.length === 0;

  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => inputRef.current?.focus(), 220);
    return () => clearTimeout(t);
  }, [autoFocus]);

  useEffect(() => {
    if (errorCount <= 0) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    if (!reduceMotion) {
      shakeX.value = withSequence(
        withTiming(-10, { duration: 45 }),
        withTiming(10, { duration: 55 }),
        withTiming(-8, { duration: 55 }),
        withTiming(8, { duration: 55 }),
        withTiming(-4, { duration: 45 }),
        withTiming(0, { duration: 45 }),
      );
    }
  }, [errorCount, reduceMotion, shakeX]);

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  return (
    <View style={styles.outer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`4-digit OTP input, ${digits.length} of 4 entered`}
        onPress={() => inputRef.current?.focus()}
        style={styles.wrap}
      >
        <TextInput
          ref={inputRef}
          accessibilityLabel="Handover OTP"
          keyboardType="number-pad"
          maxLength={OTP_LENGTH}
          value={digits}
          onChangeText={(raw) => {
            const clean = raw.replace(/[^0-9]/g, '').slice(0, OTP_LENGTH);
            if (clean.length < OTP_LENGTH) {
              lastCompletedRef.current = '';
            }
            if (clean.length > digits.length) {
              if (clean.length === OTP_LENGTH) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                  () => undefined,
                );
              } else {
                void Haptics.selectionAsync().catch(() => undefined);
              }
            }
            onChange(clean);
            if (clean.length === OTP_LENGTH && onComplete && lastCompletedRef.current !== clean) {
              lastCompletedRef.current = clean;
              setTimeout(() => onComplete(clean), 150);
            }
          }}
          caretHidden
          style={styles.hiddenInput}
        />
        <Animated.View style={[styles.row, shakeStyle]} pointerEvents="none">
          {[0, 1, 2, 3].map((idx) => {
            const char = digits[idx] ?? '';
            const isActive = idx === digits.length && digits.length < OTP_LENGTH;
            return (
              <OtpDigitTile
                key={idx}
                char={char}
                isActive={isActive}
                isAmber={isAmber}
                reduceMotion={reduceMotion}
              />
            );
          })}
        </Animated.View>
      </Pressable>

      <View style={styles.footRow}>
        <Text
          style={[styles.counterText, showError && styles.counterError]}
          maxFontSizeMultiplier={1.1}
        >
          {showError ? 'Wrong OTP · try again' : `${digits.length}/4 digits`}
        </Text>
        {digits.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear OTP"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              onChange('');
              inputRef.current?.focus();
            }}
            style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
          >
            <Delete color={p.onSurfaceVariant} size={13} strokeWidth={2.3} />
            <Text style={styles.clearText} maxFontSizeMultiplier={1.1}>
              Clear
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { gap: 6 },
  wrap: { position: 'relative' },
  hiddenInput: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.01,
    color: 'transparent',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  box: {
    flex: 1,
    maxWidth: 56,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#F6F8F7',
    borderWidth: 1.25,
    borderColor: '#D6DFDA',
    borderBottomWidth: 2,
    borderBottomColor: '#C5D2C9',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  digit: {
    fontFamily: fonts.extrabold,
    fontSize: 20,
    fontVariant: ['tabular-nums'],
  },
  cursorBar: {
    width: 2.5,
    height: 20,
    borderRadius: 2,
  },
  emptyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#CBD5E1',
  },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  counterText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  counterError: { color: '#DC2626' },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: captainTheme.surfaceMuted,
  },
  clearText: { fontFamily: fonts.bold, fontSize: 10.5, color: p.onSurfaceVariant },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});
