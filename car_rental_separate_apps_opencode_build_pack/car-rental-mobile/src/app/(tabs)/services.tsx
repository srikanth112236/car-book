import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router, useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import {
  ArrowRight,
  ChevronRight,
  Search,
  Ticket,
} from 'lucide-react-native';
import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../api/client';
import { CUSTOMER_TAB_BAR_CLEARANCE } from '../../components/navigation/FloatingCustomerTabBar';
import {
  hasSeenFeatureIntro,
  ServiceIntroModal,
  type IntroFeatureKey,
} from '../../components/ServiceIntroModal';
import { Interactive3DIcon } from '../../components/ui/Interactive3DIcon';
import { ASSETS_3D, type Vehicle3DKey } from '../../constants/assets3d';
import { useI18n } from '../../lib/i18n';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;
const DEFAULT_LAT = 14.011867;
const DEFAULT_LNG = 77.6026581;
const SAVED_PLACES_KEY = 'wh_saved_places_v1';

type SavedPlace = { id: string; label: string; address: string };

const ALL_VEHICLE_KEYS: Vehicle3DKey[] = [
  'SCOOTY',
  'BIKE_LITE',
  'BIKE',
  'E_AUTO',
  'AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
];

type NearbyStatsResponse = {
  captains: { within500m: number; within1km: number; within2km: number; totalOnline: number };
  byVehicleClass?: Record<string, number>;
  asOf: string;
};

type CategoryId = 'all' | 'two_wheelers' | 'autos' | 'cabs' | 'delivery' | 'tools';

const CATEGORIES: readonly { id: CategoryId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'two_wheelers', label: '2-Wheelers' },
  { id: 'autos', label: 'Autos' },
  { id: 'cabs', label: 'Cabs' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'tools', label: 'Tools' },
];

type VehicleTile = {
  key: Vehicle3DKey;
  title: string;
  meta: string;
  badge?: string;
};

type VehicleGroup = {
  id: 'two_wheelers' | 'autos' | 'cabs';
  title: string;
  subtitle: string;
  items: VehicleTile[];
};

const VEHICLE_GROUPS: VehicleGroup[] = [
  {
    id: 'two_wheelers',
    title: '2-Wheelers',
    subtitle: 'Solo rides · beat traffic',
    items: [
      { key: 'SCOOTY', title: 'Scooty', meta: '1 seat · Easy', badge: 'ECO' },
      { key: 'BIKE_LITE', title: 'Bike Lite', meta: '1 seat · Value', badge: 'VALUE' },
      { key: 'BIKE', title: 'Bike', meta: '1 seat · Quick', badge: 'FAST' },
    ],
  },
  {
    id: 'autos',
    title: 'Autos',
    subtitle: 'Everyday local trips',
    items: [
      { key: 'E_AUTO', title: 'E-Auto', meta: '3 seats · Silent', badge: 'ECO' },
      { key: 'AUTO', title: 'Auto', meta: '3 seats · Classic', badge: 'TOP' },
    ],
  },
  {
    id: 'cabs',
    title: 'Cabs',
    subtitle: 'AC comfort for city & highway',
    items: [
      { key: 'CAB_ECONOMY', title: 'Cab Eco', meta: '4 seats · AC', badge: 'VALUE' },
      { key: 'CAB_MINI', title: 'Cab Mini', meta: '4 seats · Compact' },
      { key: 'CAB_PRIME', title: 'Cab Prime', meta: '4 seats · Sedan', badge: 'TOP' },
      { key: 'CAB_SUV', title: 'Cab SUV', meta: '6 seats · XL', badge: 'XL' },
    ],
  },
];

type UtilityTile = {
  id: string;
  category: 'delivery' | 'tools';
  title: string;
  subtitle: string;
  badge?: string;
  image: ComponentProps<typeof Interactive3DIcon>['source'];
  introKey?: IntroFeatureKey;
  target: () => void;
};

const UTILITY_SERVICES: UtilityTile[] = [
  {
    id: 'parcel',
    category: 'delivery',
    title: 'Send a Parcel',
    subtitle: 'Door-to-door OTP courier · Live tracked',
    badge: 'LIVE',
    image: ASSETS_3D.parcel.boxStack,
    target: () => router.push('/(tabs)/parcel'),
  },
  {
    id: 'van',
    category: 'delivery',
    title: 'City Van',
    subtitle: 'Bulk boxes & moving loads',
    image: ASSETS_3D.bonus.deliveryVan,
    target: () => router.push('/(tabs)/parcel'),
  },
  {
    id: 'schedule',
    category: 'tools',
    title: 'Schedule Ride',
    subtitle: 'Book up to 7 days ahead',
    image: ASSETS_3D.services.schedule,
    introKey: 'schedule',
    target: () => router.push('/ride/scheduled'),
  },
  {
    id: 'rentals',
    category: 'tools',
    title: 'Hourly Rentals',
    subtitle: 'Flexible 1–6 hr packages',
    badge: 'NEW',
    image: ASSETS_3D.vehicles.CAB_PRIME,
    target: () => router.push('/ride/rentals'),
  },
  {
    id: 'multistop',
    category: 'tools',
    title: 'Multi-Stop Trip',
    subtitle: 'Add up to 3 stops along the way',
    image: ASSETS_3D.services.multistop,
    introKey: 'multistop',
    target: () => router.push('/ride/scheduled'),
  },
  {
    id: 'pin',
    category: 'tools',
    title: 'Pin Exact Gate',
    subtitle: 'Drop pickup or destination on map',
    image: ASSETS_3D.services.pinMap,
    introKey: 'pin',
    target: () => router.push({ pathname: '/ride/pin-picker', params: { field: 'drop' } }),
  },
];

export default function ServicesScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const [activeCategory, setActiveCategory] = useState<CategoryId>('all');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: DEFAULT_LAT,
    lng: DEFAULT_LNG,
  });
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [pendingIntro, setPendingIntro] = useState<{
    key: IntroFeatureKey;
    onDone: () => void;
  } | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void SecureStore.getItemAsync(SAVED_PLACES_KEY)
        .then((raw) => {
          if (!active || !raw) return;
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            setSavedPlaces(
              parsed.filter(
                (item): item is SavedPlace =>
                  item &&
                  typeof item.id === 'string' &&
                  typeof item.label === 'string' &&
                  typeof item.address === 'string',
              ),
            );
          }
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const last = await Location.getLastKnownPositionAsync().catch(() => null);
        if (active && last?.coords) {
          setCoords({ lat: last.coords.latitude, lng: last.coords.longitude });
        }
        const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
        if (!perm?.granted) return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }).catch(() => null);
        if (active && pos?.coords) {
          setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        }
      } catch {
        // Fallback coordinates stay active silently.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const statsLat = Number(coords.lat.toFixed(4));
  const statsLng = Number(coords.lng.toFixed(4));

  const { data: nearbyStats } = useQuery({
    queryKey: ['services-nearby-stats', statsLat, statsLng],
    refetchInterval: 20_000,
    staleTime: 10_000,
    retry: 1,
    queryFn: () => {
      const qs = new URLSearchParams({
        lat: String(statsLat),
        lng: String(statsLng),
        vehicleClasses: ALL_VEHICLE_KEYS.join(','),
      });
      return api<NearbyStatsResponse>(`/portal/rides/nearby-stats?${qs.toString()}`);
    },
  });

  const byClass = nearbyStats?.byVehicleClass ?? {};
  const totalInRadar = nearbyStats?.captains.within2km ?? 0;
  const totalOnline = nearbyStats?.captains.totalOnline ?? 0;
  const liveHeroLabel =
    totalInRadar > 0
      ? `${totalInRadar} nearby`
      : totalOnline > 0
        ? `${totalOnline} online`
        : null;

  const openVehicle = (vehicleClass: Vehicle3DKey) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    router.push({ pathname: '/ride/location-picker', params: { focus: 'drop', vehicleClass } });
  };

  const openUtility = async (tile: UtilityTile) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (!tile.introKey) {
      tile.target();
      return;
    }
    const seen = await hasSeenFeatureIntro(tile.introKey);
    if (seen) {
      tile.target();
      return;
    }
    setPendingIntro({ key: tile.introKey, onDone: tile.target });
  };

  const visibleVehicleGroups = VEHICLE_GROUPS.filter(
    (g) => activeCategory === 'all' || activeCategory === g.id,
  );
  const visibleUtilities = UTILITY_SERVICES.filter(
    (u) => activeCategory === 'all' || activeCategory === u.category,
  );
  const deliveryTiles = visibleUtilities.filter((u) => u.category === 'delivery');
  const toolTiles = visibleUtilities.filter((u) => u.category === 'tools');
  const usableSaved = savedPlaces.filter(
    (pl) => pl.address.trim().length > 0 && pl.address.trim().toLowerCase() !== 'not set yet',
  );

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + CUSTOMER_TAB_BAR_CLEARANCE },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Crisp Compact Header */}
        <Animated.View entering={FadeInDown.duration(220)} style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.pageTitle} maxFontSizeMultiplier={1.15}>
              {t('services')}
            </Text>
            <Text style={styles.pageSub} numberOfLines={1}>
              {t('ridesAndDelivery')}
            </Text>
          </View>
          {liveHeroLabel ? (
            <View style={styles.livePill}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>{liveHeroLabel}</Text>
            </View>
          ) : null}
        </Animated.View>

        {/* Clean Global Search Trigger */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Where do you want to go?"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
            router.push({ pathname: '/ride/location-picker', params: { focus: 'drop' } });
          }}
          style={({ pressed }) => [styles.searchBar, pressed && styles.pressed]}
        >
          <Search color={p.onSurfaceVariant} size={17} strokeWidth={2.3} />
          <Text style={styles.searchText} numberOfLines={1}>
            {t('whereDoYouWantToGo')}
          </Text>
          <ChevronRight color={p.outline} size={17} strokeWidth={2.2} />
        </Pressable>

        {/* 2×2 Signature Bento Quick Actions */}
        {activeCategory === 'all' ? (
          <Animated.View entering={FadeInDown.delay(40).duration(240)} style={styles.bentoGrid}>
            <Pressable
              accessibilityRole="button"
              onPress={() => openVehicle('CAB_PRIME')}
              style={({ pressed }) => [styles.bentoCard, styles.bentoPrimary, pressed && styles.pressed]}
            >
              <View style={styles.bentoTop}>
                <Image
                  source={ASSETS_3D.vehicles.CAB_PRIME}
                  style={styles.bentoImg}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
                <ArrowRight color={p.primary} size={15} strokeWidth={2.5} />
              </View>
              <Text style={[styles.bentoTitle, styles.bentoTitlePrimary]} numberOfLines={1}>
                {t('bookARide')}
              </Text>
              <Text style={styles.bentoSub} numberOfLines={1}>
                Bike, Auto or Cab
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push('/(tabs)/parcel');
              }}
              style={({ pressed }) => [styles.bentoCard, styles.bentoWarm, pressed && styles.pressed]}
            >
              <View style={styles.bentoTop}>
                <Image
                  source={ASSETS_3D.parcel.boxStack}
                  style={styles.bentoImg}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
                <View style={styles.bentoTagWarm}>
                  <Text style={styles.bentoTagWarmText}>LIVE</Text>
                </View>
              </View>
              <Text style={styles.bentoTitle} numberOfLines={1}>
                {t('sendParcel')}
              </Text>
              <Text style={styles.bentoSub} numberOfLines={1}>
                OTP-verified courier
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push('/ride/rentals');
              }}
              style={({ pressed }) => [styles.bentoCard, pressed && styles.pressed]}
            >
              <View style={styles.bentoTop}>
                <Image
                  source={ASSETS_3D.vehicles.CAB_SUV}
                  style={styles.bentoImg}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
                <View style={styles.bentoTagBrand}>
                  <Text style={styles.bentoTagBrandText}>NEW</Text>
                </View>
              </View>
              <Text style={styles.bentoTitle} numberOfLines={1}>
                {t('hourlyRentals')}
              </Text>
              <Text style={styles.bentoSub} numberOfLines={1}>
                1–6 hr packages
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push('/ride/scheduled');
              }}
              style={({ pressed }) => [styles.bentoCard, pressed && styles.pressed]}
            >
              <View style={styles.bentoTop}>
                <Image
                  source={ASSETS_3D.services.schedule}
                  style={styles.bentoImg}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
                <ChevronRight color={p.outline} size={15} strokeWidth={2.2} />
              </View>
              <Text style={styles.bentoTitle} numberOfLines={1}>
                {t('schedule')}
              </Text>
              <Text style={styles.bentoSub} numberOfLines={1}>
                Up to 7 days ahead
              </Text>
            </Pressable>
          </Animated.View>
        ) : null}

        {/* Iconic Obsidian-Emerald Kwiqdo Pass Strip */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Kwiqdo Pass"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
            router.push('/pass');
          }}
          style={({ pressed }) => [styles.passStrip, pressed && styles.pressed]}
        >
          <View style={styles.passIconWrap}>
            <Ticket color={p.onPrimaryContainer} size={16} strokeWidth={2.3} />
          </View>
          <View style={styles.passCopy}>
            <Text style={styles.passTitle} numberOfLines={1}>
              Kwiqdo Pass · ₹99/mo
            </Text>
            <Text style={styles.passSub} numberOfLines={1}>
              10% off rides + ₹0 platform fee
            </Text>
          </View>
          <View style={styles.passCta}>
            <Text style={styles.passCtaText}>View</Text>
            <ArrowRight color={p.primary} size={12} strokeWidth={2.6} />
          </View>
        </Pressable>

        {/* Category Filter Strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.catRow}
        >
          {CATEGORIES.map((cat) => {
            const active = activeCategory === cat.id;
            return (
              <Pressable
                key={cat.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setActiveCategory(cat.id);
                }}
                style={({ pressed }) => [
                  styles.catPill,
                  active && styles.catPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.catText, active && styles.catTextActive]}>
                  {cat.id === 'all'
                    ? t('all')
                    : cat.id === 'two_wheelers'
                      ? t('twoWheelers')
                      : cat.id === 'autos'
                        ? t('autos')
                        : cat.id === 'cabs'
                          ? t('cabs')
                          : cat.id === 'delivery'
                            ? t('delivery')
                            : t('tools')}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Saved Places Quick Strip */}
        {activeCategory === 'all' && usableSaved.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.savedRow}
          >
            {usableSaved.slice(0, 3).map((pl) => (
              <Pressable
                key={pl.id}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  router.push({
                    pathname: '/ride/location-picker',
                    params: { focus: 'drop', dropLabel: pl.address },
                  });
                }}
                style={({ pressed }) => [styles.savedChip, pressed && styles.pressed]}
              >
                <Text style={styles.savedLabel} numberOfLines={1}>
                  {pl.label}
                </Text>
                <Text style={styles.savedSub} numberOfLines={1}>
                  {pl.address}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {/* Symmetrical 3D Vehicle Fleet Sections */}
        {visibleVehicleGroups.map((group) => (
          <View key={group.id} style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>{group.title}</Text>
              <Text style={styles.sectionSub}>{group.subtitle}</Text>
            </View>
            <View style={styles.grid}>
              {group.items.map((item) => {
                const count = byClass[item.key] ?? 0;
                const isThreeCol = group.items.length === 3;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={`Book ${item.title}`}
                    onPress={() => openVehicle(item.key)}
                    style={({ pressed }) => [
                      styles.vehicleTile,
                      isThreeCol ? styles.vehicleTileThird : styles.vehicleTileHalf,
                      pressed && styles.pressed,
                    ]}
                  >
                    {item.badge ? (
                      <View style={styles.tileBadge}>
                        <Text style={styles.tileBadgeText}>{item.badge}</Text>
                      </View>
                    ) : null}
                    <Image
                      source={ASSETS_3D.vehicles[item.key]}
                      style={styles.vehicleImg}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                    <Text
                      style={styles.vehicleTitle}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.15}
                    >
                      {item.title}
                    </Text>
                    <Text style={styles.vehicleMeta} numberOfLines={1}>
                      {count > 0 ? `${count} nearby` : item.meta}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}

        {/* Grouped Utility List: Delivery */}
        {deliveryTiles.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>Delivery</Text>
              <Text style={styles.sectionSub}>OTP verified courier</Text>
            </View>
            <View style={styles.groupedCard}>
              {deliveryTiles.map((tile, idx) => (
                <Pressable
                  key={tile.id}
                  accessibilityRole="button"
                  onPress={() => void openUtility(tile)}
                  style={({ pressed }) => [
                    styles.listRow,
                    idx > 0 && styles.listDivider,
                    pressed && styles.listPressed,
                  ]}
                >
                  <View style={styles.listIconBox}>
                    <Interactive3DIcon
                      source={tile.image}
                      size={36}
                      showGlow={false}
                      haptic={false}
                    />
                  </View>
                  <View style={styles.listCopy}>
                    <View style={styles.titleRow}>
                      <Text style={styles.listTitle} numberOfLines={1}>
                        {tile.title}
                      </Text>
                      {tile.badge ? (
                        <View style={styles.bentoTagWarm}>
                          <Text style={styles.bentoTagWarmText}>{tile.badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.listSub} numberOfLines={1}>
                      {tile.subtitle}
                    </Text>
                  </View>
                  <ChevronRight color={p.outline} size={17} strokeWidth={2.2} />
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {/* Grouped Utility List: Plan & Tools */}
        {toolTiles.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>Plan &amp; Tools</Text>
              <Text style={styles.sectionSub}>Smart trip options</Text>
            </View>
            <View style={styles.groupedCard}>
              {toolTiles.map((tile, idx) => (
                <Pressable
                  key={tile.id}
                  accessibilityRole="button"
                  onPress={() => void openUtility(tile)}
                  style={({ pressed }) => [
                    styles.listRow,
                    idx > 0 && styles.listDivider,
                    pressed && styles.listPressed,
                  ]}
                >
                  <View style={styles.listIconBox}>
                    <Interactive3DIcon
                      source={tile.image}
                      size={34}
                      showGlow={false}
                      haptic={false}
                    />
                  </View>
                  <View style={styles.listCopy}>
                    <View style={styles.titleRow}>
                      <Text style={styles.listTitle} numberOfLines={1}>
                        {tile.title}
                      </Text>
                      {tile.badge ? (
                        <View style={styles.bentoTagBrand}>
                          <Text style={styles.bentoTagBrandText}>{tile.badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.listSub} numberOfLines={1}>
                      {tile.subtitle}
                    </Text>
                  </View>
                  <ChevronRight color={p.outline} size={17} strokeWidth={2.2} />
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>

      {pendingIntro ? (
        <ServiceIntroModal
          featureKey={pendingIntro.key}
          visible
          autoCheckOnMount={false}
          onDone={() => {
            const next = pendingIntro.onDone;
            setPendingIntro(null);
            next();
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  scroll: {
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.xs,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerCopy: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  pageTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    color: p.onBackground,
    letterSpacing: -0.5,
  },
  pageSub: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: p.primary },
  liveText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 14,
  },
  searchText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: p.onSurfaceVariant,
  },
  bentoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  bentoCard: {
    width: '48.6%',
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    padding: 10,
    gap: 2,
  },
  bentoPrimary: {
    backgroundColor: semantic.brand.bg,
    borderColor: semantic.brand.border,
  },
  bentoWarm: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  bentoTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  bentoImg: { width: 38, height: 32 },
  bentoTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.onBackground,
    letterSpacing: -0.2,
  },
  bentoTitlePrimary: { color: p.primary },
  bentoSub: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
  },
  bentoTagBrand: {
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  bentoTagBrandText: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    color: p.primary,
    letterSpacing: 0.4,
  },
  bentoTagWarm: {
    backgroundColor: semantic.warning.bg,
    borderWidth: 1,
    borderColor: semantic.warning.border,
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  bentoTagWarmText: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    color: semantic.warning.fg,
    letterSpacing: 0.4,
  },
  passStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: semantic.darkSurface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.2)',
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  passIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(159, 253, 211, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  passCopy: { flex: 1, gap: 1 },
  passTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  passSub: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: 'rgba(209, 250, 229, 0.8)',
  },
  passCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: p.onPrimaryContainer,
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  passCtaText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: p.primary,
  },
  catRow: { gap: 6 },
  catPill: {
    paddingHorizontal: 12,
    paddingVertical: 5.5,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  catPillActive: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  catText: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurfaceVariant },
  catTextActive: { color: p.onPrimary },
  savedRow: { gap: 8 },
  savedChip: {
    maxWidth: 185,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  savedLabel: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurface },
  savedSub: { fontFamily: fonts.regular, fontSize: 10.5, color: p.onSurfaceVariant },
  section: { gap: 8 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: 2,
  },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onBackground },
  sectionSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  vehicleTile: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 1,
  },
  vehicleTileThird: { width: '31.5%' },
  vehicleTileHalf: { width: '48.6%' },
  tileBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tileBadgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 7.5,
    color: p.primary,
    letterSpacing: 0.3,
  },
  vehicleImg: { width: 46, height: 38, marginTop: 6 },
  vehicleTitle: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurface },
  vehicleMeta: {
    fontFamily: fonts.medium,
    fontSize: 9.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  groupedCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  listDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: p.outlineVariant,
  },
  listPressed: { backgroundColor: p.surfaceContainerLow },
  listIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listCopy: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  listTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  listSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  pressed: { opacity: 0.85, transform: [{ scale: 0.975 }] },
});
