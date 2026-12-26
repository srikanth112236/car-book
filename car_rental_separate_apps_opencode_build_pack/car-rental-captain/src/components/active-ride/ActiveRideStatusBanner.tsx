import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { ASSETS_3D, getVehicle3DAsset, type Vehicle3DKey } from '../../constants/assets3d';
import { captainTheme, elevation, fonts, radii } from '../../theme/tokens';

type Props = {
  status?: string;
  vehicleClass?: string;
  lockedFarePaise?: number;
  distanceKm?: number;
  durationMin?: number;
  paymentMode?: string;
  isAtPickup: boolean;
  isAtDrop: boolean;
  isInProgress: boolean;
};

export function ActiveRideStatusBanner({
  status,
  vehicleClass,
  lockedFarePaise,
  distanceKm,
  durationMin,
  paymentMode,
  isAtPickup,
  isAtDrop,
  isInProgress,
}: Props) {
  const accentColor = isAtDrop ? '#F59E0B' : '#10B981';
  const title = isAtPickup
    ? 'Verify Pickup OTP'
    : isAtDrop
      ? 'Verify Drop OTP'
      : isInProgress
        ? 'Trip In Progress'
        : 'Head to Pickup';
  const subtitle = isAtPickup
    ? 'Ask customer for OTP before starting'
    : isAtDrop
      ? 'Collect drop OTP to complete trip'
      : isInProgress
        ? 'Follow route to destination'
        : 'Navigate to passenger pickup pin';

  const artSource = isAtDrop || isAtPickup
    ? ASSETS_3D.mascot.shieldOk
    : getVehicle3DAsset((vehicleClass || 'CAB_PRIME') as Vehicle3DKey);

  return (
    <View style={styles.card}>
      <View pointerEvents="none" style={styles.glowBg}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="arGlow" cx="88%" cy="18%" rx="68%" ry="76%">
              <Stop offset="0" stopColor={accentColor} stopOpacity="0.34" />
              <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
            </RadialGradient>
            <LinearGradient id="arSheen" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
              <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity="0.01" />
              <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#arGlow)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#arSheen)" />
        </Svg>
      </View>

      <View style={styles.topRow}>
        <View style={styles.artWrap}>
          <Image
            source={artSource}
            style={styles.artImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <View pointerEvents="none" style={styles.artRim} />
        </View>

        <View style={styles.copyCol}>
          <Text style={styles.kicker} maxFontSizeMultiplier={1.15}>
            {(status || 'ACTIVE').replace(/_/g, ' ').toUpperCase()}
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>

        {typeof lockedFarePaise === 'number' ? (
          <View style={styles.fareBox}>
            <Text style={styles.fareVal} maxFontSizeMultiplier={1.15}>
              {formatInrPaise(lockedFarePaise)}
            </Text>
            <Text style={styles.fareMode} maxFontSizeMultiplier={1.1}>
              {(paymentMode || 'online').replace(/_/g, ' ').toUpperCase()}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.metaStrip}>
        <Text style={styles.metaText} maxFontSizeMultiplier={1.15}>
          {typeof distanceKm === 'number' ? `${distanceKm.toFixed(1)} km` : '— km'}
        </Text>
        <View style={styles.metaDot} />
        <Text style={styles.metaText} maxFontSizeMultiplier={1.15}>
          {typeof durationMin === 'number' ? `${Math.round(durationMin)} min` : '— min'}
        </Text>
        <View style={styles.metaDot} />
        <Text style={styles.metaText} maxFontSizeMultiplier={1.15}>
          {(vehicleClass || 'RIDE').replace(/_/g, ' ')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  artWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.36)',
  },
  copyCol: { flex: 1, gap: 1 },
  kicker: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.75,
    color: captainTheme.goldAccent,
  },
  title: { fontFamily: fonts.extrabold, fontSize: 16.5, color: '#FFFFFF' },
  sub: { fontFamily: fonts.medium, fontSize: 11.5, color: captainTheme.emeraldMist },
  fareBox: {
    alignItems: 'flex-end',
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.2)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fareVal: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  fareMode: {
    fontFamily: fonts.bold,
    fontSize: 9,
    color: captainTheme.emeraldMist,
    letterSpacing: 0.5,
  },
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: radii.full,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  metaText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#D1FAE5',
    fontVariant: ['tabular-nums'],
  },
  metaDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#10B981' },
});
