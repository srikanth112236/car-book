import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CalendarClock,
  Check,
  ChevronLeft,
  Compass,
  MapPin,
  Maximize2,
  Pencil,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import MapView, { Circle, Marker, UrlTile } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInUp,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, DEFAULT_COMPANY_ID, newIdempotencyKey } from '../../api/client';
import { formatScheduledAt } from '../../lib/scheduled-view';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../auth/SessionContext';
import { CancelRideModal } from '../../components/CancelRideModal';
import { DriverMarker } from '../../components/DriverMarker';
import { NoticeModal } from '../../components/NoticeModal';
import { Interactive3DIcon } from '../../components/ui/Interactive3DIcon';
import { MascotStage } from '../../components/ui/MascotStage';
import { ASSETS_3D, type Vehicle3DKey } from '../../constants/assets3d';
import { clearAllOtpsForRide } from '../../storage/otpStore';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const VEHICLE_ORDER: Vehicle3DKey[] = [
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

const VEHICLE_GROUPS: { title: string; keys: Vehicle3DKey[] }[] = [
  { title: '2-Wheelers', keys: ['SCOOTY', 'BIKE_LITE', 'BIKE'] },
  { title: 'Autos', keys: ['E_AUTO', 'AUTO'] },
  { title: 'Cabs', keys: ['CAB_ECONOMY', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'] },
];

const VEHICLE_LABELS: Record<Vehicle3DKey, string> = {
  SCOOTY: 'Scooty',
  BIKE_LITE: 'Bike Lite',
  BIKE: 'Bike',
  E_AUTO: 'E-Auto',
  AUTO: 'Auto',
  CAB_ECONOMY: 'Cab Economy',
  CAB_MINI: 'Cab Mini',
  CAB_PRIME: 'Cab Prime',
  CAB_SUV: 'Cab SUV',
};

// Matches backend wave-policy.ts defaults: W1 0-15s (2 km), W2 15-35s (5 km), W3 35-60s (10 km).
const DISPATCH_WAVES = [
  { label: 'Nearby', radiusKm: 2, mapMeters: 500, endSec: 15 },
  { label: 'Wider', radiusKm: 5, mapMeters: 1000, endSec: 35 },
  { label: 'Max range', radiusKm: 10, mapMeters: 1800, endSec: 60 },
] as const;

const SEARCH_CAPTIONS = [
  'Finding your pilot…',
  'Expanding search area…',
  'Matching fastest pickup…',
] as const;

const KWIQDO_QUOTES = [
  'Your fare is locked — zero surprise surge after booking.',
  'Every Kwiqdo Pilot is ID-verified for safer rides.',
  'Live GPS tracking from pickup to doorstep drop.',
  'No hidden fees. Transparent pricing on every trip.',
] as const;

const MIXED_FLEET_CLASSES: readonly Vehicle3DKey[] = [
  'BIKE',
  'AUTO',
  'CAB_PRIME',
  'E_AUTO',
  'CAB_MINI',
  'SCOOTY',
];

const SEARCH_FLEET_SEEDS = [
  { latOffset: 0.0024, lngOffset: -0.0021, dirLat: 0.65, dirLng: 0.76, speed: 0.42, phase: 0.2 },
  { latOffset: -0.0019, lngOffset: 0.0026, dirLat: -0.58, dirLng: 0.81, speed: 0.36, phase: 1.9 },
  { latOffset: 0.0031, lngOffset: 0.0018, dirLat: 0.78, dirLng: -0.62, speed: 0.31, phase: 3.4 },
  { latOffset: -0.0028, lngOffset: -0.0017, dirLat: -0.72, dirLng: -0.69, speed: 0.46, phase: 4.7 },
  { latOffset: 0.0016, lngOffset: 0.0032, dirLat: -0.45, dirLng: -0.89, speed: 0.39, phase: 2.5 },
  { latOffset: -0.0034, lngOffset: 0.0011, dirLat: 0.82, dirLng: 0.57, speed: 0.34, phase: 5.1 },
] as const;

type SnapPoint = 'peek' | 'half' | 'full';

const SPRING_CONFIG = {
  damping: 22,
  stiffness: 235,
  mass: 0.88,
  overshootClamping: false,
} as const;

function resolveVehicleKey(raw?: string): Vehicle3DKey | null {
  const normalized = String(raw ?? '').trim().toUpperCase();
  if (normalized && normalized in VEHICLE_LABELS) return normalized as Vehicle3DKey;
  return null;
}

type QuoteCompareResponse = {
  quoteToken: string;
  fare: { totalChargePaise: number };
  etaMinutes?: number;
  distanceKm?: number;
};

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function RideSearchingScreen() {
  const { rideId, farePaise, vehicleClass, pickupLat, pickupLng } =
    useLocalSearchParams<{
      rideId: string;
      farePaise?: string;
      vehicleClass?: string;
      pickupLat?: string;
      pickupLng?: string;
    }>();

  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const { height: windowHeight } = useWindowDimensions();
  const { user } = useSession();
  const activeCompanyId = (user?.companyId || DEFAULT_COMPANY_ID).trim();
  const mapRef = useRef<MapView | null>(null);
  const qc = useQueryClient();
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [changeModalOpen, setChangeModalOpen] = useState(false);
  const [modalStep, setModalStep] = useState<'select' | 'compare'>('select');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [phaseOffset, setPhaseOffset] = useState(0);
  const searchPhase = (Math.floor(elapsedSec / 3) + phaseOffset) % 3;
  const activeQuote = KWIQDO_QUOTES[Math.floor(elapsedSec / 4) % KWIQDO_QUOTES.length];
  const [trackWidth, setTrackWidth] = useState(260);
  const [snapPoint, setSnapPoint] = useState<SnapPoint>('full');
  const [fitRouteMode, setFitRouteMode] = useState(false);
  const [fleetTick, setFleetTick] = useState(0);
  const [customVehicles, setCustomVehicles] = useState<Vehicle3DKey[] | null>(null);

  const paramVehicleKey = resolveVehicleKey(vehicleClass);

  // Screen-safe snap heights (from bottom edge): default 'full' = 80% modal on screen.
  const snapHeights = useMemo<Record<SnapPoint, number>>(
    () => ({
      peek: Math.max(220, Math.round(windowHeight * 0.28) + insets.bottom),
      half: Math.max(390, Math.round(windowHeight * 0.55)),
      full: Math.max(520, Math.round(windowHeight * 0.8)),
    }),
    [insets.bottom, windowHeight],
  );

  const sheetHeight = useSharedValue(snapHeights.full);
  const dragStartHeight = useSharedValue(snapHeights.full);

  const snapTo = (next: SnapPoint) => {
    setSnapPoint(next);
    sheetHeight.set(withSpring(snapHeights[next], SPRING_CONFIG));
  };

  useEffect(() => {
    sheetHeight.set(snapHeights[snapPoint]);
  }, [snapHeights, snapPoint, sheetHeight]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .onStart(() => {
          dragStartHeight.set(sheetHeight.value);
        })
        .onUpdate((e) => {
          const next = dragStartHeight.value - e.translationY;
          const clamped = Math.max(
            snapHeights.peek - 16,
            Math.min(snapHeights.full + 24, next),
          );
          sheetHeight.set(clamped);
        })
        .onEnd((e) => {
          const projected = sheetHeight.value - e.velocityY * 0.14;
          const targets: { key: SnapPoint; val: number }[] = [
            { key: 'full', val: snapHeights.full },
            { key: 'half', val: snapHeights.half },
            { key: 'peek', val: snapHeights.peek },
          ];
          let best = targets[2];
          let bestDist = Math.abs(projected - best.val);
          for (const t of targets) {
            const dist = Math.abs(projected - t.val);
            if (dist < bestDist) {
              best = t;
              bestDist = dist;
            }
          }
          sheetHeight.set(withSpring(best.val, { ...SPRING_CONFIG, velocity: -e.velocityY }));
          runOnJS(setSnapPoint)(best.key);
        }),
    [dragStartHeight, sheetHeight, snapHeights],
  );

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    maxHeight: sheetHeight.value,
  }));

  const handleCycleSnap = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (snapPoint === 'peek') snapTo('half');
    else if (snapPoint === 'half') snapTo('full');
    else snapTo('peek');
  };

  const { data: ride } = useQuery({
    queryKey: ['ride-snapshot', rideId],
    enabled: Boolean(rideId),
    refetchInterval: 4000,
    queryFn: () =>
      api<{
        rideId: string;
        status: string;
        scheduledAt?: string;
        vehicleClass?: string;
        pickup?: { lat?: number; lng?: number; label?: string };
        drop?: { lat?: number; lng?: number; label?: string };
      }>(`/portal/rides/${rideId}`),
  });

  const rideVehicleKey = resolveVehicleKey(ride?.vehicleClass);
  const primaryVehicleKey: Vehicle3DKey = rideVehicleKey ?? paramVehicleKey ?? 'BIKE';
  const selectedVehicles = useMemo<Vehicle3DKey[]>(
    () => customVehicles ?? [primaryVehicleKey],
    [customVehicles, primaryVehicleKey],
  );

  const toggleVehicle = (key: Vehicle3DKey) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setCustomVehicles((prev) => {
      const base = prev ?? [primaryVehicleKey];
      if (base.includes(key)) {
        if (base.length === 1) return base;
        return base.filter((item) => item !== key);
      }
      return [...base, key];
    });
  };

  const primaryLabel =
    selectedVehicles.length > 1
      ? `${selectedVehicles.length} vehicles`
      : VEHICLE_LABELS[selectedVehicles[0] ?? primaryVehicleKey];

  const noDriver = ride?.status === 'no_driver_found';
  const isScheduled = ride?.status === 'scheduled';
  const searchPaused = noDriver || isScheduled;

  useEffect(() => {
    if (searchPaused) return;
    const t = setInterval(() => setElapsedSec((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [searchPaused]);

  useEffect(() => {
    if (searchPaused) return;
    const t = setInterval(() => setFleetTick((v) => v + 1), 2800);
    return () => clearInterval(t);
  }, [searchPaused]);

  const barProgress = useSharedValue(0);
  const fillWidth = Math.max(64, Math.min(120, Math.round(trackWidth * 0.36)));

  useEffect(() => {
    if (searchPaused) {
      cancelAnimation(barProgress);
      return;
    }
    barProgress.set(
      withRepeat(
        withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      ),
    );
    return () => cancelAnimation(barProgress);
  }, [barProgress, searchPaused]);

  const progressStyle = useAnimatedStyle(() => {
    const travel = Math.max(0, trackWidth - fillWidth);
    return {
      width: fillWidth,
      transform: [{ translateX: barProgress.value * travel }],
    };
  });

  useEffect(() => {
    if (!ride?.status) return;
    if (
      ride.status === 'driver_assigned' ||
      ride.status === 'en_route_pickup' ||
      ride.status === 'arrived_pickup' ||
      ride.status === 'in_progress'
    ) {
      router.replace({ pathname: '/ride/active', params: { rideId: ride.rideId } });
    }
  }, [ride]);

  const lat = Number(pickupLat) || ride?.pickup?.lat || 17.4401;
  const lng = Number(pickupLng) || ride?.pickup?.lng || 78.3489;

  const navigateToConfirm = (vehicleClassesParam?: string) => {
    router.replace({
      pathname: '/ride/confirm',
      params: {
        pickupLat: String(ride?.pickup?.lat ?? lat),
        pickupLng: String(ride?.pickup?.lng ?? lng),
        pickupLabel: ride?.pickup?.label || 'Pickup',
        ...(ride?.drop?.lat ? { dropLat: String(ride.drop.lat) } : {}),
        ...(ride?.drop?.lng ? { dropLng: String(ride.drop.lng) } : {}),
        ...(ride?.drop?.label ? { dropLabel: ride.drop.label } : {}),
        vehicleClass: selectedVehicles[0] ?? primaryVehicleKey,
        ...(vehicleClassesParam ? { vehicleClasses: vehicleClassesParam } : {}),
      },
    });
  };

  const cancelMutation = useMutation({
    mutationFn: (payload: {
      reasonCode: string;
      note?: string;
      goToConfirm?: boolean;
      vehicleClassesParam?: string;
    }) =>
      api(`/portal/rides/${rideId}/cancel`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          reasonCode: payload.reasonCode,
          ...(payload.note ? { note: payload.note } : {}),
        },
      }),
    onSuccess: async (_res, variables) => {
      setCancelModalOpen(false);
      setChangeModalOpen(false);
      qc.setQueryData(['customer-active-ride'], null);
      void qc.removeQueries({ queryKey: ['ride-snapshot', rideId] });
      void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      if (rideId) await clearAllOtpsForRide(rideId);
      if (variables.goToConfirm) {
        navigateToConfirm(variables.vehicleClassesParam);
        return;
      }
      router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } });
    },
    onError: async (err: Error, variables) => {
      setCancelModalOpen(false);
      setChangeModalOpen(false);
      // If user requested Retry or Change and the ride is already closed/missing,
      // route cleanly to /ride/confirm instead of blocking them.
      if (variables.goToConfirm) {
        qc.setQueryData(['customer-active-ride'], null);
        if (rideId) await clearAllOtpsForRide(rideId);
        navigateToConfirm(variables.vehicleClassesParam);
        return;
      }
      setNotice({
        title: 'Could not cancel',
        message: err.message || 'Please try again in a moment.',
      });
    },
  });

  const statsLat = Number(lat.toFixed(4));
  const statsLng = Number(lng.toFixed(4));
  const classesQuery = selectedVehicles.join(',');

  const { data: nearbyStats } = useQuery({
    queryKey: ['ride-nearby-stats', statsLat, statsLng, rideId ?? '', classesQuery],
    enabled: true,
    refetchInterval: noDriver ? 8000 : 4000,
    staleTime: 3000,
    queryFn: () => {
      const qs = new URLSearchParams({
        lat: String(statsLat),
        lng: String(statsLng),
        ...(rideId ? { rideId } : {}),
        ...(classesQuery ? { vehicleClasses: classesQuery } : {}),
      });
      return api<{
        captains: {
          within500m: number;
          within1km: number;
          within2km: number;
          totalOnline: number;
        };
        byVehicleClass?: Record<string, number>;
        reach?: {
          rideId: string | null;
          reached: number;
          activeOffers: number;
          declined: number;
          expired: number;
          accepted: number;
          poolSize: number;
        };
        activeRides: {
          searching: number;
          inProgress: number;
          total: number;
        };
        waves: { wave: number; radiusKm: number; startSec: number; endSec: number }[];
        source: 'redis' | 'mongo';
        asOf: string;
      }>(`/portal/rides/nearby-stats?${qs.toString()}`);
    },
  });

  const byClass = useMemo(
    () => nearbyStats?.byVehicleClass ?? {},
    [nearbyStats?.byVehicleClass],
  );
  const totalInRadar = nearbyStats?.captains.within2km ?? 0;
  const selectedPoolCount = selectedVehicles.reduce((sum, key) => sum + (byClass[key] ?? 0), 0);
  const reachPool = nearbyStats?.reach?.poolSize || selectedPoolCount || totalInRadar;
  const reachedCount = nearbyStats?.reach?.reached ?? 0;
  const activeOfferCount = nearbyStats?.reach?.activeOffers ?? 0;
  const declinedCount = nearbyStats?.reach?.declined ?? 0;
  const reachPct = reachPool > 0 ? Math.min(100, Math.round((reachedCount / reachPool) * 100)) : 0;

  const hasDropCoords =
    typeof ride?.drop?.lat === 'number' && typeof ride?.drop?.lng === 'number';

  const dropLat = typeof ride?.drop?.lat === 'number' ? ride.drop.lat : 0;
  const dropLng = typeof ride?.drop?.lng === 'number' ? ride.drop.lng : 0;

  const compareQuotesEnabled =
    hasDropCoords && (changeModalOpen || selectedVehicles.length > 1);

  const compareQuoteQueries = useQueries({
    queries: selectedVehicles.map((cls) => ({
      queryKey: ['ride-quote', activeCompanyId, cls, lat, lng, dropLat, dropLng],
      enabled: compareQuotesEnabled,
      staleTime: 30_000,
      retry: 1,
      queryFn: () =>
        api<QuoteCompareResponse>(
          `/public/rides/quote?companyId=${encodeURIComponent(activeCompanyId)}`,
          {
            method: 'POST',
            body: {
              pickup: { lat, lng },
              drop: { lat: dropLat, lng: dropLng },
              vehicleClass: cls,
            },
          },
        ),
    })),
  });

  const compareRows = useMemo(() => {
    const rows = selectedVehicles.map((cls, idx) => {
      const q = compareQuoteQueries[idx]?.data;
      const loading = Boolean(compareQuoteQueries[idx]?.isLoading);
      const farePaiseVal = q?.fare?.totalChargePaise ?? null;
      const activeCount = byClass[cls] ?? 0;
      const etaMin =
        typeof q?.etaMinutes === 'number'
          ? Math.max(1, Math.round(q.etaMinutes))
          : null;
      return { cls, label: VEHICLE_LABELS[cls], farePaiseVal, loading, activeCount, etaMin };
    });

    const priced = rows.filter((r): r is typeof r & { farePaiseVal: number } => r.farePaiseVal !== null);
    const minFare = priced.length > 0 ? Math.min(...priced.map((r) => r.farePaiseVal)) : null;
    const maxFare = priced.length > 0 ? Math.max(...priced.map((r) => r.farePaiseVal)) : null;
    const maxActive = Math.max(...rows.map((r) => r.activeCount), 0);

    return {
      rows: rows.map((r) => ({
        ...r,
        diffFromMin:
          minFare !== null && r.farePaiseVal !== null ? r.farePaiseVal - minFare : null,
        isCheapest: minFare !== null && r.farePaiseVal === minFare && priced.length > 1,
        isMostNearby: maxActive > 0 && r.activeCount === maxActive && rows.length > 1,
      })),
      minFare,
      maxFare,
      anyLoading: rows.some((r) => r.loading),
    };
  }, [byClass, compareQuoteQueries, selectedVehicles]);

  const nearbyCaptains = useMemo(() => {
    if (noDriver) return [];
    return SEARCH_FLEET_SEEDS.map((seed, i) => {
      const arg = fleetTick * seed.speed + seed.phase;
      const travel = Math.sin(arg) * 0.0014;
      const dirSign = Math.cos(arg) >= 0 ? 1 : -1;
      const bearingRad = Math.atan2(seed.dirLng * dirSign, seed.dirLat * dirSign);
      const heading = ((bearingRad * 180) / Math.PI + 360) % 360;
      const pinVehicle =
        selectedVehicles.length > 1
          ? (selectedVehicles[i % selectedVehicles.length] ?? primaryVehicleKey)
          : (MIXED_FLEET_CLASSES[i % MIXED_FLEET_CLASSES.length] ?? primaryVehicleKey);
      return {
        id: `${pinVehicle}_${i}`,
        vehicleClass: pinVehicle,
        latitude: lat + seed.latOffset + seed.dirLat * travel,
        longitude: lng + seed.lngOffset + seed.dirLng * travel,
        heading,
      };
    });
  }, [fleetTick, lat, lng, noDriver, primaryVehicleKey, selectedVehicles]);

  const activeWaveIndex = elapsedSec < 15 ? 0 : elapsedSec < 35 ? 1 : 2;
  const activeWave = DISPATCH_WAVES[activeWaveIndex];
  const circleRadius = activeWave.mapMeters;

  const isSwitching =
    cancelMutation.isPending &&
    Boolean(cancelMutation.variables?.goToConfirm) &&
    cancelMutation.variables?.reasonCode !== 'retry_search';
  const isCancelling = cancelMutation.isPending && !cancelMutation.variables?.goToConfirm;
  const showSwitchNudge =
    !noDriver && elapsedSec >= 30 && !selectedVehicles.includes('AUTO');

  const handleTrackLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) setTrackWidth(w);
  };

  const retryRideMutation = useMutation({
    mutationFn: async () => {
      if (!hasDropCoords) {
        throw new Error('Route coordinates are missing. Please tap Change to update your route.');
      }
      const targetClass = selectedVehicles[0] ?? primaryVehicleKey;
      const quote = await api<{
        quoteToken: string;
        fare: { totalChargePaise: number };
        allowedPaymentModes?: string[];
      }>(`/public/rides/quote?companyId=${encodeURIComponent(activeCompanyId)}`, {
        method: 'POST',
        body: {
          pickup: { lat, lng },
          drop: { lat: dropLat, lng: dropLng },
          vehicleClass: targetClass,
        },
      });
      const paymentMode =
        quote.allowedPaymentModes?.includes('cash') ? 'cash' : (quote.allowedPaymentModes?.[0] ?? 'online');
      const created = await api<{
        rideId: string;
        status: string;
      }>('/portal/rides', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          quoteToken: quote.quoteToken,
          paymentMode,
        },
      });
      return {
        rideId: created.rideId,
        farePaise: String(quote.fare?.totalChargePaise ?? ''),
        vehicleClass: targetClass,
      };
    },
    onSuccess: (next) => {
      setChangeModalOpen(false);
      setElapsedSec(0);
      setPhaseOffset(0);
      setFleetTick(0);
      void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      router.replace({
        pathname: '/ride/searching',
        params: {
          rideId: next.rideId,
          farePaise: next.farePaise,
          vehicleClass: next.vehicleClass,
          pickupLat: String(lat),
          pickupLng: String(lng),
        },
      });
    },
    onError: (err: Error) => {
      setNotice({
        title: 'Could not retry search',
        message: err.message || 'Please try again or change your vehicle.',
      });
    },
  });

  const isRetrying =
    retryRideMutation.isPending ||
    (cancelMutation.isPending && cancelMutation.variables?.reasonCode === 'retry_search');

  // Keep Retry 100% on Searching screen: re-dispatch fresh ride if server marked no_driver_found.
  const handleRetrySearch = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (noDriver) {
      retryRideMutation.mutate();
      return;
    }
    setElapsedSec(0);
    setPhaseOffset(0);
    setFleetTick(0);
    setChangeModalOpen(false);
    void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] });
    void qc.invalidateQueries({ queryKey: ['ride-nearby-stats'] });
  };

  // Apply selected vehicles IN-PLACE on Searching screen (never bounce back to Choose a ride).
  const handleApplyVehiclesInPlace = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setChangeModalOpen(false);
    setModalStep('select');
  };

  const handleApplyChanges = () => {
    if (!rideId) {
      setChangeModalOpen(false);
      navigateToConfirm(selectedVehicles.join(','));
      return;
    }
    cancelMutation.mutate({
      reasonCode: 'change_vehicle',
      note: `Customer updated search route: ${selectedVehicles.join(',')}`,
      goToConfirm: true,
      vehicleClassesParam: selectedVehicles.join(','),
    });
  };

  const openChangeModal = (step: 'select' | 'compare' = 'select') => {
    setModalStep(step);
    setChangeModalOpen(true);
  };

  const handleSelectAllAvailable = () => {
    const available = VEHICLE_ORDER.filter((key) => (byClass[key] ?? 0) > 0);
    setCustomVehicles(available.length > 0 ? available : [...VEHICLE_ORDER]);
  };

  const handleSelectFastestOnly = () => {
    let bestKey: Vehicle3DKey = selectedVehicles[0] ?? primaryVehicleKey;
    let bestCount = -1;
    for (const key of VEHICLE_ORDER) {
      const c = byClass[key] ?? 0;
      if (c > bestCount) {
        bestCount = c;
        bestKey = key;
      }
    }
    setCustomVehicles([bestKey]);
  };

  const handleQuickAddAuto = () => {
    setCustomVehicles((prev) => {
      const base = prev ?? [primaryVehicleKey];
      return base.includes('AUTO') ? base : [...base, 'AUTO'];
    });
    openChangeModal('compare');
  };

  const handleOpenScheduled = () => {
    setChangeModalOpen(false);
    router.push({
      pathname: '/ride/scheduled',
      params: {
        pickupLat: String(lat),
        pickupLng: String(lng),
        ...(ride?.pickup?.label ? { pickupLabel: ride.pickup.label } : {}),
        ...(hasDropCoords && ride?.drop?.lat ? { dropLat: String(ride.drop.lat) } : {}),
        ...(hasDropCoords && ride?.drop?.lng ? { dropLng: String(ride.drop.lng) } : {}),
        ...(ride?.drop?.label ? { dropLabel: ride.drop.label } : {}),
        vehicleClass: selectedVehicles[0] ?? primaryVehicleKey,
      },
    });
  };

  const handleToggleMapFocus = () => {
    if (!hasDropCoords || !ride?.drop?.lat || !ride?.drop?.lng) return;
    if (!fitRouteMode) {
      mapRef.current?.fitToCoordinates(
        [
          { latitude: lat, longitude: lng },
          { latitude: ride.drop.lat, longitude: ride.drop.lng },
        ],
        {
          edgePadding: { top: 88, right: 48, bottom: 280, left: 48 },
          animated: true,
        },
      );
      setFitRouteMode(true);
    } else {
      mapRef.current?.animateCamera(
        {
          center: { latitude: lat, longitude: lng },
          pitch: 50,
          heading: -12,
          zoom: 16.2,
        },
        { duration: 360 },
      );
      setFitRouteMode(false);
    }
  };

  const activeSnapLabel =
    snapPoint === 'full' ? 'Full' : snapPoint === 'half' ? 'Half' : 'Peek';

  const parsedFare = Number(farePaise);
  const hasNumericFare = Number.isFinite(parsedFare) && parsedFare > 0;

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={styles.map}
        mapType={getMapTileUrlTemplate('osm-carto') ? 'none' : 'standard'}
        initialCamera={{
          center: { latitude: lat, longitude: lng },
          pitch: 50,
          heading: -12,
          zoom: 16.2,
          altitude: 420,
        }}
        showsBuildings
        pitchEnabled
        rotateEnabled
        toolbarEnabled={false}
      >
        {getMapTileUrlTemplate('osm-carto') ? (
          <UrlTile
            urlTemplate={getMapTileUrlTemplate('osm-carto')!}
            maximumZ={19}
            tileSize={256}
            flipY={false}
            shouldReplaceMapContent
          />
        ) : null}
        <Circle
          center={{ latitude: lat, longitude: lng }}
          radius={circleRadius * 1.35}
          fillColor="rgba(4, 120, 87, 0.05)"
          strokeColor="rgba(4, 120, 87, 0.22)"
          strokeWidth={1}
        />
        <Circle
          center={{ latitude: lat, longitude: lng }}
          radius={circleRadius}
          fillColor="rgba(0, 93, 66, 0.12)"
          strokeColor="rgba(0, 93, 66, 0.45)"
          strokeWidth={1.5}
        />
        <Marker coordinate={{ latitude: lat, longitude: lng }} title="Pickup" pinColor={p.primary} />
        {nearbyCaptains.map((v) => (
          <DriverMarker
            key={v.id}
            latitude={v.latitude}
            longitude={v.longitude}
            heading={v.heading}
            vehicleClass={v.vehicleClass}
            variant="fleet"
            durationMs={2650}
            label={`${VEHICLE_LABELS[v.vehicleClass]} nearby`}
          />
        ))}
        {hasDropCoords && ride?.drop?.lat && ride?.drop?.lng ? (
          <Marker
            coordinate={{ latitude: ride.drop.lat, longitude: ride.drop.lng }}
            title="Dropoff"
            pinColor="#D97706"
          />
        ) : null}
      </MapView>

      <SafeAreaView style={styles.topOverlay} pointerEvents="box-none">
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressedFade]}
          >
            <ChevronLeft color={p.onBackground} size={24} strokeWidth={2.4} />
          </Pressable>

          <View style={styles.topRightChips}>
            {nearbyStats && !noDriver ? (
              <View style={styles.liveRadarChip}>
                <Radio color={p.primary} size={13} strokeWidth={2.4} />
                <Text style={styles.liveRadarText}>
                  {reachedCount > 0
                    ? `${reachedCount} notified`
                    : `${Math.max(totalInRadar, selectedPoolCount)} nearby`}
                </Text>
              </View>
            ) : null}
            {hasDropCoords ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={fitRouteMode ? 'Focus pickup' : 'Fit full route'}
                onPress={handleToggleMapFocus}
                style={({ pressed }) => [styles.mapChip, pressed && styles.pressedFade]}
              >
                {fitRouteMode ? (
                  <Compass color={p.onBackground} size={15} strokeWidth={2.2} />
                ) : (
                  <Maximize2 color={p.onBackground} size={14} strokeWidth={2.2} />
                )}
                <Text style={styles.mapChipText}>
                  {fitRouteMode ? 'Pickup' : 'Fit route'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SafeAreaView>

      <Animated.View
        entering={FadeInUp.duration(280)}
        style={[
          styles.sheet,
          sheetAnimatedStyle,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.sm },
        ]}
      >
        <GestureDetector gesture={panGesture}>
          <View style={styles.handleZone}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sheet size ${activeSnapLabel}. Tap to cycle peek, half, or full.`}
              hitSlop={12}
              onPress={handleCycleSnap}
              style={styles.handleHit}
            >
              <View style={styles.handle} />
              <View style={styles.snapDots}>
                {(['peek', 'half', 'full'] as SnapPoint[]).map((pt) => (
                  <View
                    key={pt}
                    style={[styles.snapDot, snapPoint === pt && styles.snapDotActive]}
                  />
                ))}
              </View>
            </Pressable>
          </View>
        </GestureDetector>

        <View style={styles.statusRow}>
          <MascotStage
            source={
              isScheduled
                ? ASSETS_3D.utility.calendar
                : noDriver
                  ? ASSETS_3D.bonus.noDriversFound
                  : (ASSETS_3D.mascot.searching ?? ASSETS_3D.parcel.boxPin)
            }
            preset={noDriver || isScheduled ? 'tilt' : 'pulse'}
            size={44}
            onPress={() => setPhaseOffset((v) => (v + 1) % 3)}
            accessibilityLabel={
              isScheduled
                ? 'Scheduled ride mascot'
                : noDriver
                  ? 'No pilots available mascot'
                  : 'Searching for pilots mascot'
            }
            testID="searching-mascot-stage"
          />
          <View style={styles.statusBody}>
            <View style={styles.titleRow}>
              <Text style={styles.title} numberOfLines={1}>
                {isScheduled
                  ? t('rideScheduled')
                  : noDriver
                    ? t('noPilotsNearby')
                    : searchPhase === 0
                      ? t('findingPilot')
                      : searchPhase === 1
                        ? t('expandingSearch')
                        : t('matchingFastest')}
              </Text>
              {!searchPaused ? (
                <Text style={styles.timerText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                  {formatElapsed(elapsedSec)}
                </Text>
              ) : null}
            </View>
            <Text style={styles.sub} numberOfLines={1}>
              {isScheduled
                ? `Pickup ${formatScheduledAt(ride?.scheduledAt)} IST — pilot assigned near pickup time`
                : noDriver
                  ? 'Retry, schedule later, or change ride.'
                  : `${primaryLabel} · Checking within ${activeWave.radiusKm} km`}
            </Text>
          </View>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.sheetScroll}
          bounces={false}
        >
          {/* Priority #1: One-line Vehicle + Locked Fare Card */}
          <Animated.View entering={FadeInDown.delay(30).duration(220)}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change vehicle or review locked fare"
              onPress={() => setChangeModalOpen(true)}
              style={({ pressed }) => [styles.fareCard, styles.oneLineCard, pressed && styles.pressedFade]}
            >
              <Interactive3DIcon
                source={ASSETS_3D.vehicles[selectedVehicles[0] ?? primaryVehicleKey]}
                size={36}
                glowColor="rgba(4, 120, 87, 0.16)"
                showGlow
                accessibilityLabel={`${primaryLabel} preview`}
                testID="searching-vehicle-icon"
              />
              <View style={styles.oneLineMeta}>
                <Text style={styles.oneLineTitle} numberOfLines={1}>
                  {primaryLabel}
                  {hasNumericFare ? ` · ${formatInrPaise(parsedFare)} Locked` : ' · Locked fare'}
                </Text>
              </View>
              <View style={styles.editPill}>
                <Pencil color={p.primary} size={10} strokeWidth={2.5} />
                <Text style={styles.editPillText}>Edit</Text>
              </View>
            </Pressable>
          </Animated.View>

          {/* Show ALL selected vehicles with live quoted prices under locked card */}
          {selectedVehicles.length > 0 ? (
            <View style={styles.selectedStripWrap}>
              <Text style={styles.selectedStripHint}>
                {selectedVehicles.length > 1
                  ? `Selected vehicles (${selectedVehicles.length}) · only 1 ride confirms`
                  : 'Selected vehicle · tap Change to watch more'}
              </Text>
              <View style={styles.selectedPriceList}>
                {compareRows.rows.map((row) => {
                  const isPrimary = row.cls === primaryVehicleKey;
                  const displayPrice =
                    isPrimary && hasNumericFare
                      ? formatInrPaise(parsedFare)
                      : row.farePaiseVal !== null
                        ? formatInrPaise(row.farePaiseVal)
                        : row.loading
                          ? '…'
                          : 'Quote';
                  return (
                    <View
                      key={row.cls}
                      style={[
                        styles.selectedPriceRow,
                        isPrimary && styles.selectedPriceRowPrimary,
                      ]}
                    >
                      <View style={styles.selectedPriceLeft}>
                        <Image
                          source={ASSETS_3D.vehicles[row.cls]}
                          style={styles.selectedMiniImg}
                          contentFit="contain"
                          cachePolicy="memory-disk"
                        />
                        <Text
                          style={[
                            styles.selectedPriceTitle,
                            isPrimary && styles.selectedPriceTitlePrimary,
                          ]}
                          numberOfLines={1}
                        >
                          {row.label}
                        </Text>
                        {isPrimary ? (
                          <View style={styles.activeBadgePill}>
                            <Text style={styles.activeBadgeText}>Active</Text>
                          </View>
                        ) : null}
                      </View>
                      <View style={styles.selectedPriceRight}>
                        <Text
                          style={[
                            styles.selectedPriceVal,
                            isPrimary && styles.selectedPriceValPrimary,
                          ]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.15}
                        >
                          {displayPrice}
                        </Text>
                        {!isPrimary ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${row.label}`}
                            hitSlop={8}
                            onPress={() => toggleVehicle(row.cls)}
                          >
                            <X color={p.onSurfaceVariant} size={13} strokeWidth={2.5} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* Compact One-line Route Card */}
          {(ride?.pickup?.label || ride?.drop?.label) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit route"
              onPress={() => setChangeModalOpen(true)}
              style={({ pressed }) => [styles.routeCard, styles.oneLineRoute, pressed && styles.pressedFade]}
            >
              <View style={styles.pickupDot} />
              <Text style={styles.oneLineRouteText} numberOfLines={1}>
                {ride?.pickup?.label || 'Pickup'}
              </Text>
              {ride?.drop?.label ? (
                <>
                  <Text style={styles.routeArrow}>→</Text>
                  <View style={styles.dropDot} />
                  <Text style={styles.oneLineRouteText} numberOfLines={1}>
                    {ride.drop.label}
                  </Text>
                </>
              ) : null}
            </Pressable>
          ) : null}

          {!searchPaused ? (
            <View style={styles.progressSection}>
              <View style={styles.track} onLayout={handleTrackLayout}>
                <Animated.View style={[styles.fill, progressStyle]} />
              </View>
              <View style={styles.stepsRow}>
                {DISPATCH_WAVES.map((wave, idx) => {
                  const active = idx <= activeWaveIndex;
                  const current = idx === activeWaveIndex;
                  return (
                    <View
                      key={wave.label}
                      style={[
                        styles.wavePill,
                        active && styles.wavePillActive,
                        current && styles.wavePillCurrent,
                      ]}
                    >
                      <Text
                        style={[
                          styles.wavePillText,
                          active && styles.wavePillTextActive,
                          current && styles.wavePillTextCurrent,
                        ]}
                        numberOfLines={1}
                      >
                        {wave.label}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <Animated.View key={activeQuote} entering={FadeIn.duration(260)} style={styles.quoteCard}>
                <View style={styles.quoteAccent} />
                <View style={styles.quoteBody}>
                  <Text style={styles.quoteText} numberOfLines={2}>
                    {activeQuote}
                  </Text>
                  <Text style={styles.quoteBrand}>KWIQDO PROMISE</Text>
                </View>
              </Animated.View>

              {nearbyStats ? (
                <View style={styles.reachCard}>
                  <View style={styles.reachHeader}>
                    <Text style={styles.reachTitle}>
                      Reached{' '}
                      <Text style={styles.reachHighlight}>
                        {reachedCount} of {reachPool}
                      </Text>{' '}
                      pilots
                    </Text>
                    <Text style={styles.reachPct}>{reachPct}%</Text>
                  </View>
                  <View style={styles.reachTrack}>
                    <View
                      style={[
                        styles.reachFill,
                        { width: `${Math.max(reachedCount > 0 ? 4 : 0, reachPct)}%` },
                      ]}
                    />
                  </View>
                  <View style={styles.reachMetaRow}>
                    <Text style={styles.reachMeta}>
                      {reachedCount > 0
                        ? 'Alerting closest pilots first'
                        : 'Scanning nearby fleet…'}
                    </Text>
                    <Text style={styles.reachMeta}>
                      {totalInRadar} nearby
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {noDriver ? (
            <View style={styles.noDriverCard}>
              <Text style={styles.noDriverCardTitle}>
                No pilots available for your selected vehicle right now
              </Text>
              <Text style={styles.noDriverCardSub}>
                Retry the search or switch to a vehicle class with pilots online nearby.
              </Text>
              {(() => {
                const altClasses = Object.entries(nearbyStats?.byVehicleClass ?? {})
                  .filter(
                    ([cls, count]) =>
                      Number(count) > 0 && !selectedVehicles.includes(cls.toUpperCase() as any),
                  )
                  .slice(0, 3);
                if (altClasses.length === 0) return null;
                return (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {altClasses.map(([cls, count]) => (
                      <Pressable
                        key={cls}
                        accessibilityRole="button"
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setChangeModalOpen(true);
                        }}
                        style={({ pressed }) => [
                          {
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 999,
                            backgroundColor: '#EBF5F0',
                            borderWidth: 1,
                            borderColor: '#BFE0CE',
                          },
                          pressed && styles.pressedFade,
                        ]}
                      >
                        <Text style={{ fontFamily: fonts.bold, fontSize: 11.5, color: '#005D42' }}>
                          {cls.replace(/_/g, ' ')} · {count} nearby →
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                );
              })()}
            </View>
          ) : null}

          {showSwitchNudge ? (
            <Pressable
              accessibilityRole="button"
              disabled={cancelMutation.isPending}
              onPress={handleQuickAddAuto}
              style={({ pressed }) => [styles.nudgeChip, pressed && styles.pressedFade]}
            >
              <Zap color="#D97706" size={13} strokeWidth={2.4} />
              <Text style={styles.nudgeText} numberOfLines={1}>
                Still searching? <Text style={styles.nudgeAction}>Add Auto</Text> to reach more pilots
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>

        <Text style={styles.graceText}>{t('freeCancelSearching')}</Text>

        {noDriver ? (
          <View style={styles.noDriverActions}>
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry search"
                disabled={cancelMutation.isPending}
                onPress={handleRetrySearch}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.primaryBtn,
                  pressed && styles.pressedStrong,
                ]}
              >
                <RotateCcw color="#FFFFFF" size={14} strokeWidth={2.3} />
                <Text style={styles.primaryBtnText}>
                  {isRetrying ? 'Opening…' : t('retry')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Schedule later"
                disabled={cancelMutation.isPending}
                onPress={handleOpenScheduled}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.secondaryBtn,
                  pressed && styles.pressedFade,
                ]}
              >
                <CalendarClock color={p.onBackground} size={14} strokeWidth={2.2} />
                <Text style={styles.secondaryBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{t('schedule')}</Text>
              </Pressable>
            </View>
            <View style={styles.inlineLinkRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change ride options"
                disabled={cancelMutation.isPending}
                onPress={() => setChangeModalOpen(true)}
                hitSlop={8}
              >
                <Text style={styles.inlineLinkPrimary}>Change options</Text>
              </Pressable>
              <Text style={styles.inlineLinkSep}>·</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel ride request"
                disabled={cancelMutation.isPending}
                onPress={() => setCancelModalOpen(true)}
                hitSlop={8}
              >
                <Text style={styles.inlineLinkDanger}>
                  {isCancelling ? 'Cancelling…' : 'Cancel ride'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change vehicles, fare, or location"
              disabled={cancelMutation.isPending}
              onPress={() => setChangeModalOpen(true)}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.primaryBtn,
                pressed && styles.pressedStrong,
              ]}
            >
              <SlidersHorizontal color="#FFFFFF" size={14} strokeWidth={2.3} />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{t('change')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Schedule later"
              disabled={cancelMutation.isPending}
              onPress={handleOpenScheduled}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.secondaryBtn,
                pressed && styles.pressedFade,
              ]}
            >
              <CalendarClock color={p.onBackground} size={14} strokeWidth={2.2} />
              <Text style={styles.secondaryBtnText}>Schedule</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel ride request"
              disabled={cancelMutation.isPending}
              onPress={() => setCancelModalOpen(true)}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.cancelBtn,
                pressed && styles.pressedFade,
              ]}
            >
              <Text style={styles.cancelText}>
                {isCancelling ? '…' : t('cancel')}
              </Text>
            </Pressable>
          </View>
        )}
      </Animated.View>

      {/* Full-Screen Change Options & Fare Compare Modal */}
      <Modal
        visible={changeModalOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setChangeModalOpen(false)}
      >
        <View
          style={[
            styles.modalSheet,
            {
              paddingTop: Math.max(insets.top, spacing.md) + 4,
              paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.sm,
            },
          ]}
        >
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderMeta}>
                <Text style={styles.modalTitle}>
                  {modalStep === 'compare' && selectedVehicles.length > 1
                    ? 'Compare & confirm'
                    : 'Change ride options'}
                </Text>
                <Text style={styles.modalSubtitle}>
                  {modalStep === 'compare' && selectedVehicles.length > 1
                    ? compareRows.minFare !== null && compareRows.maxFare !== null
                      ? `Fare range ${formatInrPaise(compareRows.minFare)}–${formatInrPaise(compareRows.maxFare)} · ${selectedPoolCount} active nearby`
                      : `${selectedVehicles.length} selected · ${selectedPoolCount} active nearby`
                    : `${selectedVehicles.length} selected · ${selectedPoolCount} active pilots in radar`}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close change options"
                onPress={() => setChangeModalOpen(false)}
                style={styles.modalCloseBtn}
              >
                <X color={p.onBackground} size={18} strokeWidth={2.4} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalScroll}
            >
              {modalStep === 'compare' && selectedVehicles.length > 1 ? (
                <View style={styles.modalSection}>
                  <View style={styles.compareBanner}>
                    <Text style={styles.compareBannerTitle}>
                      Price &amp; availability before applying
                    </Text>
                    <Text style={styles.compareBannerSub}>
                      Review fares below. Confirm to update your active search filter.
                    </Text>
                  </View>

                  {compareRows.rows.map((row) => (
                    <View key={row.cls} style={styles.compareRowCard}>
                      <Interactive3DIcon
                        source={ASSETS_3D.vehicles[row.cls]}
                        size={40}
                        showGlow={false}
                        haptic={false}
                        accessibilityLabel={`${row.label} preview`}
                      />
                      <View style={styles.compareRowMeta}>
                        <View style={styles.compareRowTitleLine}>
                          <Text style={styles.compareRowName} numberOfLines={1}>
                            {row.label}
                          </Text>
                          {row.isCheapest ? (
                            <View style={styles.compareBadgeCheap}>
                              <Text style={styles.compareBadgeCheapText}>Lowest</Text>
                            </View>
                          ) : null}
                          {row.isMostNearby ? (
                            <View style={styles.compareBadgeFast}>
                              <Text style={styles.compareBadgeFastText}>Most nearby</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.compareRowSub} numberOfLines={1}>
                          {row.activeCount} active
                          {row.etaMin !== null ? ` · ~${row.etaMin} min` : ''}
                          {row.diffFromMin !== null && row.diffFromMin > 0
                            ? ` · +${formatInrPaise(row.diffFromMin)} vs lowest`
                            : ''}
                        </Text>
                      </View>
                      <View style={styles.compareRowRight}>
                        <Text style={styles.compareRowFare}>
                          {row.farePaiseVal !== null
                            ? formatInrPaise(row.farePaiseVal)
                            : row.loading
                              ? '…'
                              : '—'}
                        </Text>
                        <Pressable
                          onPress={() => {
                            toggleVehicle(row.cls);
                            if (selectedVehicles.length <= 2) setModalStep('select');
                          }}
                          hitSlop={6}
                        >
                          <Text style={styles.compareRemoveText}>Remove</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <>
                  {/* Route section */}
                  <View style={styles.modalSection}>
                    <View style={styles.modalSectionHeader}>
                      <Text style={styles.modalSectionTitle}>Route &amp; pickup</Text>
                      <Pressable onPress={handleApplyChanges} hitSlop={8}>
                        <Text style={styles.modalSectionLink}>Edit on map</Text>
                      </Pressable>
                    </View>
                    <View style={styles.modalRouteCard}>
                      <Pressable onPress={handleApplyChanges} style={styles.modalLocRow}>
                        <MapPin color={p.primary} size={15} strokeWidth={2.4} />
                        <View style={styles.modalLocMeta}>
                          <Text style={styles.modalLocLabel}>PICKUP</Text>
                          <Text style={styles.modalLocValue} numberOfLines={1}>
                            {ride?.pickup?.label || `${statsLat}, ${statsLng}`}
                          </Text>
                        </View>
                        <Pencil color={p.onSurfaceVariant} size={13} strokeWidth={2.2} />
                      </Pressable>
                      <View style={styles.modalLocDivider} />
                      <Pressable onPress={handleApplyChanges} style={styles.modalLocRow}>
                        <MapPin color="#FF5A1F" size={15} strokeWidth={2.4} />
                        <View style={styles.modalLocMeta}>
                          <Text style={styles.modalLocLabel}>DROP</Text>
                          <Text style={styles.modalLocValue} numberOfLines={1}>
                            {ride?.drop?.label || 'Tap to select destination'}
                          </Text>
                        </View>
                        <Pencil color={p.onSurfaceVariant} size={13} strokeWidth={2.2} />
                      </Pressable>
                    </View>
                  </View>

                  {/* Vehicles grouped by tier */}
                  <View style={styles.modalSection}>
                    <View style={styles.modalSectionHeader}>
                      <Text style={styles.modalSectionTitle}>Matching vehicles</Text>
                      <View style={styles.modalQuickActions}>
                        <Pressable onPress={handleSelectAllAvailable} hitSlop={6}>
                          <Text style={styles.modalSectionLink}>Select all</Text>
                        </Pressable>
                        <Text style={styles.modalQuickSep}>·</Text>
                        <Pressable onPress={handleSelectFastestOnly} hitSlop={6}>
                          <Text style={styles.modalSectionLink}>Fastest</Text>
                        </Pressable>
                      </View>
                    </View>

                    {VEHICLE_GROUPS.map((group) => (
                      <View key={group.title} style={styles.tierBlock}>
                        <Text style={styles.tierTitle}>{group.title}</Text>
                        <View style={styles.tierGrid}>
                          {group.keys.map((key) => {
                            const selected = selectedVehicles.includes(key);
                            const count = byClass[key] ?? 0;
                            return (
                              <Pressable
                                key={key}
                                onPress={() => toggleVehicle(key)}
                                style={({ pressed }) => [
                                  styles.modalVehCard,
                                  selected && styles.modalVehCardSelected,
                                  pressed && styles.pressedFade,
                                ]}
                              >
                                <View style={styles.modalVehTop}>
                                  <Interactive3DIcon
                                    source={ASSETS_3D.vehicles[key]}
                                    size={32}
                                    showGlow={false}
                                    accessibilityLabel={`${VEHICLE_LABELS[key]} icon`}
                                  />
                                  <View
                                    style={[
                                      styles.modalCheckCircle,
                                      selected && styles.modalCheckCircleActive,
                                    ]}
                                  >
                                    {selected ? (
                                      <Check color="#FFFFFF" size={11} strokeWidth={3.2} />
                                    ) : null}
                                  </View>
                                </View>
                                <Text
                                  style={[
                                    styles.modalVehName,
                                    selected && styles.modalVehNameSelected,
                                  ]}
                                  numberOfLines={1}
                                >
                                  {VEHICLE_LABELS[key]}
                                </Text>
                                <Text style={styles.modalVehCount}>
                                  {count} active
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </ScrollView>

            <View style={styles.modalFooter}>
              {modalStep === 'compare' && selectedVehicles.length > 1 ? (
                <>
                  <Pressable
                    disabled={cancelMutation.isPending}
                    onPress={() => setModalStep('select')}
                    style={({ pressed }) => [
                      styles.modalFooterBtn,
                      styles.secondaryBtn,
                      pressed && styles.pressedFade,
                    ]}
                  >
                    <ChevronLeft color={p.onBackground} size={15} strokeWidth={2.4} />
                    <Text style={styles.secondaryBtnText}>Back</Text>
                  </Pressable>
                  <Pressable
                    disabled={cancelMutation.isPending}
                    onPress={handleApplyVehiclesInPlace}
                    style={({ pressed }) => [
                      styles.modalFooterBtnPrimary,
                      styles.primaryBtn,
                      pressed && styles.pressedStrong,
                    ]}
                  >
                    <Text style={styles.primaryBtnText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                      {`Watch (${selectedVehicles.length}) · Stay here`}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    disabled={cancelMutation.isPending}
                    onPress={handleOpenScheduled}
                    style={({ pressed }) => [
                      styles.modalFooterBtn,
                      styles.secondaryBtn,
                      pressed && styles.pressedFade,
                    ]}
                  >
                    <CalendarClock color={p.onBackground} size={14} strokeWidth={2.2} />
                    <Text style={styles.secondaryBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{t('schedule')}</Text>
                  </Pressable>
                  <Pressable
                    disabled={cancelMutation.isPending}
                    onPress={handleRetrySearch}
                    style={({ pressed }) => [
                      styles.modalFooterBtn,
                      styles.secondaryBtn,
                      pressed && styles.pressedFade,
                    ]}
                  >
                    <RotateCcw color={p.onBackground} size={14} strokeWidth={2.2} />
                    <Text style={styles.secondaryBtnText}>Retry</Text>
                  </Pressable>
                  <Pressable
                    disabled={cancelMutation.isPending}
                    onPress={() => {
                      if (selectedVehicles.length > 1) {
                        setModalStep('compare');
                        return;
                      }
                      handleApplyVehiclesInPlace();
                    }}
                    style={({ pressed }) => [
                      styles.modalFooterBtnPrimary,
                      styles.primaryBtn,
                      pressed && styles.pressedStrong,
                    ]}
                  >
                    <Text style={styles.primaryBtnText}>
                      {isSwitching
                        ? 'Applying…'
                        : selectedVehicles.length > 1
                          ? `Compare (${selectedVehicles.length})`
                          : `Apply (${selectedVehicles.length})`}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
      </Modal>

      <CancelRideModal
        visible={cancelModalOpen}
        loading={isCancelling}
        title="Cancel search?"
        onClose={() => setCancelModalOpen(false)}
        onConfirm={(payload) => cancelMutation.mutate(payload)}
      />

      <NoticeModal
        visible={Boolean(notice)}
        tone="warning"
        title={notice?.title || 'Notice'}
        message={notice?.message || ''}
        onClose={() => setNotice(null)}
      />
    </View>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  map: { flex: 1 },
  topOverlay: {
    position: 'absolute',
    top: 8,
    left: spacing.pageMargin,
    right: spacing.pageMargin,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topRightChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  liveRadarChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    ...elevation.floating,
  },
  liveRadarText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  mapChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    ...elevation.floating,
  },
  mapChipText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onBackground,
  },
  pressedFade: { opacity: 0.78 },
  pressedStrong: { opacity: 0.86 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 4,
    gap: 8,
    ...elevation.floating,
  },
  handleZone: {
    width: '100%',
    alignItems: 'center',
  },
  handleHit: {
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 28,
    gap: 4,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
  snapDots: {
    flexDirection: 'row',
    gap: 4,
  },
  snapDot: {
    width: 5,
    height: 3,
    borderRadius: 2,
    backgroundColor: p.surfaceContainerHigh,
  },
  snapDotActive: {
    width: 14,
    backgroundColor: p.primary,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusBody: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '800', color: p.onBackground },
  timerText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
    backgroundColor: p.surfaceContainerHigh,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  sub: { fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 15 },
  sheetScroll: {
    gap: 8,
    paddingBottom: 6,
  },
  progressSection: { gap: 6 },
  track: {
    height: 5,
    borderRadius: 3,
    backgroundColor: p.surfaceContainerHigh,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: p.primary, borderRadius: 3 },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wavePill: {
    flex: 1,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  wavePillActive: { backgroundColor: 'rgba(0, 93, 66, 0.08)' },
  wavePillCurrent: {
    backgroundColor: 'rgba(255, 90, 31, 0.1)',
    borderColor: 'rgba(255, 90, 31, 0.35)',
  },
  wavePillText: {
    fontSize: 10,
    fontFamily: fonts.semibold,
    color: p.onSurfaceVariant,
  },
  wavePillTextActive: { color: p.primary, fontFamily: fonts.bold },
  wavePillTextCurrent: { color: '#D9480F', fontFamily: fonts.extrabold },
  reachCard: {
    backgroundColor: 'rgba(0, 93, 66, 0.06)',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(0, 93, 66, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 5,
  },
  reachHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  reachTitle: {
    fontSize: 12,
    fontFamily: fonts.semibold,
    color: p.onBackground,
  },
  reachHighlight: {
    fontFamily: fonts.extrabold,
    color: p.primary,
  },
  reachPct: {
    fontSize: 11.5,
    fontFamily: fonts.extrabold,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  reachTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(0, 93, 66, 0.14)',
    overflow: 'hidden',
  },
  reachFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: p.primary,
  },
  reachMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  reachMeta: {
    fontSize: 10,
    fontFamily: fonts.semibold,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  fareCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  fareMeta: { flex: 1, gap: 2 },
  fareTopLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fareBottomLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  fareLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  editPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(0, 93, 66, 0.1)',
  },
  editPillText: { fontSize: 9.5, fontFamily: fonts.bold, color: p.primary },
  fareValue: { fontSize: 17, fontWeight: '800', color: p.primary },
  fareHint: { fontSize: 10.5, fontFamily: fonts.semibold, color: p.onSurfaceVariant, flexShrink: 1 },
  nudgeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 90, 31, 0.09)',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  nudgeText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: p.onBackground,
  },
  nudgeAction: {
    fontFamily: fonts.extrabold,
    color: '#92400E',
  },
  oneLineCard: {
    minHeight: 52,
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 10,
  },
  selectedStripWrap: {
    gap: 5,
  },
  selectedStripHint: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    paddingHorizontal: 2,
  },
  selectedPriceList: {
    gap: 6,
  },
  selectedPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  selectedPriceRowPrimary: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
  },
  selectedPriceLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  selectedMiniImg: {
    width: 28,
    height: 22,
  },
  selectedPriceTitle: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onSurface,
  },
  selectedPriceTitlePrimary: {
    color: p.primary,
  },
  activeBadgePill: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
  },
  activeBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    color: '#FFFFFF',
  },
  selectedPriceRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectedPriceVal: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  selectedPriceValPrimary: {
    color: p.primary,
  },
  quoteCard: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: '#F6FAF8',
    borderWidth: 1,
    borderColor: '#DCEBE3',
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  quoteAccent: {
    width: 3,
    backgroundColor: p.primary,
  },
  quoteBody: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 3,
  },
  quoteText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#192620',
    lineHeight: 17,
  },
  quoteBrand: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: p.primary,
    letterSpacing: 0.9,
  },
  noDriverCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.md,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 4,
  },
  noDriverCardTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: '#78350F',
    letterSpacing: -0.1,
  },
  noDriverCardSub: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: '#92400E',
    lineHeight: 16.5,
  },
  oneLineMeta: { flex: 1 },
  oneLineTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  oneLineRoute: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  oneLineRouteText: {
    flexShrink: 1,
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.onSurface,
  },
  routeArrow: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  quickMultiWrap: { gap: 5 },
  quickMultiHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  quickMultiLabel: {
    fontSize: 11,
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
  },
  quickMultiAction: {
    fontSize: 11,
    fontFamily: fonts.bold,
    color: p.primary,
  },
  quickMultiRow: {
    gap: 6,
    paddingVertical: 2,
  },
  vehChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  vehChipSelected: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  vehChipText: {
    fontSize: 11.5,
    fontFamily: fonts.bold,
    color: p.onBackground,
  },
  vehChipTextSelected: {
    color: '#FFFFFF',
  },
  vehChipCount: {
    fontSize: 10.5,
    fontFamily: fonts.extrabold,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  vehChipCountSelected: {
    color: 'rgba(255,255,255,0.9)',
  },
  routeCard: {
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 5,
  },
  routeLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pickupDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: p.primary },
  dropDot: { width: 7, height: 7, borderRadius: 2, backgroundColor: '#FF5A1F' },
  stopValue: { flex: 1, fontFamily: fonts.semibold, fontSize: 12, color: p.onBackground },
  graceText: {
    fontSize: 10.5,
    fontFamily: fonts.semibold,
    color: p.onSurfaceVariant,
    textAlign: 'center',
  },
  noDriverActions: { gap: 6 },
  inlineLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 2,
  },
  inlineLinkPrimary: { fontSize: 12.5, fontFamily: fonts.bold, color: p.primary },
  inlineLinkDanger: { fontSize: 12.5, fontFamily: fonts.bold, color: p.error },
  inlineLinkSep: { fontSize: 12, color: p.outlineVariant },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  primaryBtn: { backgroundColor: p.primary },
  primaryBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  secondaryBtn: {
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: p.onBackground },
  cancelBtn: { backgroundColor: p.errorContainer, maxWidth: 88 },
  cancelText: { fontSize: 13, fontWeight: '700', color: p.onErrorContainer },

  // Dedicated Change Options Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 20, 0.45)',
    justifyContent: 'flex-end',
  },
  modalBackdropTap: { flex: 1 },
  modalSheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: spacing.pageMargin,
    gap: 10,
  },
  comboLinkRow: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  comboLinkText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.primary,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: p.surfaceContainerHigh,
  },
  modalHeaderMeta: { flex: 1, gap: 2 },
  modalTitle: {
    fontSize: 17,
    fontFamily: fonts.extrabold,
    color: p.onBackground,
  },
  modalSubtitle: {
    fontSize: 11.5,
    fontFamily: fonts.semibold,
    color: p.primary,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: p.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScroll: {
    gap: 14,
    paddingBottom: 8,
  },
  modalSection: { gap: 8 },
  modalSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalSectionTitle: {
    fontSize: 13,
    fontFamily: fonts.extrabold,
    color: p.onBackground,
  },
  modalSectionLink: {
    fontSize: 11.5,
    fontFamily: fonts.bold,
    color: p.primary,
  },
  modalQuickActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modalQuickSep: {
    fontSize: 11,
    color: p.outlineVariant,
  },
  modalRouteCard: {
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  modalLocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalLocMeta: { flex: 1, gap: 1 },
  modalLocLabel: {
    fontSize: 9.5,
    fontFamily: fonts.extrabold,
    color: p.onSurfaceVariant,
    letterSpacing: 0.5,
  },
  modalLocValue: {
    fontSize: 12.5,
    fontFamily: fonts.semibold,
    color: p.onBackground,
  },
  modalLocDivider: {
    height: 1,
    backgroundColor: p.outlineVariant,
    marginHorizontal: 12,
  },
  tierBlock: { gap: 6 },
  tierTitle: {
    fontSize: 11,
    fontFamily: fonts.bold,
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tierGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalVehCard: {
    width: '31%',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    borderWidth: 1.2,
    borderColor: p.outlineVariant,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 3,
  },
  modalVehCardSelected: {
    borderColor: p.primary,
    backgroundColor: 'rgba(0, 93, 66, 0.08)',
  },
  modalVehTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  modalCheckCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: p.outlineVariant,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCheckCircleActive: {
    borderColor: p.primary,
    backgroundColor: p.primary,
  },
  modalVehName: {
    fontSize: 11.5,
    fontFamily: fonts.bold,
    color: p.onBackground,
  },
  modalVehNameSelected: {
    color: p.primary,
  },
  modalVehCount: {
    fontSize: 10,
    fontFamily: fonts.semibold,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  modalFooter: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: p.surfaceContainerHigh,
  },
  modalFooterBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  modalFooterBtnPrimary: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  comparePromptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.md,
    backgroundColor: 'rgba(0, 93, 66, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(0, 93, 66, 0.22)',
  },
  comparePromptText: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: fonts.bold,
    color: p.primary,
  },
  comparePromptAction: {
    fontSize: 11.5,
    fontFamily: fonts.extrabold,
    color: p.primary,
  },
  compareBanner: {
    backgroundColor: '#F3F7F4',
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: '#DCE5DD',
    gap: 2,
  },
  compareBannerTitle: {
    fontSize: 12.5,
    fontFamily: fonts.extrabold,
    color: p.onBackground,
  },
  compareBannerSub: {
    fontSize: 11,
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
  },
  compareRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  compareRowMeta: {
    flex: 1,
    gap: 2,
  },
  compareRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  compareRowName: {
    fontSize: 13.5,
    fontFamily: fonts.extrabold,
    color: p.onBackground,
  },
  compareBadgeCheap: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  compareBadgeCheapText: {
    fontSize: 9.5,
    fontFamily: fonts.extrabold,
    color: '#047857',
  },
  compareBadgeFast: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  compareBadgeFastText: {
    fontSize: 9.5,
    fontFamily: fonts.extrabold,
    color: '#1D4ED8',
  },
  compareRowSub: {
    fontSize: 10.5,
    fontFamily: fonts.semibold,
    color: p.onSurfaceVariant,
  },
  compareRowRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  compareRowFare: {
    fontSize: 14,
    fontFamily: fonts.extrabold,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  compareRemoveText: {
    fontSize: 10.5,
    fontFamily: fonts.bold,
    color: '#DC2626',
  },
});
