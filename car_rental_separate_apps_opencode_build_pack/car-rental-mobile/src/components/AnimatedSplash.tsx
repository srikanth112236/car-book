import * as Haptics from 'expo-haptics';
import {
  CloudFog,
  CloudRain,
  Moon,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Wind,
  Zap,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInUp,
  FadeOut,
  cancelAnimation,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  climateGreeting,
  climateLabel,
  getShortTimeZone,
  getSplashPalette,
  phaseTimeWindow,
  resolveTimePhase,
  type CachedWeather,
  type ClimateMode,
  type TimePhase,
} from '../../../wheelhouse-shared';
import {
  readCachedSplashWeather,
  refreshSplashWeatherSilently,
} from '../lib/splashWeather';
import { colors, fonts, radii, spacing } from '../theme/tokens';
import { ClimateOverlay, TimeScene3D } from './splash/TimeScene3D';

const p = colors.light;
const TIME_PHASES: readonly TimePhase[] = ['dawn', 'day', 'dusk', 'night'];
const CLIMATE_MODES: readonly ClimateMode[] = ['clear', 'rain', 'fog', 'wind', 'storm', 'heat'];

// Refinement #1: numeric sky phase order for smooth Reanimated color crossfade
const PHASE_INDEX: Record<TimePhase, number> = { dawn: 0, day: 1, dusk: 2, night: 3 };
const PHASE_BG = ['#0C1A1D', '#06291E', '#18151C', '#05120E'] as const;

// Refinement #7: inline climate/time icon glyph
function ContextIcon({
  phase,
  climate,
  color,
}: {
  phase: TimePhase;
  climate: ClimateMode;
  color: string;
}) {
  const size = 12;
  const stroke = 2.2;
  if (climate === 'rain') return <CloudRain color={color} size={size} strokeWidth={stroke} />;
  if (climate === 'fog') return <CloudFog color={color} size={size} strokeWidth={stroke} />;
  if (climate === 'wind') return <Wind color={color} size={size} strokeWidth={stroke} />;
  if (climate === 'storm') return <Zap color={color} size={size} strokeWidth={stroke} />;
  if (climate === 'heat') return <Thermometer color={color} size={size} strokeWidth={stroke} />;
  if (phase === 'dawn') return <Sunrise color={color} size={size} strokeWidth={stroke} />;
  if (phase === 'dusk') return <Sunset color={color} size={size} strokeWidth={stroke} />;
  if (phase === 'night') return <Moon color={color} size={size} strokeWidth={stroke} />;
  return <Sun color={color} size={size} strokeWidth={stroke} />;
}

/**
 * 4 Distinct 3D Timeline Splash Scenes + 6 Live Climate Filters.
 * Includes all 7 refinements:
 * 1. Smooth sky color crossfade
 * 2. Exact tilted-ellipse Night orbit with 3D depth
 * 3. Animated perspective Dusk road dashes
 * 4. Dawn radial sunbeams + Day inverse pin shadow
 * 5. Contextual loading status cycle
 * 6. Seamless fade/scale exit transition
 * 7. Inline climate/time icon glyph
 */
export function AnimatedSplash({
  previewMode = false,
  onContinue,
}: {
  previewMode?: boolean;
  onContinue?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [weather, setWeather] = useState<CachedWeather | null>(() => readCachedSplashWeather());
  const [overridePhase, setOverridePhase] = useState<TimePhase | null>(null);
  const [overrideClimate, setOverrideClimate] = useState<ClimateMode | null>(null);
  const [statusStep, setStatusStep] = useState<0 | 1 | 2>(0);

  const naturalPhase = useMemo(() => resolveTimePhase(new Date().getHours()), []);
  const tzShort = useMemo(() => getShortTimeZone(new Date()), []);
  const activePhase = overridePhase ?? naturalPhase;
  const activeClimate: ClimateMode = overrideClimate ?? weather?.climate ?? 'clear';
  const palette = getSplashPalette(activePhase);

  const glide = useSharedValue(0);
  const skyProgress = useSharedValue(PHASE_INDEX[activePhase]);

  // Smooth sky crossfade (Refinement #1)
  useEffect(() => {
    skyProgress.value = withTiming(PHASE_INDEX[activePhase], {
      duration: reducedMotion ? 0 : 420,
      easing: Easing.out(Easing.cubic),
    });
  }, [activePhase, reducedMotion, skyProgress]);

  const skyBgStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(skyProgress.value, [0, 1, 2, 3], [...PHASE_BG]),
  }));

  useEffect(() => {
    let active = true;
    void refreshSplashWeatherSilently().then((next) => {
      if (active && next) setWeather(next);
    });
    return () => {
      active = false;
    };
  }, []);

  // Contextual slow-boot status copy (Refinement #5)
  useEffect(() => {
    if (previewMode) return;
    const t1 = setTimeout(() => setStatusStep(1), 1800);
    const t2 = setTimeout(() => setStatusStep(2), 3400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [previewMode]);

  useEffect(() => {
    if (reducedMotion) return;
    glide.value = withRepeat(
      withTiming(1, { duration: 1450, easing: Easing.inOut(Easing.cubic) }),
      -1,
      false,
    );
    return () => cancelAnimation(glide);
  }, [reducedMotion, glide]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -52 + glide.value * 192 }],
  }));

  const metaLine = weather
    ? `${phaseTimeWindow(activePhase)} · ${weather.tempC}°C · ${climateLabel(activeClimate)}`
    : `${phaseTimeWindow(activePhase)} · ${climateLabel(activeClimate)}${tzShort ? ` · ${tzShort}` : ''}`;

  const greetingText =
    statusStep === 1
      ? 'Checking local route…'
      : statusStep === 2
        ? 'Almost ready…'
        : climateGreeting(activeClimate, palette.greeting);

  return (
    <Animated.View
      exiting={FadeOut.duration(220)}
      style={[styles.root, skyBgStyle]}
      accessibilityLabel="Loading Kwiqdo"
    >
      <ClimateOverlay climate={activeClimate} palette={palette} />

      <View style={styles.centerStage}>
        <Animated.View key={activePhase} entering={FadeIn.duration(360)}>
          <TimeScene3D phase={activePhase} accent={palette.accent} />
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(90).duration(380)} style={styles.brandBlock}>
          <Text style={styles.brand}>WHEELHOUSE</Text>
          <View style={styles.metaRow}>
            <ContextIcon phase={activePhase} climate={activeClimate} color={palette.accent} />
            <Text style={[styles.metaLine, { color: palette.accent }]}>{metaLine}</Text>
          </View>
          <Text style={styles.greeting}>{greetingText}</Text>
        </Animated.View>

        <Animated.View entering={FadeInUp.delay(170).duration(360)} style={styles.trackWrap}>
          <View style={styles.track}>
            <Animated.View style={[styles.thumb, { backgroundColor: palette.accent }, barStyle]} />
          </View>
        </Animated.View>
      </View>

      {previewMode ? (
        <Animated.View
          entering={FadeInUp.delay(220).duration(320)}
          style={[styles.devTray, { bottom: Math.max(18, insets.bottom + 12) }]}
        >
          <View style={styles.chipRow}>
            {TIME_PHASES.map((ph) => {
              const active = activePhase === ph;
              return (
                <Pressable
                  key={ph}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setOverridePhase(ph);
                  }}
                  style={[
                    styles.devChip,
                    active && { backgroundColor: palette.accent, borderColor: palette.accent },
                  ]}
                >
                  <Text style={[styles.devChipText, active && styles.devChipTextActive]}>
                    {ph}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.climateRow}
          >
            {CLIMATE_MODES.map((cm) => {
              const active = activeClimate === cm;
              return (
                <Pressable
                  key={cm}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setOverrideClimate(cm);
                  }}
                  style={[
                    styles.devChip,
                    active && { backgroundColor: palette.accent, borderColor: palette.accent },
                  ]}
                >
                  <Text style={[styles.devChipText, active && styles.devChipTextActive]}>
                    {cm}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {onContinue ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue to Login"
              onPress={onContinue}
              style={({ pressed }) => [
                styles.continueBtn,
                { borderColor: palette.emblemBorder },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.continueText, { color: palette.accent }]}>
                Continue to Login →
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.section,
    overflow: 'hidden',
  },
  centerStage: {
    alignItems: 'center',
    marginTop: -56,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  brand: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    color: p.onPrimary,
    letterSpacing: 4.4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  metaLine: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    fontVariant: ['tabular-nums'],
  },
  greeting: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(237, 242, 237, 0.68)',
    textAlign: 'center',
    marginTop: 2,
  },
  trackWrap: { marginTop: 24 },
  track: {
    width: 140,
    height: 2,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  thumb: {
    width: 52,
    height: '100%',
    borderRadius: radii.full,
  },
  devTray: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: radii.xl,
    backgroundColor: 'rgba(5, 18, 14, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  chipRow: { flexDirection: 'row', gap: 6 },
  climateRow: { gap: 6, paddingHorizontal: 2 },
  devChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  devChipText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.84)',
    textTransform: 'capitalize',
  },
  devChipTextActive: { color: '#051610' },
  continueBtn: {
    width: '100%',
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  continueText: { fontFamily: fonts.bold, fontSize: 12.5, letterSpacing: 0.2 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
