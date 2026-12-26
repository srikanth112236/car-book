import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { ASSETS_3D } from '../../constants/assets3d';
import { elevation, fonts, radii } from '../../theme/tokens';
import { PayoutVerificationBadge } from '../KycStatusBadges';

type EarningsHeroCardProps = {
  isTodayTab: boolean;
  tabLabel: string;
  heroAmountPaise: number;
  rideCount: number;
  grossFarePaise?: number;
  commissionPaise: number;
  payablePaise: number;
  duesPaise: number;
  onRefresh: () => void;
};

export const EarningsHeroCard = memo(function EarningsHeroCard({
  isTodayTab,
  tabLabel,
  heroAmountPaise,
  rideCount,
  grossFarePaise,
  commissionPaise,
  payablePaise,
  duesPaise,
  onRefresh,
}: EarningsHeroCardProps) {
  const handleArtPress = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    onRefresh();
  }, [onRefresh]);

  const subtitle = isTodayTab
    ? `${rideCount} ride${rideCount === 1 ? '' : 's'} · Fee ${formatInrPaise(commissionPaise)}`
    : `${rideCount} ride${rideCount === 1 ? '' : 's'} · Gross ${formatInrPaise(grossFarePaise ?? 0)} · Fee ${formatInrPaise(commissionPaise)}`;

  return (
    <Animated.View entering={FadeInDown.duration(260)} style={styles.card}>
      {/* Ambient emerald SVG glow + diagonal 3D glass rim sheen */}
      <View pointerEvents="none" style={styles.glowBg}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="earningsHeroGlow" cx="88%" cy="18%" rx="68%" ry="75%">
              <Stop offset="0" stopColor="#10B981" stopOpacity="0.34" />
              <Stop offset="1" stopColor="#071A14" stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id="heroSheen" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.10" />
              <Stop offset="0.38" stopColor="#FFFFFF" stopOpacity="0.02" />
              <Stop offset="1" stopColor="#000000" stopOpacity="0.18" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#earningsHeroGlow)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#heroSheen)" />
        </Svg>
      </View>

      <View style={styles.topRow}>
        <View style={styles.copy}>
          <Text style={styles.label} maxFontSizeMultiplier={1.2}>
            {isTodayTab ? 'TODAY’S NET EARNINGS' : `${tabLabel.toUpperCase()} NET EARNINGS`}
          </Text>
          <Text
            style={styles.amount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
          >
            {formatInrPaise(heroAmountPaise)}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh earnings summary"
          onPress={handleArtPress}
          style={({ pressed }) => [styles.vaultWrap, pressed && styles.pressed]}
        >
          <Image
            source={ASSETS_3D.utility.payoutVault}
            style={styles.vaultImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <View pointerEvents="none" style={styles.vaultVignette} />
        </Pressable>
      </View>

      <View style={styles.badgeWrap}>
        <PayoutVerificationBadge showIdentity onPress={() => router.push('/kyc')} />
      </View>

      {/* Inline Payable | Cash Dues Footer Strip */}
      <View style={styles.footerStrip}>
        <View style={styles.footerMetric}>
          <Text style={styles.footerLabel} maxFontSizeMultiplier={1.2}>
            PAYABLE
          </Text>
          <Text style={[styles.footerValue, styles.payableValue]} numberOfLines={1}>
            {formatInrPaise(payablePaise)}
          </Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.footerMetric}>
          <Text style={styles.footerLabel} maxFontSizeMultiplier={1.2}>
            CASH DUES
          </Text>
          <Text
            style={[styles.footerValue, duesPaise > 0 && styles.duesValue]}
            numberOfLines={1}
          >
            {formatInrPaise(duesPaise)}
          </Text>
        </View>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#071A14',
    borderRadius: radii.xl,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.16)',
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  copy: { flex: 1, gap: 2 },
  label: {
    color: '#A7F3D0',
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.9,
  },
  amount: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 34,
    lineHeight: 40,
    fontVariant: ['tabular-nums'],
  },
  meta: {
    color: '#D1FAE5',
    fontFamily: fonts.medium,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  vaultWrap: {
    width: 62,
    height: 62,
    borderRadius: 19,
    overflow: 'hidden',
    backgroundColor: '#0F2921',
    shadowColor: '#10B981',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  vaultImg: { width: '100%', height: '100%' },
  vaultVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 19,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.36)',
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.96 }] },
  badgeWrap: { alignSelf: 'flex-start' },
  footerStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  footerMetric: { flex: 1, gap: 1 },
  footerLabel: {
    color: '#A7F3D0',
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  footerValue: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  payableValue: { color: '#6EE7B7' },
  duesValue: { color: '#FCD34D' },
  divider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    marginHorizontal: 14,
  },
});
