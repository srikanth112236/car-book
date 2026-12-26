import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, Crosshair } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import { LeafletMapView } from '../../components/maps/LeafletMapView';
import Animated, { FadeInUp, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SkeletonBlock } from '../../components/Skeleton';
import { useI18n } from '../../lib/i18n';
import { reverseGeocodePoint, saveRecentPlace } from '../../lib/places';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const DEFAULT_LAT = 17.4401;
const DEFAULT_LNG = 78.3489;

export default function PinPickerScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    field?: 'pickup' | 'drop';
    lat?: string;
    lng?: string;
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
    returnTo?: string;
    vehicleClass?: string;
    rentalPackageCode?: string;
  }>();

  const field = params.field === 'pickup' ? 'pickup' : 'drop';
  const mapRef = useRef<MapView | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);

  const initLat = Number(params.lat) || DEFAULT_LAT;
  const initLng = Number(params.lng) || DEFAULT_LNG;

  const [center, setCenter] = useState({ lat: initLat, lng: initLng });
  const [address, setAddress] = useState({ title: 'Move map to set pin', subtitle: 'Fetching street address…' });
  const [dragging, setDragging] = useState(false);
  const [loadingAddr, setLoadingAddr] = useState(false);

  const pinStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: withSpring(dragging ? -12 : 0, {
          damping: dragging ? 14 : 12,
          stiffness: 220,
        }),
      },
    ],
  }));

  const lookupAddress = async (lat: number, lng: number) => {
    geocodeAbortRef.current?.abort();
    const controller = new AbortController();
    geocodeAbortRef.current = controller;
    setLoadingAddr(true);
    const result = await reverseGeocodePoint(lat, lng, controller.signal);
    if (!controller.signal.aborted) {
      setAddress(result);
      setLoadingAddr(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    reverseGeocodePoint(initLat, initLng, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setAddress(result);
        }
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      geocodeAbortRef.current?.abort();
    };
  }, [initLat, initLng]);

  const onRegionChange = () => {
    if (!dragging) {
      setDragging(true);
    }
  };

  const onRegionChangeComplete = (region: Region) => {
    setDragging(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setCenter({ lat: region.latitude, lng: region.longitude });
    void lookupAddress(region.latitude, region.longitude);
  };

  const snapToGps = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return;
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
    if (!pos) return;
    mapRef.current?.animateToRegion(
      {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        latitudeDelta: 0.008,
        longitudeDelta: 0.008,
      },
      300,
    );
  };

  const confirmPin = () => {
    void saveRecentPlace({
      id: `pin-${center.lat.toFixed(4)}-${center.lng.toFixed(4)}`,
      title: address.title,
      subtitle: address.subtitle,
      lat: center.lat,
      lng: center.lng,
    });

    const nextPickupLat = field === 'pickup' ? String(center.lat) : params.pickupLat || '';
    const nextPickupLng = field === 'pickup' ? String(center.lng) : params.pickupLng || '';
    const nextPickupLabel = field === 'pickup' ? address.title : params.pickupLabel || '';

    const nextDropLat = field === 'drop' ? String(center.lat) : params.dropLat || '';
    const nextDropLng = field === 'drop' ? String(center.lng) : params.dropLng || '';
    const nextDropLabel = field === 'drop' ? address.title : params.dropLabel || '';

    if (params.returnTo === '/parcel/send') {
      router.replace({
        pathname: '/parcel/send',
        params: {
          ...(nextPickupLat && nextPickupLng
            ? { pickupLat: nextPickupLat, pickupLng: nextPickupLng, pickupLabel: nextPickupLabel }
            : {}),
          ...(nextDropLat && nextDropLng
            ? { dropLat: nextDropLat, dropLng: nextDropLng, dropLabel: nextDropLabel }
            : {}),
        },
      });
      return;
    }

    if (params.returnTo === '/ride/rentals') {
      router.replace({
        pathname: '/ride/rentals',
        params: {
          ...(nextPickupLat && nextPickupLng
            ? { pickupLat: nextPickupLat, pickupLng: nextPickupLng, pickupLabel: nextPickupLabel }
            : {}),
          ...(nextDropLat && nextDropLng
            ? { dropLat: nextDropLat, dropLng: nextDropLng, dropLabel: nextDropLabel }
            : {}),
          ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
          ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
        },
      });
      return;
    }

    if (nextPickupLat && nextPickupLng && nextDropLat && nextDropLng) {
      router.replace({
        pathname: '/ride/confirm',
        params: {
          pickupLat: nextPickupLat,
          pickupLng: nextPickupLng,
          pickupLabel: nextPickupLabel,
          dropLat: nextDropLat,
          dropLng: nextDropLng,
          dropLabel: nextDropLabel,
        },
      });
      return;
    }

    router.replace({
      pathname: '/ride/location-picker',
      params: {
        focus: field === 'pickup' ? 'drop' : 'pickup',
        pickupLat: nextPickupLat,
        pickupLng: nextPickupLng,
        pickupLabel: nextPickupLabel,
        dropLat: nextDropLat,
        dropLng: nextDropLng,
        dropLabel: nextDropLabel,
        ...(params.returnTo ? { returnTo: params.returnTo } : {}),
        ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
        ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
      },
    });
  };

  return (
    <View style={styles.container}>
      {getMapTileUrlTemplate('osm-carto') ? (
        <LeafletMapView
          style={StyleSheet.absoluteFill}
          tileUrl={getMapTileUrlTemplate('osm-carto')!}
          initialLat={initLat}
          initialLng={initLng}
          initialZoom={16}
          onPanDrag={onRegionChange}
          onRegionChangeComplete={onRegionChangeComplete}
        />
      ) : (
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          mapType="standard"
          initialRegion={{
            latitude: initLat,
            longitude: initLng,
            latitudeDelta: 0.008,
            longitudeDelta: 0.008,
          }}
          showsUserLocation
          onPanDrag={onRegionChange}
          onRegionChangeComplete={onRegionChangeComplete}
        />
      )}

      {/* Top Back Overlay */}
      <SafeAreaView style={styles.topOverlay} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to search"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.78 }]}
        >
          <ChevronLeft color={p.onBackground} size={24} strokeWidth={2.4} />
        </Pressable>
        <View style={styles.pill}>
          <Text style={styles.pillText}>
            {t('confirmPin')} · {field === 'pickup' ? t('pickup') : 'Drop'}
          </Text>
        </View>
      </SafeAreaView>

      {/* Fixed Center Pin with Floating Label */}
      <View style={styles.centerPinWrap} pointerEvents="none">
        <Animated.View style={[styles.pinContainer, pinStyle]}>
          <View style={[styles.pinTag, field === 'drop' && styles.dropPinTag]}>
            <Text style={styles.pinTagText}>
              {field === 'pickup' ? 'Pickup Point' : 'Drop Point'}
            </Text>
          </View>
          <View style={[styles.pinHead, field === 'drop' && styles.dropPinHead]}>
            <View style={styles.pinInnerDot} />
          </View>
          <View style={[styles.pinStem, field === 'drop' && styles.dropPinStem]} />
        </Animated.View>
        <View style={[styles.pinShadow, dragging && styles.pinShadowDragging]} />
      </View>

      {/* My Location FAB */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Center on my current GPS location"
        onPress={() => void snapToGps()}
        style={({ pressed }) => [styles.gpsFab, pressed && { opacity: 0.8, transform: [{ scale: 0.94 }] }]}
      >
        <Crosshair color={p.primary} size={22} />
      </Pressable>

      {/* Bottom Address Confirmation Card */}
      <Animated.View entering={FadeInUp.duration(280)} style={styles.sheet}>
        <Text style={styles.tag}>
          {field === 'pickup' ? 'SELECTED PICKUP' : 'SELECTED DROP'}
        </Text>
        <View style={[styles.addrBox, field === 'drop' && styles.dropAddrBox]}>
          {loadingAddr && !dragging ? (
            <View style={{ flex: 1, gap: 6 }}>
              <SkeletonBlock width="62%" height={16} />
              <SkeletonBlock width="88%" height={12} />
            </View>
          ) : (
            <View style={styles.addrTextWrap}>
              <Text style={styles.addrTitle} numberOfLines={1}>
                {dragging ? 'Release to pick location…' : address.title}
              </Text>
              <Text style={styles.addrSub} numberOfLines={2}>
                {dragging ? `${center.lat.toFixed(5)}, ${center.lng.toFixed(5)}` : address.subtitle}
              </Text>
            </View>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={dragging}
          onPress={confirmPin}
          style={({ pressed }) => [
            styles.cta,
            field === 'drop' && styles.dropCta,
            dragging && styles.disabled,
            pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] },
          ]}
        >
          <Text style={styles.ctaText}>
            Confirm {field === 'pickup' ? 'Pickup' : 'Drop'} Location
          </Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topOverlay: {
    position: 'absolute',
    top: 8,
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  backIcon: { fontSize: 22, fontWeight: '700', color: p.onBackground },
  pill: {
    backgroundColor: p.inverseSurface,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radii.full,
    ...elevation.floating,
  },
  pillText: { color: p.inverseOnSurface, fontSize: 13, fontFamily: fonts.bold },
  centerPinWrap: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -56,
    marginTop: -82,
    width: 112,
    alignItems: 'center',
  },
  pinTag: {
    backgroundColor: p.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    marginBottom: 6,
    ...elevation.floating,
  },
  dropPinTag: { backgroundColor: '#DC2626' },
  pinTagText: { fontSize: 11, fontFamily: fonts.extrabold, color: '#FFFFFF' },
  addrBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: p.primary,
    backgroundColor: '#F3FAF6',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  dropAddrBox: { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
  pinContainer: { alignItems: 'center' },
  pinHead: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    ...elevation.floating,
  },
  dropPinHead: { backgroundColor: '#DC2626', borderRadius: 8 },
  pinInnerDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' },
  pinStem: { width: 4, height: 14, backgroundColor: p.primary, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  dropPinStem: { backgroundColor: '#DC2626' },
  pinShadow: {
    width: 14,
    height: 6,
    borderRadius: 7,
    backgroundColor: 'rgba(0,0,0,0.28)',
    marginTop: 2,
  },
  pinShadowDragging: { transform: [{ scaleX: 1.5 }], opacity: 0.16 },
  gpsFab: {
    position: 'absolute',
    right: spacing.pageMargin,
    bottom: 205,
    minWidth: 52,
    minHeight: 52,
    borderRadius: 26,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  gpsFabText: { fontSize: 12, fontWeight: '800', color: p.primary },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    ...elevation.floating,
  },
  tag: { fontSize: 10.5, fontFamily: fonts.bold, color: p.onSurfaceVariant, letterSpacing: 0.8 },
  addrRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 46 },
  addrTextWrap: { flex: 1, gap: 2 },
  addrTitle: { fontSize: 16.5, fontFamily: fonts.extrabold, color: p.onBackground },
  addrSub: { fontSize: 12.5, fontFamily: fonts.regular, color: p.onSurfaceVariant, lineHeight: 18 },
  cta: {
    minHeight: 50,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  dropCta: { backgroundColor: '#DC2626' },
  ctaText: { fontSize: 14.5, fontFamily: fonts.extrabold, color: '#FFFFFF' },
  disabled: { opacity: 0.55 },
});
