import { memo, useEffect, useRef, useState, type ComponentType } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { AnimatedRegion, Marker } from 'react-native-maps';

const VEHICLE_IMAGES = {
  SCOOTY: require('../../assets/vehicles/bike.png'),
  BIKE_LITE: require('../../assets/vehicles/bike.png'),
  BIKE: require('../../assets/vehicles/bike.png'),
  E_AUTO: require('../../assets/vehicles/auto.png'),
  AUTO: require('../../assets/vehicles/auto.png'),
  CAB_ECONOMY: require('../../assets/vehicles/cab-mini.png'),
  CAB_MINI: require('../../assets/vehicles/cab-mini.png'),
  CAB_PRIME: require('../../assets/vehicles/cab-prime.png'),
  CAB_SUV: require('../../assets/vehicles/cab-suv.png'),
} as const;

export interface DriverMarkerProps {
  latitude: number;
  longitude: number;
  heading?: number;
  label?: string;
  vehicleClass?: string;
  /** 'fleet' for nearby browsing pucks, 'assigned' for the user's active captain. */
  variant?: 'fleet' | 'assigned';
  /** Smooth glide duration on Android in ms. */
  durationMs?: number;
}

function vehicleStyle(vehicleClass?: string): {
  accent: string;
  tint: string;
  short: string;
  img: number;
} {
  const vc = String(vehicleClass ?? '').toUpperCase();
  if (vc === 'SCOOTY') return { accent: '#0D9488', tint: 'rgba(13, 148, 136, 0.14)', short: 'SCOOTY', img: VEHICLE_IMAGES.SCOOTY };
  if (vc === 'BIKE_LITE') return { accent: '#10B981', tint: 'rgba(16, 185, 129, 0.14)', short: 'LITE', img: VEHICLE_IMAGES.BIKE_LITE };
  if (vc === 'BIKE') return { accent: '#047857', tint: 'rgba(4, 120, 87, 0.14)', short: 'BIKE', img: VEHICLE_IMAGES.BIKE };
  if (vc === 'E_AUTO') return { accent: '#059669', tint: 'rgba(5, 150, 105, 0.14)', short: 'E-AUTO', img: VEHICLE_IMAGES.E_AUTO };
  if (vc === 'AUTO') return { accent: '#D97706', tint: 'rgba(217, 119, 6, 0.14)', short: 'AUTO', img: VEHICLE_IMAGES.AUTO };
  if (vc === 'CAB_ECONOMY') return { accent: '#0284C7', tint: 'rgba(2, 132, 199, 0.14)', short: 'ECO', img: VEHICLE_IMAGES.CAB_ECONOMY };
  if (vc === 'CAB_SUV') return { accent: '#1D4ED8', tint: 'rgba(29, 78, 216, 0.14)', short: 'XL', img: VEHICLE_IMAGES.CAB_SUV };
  if (vc === 'CAB_PRIME') return { accent: '#0F766E', tint: 'rgba(15, 118, 110, 0.15)', short: 'PRIME', img: VEHICLE_IMAGES.CAB_PRIME };
  if (vc === 'CAB_MINI') return { accent: '#005D42', tint: 'rgba(0, 93, 66, 0.14)', short: 'MINI', img: VEHICLE_IMAGES.CAB_MINI };
  return { accent: '#005D42', tint: 'rgba(0, 93, 66, 0.14)', short: 'RIDE', img: VEHICLE_IMAGES.CAB_PRIME };
}

/**
 * Modern borderless vehicle pin: upright 3D artwork on a soft floating medallion
 * with a heading-aware directional nib and grounded ambient shadow.
 */
export const DriverMarker = memo(function DriverMarker({
  latitude,
  longitude,
  heading,
  label = 'Captain',
  vehicleClass,
  variant = 'assigned',
  durationMs,
}: DriverMarkerProps) {
  const isFleet = variant === 'fleet';
  const glideMs = durationMs ?? (isFleet ? 2500 : 1200);
  const showHeading = typeof heading === 'number' && Number.isFinite(heading);
  const angleDeg = showHeading ? Math.round(heading) : 0;
  const headingBucket = showHeading ? Math.round(angleDeg / 45) : -1;

  const animatedCoord = useRef(
    new AnimatedRegion({
      latitude,
      longitude,
      latitudeDelta: 0.01,
      longitudeDelta: 0.01,
    }),
  ).current;

  useEffect(() => {
    if (Platform.OS === 'android') {
      (animatedCoord.timing as unknown as (cfg: Record<string, unknown>) => { start: () => void })({
        latitude,
        longitude,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
        duration: glideMs,
        useNativeDriver: false,
      }).start();
    } else {
      animatedCoord.setValue({
        latitude,
        longitude,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });
    }
  }, [animatedCoord, latitude, longitude, glideMs]);

  const AnimatedMarker = Marker.Animated as unknown as ComponentType<Record<string, unknown>>;
  const meta = vehicleStyle(vehicleClass);
  const [tracks, setTracks] = useState(true);

  useEffect(() => {
    setTracks(true);
    const t = setTimeout(() => setTracks(false), 900);
    return () => clearTimeout(t);
  }, [vehicleClass, variant, headingBucket]);

  return (
    <AnimatedMarker
      coordinate={animatedCoord}
      title={`${meta.short} · ${label}`}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={tracks}
      zIndex={isFleet ? 10 : 30}
    >
      <View
        collapsable={false}
        style={[styles.wrap, isFleet ? styles.wrapFleet : styles.wrapAssigned]}
      >
        {/* Soft radar ring */}
        <View
          style={[
            styles.halo,
            isFleet ? styles.haloFleet : styles.haloAssigned,
            { backgroundColor: isFleet ? 'rgba(0, 93, 66, 0.08)' : meta.tint },
          ]}
        />

        {/* Integrated flush directional pointer on the medallion rim */}
        {showHeading ? (
          <View
            style={[
              styles.headingLayer,
              isFleet ? styles.headingFleet : styles.headingAssigned,
              { transform: [{ rotate: `${angleDeg}deg` }] },
            ]}
          >
            <View
              style={[
                isFleet ? styles.nibFleet : styles.nibAssigned,
                { borderBottomColor: isFleet ? '#0E1A14' : meta.accent },
              ]}
            />
          </View>
        ) : null}

        {/* Engineered borderless white medallion with crisp elevation */}
        <View
          style={[
            styles.medallion,
            isFleet ? styles.medallionFleet : styles.medallionAssigned,
            isFleet ? styles.medallionFleetRing : { borderWidth: 2, borderColor: meta.accent },
          ]}
        >
          <Image
            source={meta.img}
            resizeMode="contain"
            style={isFleet ? styles.imgFleet : styles.imgAssigned}
            onLoad={() => setTimeout(() => setTracks(false), 180)}
          />
        </View>

        {/* Tiny grounded anchor shadow dot directly beneath pin */}
        {isFleet ? <View style={[styles.anchorDot, { backgroundColor: meta.accent }]} /> : null}
      </View>
    </AnimatedMarker>
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  wrapFleet: {
    width: 52,
    height: 52,
  },
  wrapAssigned: {
    width: 66,
    height: 66,
  },
  halo: {
    position: 'absolute',
    borderRadius: 999,
  },
  haloFleet: {
    width: 46,
    height: 46,
  },
  haloAssigned: {
    width: 62,
    height: 62,
  },
  headingLayer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  headingFleet: {
    width: 50,
    height: 50,
  },
  headingAssigned: {
    width: 64,
    height: 64,
  },
  nibFleet: {
    width: 0,
    height: 0,
    borderLeftWidth: 4.5,
    borderRightWidth: 4.5,
    borderBottomWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: 1,
  },
  nibAssigned: {
    width: 0,
    height: 0,
    borderLeftWidth: 5.5,
    borderRightWidth: 5.5,
    borderBottomWidth: 8.5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginTop: 0,
  },
  medallion: {
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    shadowColor: '#0A1410',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 7,
    elevation: 7,
  },
  medallionFleet: {
    width: 38,
    height: 38,
  },
  medallionFleetRing: {
    borderWidth: 1,
    borderColor: 'rgba(14, 26, 20, 0.08)',
  },
  medallionAssigned: {
    width: 48,
    height: 48,
  },
  imgFleet: {
    width: 29,
    height: 29,
  },
  imgAssigned: {
    width: 36,
    height: 36,
  },
  anchorDot: {
    position: 'absolute',
    bottom: 5,
    width: 6,
    height: 6,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
});
