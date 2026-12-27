import * as Haptics from 'expo-haptics';
import { LocateFixed } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import MapView, { Circle, type Region } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import { LeafletMapView, type LeafletMapRef } from '../maps/LeafletMapView';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { colors, elevation, radii, spacing } from '../../theme/tokens';

const p = colors.light;

export const DEFAULT_HOME_REGION: Region = {
  latitude: 14.011867,
  longitude: 77.6026581,
  latitudeDelta: 0.02,
  longitudeDelta: 0.02,
};

type HomeMapCanvasProps = {
  mapRef: React.RefObject<MapView | null>;
  pickupLat: number;
  pickupLng: number;
  recenterBottomOffset: number;
  sheetAnimatedIndex?: SharedValue<number>;
  onPickupDragged?: (lat: number, lng: number) => void;
  onRecenterGps?: () => void;
  locatingGps?: boolean;
};

export const HomeMapCanvas = memo(function HomeMapCanvas({
  mapRef,
  pickupLat,
  pickupLng,
  recenterBottomOffset,
  sheetAnimatedIndex,
  onPickupDragged,
  onRecenterGps,
  locatingGps = false,
}: HomeMapCanvasProps) {
  const isUserPanningRef = useRef(false);
  const lastCameraTargetRef = useRef<{ lat: number; lng: number } | null>(null);
  const pinLift = useSharedValue(0);
  const { height: windowHeight } = useWindowDimensions();
  const mapPadding = useMemo(
    () => ({ top: 104, right: 16, bottom: Math.round(windowHeight * 0.4), left: 16 }),
    [windowHeight],
  );
  const centerPinBottomOffset = useMemo(
    () => Math.round(mapPadding.bottom + (windowHeight - mapPadding.top - mapPadding.bottom) / 2),
    [mapPadding.bottom, mapPadding.top, windowHeight],
  );
  const fallbackIndex = useSharedValue(0);
  const activeIndex = sheetAnimatedIndex ?? fallbackIndex;

  const animateCameraToPickup = useCallback(() => {
    lastCameraTargetRef.current = { lat: pickupLat, lng: pickupLng };
    mapRef.current?.animateCamera(
      {
        center: { latitude: pickupLat, longitude: pickupLng },
        pitch: 0,
        heading: 0,
        zoom: 16,
      },
      { duration: 420 },
    );
  }, [mapRef, pickupLat, pickupLng]);

  useEffect(() => {
    animateCameraToPickup();
  }, [animateCameraToPickup]);

  const handlePanDrag = useCallback(() => {
    if (isUserPanningRef.current) return;
    isUserPanningRef.current = true;
    pinLift.value = withSpring(1, { damping: 16, stiffness: 260 });
  }, [pinLift]);

  const handleRegionChangeComplete = useCallback(
    (region: Region) => {
      const wasUserPan = isUserPanningRef.current;
      isUserPanningRef.current = false;
      pinLift.value = withSpring(0, { damping: 14, stiffness: 240 });

      const lastTarget = lastCameraTargetRef.current;
      const movedFromTarget =
        !lastTarget ||
        Math.abs(region.latitude - lastTarget.lat) > 0.00025 ||
        Math.abs(region.longitude - lastTarget.lng) > 0.00025;

      if (!wasUserPan && !movedFromTarget) return;
      void Haptics.selectionAsync().catch(() => undefined);
      onPickupDragged?.(region.latitude, region.longitude);
    },
    [onPickupDragged, pinLift],
  );

  const pinHeadStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(pinLift.value, [0, 1], [0, -10]) }],
  }));

  const pinShadowStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pinLift.value, [0, 1], [1, 1.35]) }],
    opacity: interpolate(pinLift.value, [0, 1], [0.28, 0.14]),
  }));

  const handleRecenter = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (onRecenterGps) {
      onRecenterGps();
      return;
    }
    animateCameraToPickup();
  }, [animateCameraToPickup, onRecenterGps]);

  // Sheet-linked map parallax: subtle zoom + calm emerald dim as sheet expands
  const mapParallaxStyle = useAnimatedStyle(() => {
    const idx = activeIndex ? activeIndex.value : 0;
    return {
      transform: [
        {
          scale: interpolate(idx, [0, 1, 2], [1, 1.03, 1.06], Extrapolation.CLAMP),
        },
      ],
    };
  });

  const scrimStyle = useAnimatedStyle(() => {
    const idx = activeIndex ? activeIndex.value : 0;
    return {
      opacity: interpolate(idx, [0, 1, 2], [0, 0.14, 0.28], Extrapolation.CLAMP),
    };
  });

  // Floating map controls smoothly lift & fade out as sheet rises
  const controlsStyle = useAnimatedStyle(() => {
    const idx = activeIndex ? activeIndex.value : 0;
    return {
      opacity: interpolate(idx, [0, 0.55], [1, 0], Extrapolation.CLAMP),
      transform: [
        {
          translateY: interpolate(idx, [0, 0.55], [0, -18], Extrapolation.CLAMP),
        },
      ],
    };
  });

  const tileUrl = useMemo(() => getMapTileUrlTemplate('osm-carto'), []);
  const leafletRef = useRef<LeafletMapRef | null>(null);
  const leafletMarkers = useMemo(
    () => [{ id: 'pickup', lat: pickupLat, lng: pickupLng, color: '#005D42' }],
    [pickupLat, pickupLng],
  );

  useEffect(() => {
    if (tileUrl) {
      leafletRef.current?.animateCamera({
        center: { latitude: pickupLat, longitude: pickupLng },
        zoom: 16,
      });
    }
  }, [pickupLat, pickupLng, tileUrl]);

  return (
    <View style={styles.fill}>
      <Animated.View style={[styles.fill, mapParallaxStyle]}>
        {tileUrl ? (
          <LeafletMapView
            ref={leafletRef}
            style={styles.fill}
            tileUrl={tileUrl}
            initialLat={pickupLat || DEFAULT_HOME_REGION.latitude}
            initialLng={pickupLng || DEFAULT_HOME_REGION.longitude}
            initialZoom={16}
            markers={leafletMarkers}
            onPanDrag={handlePanDrag}
            onRegionChangeComplete={handleRegionChangeComplete}
          />
        ) : (
        <MapView
          ref={mapRef}
          style={styles.fill}
          mapType="standard"
          initialRegion={DEFAULT_HOME_REGION}
          mapPadding={mapPadding}
          showsBuildings
          pitchEnabled={false}
          rotateEnabled={false}
          showsUserLocation
          showsMyLocationButton={false}
          toolbarEnabled={false}
          onPanDrag={handlePanDrag}
          onRegionChangeComplete={handleRegionChangeComplete}
        >
          <Circle
            center={{ latitude: pickupLat, longitude: pickupLng }}
            radius={140}
            fillColor="rgba(0, 93, 66, 0.08)"
            strokeColor="rgba(0, 93, 66, 0.24)"
            strokeWidth={1}
          />
        </MapView>
        )}
      </Animated.View>

      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]} />

      {/* Live drag-to-pin center pickup marker */}
      <Animated.View
        pointerEvents="none"
        style={[styles.centerPinWrap, { bottom: centerPinBottomOffset }, controlsStyle]}
      >
        <Animated.View style={[styles.centerPinHead, pinHeadStyle]}>
          <View style={styles.centerPinInner} />
        </Animated.View>
        <View style={styles.centerPinStem} />
        <Animated.View style={[styles.centerPinShadow, pinShadowStyle]} />
      </Animated.View>

      {/* Sheet-reactive GPS Recenter (single clean control) */}
      <Animated.View style={[styles.controlsLayer, controlsStyle]} pointerEvents="box-none">
        <View style={[styles.rightStack, { bottom: recenterBottomOffset }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Recenter map on current location"
            onPress={handleRecenter}
            style={({ pressed }) => [
              styles.recenterBtn,
              locatingGps && styles.recenterBtnActive,
              pressed && styles.pressed,
            ]}
          >
            <LocateFixed
              color={locatingGps ? p.onPrimary : p.primary}
              size={20}
              strokeWidth={2.3}
            />
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: '#051610' },
  controlsLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  rightStack: {
    position: 'absolute',
    right: spacing.pageMargin,
    alignItems: 'center',
    gap: 8,
  },
  recenterBtn: {
    width: 48,
    height: 48,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  recenterBtnActive: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  centerPinWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  centerPinHead: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: p.primary,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  centerPinInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  centerPinStem: {
    width: 3,
    height: 12,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: p.primary,
    marginTop: -2,
  },
  centerPinShadow: {
    width: 14,
    height: 5,
    borderRadius: 7,
    backgroundColor: '#051610',
    marginTop: -1,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.94 }] },
});
