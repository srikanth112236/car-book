import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router, useFocusEffect, useLocalSearchParams, usePathname } from 'expo-router';
import { ArrowRight, Bookmark, Clock, Crosshair, LocateOff, MapPin, Search } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import type MapView from 'react-native-maps';
import Animated, {
  Extrapolation,
  FadeInDown,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveTimePhase } from '../../../../wheelhouse-shared';
import { api, DEFAULT_COMPANY_ID } from '../../api/client';
import { OutOfZoneCard, type NearbyLiveZone } from '../../components/ride/OutOfZoneCard';
import { useSession } from '../../auth/SessionContext';
import { ShimmerProvider } from '../../components/Skeleton';
import { HomeBonusFooter } from '../../components/home/HomeBonusFooter';
import { HomeExploreCarousel } from '../../components/home/HomeExploreCarousel';
import { HomeLoyaltyCard } from '../../components/home/HomeLoyaltyCard';
import { DEFAULT_HOME_REGION, HomeMapCanvas } from '../../components/home/HomeMapCanvas';
import { HomePromoBanners } from '../../components/home/HomePromoBanners';
import { HomeRebookCard } from '../../components/home/HomeRebookCard';
import { type ActiveHomeRide, HomeTopOverlay } from '../../components/home/HomeTopOverlay';
import { CUSTOMER_TAB_BAR_CLEARANCE } from '../../components/navigation/FloatingCustomerTabBar';
import { SERVICE_3D_ASSETS, VEHICLE_3D_ASSETS } from '../../constants/assets3d';
import { fetchLastRoute } from '../../lib/engagement';
import { isSectionEnabled, useHomeDisplayPrefs } from '../../lib/homeDisplayPrefs';
import { useI18n } from '../../lib/i18n';
import {
  loadRecentPlaces,
  reverseGeocodePoint,
  type PlacePoint,
  type PlaceSuggestion,
} from '../../lib/places';
import { loadSavedPlaces, type SavedPlace } from '../../lib/saved-places';
import { isUsableSavedPlace } from '../../lib/saved-places-rules';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../theme/tokens';

const ACTIVE_STATUSES = new Set([
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
]);

const QUICK_SERVICES = [
  { key: 'bike', labelKey: 'bike', a11y: 'Book Bike', source: VEHICLE_3D_ASSETS.BIKE, kind: 'vehicle' as const },
  { key: 'auto', labelKey: 'auto', a11y: 'Book Auto', source: VEHICLE_3D_ASSETS.AUTO, kind: 'vehicle' as const },
  { key: 'cab', labelKey: 'cab', a11y: 'Book Cab', source: VEHICLE_3D_ASSETS.CAB_PRIME, kind: 'vehicle' as const },
  { key: 'parcel', labelKey: 'parcel', a11y: 'Send Parcel', source: SERVICE_3D_ASSETS.parcel, kind: 'parcel' as const },
] as const;

export default function CustomerHomeScreen() {
  const { allowHome } = useLocalSearchParams<{ allowHome?: string }>();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { user } = useSession();
  const { t, lang } = useI18n();
  const homePrefs = useHomeDisplayPrefs();
  const mapRef = useRef<MapView | null>(null);
  const sheetRef = useRef<BottomSheet>(null);
  const autoRedirectedRideRef = useRef<string | null>(null);

  const snapPoints = useMemo(() => ['40%', '72%', '92%'], []);
  const recenterBottomOffset = Math.round(windowHeight * 0.4 + 12);
  const sheetAnimatedIndex = useSharedValue(0);
  const [isFocused, setIsFocused] = useState(true);
  const firstName = useMemo(() => {
    const raw = user?.name?.trim();
    if (!raw) return '';
    return raw.split(/\s+/)[0] ?? '';
  }, [user?.name]);
  const { greetingTitle, greetingSub } = useMemo(() => {
    const phase = resolveTimePhase(new Date().getHours());
    const suffix = firstName ? `, ${firstName}` : '';
    if (phase === 'dawn') {
      return { greetingTitle: `${t('goodMorning')}${suffix}`, greetingSub: t('subMorning') };
    }
    if (phase === 'day') {
      return {
        greetingTitle: firstName ? `${t('hiGreeting')}, ${firstName}` : t('hiThere'),
        greetingSub: t('subDay'),
      };
    }
    if (phase === 'dusk') {
      return { greetingTitle: `${t('goodEvening')}${suffix}`, greetingSub: t('subEvening') };
    }
    return { greetingTitle: `${t('safeNightRide')}${suffix}`, greetingSub: t('subNight') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstName, lang]);

  const [pickup, setPickup] = useState<PlacePoint>({
    lat: DEFAULT_HOME_REGION.latitude,
    lng: DEFAULT_HOME_REGION.longitude,
    label: 'Locating pickup…',
  });
  const [pickupReady, setPickupReady] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsDenied, setGpsDenied] = useState(false);
  const [recents, setRecents] = useState<PlaceSuggestion[]>([]);
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const geocodeSeqRef = useRef(0);

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      let active = true;
      void loadSavedPlaces().then((rows) => {
        if (active) setSavedPlaces(rows);
      });
      return () => {
        active = false;
        setIsFocused(false);
      };
    }, []),
  );

  const resolveCurrentLocation = useCallback(async (openSettingsIfBlocked = false, recenterCamera = false) => {
    setLocatingGps(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setGpsDenied(true);
        setPickup((prev) => ({ ...prev, label: 'Set pickup location' }));
        setPickupReady(true);
        if (openSettingsIfBlocked && !perm.canAskAgain) {
          void Linking.openSettings().catch(() => undefined);
        }
        return;
      }
      setGpsDenied(false);
      // Instant fallback to last known position, then refine with current GPS.
      const lastKnown = recenterCamera
        ? await Location.getLastKnownPositionAsync().catch(() => null)
        : null;
      if (lastKnown) {
        const lat = lastKnown.coords.latitude;
        const lng = lastKnown.coords.longitude;
        setPickup((prev) => ({ ...prev, lat, lng }));
        mapRef.current?.animateCamera(
          { center: { latitude: lat, longitude: lng }, pitch: 0, heading: 0, zoom: 16 },
          { duration: 360 },
        );
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }).catch(() => null);
      if (!pos) {
        setPickupReady(true);
        return;
      }
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (recenterCamera) {
        mapRef.current?.animateCamera(
          { center: { latitude: lat, longitude: lng }, pitch: 0, heading: 0, zoom: 16 },
          { duration: 420 },
        );
      }
      const seq = ++geocodeSeqRef.current;
      const addr = await reverseGeocodePoint(lat, lng);
      if (geocodeSeqRef.current === seq) {
        setPickup({ lat, lng, label: addr.title, subtitle: addr.subtitle });
        setPickupReady(true);
      }
    } finally {
      setLocatingGps(false);
    }
  }, []);

  useEffect(() => {
    void loadRecentPlaces().then(setRecents);
    let mounted = true;
    void (async () => {
      if (!mounted) return;
      await resolveCurrentLocation(false);
    })();
    return () => {
      mounted = false;
    };
  }, [resolveCurrentLocation]);

  const handlePickupDragged = useCallback((lat: number, lng: number) => {
    const seq = ++geocodeSeqRef.current;
    setPickup((prev) => ({ ...prev, lat, lng }));
    void reverseGeocodePoint(lat, lng)
      .then((addr) => {
        if (geocodeSeqRef.current !== seq) return;
        setPickup({ lat, lng, label: addr.title, subtitle: addr.subtitle });
        setPickupReady(true);
      })
      .catch(() => undefined);
  }, []);

  const { data: activeRide } = useQuery({
    queryKey: ['customer-active-ride'],
    refetchInterval: isFocused ? 8_000 : false,
    queryFn: async () => {
      const raw = await api<any>('/portal/rides?limit=10');
      const rows: ActiveHomeRide[] = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.rows)
          ? raw.rows
          : Array.isArray(raw?.items)
            ? raw.items
            : Array.isArray(raw?.rides)
              ? raw.rides
              : [];
      return rows.find((r) => r && ACTIVE_STATUSES.has(r.status)) ?? null;
    },
    staleTime: 4_000,
  });

  useEffect(() => {
    // Only auto-redirect when user is actively on the Home tab (prevents double-pushing /ride/searching).
    const onHomeTab = pathname === '/' || pathname === '/home' || pathname === '/(tabs)/home';
    if (!onHomeTab) return;
    if (!activeRide?.rideId) {
      autoRedirectedRideRef.current = null;
      return;
    }
    if (!ACTIVE_STATUSES.has(activeRide.status)) return;
    if (activeRide.rideType === 'rental') return;
    if (allowHome === '1') return;
    if (autoRedirectedRideRef.current === activeRide.rideId) return;
    autoRedirectedRideRef.current = activeRide.rideId;
    if (activeRide.status === 'searching_driver') {
      router.replace({
        pathname: '/ride/searching',
        params: { rideId: activeRide.rideId },
      });
    } else if (activeRide.status === 'payment_pending') {
      router.replace(`/ride/payment/${activeRide.rideId}` as const);
    } else {
      router.replace({
        pathname: '/ride/active',
        params: { rideId: activeRide.rideId },
      });
    }
  }, [activeRide?.rideId, activeRide?.status, activeRide?.rideType, allowHome, pathname]);

  const usableSavedPlaces = useMemo(
    () => savedPlaces.filter(isUsableSavedPlace),
    [savedPlaces],
  );

  const pickupPinMatch = /\b([1-9]\d{5})\b/.exec(pickup.subtitle ?? '');
  const pickupPin = pickupPinMatch?.[1] ?? '';

  const serviceabilityQuery = useQuery({
    queryKey: ['ride-serviceability', DEFAULT_COMPANY_ID, pickupPin, pickup.lat.toFixed(3), pickup.lng.toFixed(3)],
    enabled: Number.isFinite(pickup.lat) && Number.isFinite(pickup.lng),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnReconnect: true,
    refetchInterval: 15_000,
    retry: 1,
    queryFn: () =>
      api<{
        serviceable: boolean;
        demandVoteCount?: number;
        resolvedPincode?: string;
        resolvedCity?: string;
        nearestZones?: NearbyLiveZone[];
      }>(
        `/public/rides/serviceability?companyId=${encodeURIComponent(DEFAULT_COMPANY_ID)}&lat=${encodeURIComponent(String(pickup.lat))}&lng=${encodeURIComponent(String(pickup.lng))}${pickupPin ? `&pincode=${encodeURIComponent(pickupPin)}` : ''}`,
      ).catch(() => null),
  });

  // Batch A #3: Highest-probability 1-tap destination surfaced directly under Search.
  const topDestination = useMemo(() => {
    if (usableSavedPlaces.length > 0) {
      const first = usableSavedPlaces[0];
      return { kind: 'saved' as const, title: first.label, subtitle: first.address };
    }
    if (recents.length > 0) {
      const first = recents[0];
      return {
        kind: 'recent' as const,
        title: first.title,
        subtitle: first.subtitle,
        lat: first.lat,
        lng: first.lng,
      };
    }
    return null;
  }, [usableSavedPlaces, recents]);

  // Share deduplicated query with HomeRebookCard to highlight last-used vehicle.
  const { data: lastRouteData } = useQuery({
    queryKey: ['customer-last-route'],
    queryFn: fetchLastRoute,
    staleTime: 30_000,
    retry: 1,
  });
  const lastVehicleClass = (
    (lastRouteData as { vehicleClass?: string; lastVehicleClass?: string } | null | undefined)?.vehicleClass ??
    (lastRouteData as { vehicleClass?: string; lastVehicleClass?: string } | null | undefined)?.lastVehicleClass ??
    ''
  ).toLowerCase();

  const greetingMorphStyle = useAnimatedStyle(() => ({
    opacity: interpolate(sheetAnimatedIndex.value, [0, 0.8], [1, 0], Extrapolation.CLAMP),
    transform: [
      {
        translateY: interpolate(sheetAnimatedIndex.value, [0, 0.8], [0, -8], Extrapolation.CLAMP),
      },
    ],
  }));

  const openPicker = useCallback(
    (focus: 'pickup' | 'drop', dropLabel?: string, vehicleClass?: string, schedule?: boolean) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      router.push({
        pathname: '/ride/location-picker',
        params: {
          focus,
          pickupLat: String(pickup.lat),
          pickupLng: String(pickup.lng),
          pickupLabel: pickup.label,
          ...(dropLabel ? { dropLabel } : {}),
          ...(vehicleClass ? { vehicleClass } : {}),
          ...(schedule ? { schedule: '1' } : {}),
        },
      });
    },
    [pickup.lat, pickup.lng, pickup.label],
  );

  const openPinPicker = useCallback(() => {
    void Haptics.selectionAsync();
    router.push({
      pathname: '/ride/pin-picker',
      params: {
        field: 'drop',
        lat: String(pickup.lat),
        lng: String(pickup.lng),
        pickupLat: String(pickup.lat),
        pickupLng: String(pickup.lng),
        pickupLabel: pickup.label,
      },
    });
  }, [pickup.lat, pickup.lng, pickup.label]);

  const openDestination = useCallback(
    (lat: number, lng: number, label: string) => {
      router.push({
        pathname: '/ride/confirm',
        params: {
          pickupLat: String(pickup.lat),
          pickupLng: String(pickup.lng),
          pickupLabel: pickup.label,
          dropLat: String(lat),
          dropLng: String(lng),
          dropLabel: label,
        },
      });
    },
    [pickup.lat, pickup.lng, pickup.label],
  );

  const openParcel = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/(tabs)/parcel');
  }, []);

  const openSaved = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/places/saved');
  }, []);

  const openDevRoute = useCallback(() => {
    router.push({
      pathname: '/ride/confirm',
      params: {
        pickupLat: '17.4435',
        pickupLng: '78.3772',
        pickupLabel: 'Hitech City (Dev)',
        dropLat: '17.4126',
        dropLng: '78.4482',
        dropLabel: 'Banjara Hills (Dev)',
      },
    });
  }, []);

  const scrollPaddingStyle = useMemo(
    () => ({ paddingBottom: insets.bottom + CUSTOMER_TAB_BAR_CLEARANCE }),
    [insets.bottom],
  );

  // Re-check zone serviceability every time Home gains focus so activating a
  // zone unlocks Home immediately, and inactive zones always show Coming Soon first.
  useFocusEffect(
    useCallback(() => {
      if (Number.isFinite(pickup.lat) && Number.isFinite(pickup.lng)) {
        void serviceabilityQuery.refetch();
      }
    }, [pickup.lat, pickup.lng, serviceabilityQuery.refetch]),
  );

  // Block flashing the main Home screen while the initial serviceability check runs.
  if (serviceabilityQuery.isLoading && !serviceabilityQuery.data) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: '#062318',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
        }}
      >
        <ActivityIndicator size="large" color="#34D399" />
        <Text
          style={{
            fontFamily: fonts.medium,
            fontSize: 13,
            color: '#A7F3D0',
            letterSpacing: 0.2,
          }}
        >
          Checking Kwiqdo availability…
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <HomeMapCanvas
        mapRef={mapRef}
        pickupLat={pickup.lat}
        pickupLng={pickup.lng}
        recenterBottomOffset={recenterBottomOffset}
        sheetAnimatedIndex={sheetAnimatedIndex}
        onPickupDragged={handlePickupDragged}
        onRecenterGps={() => void resolveCurrentLocation(true, true)}
        locatingGps={locatingGps}
      />

      <HomeTopOverlay
        pickupLabel={pickup.label}
        pickupReady={pickupReady}
        onPressPickup={() => openPicker('pickup')}
        activeRide={activeRide ?? null}
        isFocused={isFocused}
      />

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        animatedIndex={sheetAnimatedIndex}
        enablePanDownToClose={false}
        backgroundStyle={styles.sheetBg}
        handleIndicatorStyle={styles.handle}
        style={styles.sheetShadow}
      >
        <View style={styles.searchWrap}>
          <Animated.View style={[styles.greetingBlock, greetingMorphStyle]}>
            <Text style={styles.sheetGreeting} numberOfLines={1}>
              {greetingTitle}
            </Text>
            <Text style={styles.sheetGreetingSub} numberOfLines={1}>
              {greetingSub}
            </Text>
          </Animated.View>
          {gpsDenied ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enable GPS for exact pickup"
              onPress={() => void resolveCurrentLocation(true)}
              style={({ pressed }) => [styles.gpsBanner, pressed && styles.pressed]}
            >
              <LocateOff color={semantic.warning.fg} size={14} strokeWidth={2.3} />
              <Text style={styles.gpsBannerText} numberOfLines={1}>
                {t('enableGps')}
              </Text>
              <Text style={styles.gpsBannerAction} numberOfLines={1}>{t('allow')}</Text>
            </Pressable>
          ) : null}
          <View style={styles.searchBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Where do you want to go?"
              onPress={() => openPicker('drop')}
              style={({ pressed }) => [styles.searchLeft, pressed && styles.pressed]}
            >
              <Search color={p.onBackground} size={20} strokeWidth={2.4} />
              <Text style={styles.searchText} numberOfLines={1}>
                {t('whereTo')}
              </Text>
            </Pressable>
            <View style={styles.searchActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Schedule a ride for later"
                hitSlop={8}
                onPress={() => openPicker('drop', undefined, undefined, true)}
                style={({ pressed }) => [styles.laterBtn, pressed && styles.pressed]}
              >
                <Clock color={p.onSurface} size={14} strokeWidth={2.2} />
                <Text style={styles.laterBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{t('later')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pin drop location on map"
                hitSlop={8}
                onPress={openPinPicker}
                style={({ pressed }) => [styles.pinBtn, pressed && styles.pressed]}
              >
                <Crosshair color={p.primary} size={15} strokeWidth={2.3} />
                <Text style={styles.pinBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{t('map')}</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <BottomSheetScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.sheetScroll, scrollPaddingStyle]}
        >
          {/* 4-slot 3D Vehicle Service Tiles (hoisted config + staggered entrance + last-used highlight) */}
          <View style={styles.quickRow}>
            {QUICK_SERVICES.map((tile, idx) => {
              const isRecent = lastVehicleClass.length > 0 && lastVehicleClass.includes(tile.key);
              const handleTilePress =
                tile.kind === 'parcel'
                  ? openParcel
                  : () => openPicker('drop', undefined, tile.key);
              return (
                <Animated.View
                  key={tile.key}
                  entering={FadeInDown.delay(idx * 40).duration(240)}
                  style={styles.serviceTileWrap}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={tile.a11y}
                    onPress={handleTilePress}
                    style={({ pressed }) => [
                      styles.serviceTile,
                      isRecent && styles.serviceTileRecent,
                      pressed && styles.tilePressed,
                    ]}
                  >
                    <Image
                      source={tile.source}
                      style={styles.tileImg}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                    <Text style={[styles.quickLabel, isRecent && styles.quickLabelRecent]}>
                      {t(tile.labelKey)}
                    </Text>
                  </Pressable>
                </Animated.View>
              );
            })}
          </View>

          {/* Top 1-tap destination surfaced cleanly inside scroll area */}
          {topDestination ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Go to ${topDestination.title}`}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                if (topDestination.kind === 'recent') {
                  openDestination(topDestination.lat, topDestination.lng, topDestination.title);
                } else {
                  openPicker('drop', topDestination.subtitle);
                }
              }}
              style={({ pressed }) => [styles.topDestRow, pressed && styles.pressed]}
            >
              <View style={styles.topDestIcon}>
                {topDestination.kind === 'saved' ? (
                  <Bookmark color={p.primary} size={16} strokeWidth={2.3} />
                ) : (
                  <MapPin color={p.primary} size={16} strokeWidth={2.3} />
                )}
              </View>
              <View style={styles.topDestBody}>
                <Text style={styles.topDestTitle} numberOfLines={1}>
                  {topDestination.title}
                </Text>
                <Text style={styles.topDestSub} numberOfLines={1}>
                  {topDestination.subtitle}
                </Text>
              </View>
              <ArrowRight color={p.primary} size={18} strokeWidth={2.4} />
            </Pressable>
          ) : null}

          {/* Secondary saved places only (top place is already surfaced above) */}
          {usableSavedPlaces.length > 1 ? (
            <ScrollView
              horizontal
              nestedScrollEnabled
              disallowInterruption
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.savedRow}
            >
              {usableSavedPlaces.slice(1).map((place) => (
                <Pressable
                  key={place.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Go to saved place ${place.label}`}
                  onPress={() => openPicker('drop', place.address)}
                  style={({ pressed }) => [styles.savedChip, pressed && styles.pressed]}
                >
                  <MapPin color={p.primary} size={13} strokeWidth={2.3} />
                  <Text style={styles.savedChipLabel} numberOfLines={1}>
                    {place.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : usableSavedPlaces.length === 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add saved places"
              onPress={openSaved}
              style={({ pressed }) => [styles.savedChip, pressed && styles.pressed]}
            >
              <Bookmark color={p.primary} size={13} strokeWidth={2.3} />
              <Text style={styles.savedChipLabel} numberOfLines={1}>
                {t('saveHomeWork')}
              </Text>
            </Pressable>
          ) : null}

          <ShimmerProvider>
            {homePrefs.order.map((sectionKey) => {
              if (!isSectionEnabled(homePrefs, sectionKey)) return null;
              if (sectionKey === 'promo_banners') {
                return <HomePromoBanners key={sectionKey} />;
              }
              if (sectionKey === 'rebook') {
                return <HomeRebookCard key={sectionKey} />;
              }
              if (sectionKey === 'savings') {
                return <HomeLoyaltyCard key={sectionKey} />;
              }
              if (sectionKey === 'explore') {
                return (
                  <HomeExploreCarousel
                    key={sectionKey}
                    pickupLat={pickup.lat}
                    pickupLng={pickup.lng}
                    onSelectDestination={openDestination}
                    onSearchQuery={(query) => openPicker('drop', query)}
                  />
                );
              }
              return null;
            })}
          </ShimmerProvider>

          <HomeBonusFooter />

          {__DEV__ ? (
            <Pressable
              accessibilityRole="button"
              onPress={openDevRoute}
              style={({ pressed }) => [styles.devChip, pressed && styles.pressed]}
            >
              <Text style={styles.devChipText}>
                DEV Route: Hitech City → Banjara Hills
              </Text>
            </Pressable>
          ) : null}
        </BottomSheetScrollView>
      </BottomSheet>

      {serviceabilityQuery.data?.serviceable === false ? (
        <OutOfZoneCard
          pincode={pickupPinMatch?.[1] || serviceabilityQuery.data.resolvedPincode}
          city={serviceabilityQuery.data.resolvedCity || pickup.label}
          lat={pickup.lat}
          lng={pickup.lng}
          initialVoteCount={serviceabilityQuery.data.demandVoteCount ?? 0}
          nearestZones={serviceabilityQuery.data.nearestZones ?? []}
          onSelectZone={(zone) => {
            if (!zone.centroid) return;
            setPickup({
              lat: zone.centroid.lat,
              lng: zone.centroid.lng,
              label: zone.name,
              subtitle: zone.city || `${zone.distanceKm.toFixed(1)} km away`,
            });
            setPickupReady(true);
          }}
        />
      ) : null}
    </View>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  sheetShadow: { ...elevation.floating },
  sheetBg: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  handle: {
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
  searchWrap: {
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 2,
    paddingBottom: 10,
    gap: 8,
  },
  greetingBlock: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  sheetGreeting: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: p.onBackground,
    letterSpacing: -0.25,
    flexShrink: 0,
  },
  sheetGreetingSub: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
    flexShrink: 1,
    textAlign: 'right',
  },
  topDestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1FAE5',
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  topDestIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topDestBody: { flex: 1, gap: 1 },
  topDestTitle: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: '#062318',
  },
  topDestSub: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: '#64748B',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 50,
    borderRadius: 16,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingLeft: 14,
    paddingRight: 6,
  },
  searchLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
    minHeight: 44,
    paddingVertical: 2,
  },
  searchText: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    letterSpacing: -0.2,
    color: '#062318',
  },
  pinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pinBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.primary,
  },
  searchActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  laterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 11,
    backgroundColor: '#062318',
  },
  laterBtnText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#FFFFFF',
  },
  gpsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: semantic.warning.bg,
    borderWidth: 1,
    borderColor: semantic.warning.border,
    paddingHorizontal: 12,
  },
  gpsBannerText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: semantic.warning.fg,
  },
  gpsBannerAction: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: semantic.warning.fg,
  },
  sheetScroll: {
    paddingHorizontal: spacing.pageMargin,
    gap: 9,
  },
  quickRow: { flexDirection: 'row', gap: 7 },
  serviceTileWrap: { flex: 1 },
  serviceTile: {
    minHeight: 68,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 5,
  },
  serviceTileRecent: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
    borderWidth: 1.2,
  },
  tilePressed: { opacity: 0.88, transform: [{ scale: 0.95 }] },
  tileImg: {
    width: 34,
    height: 30,
  },
  quickLabel: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: '#0F172A',
  },
  quickLabelRecent: {
    fontFamily: fonts.extrabold,
    color: '#065F46',
  },
  savedRow: { gap: 6, paddingBottom: 2 },
  savedChip: {
    alignSelf: 'flex-start',
    maxWidth: 220,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  savedChipLabel: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: '#0F172A',
  },
  devChip: {
    minHeight: 42,
    borderRadius: radii.md,
    backgroundColor: semantic.warning.bg,
    borderWidth: 1,
    borderColor: semantic.warning.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  devChipText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: semantic.warning.fg,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.98 }] },
});
