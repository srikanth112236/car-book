import * as Haptics from 'expo-haptics';
import { ArrowRight, CheckCircle2, Eye, EyeOff, X } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

export function LivelyInput({
  icon,
  prefix,
  valid,
  errorText,
  isPassword,
  showClear = true,
  value,
  onChangeText,
  ...rest
}: TextInputProps & {
  icon?: ReactNode;
  prefix?: string;
  valid?: boolean;
  errorText?: string;
  isPassword?: boolean;
  showClear?: boolean;
  value: string;
  onChangeText: (text: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(Boolean(isPassword));
  const focusAnim = useSharedValue(0);

  useEffect(() => {
    focusAnim.value = withTiming(focused ? 1 : 0, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
  }, [focused, focusAnim]);

  const boxStyle = useAnimatedStyle(() => ({
    borderColor: errorText
      ? '#DC2626'
      : interpolateColor(focusAnim.value, [0, 1], ['#DDE5E0', '#005D42']),
    backgroundColor: interpolateColor(focusAnim.value, [0, 1], ['#F6F8F7', '#FFFFFF']),
  }));

  return (
    <View style={styles.fieldWrap}>
      <Animated.View style={[styles.inputBox, boxStyle]}>
        {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
        {prefix ? (
          <View style={styles.prefixChip}>
            <Text style={styles.prefixText}>{prefix}</Text>
          </View>
        ) : null}
        <TextInput
          {...rest}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={isPassword ? hidden : rest.secureTextEntry}
          placeholderTextColor="#94A39B"
          onFocus={(e) => {
            setFocused(true);
            void Haptics.selectionAsync().catch(() => undefined);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          style={[styles.input, rest.style]}
        />
        {valid && !isPassword ? (
          <CheckCircle2 color="#059669" size={16} strokeWidth={2.5} />
        ) : null}
        {showClear && focused && value.length > 0 && !isPassword ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onChangeText('')}
            style={styles.clearBtn}
          >
            <X color={p.onSurfaceVariant} size={12} strokeWidth={2.6} />
          </Pressable>
        ) : null}
        {isPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setHidden((prev) => !prev);
            }}
          >
            {hidden ? (
              <Eye color={p.onSurfaceVariant} size={17} strokeWidth={2} />
            ) : (
              <EyeOff color={p.primary} size={17} strokeWidth={2} />
            )}
          </Pressable>
        ) : null}
      </Animated.View>
      {errorText ? <Text style={styles.errText}>{errorText}</Text> : null}
    </View>
  );
}

export function PasswordStrengthBar({ password }: { password: string }) {
  const len = password.length;
  const score =
    len === 0 ? 0 : len < 5 ? 0.28 : len < 8 ? 0.6 : /[0-9!@#$%^&*]/.test(password) ? 1 : 0.82;
  const prog = useSharedValue(score);

  useEffect(() => {
    prog.value = withTiming(score, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [score, prog]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.02, prog.value) }],
    backgroundColor: interpolateColor(
      prog.value,
      [0, 0.35, 0.65, 1],
      ['#E2E8F0', '#EF4444', '#F59E0B', '#059669'],
    ),
  }));

  if (len === 0) return null;

  const label = score < 0.4 ? 'Too short' : score < 0.75 ? 'Almost there (8+)' : 'Strong password';

  return (
    <View style={styles.strengthWrap}>
      <View style={styles.strengthTrack}>
        <Animated.View style={[styles.strengthFill, fillStyle]} />
      </View>
      <Text style={[styles.strengthLabel, score >= 0.75 && { color: '#059669' }]}>{label}</Text>
    </View>
  );
}

export function LivelyButton({
  label,
  loading,
  disabled,
  onPress,
  tone = 'emerald',
}: {
  label: string;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
  tone?: 'emerald' | 'dark' | 'gold';
}) {
  const [pressed, setPressed] = useState(false);
  const pressScale = useSharedValue(1);

  useEffect(() => {
    pressScale.value = withSpring(pressed ? 0.975 : 1, { damping: 18, stiffness: 300 });
  }, [pressed, pressScale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const bg = tone === 'dark' ? '#0B1712' : tone === 'gold' ? '#005D42' : '#005D42';
  const fg = '#FFFFFF';

  return (
    <Animated.View style={animStyle}>
      <Pressable
        accessibilityRole="button"
        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        disabled={disabled || loading}
        onPressIn={() => {
          if (disabled || loading) return;
          setPressed(true);
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }}
        onPressOut={() => setPressed(false)}
        onPress={onPress}
        style={[
          styles.btn,
          { backgroundColor: bg },
          (disabled || loading) && styles.btnDisabled,
        ]}
      >
        {loading ? (
          <ActivityIndicator color={fg} size="small" />
        ) : (
          <>
            <Text style={[styles.btnText, { color: fg }]}>{label}</Text>
            <ArrowRight color={fg} size={17} strokeWidth={2.5} />
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fieldWrap: { gap: 4 },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.25,
    borderRadius: 11,
    paddingHorizontal: 12,
    height: 44,
  },
  iconSlot: { alignItems: 'center', justifyContent: 'center' },
  prefixChip: {
    backgroundColor: '#EBF5F0',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  prefixText: { fontFamily: fonts.extrabold, color: '#005D42', fontSize: 12 },
  input: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: '#0B1712',
    paddingVertical: 0,
  },
  clearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#E2E8E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 11.5, marginLeft: 4 },
  strengthWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  strengthTrack: {
    flex: 1,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: '#E5EAE6',
    overflow: 'hidden',
  },
  strengthFill: {
    width: '100%',
    height: '100%',
    transformOrigin: 'left center',
  },
  strengthLabel: { fontFamily: fonts.bold, fontSize: 11, color: p.onSurfaceVariant },
  btn: {
    height: 44,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btnDisabled: { opacity: 0.42 },
  btnText: { fontFamily: fonts.extrabold, fontSize: 14, letterSpacing: 0.2 },
});
