import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { ArrowLeft, ShieldCheck } from 'lucide-react-native';
import { useEffect, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  FadeInUp,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;
const AUTH_HERO = require('../../../assets/auth/customer-auth-hero.jpg');

type AuthFullScreenShellProps = {
  eyebrow: string;
  headline: string;
  badgeText?: string;
  statusText?: string;
  onBack?: () => void;
  compactHero?: boolean;
  children: ReactNode;
};

export function AuthFullScreenShell({
  eyebrow,
  headline,
  badgeText,
  statusText = 'Live city mobility · Bikes, Autos & Cabs',
  onBack,
  compactHero = false,
  children,
}: AuthFullScreenShellProps) {
  const insets = useSafeAreaInsets();
  const pulse = useSharedValue(1);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1.65, { duration: 1200, easing: Easing.out(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [pulse]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
    opacity: Math.max(0, Math.min(0.65, 1.8 - pulse.value)),
  }));

  return (
    <View style={styles.root}>
      {/* Full-bleed photographic backdrop + deep emerald architectural scrim */}
      <Image
        source={AUTH_HERO}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={240}
      />
      <View style={[StyleSheet.absoluteFill, styles.scrimDeep]} />
      <View style={[StyleSheet.absoluteFill, styles.scrimTint]} />

      {/* Subtle architectural route curve overlay (domain craft, not generic blobs) */}
      <View style={styles.svgOverlay} pointerEvents="none">
        <Svg width="100%" height="260" viewBox="0 0 390 260" preserveAspectRatio="xMidYMin slice">
          <Path
            d="M -20 210 C 80 180, 110 95, 225 110 C 310 122, 340 52, 410 38"
            stroke="rgba(159, 253, 211, 0.24)"
            strokeWidth="1.8"
            strokeDasharray="6 6"
            fill="none"
          />
          <Path
            d="M -20 232 C 110 210, 150 132, 268 142 C 330 148, 360 98, 415 80"
            stroke="rgba(159, 253, 211, 0.1)"
            strokeWidth="1"
            fill="none"
          />
          <Circle cx="225" cy="110" r="4" fill="#9FFDD3" fillOpacity="0.85" />
          <Circle cx="225" cy="110" r="11" stroke="#9FFDD3" strokeOpacity="0.28" strokeWidth="1" fill="none" />
          <Circle cx="352" cy="59" r="3.5" fill="#FCD34D" fillOpacity="0.9" />
        </Svg>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: 28 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <Animated.View
            entering={FadeInDown.duration(320)}
            style={[
              styles.heroContent,
              compactHero ? styles.heroCompact : styles.heroTall,
              { paddingTop: Math.max(14, insets.top + 8) },
            ]}
          >
            {/* Top Bar */}
            <View style={styles.topBar}>
              <View style={styles.leftGroup}>
                {onBack ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Go back"
                    hitSlop={10}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      onBack();
                    }}
                    style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
                  >
                    <ArrowLeft color={p.onPrimary} size={18} strokeWidth={2.4} />
                  </Pressable>
                ) : null}
                <View style={styles.brandRow}>
                  <View style={styles.brandMark}>
                    <Svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                      <Circle cx="12" cy="12" r="8.5" stroke="#9FFDD3" strokeWidth="2.2" />
                      <Circle cx="12" cy="12" r="3" fill="#FFFFFF" />
                      <Path d="M12 3.5V9M12 15V20.5M3.5 12H9M15 12H20.5" stroke="#9FFDD3" strokeWidth="1.8" strokeLinecap="round" />
                    </Svg>
                  </View>
                  <Text style={styles.brandName}>KWIQDO</Text>
                </View>
              </View>

              {badgeText ? (
                <View style={styles.badgePill}>
                  <ShieldCheck color={p.onPrimaryContainer} size={12.5} strokeWidth={2.4} />
                  <Text style={styles.badgeText}>{badgeText}</Text>
                </View>
              ) : null}
            </View>

            {/* Editorial Headline + Live Status Strip */}
            <View style={styles.copyBlock}>
              <Text style={styles.eyebrow}>{eyebrow}</Text>
              <Text style={[styles.headline, compactHero && styles.headlineCompact]}>
                {headline}
              </Text>
              <View style={styles.statusPill}>
                <View style={styles.pulseWrap}>
                  <Animated.View style={[styles.pulseRing, pulseStyle]} />
                  <View style={styles.pulseDot} />
                </View>
                <Text style={styles.statusText} numberOfLines={1}>
                  {statusText}
                </Text>
              </View>
            </View>
          </Animated.View>

          {/* Elevated Architectural Sheet */}
          <Animated.View
            entering={FadeInUp.delay(55).duration(340)}
            style={[styles.sheet, { paddingBottom: Math.max(26, insets.bottom + 18) }]}
          >
            <View style={styles.sheetTopAccent} />
            {children}
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#051610' },
  flex: { flex: 1 },
  scrimDeep: { backgroundColor: 'rgba(5, 22, 16, 0.72)' },
  scrimTint: { backgroundColor: 'rgba(0, 93, 66, 0.16)' },
  svgOverlay: { position: 'absolute', top: 0, left: 0, right: 0 },
  scroll: { flexGrow: 1, justifyContent: 'space-between' },
  heroContent: {
    paddingHorizontal: spacing.lg,
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  heroTall: {
    minHeight: 244,
    paddingBottom: 24,
  },
  heroCompact: {
    minHeight: 184,
    paddingBottom: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  leftGroup: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(0, 93, 66, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: {
    fontFamily: fonts.extrabold,
    color: p.onPrimary,
    fontSize: 12.5,
    letterSpacing: 2,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(5, 22, 16, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.38)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  badgeText: {
    fontFamily: fonts.bold,
    color: p.onPrimaryContainer,
    fontSize: 10.5,
    letterSpacing: 0.2,
  },
  copyBlock: { gap: 6 },
  eyebrow: {
    fontFamily: fonts.bold,
    color: semantic.gold,
    fontSize: 11.5,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  headline: {
    fontFamily: fonts.extrabold,
    color: p.onPrimary,
    fontSize: 30,
    lineHeight: 35,
    letterSpacing: -0.7,
    maxWidth: 320,
  },
  headlineCompact: {
    fontSize: 25,
    lineHeight: 30,
  },
  statusPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 4,
    backgroundColor: 'rgba(5, 22, 16, 0.58)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.26)',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  pulseWrap: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  pulseRing: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(159, 253, 211, 0.45)',
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: p.onPrimaryContainer,
  },
  statusText: {
    fontFamily: fonts.semibold,
    color: 'rgba(237, 242, 237, 0.92)',
    fontSize: 11.5,
  },
  sheet: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderTopWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.35)',
    paddingHorizontal: spacing.lg,
    paddingTop: 12,
    gap: spacing.md,
    ...elevation.floating,
  },
  sheetTopAccent: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
    marginBottom: 4,
  },
  pressed: { opacity: 0.82, transform: [{ scale: 0.96 }] },
});
