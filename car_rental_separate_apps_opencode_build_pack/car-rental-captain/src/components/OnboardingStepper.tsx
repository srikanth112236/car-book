import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowLeft, Check } from 'lucide-react-native';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { captainTheme, colors, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;
const STEPS = [
  { step: 1, label: 'Profile', route: '/(auth)/profile-setup' as const },
  { step: 2, label: 'Vehicle', route: '/vehicles' as const },
  { step: 3, label: 'Docs', route: '/documents' as const },
  { step: 4, label: 'KYC', route: '/kyc' as const },
];

export function OnboardingStepper({
  currentStep,
  title,
  subtitle,
  onBack,
}: {
  currentStep: 1 | 2 | 3 | 4;
  title: string;
  subtitle?: string;
  onBack?: () => void;
}) {
  const progress = useSharedValue(currentStep / 4);

  useEffect(() => {
    progress.value = withTiming(currentStep / 4, {
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    });
  }, [currentStep, progress]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: progress.value }],
  }));

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          testID="onboarding-back"
          onPress={
            onBack ??
            (() => {
              if (router.canGoBack()) router.back();
              else router.replace('/(tabs)/home');
            })
          }
          style={styles.backBtn}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.titleWrap}>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        </View>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>Step {currentStep}/4</Text>
        </View>
      </View>

      {/* Progress Track */}
      <View style={styles.track}>
        <Animated.View style={[styles.fill, barStyle]} />
      </View>

      {/* Step Pills */}
      <View style={styles.pillsRow}>
        {STEPS.map((item) => {
          const done = item.step < currentStep;
          const active = item.step === currentStep;
          return (
            <Pressable
              key={item.step}
              accessibilityRole="button"
              accessibilityLabel={`Step ${item.step} of 4: ${item.label}${done ? ', completed' : active ? ', current' : ''}`}
              accessibilityState={{ selected: active, disabled: active }}
              testID={`onboarding-step-${item.step}`}
              onPress={() => {
                if (item.step !== currentStep) {
                  void Haptics.selectionAsync().catch(() => {});
                  router.replace(item.route);
                }
              }}
              style={[
                styles.pill,
                done && styles.pillDone,
                active && styles.pillActive,
              ]}
            >
              {done ? (
                <Check color="#FFFFFF" size={11} strokeWidth={3} />
              ) : (
                <Text style={[styles.pillNum, active && styles.pillNumActive]}>{item.step}</Text>
              )}
              <Text
                style={[
                  styles.pillLabel,
                  (done || active) && styles.pillLabelActive,
                ]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    gap: 10,
    backgroundColor: p.background,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: { flex: 1 },
  title: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 18 },
  subtitle: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 12, marginTop: 1 },
  badge: {
    backgroundColor: captainTheme.obsidian,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  badgeText: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  track: {
    height: 5,
    borderRadius: radii.full,
    backgroundColor: captainTheme.segmentTrack,
    overflow: 'hidden',
  },
  fill: {
    width: '100%',
    height: '100%',
    backgroundColor: p.primary,
    transformOrigin: 'left center',
  },
  pillsRow: { flexDirection: 'row', gap: 6 },
  pill: {
    flex: 1,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  pillDone: { backgroundColor: '#047857', borderColor: '#047857' },
  pillActive: { backgroundColor: captainTheme.obsidian, borderColor: captainTheme.obsidian },
  pillNum: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 11 },
  pillNumActive: { color: captainTheme.goldAccent },
  pillLabel: { color: p.onSurfaceVariant, fontFamily: fonts.semibold, fontSize: 11.5 },
  pillLabelActive: { color: '#FFFFFF', fontFamily: fonts.bold },
});
