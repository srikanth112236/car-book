import { memo, useEffect, useRef, useState, type ComponentType } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { AnimatedRegion, Marker } from 'react-native-maps';

const VEHICLE_IMAGES = {
  BIKE: require('../../assets/vehicles/bike.png'),
  AUTO: require('../../assets/vehicles/auto.png'),
  CAB_PRIME: require('../../assets/vehicles/cab-prime.png'),
} as const;

export interface CaptainVehicleMarkerProps {
  latitude: number;
  longitude: number;
  heading?: number;
  vehicleClass?: string;
}

function vehicleStyle(vehicleClass?: string): {
  bg: string;
  short: string;
  img: number;
} {
  const vc = String(vehicleClass ?? '').toUpperCase();
  if (vc === 'SCOOTY') return { bg: '#0D9488', short: 'SCOOTY', img: VEHICLE_IMAGES.BIKE };
  if (vc === 'BIKE_LITE') return { bg: '#10B981', short: 'LITE', img: VEHICLE_IMAGES.BIKE };
  if (vc === 'BIKE') return { bg: '#059669', short: 'BIKE', img: VEHICLE_IMAGES.BIKE };
  if (vc === 'E_AUTO') return { bg: '#059669', short: 'E-AUTO', img: VEHICLE_IMAGES.AUTO };
  if (vc === 'AUTO') return { bg: '#D97706', short: 'AUTO', img: VEHICLE_IMAGES.AUTO };
  if (vc === 'CAB_ECONOMY') return { bg: '#0284C7', short: 'ECON', img: VEHICLE_IMAGES.CAB_PRIME };
  if (vc === 'CAB_SUV') return { bg: '#1D4ED8', short: 'SUV', img: VEHICLE_IMAGES.CAB_PRIME };
  if (vc === 'CAB_PRIME') return { bg: '#7C3AED', short: 'PRIME', img: VEHICLE_IMAGES.CAB_PRIME };
  if (vc === 'CAB_MINI') return { bg: '#0F766E', short: 'MINI', img: VEHICLE_IMAGES.CAB_PRIME };
  return { bg: '#059669', short: 'YOU', img: VEHICLE_IMAGES.CAB_PRIME };
}

/**
 * Isolated captain vehicle marker using AnimatedRegion + real 3D vehicle photo assets.
 */
export const CaptainVehicleMarker = memo(function CaptainVehicleMarker({
  latitude,
  longitude,
  heading = 0,
  vehicleClass,
}: CaptainVehicleMarkerProps) {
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
        duration: 1200,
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
  }, [animatedCoord, latitude, longitude]);

  const AnimatedMarker = Marker.Animated as unknown as ComponentType<Record<string, unknown>>;
  const meta = vehicleStyle(vehicleClass);
  const [tracks, setTracks] = useState(true);

  useEffect(() => {
    setTracks(true);
    const t = setTimeout(() => setTracks(false), 1200);
    return () => clearTimeout(t);
  }, [vehicleClass]);

  return (
    <AnimatedMarker
      coordinate={animatedCoord}
      title={`${meta.short} · You`}
      rotation={heading}
      flat
      opacity={0.85}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={tracks}
    >
      <View collapsable={false} style={styles.wrap}>
        <Image
          source={meta.img}
          resizeMode="contain"
          style={styles.img}
          onLoad={() => setTimeout(() => setTracks(false), 150)}
        />
      </View>
    </AnimatedMarker>
  );
});

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  img: { width: 44, height: 44, opacity: 0.88 },
});
