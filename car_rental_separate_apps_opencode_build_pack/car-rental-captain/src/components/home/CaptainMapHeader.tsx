import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Crosshair } from 'lucide-react-native';
import { memo, useCallback, useEffect, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Circle, type MapStyleElement } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapTiles';
import { LeafletMapView } from '../maps/LeafletMapView';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ASSETS_3D } from '../../constants/assets3d';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { CaptainVehicleMarker } from '../CaptainVehicleMarker';

const p = colors.light;

const CALM_EMERALD_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#EEF4F0' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#5F6F66' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#F6FBF5' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#D7EBDF' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#E1EAE4' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#CFDAD3' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#CFE4DF' }] },
];

const DARK_EMERALD_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#071712' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7FA997' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#04100C' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#0C261D' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#102A21' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#173A2E' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1E4E3D' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#051F24' }] },
];

function isNightMapWindow(date: Date = new Date()): boolean {
  const mins = date.getHours() * 60 + date.getMinutes();
  return mins >= 18 * 60 + 30 || mins < 6 * 60;
}

export type LatLng = { latitude: number; longitude: number };

type CaptainMapHeaderProps = {
  mapRef: RefObject<MapView | null>;
  coords: LatLng;
  topInset: number;
  captainName: string;
  isOnline: boolean;
  status: string;
  shiftPending: boolean;
  unreadCount: number;
  vehicleClass?: string;
  fullScreen?: boolean;
  /** Optional formatted today's earnings label shown in the top-center glass pill. */
  todayEarningsLabel?: string;
  /** Optional completed trip count shown beside today's earnings. */
  todayTrips?: number;
  /** Captain's chosen radar pickup radius in km (1.5 / 3 / 5 / 8 / 12). */
  radarRadiusKm?: number;
  onToggleStatus: () => void;
  onOpenInbox: () => void;
  onOpenHotspots: () => void;
  onOpenEarnings?: () => void;
  onOpenProfile?: () => void;
  onRecenter: () => void;
};

export const CaptainMapHeader = memo(function CaptainMapHeader({
  mapRef,
  coords,
  topInset,
  captainName,
  isOnline,
  status,
  shiftPending,
  unreadCount,
  vehicleClass,
  fullScreen = false,
  todayEarningsLabel,
  todayTrips,
  radarRadiusKm = 3,
  onToggleStatus,
  onOpenInbox,
  onOpenHotspots,
  onOpenEarnings,
  onOpenProfile,
  onRecenter,
}: CaptainMapHeaderProps) {
  const { height: windowHeight } = useWindowDimensions();
  const mapHeight = Math.round(Math.min(Math.max(windowHeight * 0.28, 200), 275));

  const pulseScale = useSharedValue(1);

  useEffect(() => {
    if (!isOnline) {
      cancelAnimation(pulseScale);
      pulseScale.value = 1;
      return;
    }
    pulseScale.value = withRepeat(
      withSequence(
        withTiming(1.26, { duration: 1050, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 1050, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    return () => cancelAnimation(pulseScale);
  }, [isOnline, pulseScale]);

  const liveDotStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulseScale.value }],
  }));

  const handleToggle = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onToggleStatus();
  }, [onToggleStatus]);

  const handleInbox = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    onOpenInbox();
  }, [onOpenInbox]);

  const handleHotspots = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    onOpenHotspots();
  }, [onOpenHotspots]);

  const isNightMap = isNightMapWindow();

  // Smooth 3D camera driving tilt when going online or returning offline.
  useEffect(() => {
    try {
      mapRef.current?.animateCamera(
        {
          center: coords,
          pitch: isOnline ? 34 : 0,
          zoom: isOnline ? 15.2 : 14.2,
        },
        { duration: 600 },
      );
    } catch {
      /* map ref not ready yet */
    }
  }, [isOnline, coords, mapRef]);

  const handleRecenter = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    try {
      mapRef.current?.animateCamera(
        {
          center: coords,
          pitch: isOnline ? 34 : 0,
          zoom: isOnline ? 15.4 : 14.4,
        },
        { duration: 550 },
      );
    } catch {
      /* ignore */
    }
    onRecenter();
  }, [onRecenter, mapRef, coords, isOnline]);

  const handleEarnings = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    if (onOpenEarnings) onOpenEarnings();
    else onOpenHotspots();
  }, [onOpenEarnings, onOpenHotspots]);

  const handleProfile = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    if (onOpenProfile) onOpenProfile();
    else handleToggle();
  }, [onOpenProfile, handleToggle]);

  const statusLabel = isOnline ? 'ONLINE' : status === 'paused' ? 'BREAK' : 'OFFLINE';
  const statusA11y = onOpenProfile
    ? `${captainName}, ${statusLabel.toLowerCase()}. Open profile`
    : isOnline
      ? `${captainName}, online. Double tap to take a break`
      : status === 'paused'
        ? `${captainName}, on break. Double tap to go online`
        : `${captainName}, offline. Double tap to go online`;

  return (
    <View style={fullScreen ? styles.mapFullScreen : [styles.mapWrap, { height: mapHeight }]}>
      {getMapTileUrlTemplate('osm-carto') ? (
        <LeafletMapView
          ref={mapRef as any}
          style={styles.map}
          tileUrl={getMapTileUrlTemplate('osm-carto')!}
          initialLat={coords.latitude}
          initialLng={coords.longitude}
          initialZoom={15}
          markers={[{ id: 'captain', lat: coords.latitude, lng: coords.longitude, color: '#005D42' }]}
          circles={
            isOnline
              ? [
                  {
                    id: 'outer',
                    lat: coords.latitude,
                    lng: coords.longitude,
                    radius: Math.round(radarRadiusKm * 1000),
                    fillColor: 'rgba(0, 93, 66, 0.14)',
                    strokeColor: 'rgba(0, 93, 66, 0.65)',
                    strokeWidth: 2,
                  },
                ]
              : []
          }
        />
      ) : (
      <MapView
        ref={mapRef}
        style={styles.map}
        mapType="standard"
        customMapStyle={isNightMap ? DARK_EMERALD_MAP_STYLE : CALM_EMERALD_MAP_STYLE}
        initialRegion={{
          ...coords,
          latitudeDelta: 0.026,
          longitudeDelta: 0.026,
        }}
      >
        {isOnline ? (
          <>
            <Circle
              center={coords}
              radius={Math.round(radarRadiusKm * 1000)}
              fillColor={isNightMap ? 'rgba(159, 253, 211, 0.08)' : 'rgba(0, 93, 66, 0.10)'}
              strokeColor={isNightMap ? 'rgba(159, 253, 211, 0.42)' : 'rgba(0, 93, 66, 0.42)'}
              strokeWidth={1.5}
            />
            <Circle
              center={coords}
              radius={Math.round(radarRadiusKm * 450)}
              fillColor={isNightMap ? 'rgba(251, 191, 36, 0.07)' : 'rgba(245, 158, 11, 0.08)'}
              strokeColor={isNightMap ? 'rgba(251, 191, 36, 0.34)' : 'rgba(245, 158, 11, 0.34)'}
              strokeWidth={1}
            />
          </>
        ) : null}
        <CaptainVehicleMarker
          latitude={coords.latitude}
          longitude={coords.longitude}
          vehicleClass={vehicleClass}
        />
      </MapView>
      )}

      {/* Subtle SVG bottom fade into the elevated dashboard sheet */}
      <View pointerEvents="none" style={styles.bottomFade}>
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="mapFade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={p.background} stopOpacity="0" />
              <Stop offset="1" stopColor={p.background} stopOpacity="0.92" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#mapFade)" />
        </Svg>
      </View>

      {/* Top Floating Cockpit Bar */}
      <View style={[styles.topOverlay, { top: topInset + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={statusA11y}
          accessibilityState={{ busy: !onOpenProfile && shiftPending }}
          disabled={!onOpenProfile && shiftPending}
          onPress={handleProfile}
          style={({ pressed }) => [styles.identityPill, pressed && styles.pressed]}
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarText} maxFontSizeMultiplier={1.2}>
              {captainName.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={styles.identityCopy}>
            <Text style={styles.greeting} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {captainName}
            </Text>
            <View style={styles.statusInline}>
              <Animated.View
                style={[
                  styles.statusDot,
                  isOnline
                    ? styles.dotOnline
                    : status === 'paused'
                      ? styles.dotPaused
                      : styles.dotOffline,
                  isOnline && liveDotStyle,
                ]}
              />
              <Text style={styles.statusText} maxFontSizeMultiplier={1.2}>
                {statusLabel}
              </Text>
            </View>
          </View>
        </Pressable>

        {todayEarningsLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Today's earnings ${todayEarningsLabel}, open earnings`}
            onPress={handleEarnings}
            style={({ pressed }) => [styles.earningsPill, pressed && styles.pressed]}
          >
            <Text style={styles.earningsAmt} maxFontSizeMultiplier={1.1}>
              {todayEarningsLabel}
            </Text>
            {typeof todayTrips === 'number' ? (
              <Text style={styles.earningsTrips} maxFontSizeMultiplier={1.1}>
                {todayTrips} {todayTrips === 1 ? 'trip' : 'trips'}
              </Text>
            ) : null}
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            unreadCount > 0 ? `Inbox, ${unreadCount} unread updates` : 'Inbox'
          }
          onPress={handleInbox}
          style={({ pressed }) => [styles.bellBtn, pressed && styles.pressed]}
        >
          <Image
            source={ASSETS_3D.utility.inboxBell}
            style={styles.bellImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          {unreadCount > 0 ? (
            <View style={styles.unreadBadge}>
              <Text style={styles.unreadText} maxFontSizeMultiplier={1.1}>
                {unreadCount > 9 ? '9+' : String(unreadCount)}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Bottom Map Utility Controls (moves below bell when fullScreen under BottomSheet) */}
      <View
        style={
          fullScreen
            ? [styles.mapFabCol, { top: topInset + 66 }]
            : styles.mapFabRow
        }
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open demand hotspots map"
          onPress={handleHotspots}
          style={({ pressed }) => [styles.mapFab, pressed && styles.pressed]}
        >
          <Image
            source={ASSETS_3D.utility.heatmapFire}
            style={styles.fabImg}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <Text style={styles.mapFabText} maxFontSizeMultiplier={1.2}>
            Hotspots
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Recenter map to current location"
          onPress={handleRecenter}
          style={({ pressed }) => [styles.mapIconFab, pressed && styles.pressed]}
        >
          <Crosshair color={p.onSurface} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  mapWrap: { width: '100%', position: 'relative' },
  mapFullScreen: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  map: { flex: 1 },
  bottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 54,
  },
  pressed: { opacity: 0.86, transform: [{ scale: 0.96 }] },
  topOverlay: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  identityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    maxWidth: '78%',
    backgroundColor: '#071A14',
    paddingLeft: 7,
    paddingRight: 16,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.24)',
    ...elevation.floating,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FCD34D', fontFamily: fonts.extrabold, fontSize: 14 },
  identityCopy: { flexShrink: 1, gap: 1 },
  greeting: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 14 },
  statusInline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  dotOnline: { backgroundColor: '#34D399' },
  dotPaused: { backgroundColor: '#FBBF24' },
  dotOffline: { backgroundColor: '#94A3B8' },
  statusText: {
    color: '#A7F3D0',
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  bellBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E1E8E2',
    ...elevation.floating,
  },
  bellImg: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },
  unreadBadge: {
    position: 'absolute',
    top: -1,
    right: -1,
    minWidth: 19,
    height: 19,
    borderRadius: 9.5,
    paddingHorizontal: 4,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 9.5 },
  earningsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(4, 20, 14, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.34)',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 8,
    ...elevation.floating,
  },
  earningsAmt: {
    color: '#9FFDD3',
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  earningsTrips: {
    color: 'rgba(237, 242, 237, 0.78)',
    fontFamily: fonts.semibold,
    fontSize: 11,
  },
  mapFabRow: {
    position: 'absolute',
    right: spacing.pageMargin,
    bottom: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mapFabCol: {
    position: 'absolute',
    right: spacing.pageMargin,
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 8,
  },
  mapFab: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    paddingLeft: 7,
    paddingRight: 14,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    ...elevation.floating,
  },
  fabImg: { width: 30, height: 30, borderRadius: 15 },
  mapFabText: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 12.5 },
  mapIconFab: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E1E8E2',
    ...elevation.floating,
  },
});
