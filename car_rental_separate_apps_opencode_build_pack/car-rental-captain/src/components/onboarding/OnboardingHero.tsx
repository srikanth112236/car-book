import { Image, type ImageProps } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { captainTheme, elevation, fonts, radii } from '../../theme/tokens';

type AssetSource = NonNullable<ImageProps['source']>;

type OnboardingHeroProps = {
  eyebrow: string;
  title: string;
  subtitle: string;
  asset: AssetSource;
  progressPct?: number;
  progressLabel?: string;
  accentColor?: string;
};

/**
 * Unified Obsidian-Emerald hero banner with SVG radial glow, diagonal glass sheen,
 * and floating 3D mascot/asset pedestal for all 4 onboarding steps.
 */
export const OnboardingHero = memo(function OnboardingHero({
  eyebrow,
  title,
  subtitle,
  asset,
  progressPct,
  progressLabel,
  accentColor = '#10B981',
}: OnboardingHeroProps) {
  const showProgress = typeof progressPct === 'number';
  const clamped = showProgress ? Math.max(0, Math.min(100, progressPct)) : 0;

  return (
    <Animated.View entering={FadeInDown.duration(260)} style={styles.card}>
      <View pointerEvents="none" style={styles.glowBg}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="onbGlow" cx="88%" cy="18%" rx="68%" ry="78%">
              <Stop offset="0" stopColor={accentColor} stopOpacity="0.32" />
              <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id="onbSheen" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
              <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
              <Stop offset="1" stopColor="#000000" stopOpacity="0.18" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#onbGlow)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#onbSheen)" />
        </Svg>
      </View>

      <View style={styles.topRow}>
        <View style={styles.copy}>
          <Text style={styles.eyebrow}>{eyebrow}</Text>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        </View>
        <View style={styles.artWrap}>
          <Image
            source={asset}
            style={styles.artImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <View pointerEvents="none" style={styles.artRim} />
        </View>
      </View>

      {showProgress ? (
        <View style={styles.progressWrap}>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${clamped}%` }]} />
          </View>
          {progressLabel ? (
            <View style={styles.progressFoot}>
              <Text style={styles.progressText} numberOfLines={1}>
                {progressLabel}
              </Text>
              <Text style={styles.progressPct}>{Math.round(clamped)}%</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, gap: 2 },
  eyebrow: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  title: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 20 },
  subtitle: {
    color: captainTheme.emeraldMist,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    lineHeight: 17,
  },
  artWrap: {
    width: 62,
    height: 62,
    borderRadius: 19,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
    shadowColor: '#10B981',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 19,
    borderWidth: 1.4,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  progressWrap: { gap: 6 },
  track: {
    height: 6,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radii.full,
    backgroundColor: captainTheme.emeraldLive,
  },
  progressFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressText: {
    flex: 1,
    color: captainTheme.emeraldMist,
    fontFamily: fonts.medium,
    fontSize: 11.5,
  },
  progressPct: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
});
