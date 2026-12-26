import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Lock, RefreshCw } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { ASSETS_3D } from '../../constants/assets3d';
import { captainTheme, elevation, fonts, radii } from '../../theme/tokens';
import { StatusPill, type PillTone } from '../ui/Primitives';

type KycHeroCardProps = {
  identityVerified: boolean;
  bankVerified: boolean;
  identityLabel: string;
  identityTone: PillTone;
  bankLabel: string;
  bankTone: PillTone;
  description: string;
  onRefresh: () => void;
};

export const KycHeroCard = memo(function KycHeroCard({
  identityVerified,
  bankVerified,
  identityLabel,
  identityTone,
  bankLabel,
  bankTone,
  description,
  onRefresh,
}: KycHeroCardProps) {
  const doneCount = (identityVerified ? 1 : 0) + (bankVerified ? 1 : 0);
  const allDone = doneCount === 2;
  const pct = doneCount * 50;

  return (
    <Animated.View entering={FadeInDown.duration(260)} style={styles.card}>
      <View pointerEvents="none" style={styles.glowBg}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="kycGlow" cx="88%" cy="18%" rx="68%" ry="75%">
              <Stop offset="0" stopColor={allDone ? '#10B981' : '#F59E0B'} stopOpacity="0.28" />
              <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id="kycSheen" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.09" />
              <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
              <Stop offset="1" stopColor="#000000" stopOpacity="0.18" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#kycGlow)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#kycSheen)" />
        </Svg>
      </View>

      <View style={styles.topRow}>
        <View style={styles.copy}>
          <Text style={styles.eyebrow}>
            {allDone ? 'READY TO DRIVE' : `${doneCount}/2 STEPS COMPLETE`}
          </Text>
          <Text style={styles.title}>
            {allDone ? 'KYC Fully Verified' : 'Complete Your KYC'}
          </Text>
          <Text style={styles.desc} numberOfLines={2}>
            {description}
          </Text>
        </View>

        <View style={styles.mascotWrap}>
          <Image
            source={allDone ? ASSETS_3D.mascot.shieldOk : ASSETS_3D.mascot.kycCheck}
            style={styles.mascotImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <View pointerEvents="none" style={styles.mascotRim} />
        </View>
      </View>

      {/* Progress Track */}
      <View style={styles.trackWrap}>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${pct}%` }]} />
        </View>
        <View style={styles.badgesRow}>
          <StatusPill label={identityLabel} tone={identityTone} />
          <StatusPill label={bankLabel} tone={bankTone} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh KYC status"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              onRefresh();
            }}
            style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed]}
          >
            <RefreshCw color={captainTheme.emeraldMist} size={13} strokeWidth={2.3} />
          </Pressable>
        </View>
      </View>

      <View style={styles.trustRow}>
        <Lock color={captainTheme.emeraldLive} size={13} strokeWidth={2.3} />
        <Text style={styles.trustText}>
          256-bit encrypted · No document photos stored on device
        </Text>
      </View>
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
  copy: { flex: 1, gap: 3 },
  eyebrow: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  title: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 20 },
  desc: { color: captainTheme.emeraldMist, fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 17 },
  mascotWrap: {
    width: 62,
    height: 62,
    borderRadius: 19,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  mascotImg: { width: '100%', height: '100%' },
  mascotRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 19,
    borderWidth: 1.4,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  trackWrap: { gap: 10 },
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
  badgesRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  refreshPill: {
    marginLeft: 'auto',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  trustText: { color: captainTheme.emeraldMist, fontFamily: fonts.semibold, fontSize: 11 },
  pressed: { opacity: 0.78 },
});
