import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { AlertTriangle, ArrowUpRight, CheckCircle2, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type MapView from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../api/client';
import { getRentalPreference, setRentalPreference } from '../../api/rental';
import { CaptainMapHeader, type LatLng } from '../../components/home/CaptainMapHeader';
import {
  DriveToDemandCard,
  type NearbyDemandZone,
} from '../../components/home/DriveToDemandCard';
import { EarningsCommissionCard } from '../../components/home/EarningsCommissionCard';
import { PilotFirstTimeGuide } from '../../components/onboarding/PilotFirstTimeGuide';
import { CAPTAIN_KYC_STATUS_QUERY_KEY } from '../../hooks/useCaptainKycStatus';
import { useCaptainI18n } from '../../lib/language';
import { OfferPoller } from '../../components/home/OfferPoller';
import {
  ShiftCommandDeck,
  type WorkMode,
} from '../../components/home/ShiftCommandDeck';
import { WorkspaceSection } from '../../components/home/WorkspaceSection';
import { PrimaryButton, StatusPill } from '../../components/ui/Primitives';
import { ASSETS_3D } from '../../constants/assets3d';
import { useRewardsSnapshotQuery } from '../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../hooks/useRewardsSync';
import { playAlert } from '../../lib/alertEngine';
import { fetchInbox } from '../../lib/engagement';
import {
  startCaptainBackgroundLocation,
  stopCaptainBackgroundLocation,
} from '../../lib/locationTask';
import type { CaptainFinanceSummary } from '../../lib/rider-payment-view';
import type { RewardSnapshotView } from '../../lib/rewards-view';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type RiderMe = {
  availabilityStatus?: string;
  blockingReasons?: string[];
  kycStatus?: string;
  fullName?: string;
  name?: string;
  workMode?: WorkMode;
  activeVehicleId?: string;
  activeVehicleClass?: string;
  onboarding?: {
    profileComplete?: boolean;
    vehicleComplete?: boolean;
    documentsComplete?: boolean;
    kycComplete?: boolean;
    completedSteps?: number;
    totalSteps?: number;
    blockers?: string[];
  };
};

type DeliveryOffer = {
  offerId?: string;
  id?: string;
  jobId?: string;
  weightKg?: number;
  packageSize?: string;
  helperRequired?: boolean;
  payoutPaise?: number;
};

const DEFAULT_COORDS: LatLng = { latitude: 14.011867, longitude: 77.6026581 };

export default function CaptainHomeScreen() {
  const { t } = useCaptainI18n();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const mapRef = useRef<MapView | null>(null);
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['27%', '69%', '92%'], []);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [workMode, setWorkMode] = useState<WorkMode>('both');
  const [coords, setCoords] = useState<LatLng>(DEFAULT_COORDS);
  const [activeRideBanner, setActiveRideBanner] = useState<{ rideId: string; status: string } | null>(null);
  const hasRealGpsRef = useRef(false);
  const enteredZoneRef = useRef<string | null>(null);
  const wasOutsideZoneRef = useRef<boolean>(false);

  const { data: me } = useQuery({
    queryKey: ['captain-me'],
    queryFn: () => api<RiderMe>('/rider/me').catch(() => null),
    staleTime: 10_000,
  });

  useFocusEffect(
    useCallback(() => {
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
      void qc.invalidateQueries({ queryKey: ['captain-finance-summary'] });
      void qc.invalidateQueries({ queryKey: ['captain-rewards'] });
      void qc.invalidateQueries({ queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY] });
    }, [qc]),
  );
  const { goOnline } = useLocalSearchParams<{ goOnline?: string }>();
  const autoOnlineRef = useRef(false);

  const inboxUnreadQuery = useQuery({
    queryKey: ['captain-inbox-unread'],
    queryFn: async () => {
      const unified = await fetchInbox(1, 1).catch(() => null);
      return Number(unified?.unreadCount ?? 0) || 0;
    },
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const inboxUnreadCount = Number(inboxUnreadQuery.data ?? 0) || 0;

  const financeQuery = useQuery({
    queryKey: ['captain-finance-summary'],
    queryFn: () => api<CaptainFinanceSummary>('/rider/rides/finance/summary').catch(() => null),
    staleTime: 15_000,
  });
  const finance = financeQuery.data;

  const { status: rewardsSyncStatus } = useRewardsSync('captain');
  const rewardsQuery = useRewardsSnapshotQuery<RewardSnapshotView>(
    ['captain-rewards'],
    () => api<RewardSnapshotView>('/rider/rewards'),
  );
  const commission = rewardsQuery.data?.commission;
  const freeDayCredits = Math.max(
    Number(commission?.freeDayCreditsAvailable ?? 0),
    Number(rewardsQuery.data?.freeDays?.availableCount ?? 0),
  );

  const rentalPrefQuery = useQuery({
    queryKey: ['captain-rental-preference'],
    queryFn: () => getRentalPreference().catch(() => ({ acceptsHourlyRentals: false })),
    staleTime: 15_000,
  });

  const rentalPrefMutation = useMutation({
    mutationFn: (acceptsHourlyRentals: boolean) => setRentalPreference(acceptsHourlyRentals),
    onSuccess: (res) => {
      qc.setQueryData(['captain-rental-preference'], res);
    },
    onError: (err: Error) => {
      const msg = err?.message || 'Could not update availability.';
      setStatusError(msg);
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
      if (/checklist|kyc|document|selfie|expired|vehicle/i.test(msg)) {
        setOnlineBlockerOpen(true);
      }
    },
  });
  const acceptsHourlyRentals = rentalPrefQuery.data?.acceptsHourlyRentals === true;

  const nearbyDemandQuery = useQuery({
    queryKey: [
      'captain-nearby-demand',
      Math.round(coords.latitude * 100) / 100,
      Math.round(coords.longitude * 100) / 100,
    ],
    queryFn: () =>
      api<{ zones: NearbyDemandZone[] }>(
        `/rider/rides/nearby-demand?lat=${encodeURIComponent(coords.latitude)}&lng=${encodeURIComponent(coords.longitude)}`,
      ).catch(() => ({ zones: [] as NearbyDemandZone[] })),
    staleTime: 30_000,
    refetchInterval: 45_000,
  });
  const nearbyZones = useMemo(
    () => nearbyDemandQuery.data?.zones ?? [],
    [nearbyDemandQuery.data?.zones],
  );
  const nearestZone = nearbyZones[0] ?? null;
  const outsideActiveZone =
    nearbyZones.length > 0 &&
    nearbyZones.every((z) => typeof z.distanceKm === 'number' && z.distanceKm > 12);
  const insideQuietZone =
    !outsideActiveZone &&
    nearbyZones.length > 0 &&
    nearbyZones.every((z) => z.searchingRidesCount === 0);

  useEffect(() => {
    if (nearbyZones.length === 0) return;
    if (outsideActiveZone) {
      wasOutsideZoneRef.current = true;
      return;
    }
    if (wasOutsideZoneRef.current && nearestZone && enteredZoneRef.current !== nearestZone.zoneId) {
      enteredZoneRef.current = nearestZone.zoneId;
      wasOutsideZoneRef.current = false;
      void playAlert('peak_zone', { area: nearestZone.name });
    }
  }, [nearbyZones.length, outsideActiveZone, nearestZone]);

  const normalizedStatus = String(me?.availabilityStatus ?? 'OFFLINE').toUpperCase();
  const isOnline =
    normalizedStatus === 'ONLINE' ||
    normalizedStatus === 'IDLE' ||
    normalizedStatus === 'BUSY';

  const [refreshing, setRefreshing] = useState(false);

  const offersQuery = useQuery({
    queryKey: ['captain-delivery-offers', workMode],
    enabled: workMode !== 'rides_only' && isOnline,
    refetchInterval: 4000,
    queryFn: () => api<DeliveryOffer[]>('/rider/offers').catch(() => []),
  });

  const pingSeqRef = useRef(0);
  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    const sendHeartbeat = async () => {
      try {
        let lat = hasRealGpsRef.current ? coords.latitude : 0;
        let lng = hasRealGpsRef.current ? coords.longitude : 0;
        let accuracyM = 12;
        let gotFix = false;
        const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
        if (perm?.status === 'granted') {
          const pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          })
            .catch(() =>
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            )
            .catch(() => Location.getLastKnownPositionAsync().catch(() => null));
          if (pos && Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
            if (!__DEV__ || (pos.coords.accuracy ?? 999) <= 500) {
              lat = pos.coords.latitude;
              lng = pos.coords.longitude;
              accuracyM = Math.max(1, Math.round(pos.coords.accuracy ?? 12));
              hasRealGpsRef.current = true;
              gotFix = true;
              setCoords({ latitude: lat, longitude: lng });
            }
          }
        }
        if (!gotFix && !hasRealGpsRef.current) {
          return;
        }
        if (cancelled) return;
        pingSeqRef.current += 1;
        await api('/rider/location', {
          method: 'POST',
          body: {
            lat,
            lng,
            accuracyM,
            seq: pingSeqRef.current,
            ts: new Date().toISOString(),
            platform: 'android',
          },
        });
      } catch {
        /* next tick retries */
      }
    };
    void sendHeartbeat();
    const fallbackTimer = setInterval(() => {
      void sendHeartbeat();
    }, 15_000);
    void startCaptainBackgroundLocation().then((started) => {
      if (started && !cancelled) {
        clearInterval(fallbackTimer);
      }
    });
    return () => {
      cancelled = true;
      clearInterval(fallbackTimer);
      void stopCaptainBackgroundLocation();
    };
  }, [isOnline]);

  const acceptOfferMutation = useMutation({
    mutationFn: (offerId: string) =>
      api(`/rider/offers/${offerId}/accept`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['captain-delivery-offers'] });
      router.push('/delivery-job');
    },
    onError: (err: Error) => {
      const msg = err?.message || 'Could not update availability.';
      setStatusError(msg);
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
      if (/checklist|kyc|document|selfie|expired|vehicle/i.test(msg)) {
        setOnlineBlockerOpen(true);
      }
    },
  });

  const shiftMutation = useMutation({
    mutationFn: async (target: 'online' | 'pause' | 'offline') => {
      if (target === 'online') {
        let lat = hasRealGpsRef.current ? coords.latitude : DEFAULT_COORDS.latitude;
        let lng = hasRealGpsRef.current ? coords.longitude : DEFAULT_COORDS.longitude;
        let accuracyM = 12;
        let gotFix = false;
        const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
        if (perm?.status === 'granted') {
          const pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          })
            .catch(() =>
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            )
            .catch(() => Location.getLastKnownPositionAsync().catch(() => null));
          if (pos && Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
            if (!__DEV__ || (pos.coords.accuracy ?? 999) <= 500) {
              lat = pos.coords.latitude;
              lng = pos.coords.longitude;
              accuracyM = Math.max(1, Math.round(pos.coords.accuracy ?? 12));
              hasRealGpsRef.current = true;
              gotFix = true;
              setCoords({ latitude: lat, longitude: lng });
            }
          }
        } else if (!__DEV__) {
          throw new Error('Location permission is required to go online.');
        }
        if (!gotFix && !hasRealGpsRef.current && !__DEV__) {
          throw new Error('GPS signal required to go online. Move to an open area.');
        }
        return api('/rider/availability/online', {
          method: 'POST',
          body: { geo: { lat, lng }, accuracyM },
        });
      }
      if (target === 'pause') {
        return api('/rider/availability/pause', {
          method: 'POST',
          body: { reason: 'rider_break' },
        });
      }
      return api('/rider/availability/offline', { method: 'POST', body: {} });
    },
    onSuccess: () => {
      setStatusError(null);
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
    },
    onError: (err: Error) => {
      const msg = err?.message || 'Could not update availability.';
      setStatusError(msg);
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
      if (/checklist|kyc|document|selfie|expired|vehicle/i.test(msg)) {
        setOnlineBlockerOpen(true);
      }
    },
  });

  useEffect(() => {
    if (goOnline !== '1' || autoOnlineRef.current) return;
    if (!me || isOnline || shiftMutation.isPending) return;
    autoOnlineRef.current = true;
    shiftMutation.mutate('online');
    try {
      router.setParams({ goOnline: '' });
    } catch {
      /* param cleanup is best-effort */
    }
  }, [goOnline, me, isOnline, shiftMutation]);

  const handleRecenter = useCallback(async () => {
    const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
    if (perm?.status === 'granted') {
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }).catch(() => null);
      if (pos) {
        const next = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        setCoords(next);
        mapRef.current?.animateToRegion(
          { ...next, latitudeDelta: 0.024, longitudeDelta: 0.024 },
          350,
        );
        return;
      }
    }
    mapRef.current?.animateToRegion(
      { ...coords, latitudeDelta: 0.024, longitudeDelta: 0.024 },
      350,
    );
  }, [coords]);

  const [onlineBlockerOpen, setOnlineBlockerOpen] = useState(false);
  const [radarRadiusKm, setRadarRadiusKm] = useState<number>(3);
  const [tripPref, setTripPref] = useState<'any' | 'short' | 'medium' | 'long'>('any');
  const [goHomeDest, setGoHomeDest] = useState<string>('');
  const [goHomeModalOpen, setGoHomeModalOpen] = useState(false);

  useEffect(() => {
    void Promise.all([
      SecureStore.getItemAsync('kwiqdo_radar_radius_km'),
      SecureStore.getItemAsync('kwiqdo_go_home_dest'),
      SecureStore.getItemAsync('kwiqdo_trip_pref'),
      SecureStore.getItemAsync('kwiqdo_work_mode'),
    ])
      .then(([rawRadius, rawHome, rawTrip, rawMode]) => {
        const val = Number(rawRadius);
        if ([1.5, 3, 5, 8, 12].includes(val)) setRadarRadiusKm(val);
        if (rawHome) setGoHomeDest(rawHome);
        if (rawTrip === 'any' || rawTrip === 'short' || rawTrip === 'medium' || rawTrip === 'long') {
          setTripPref(rawTrip);
        }
        if (rawMode === 'rides_only' || rawMode === 'parcel_only' || rawMode === 'both') {
          setWorkMode(rawMode);
        }
      })
      .catch(() => {});
  }, []);

  const handleChangeWorkMode = useCallback((next: WorkMode) => {
    setWorkMode(next);
    void SecureStore.setItemAsync('kwiqdo_work_mode', next).catch(() => {});
  }, []);

  const chooseTripPref = useCallback(
    (next: 'any' | 'short' | 'medium' | 'long') => {
      const prev = tripPref;
      setTripPref(next);
      void SecureStore.setItemAsync('kwiqdo_trip_pref', next).catch(() => {});
      const bounds =
        next === 'short'
          ? { minTripKm: null, maxTripKm: 5 }
          : next === 'medium'
            ? { minTripKm: 5, maxTripKm: 15 }
            : next === 'long'
              ? { minTripKm: 15, maxTripKm: null }
              : { minTripKm: null, maxTripKm: null };
      void api('/rider/availability/radar', { method: 'PATCH', body: bounds }).catch(() => {
        setTripPref(prev);
        void SecureStore.setItemAsync('kwiqdo_trip_pref', prev).catch(() => {});
        setStatusError('Could not update trip filter. Check connection.');
      });
    },
    [tripPref],
  );

  const chooseGoHomeDest = useCallback((dest: string) => {
    const clean = dest.trim();
    setGoHomeDest(clean);
    if (clean) {
      void SecureStore.setItemAsync('kwiqdo_go_home_dest', clean).catch(() => {});
    } else {
      void SecureStore.deleteItemAsync('kwiqdo_go_home_dest').catch(() => {});
    }
    setGoHomeModalOpen(false);
  }, []);

  const chooseRadarRadius = useCallback(
    (km: number) => {
      const prev = radarRadiusKm;
      setRadarRadiusKm(km);
      void SecureStore.setItemAsync('kwiqdo_radar_radius_km', String(km)).catch(() => {});
      void api('/rider/availability/radar', {
        method: 'PATCH',
        body: { preferredPickupRadiusKm: km },
      }).catch(() => {
        setRadarRadiusKm(prev);
        void SecureStore.setItemAsync('kwiqdo_radar_radius_km', String(prev)).catch(() => {});
        setStatusError('Could not update radar radius. Check connection.');
      });
    },
    [radarRadiusKm],
  );

  const handleToggleStatus = useCallback(() => {
    const ob = me?.onboarding;
    const blockers = ob?.blockers ?? me?.blockingReasons ?? [];
    const incomplete = ob
      ? !(ob.profileComplete && ob.vehicleComplete && ob.documentsComplete && ob.kycComplete)
      : false;
    if (!isOnline && (blockers.length > 0 || incomplete)) {
      setOnlineBlockerOpen(true);
      return;
    }
    shiftMutation.mutate(isOnline ? 'pause' : 'online');
  }, [isOnline, me, shiftMutation]);

  const handleGoOffline = useCallback(() => {
    shiftMutation.mutate('offline');
  }, [shiftMutation]);

  const handleToggleHourlyRentals = useCallback(
    (next: boolean) => rentalPrefMutation.mutate(next),
    [rentalPrefMutation],
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['captain-me'] }),
        qc.invalidateQueries({ queryKey: ['captain-finance-summary'] }),
        qc.invalidateQueries({ queryKey: ['captain-rewards'] }),
        qc.invalidateQueries({ queryKey: ['captain-inbox-unread'] }),
        qc.invalidateQueries({ queryKey: ['captain-rental-preference'] }),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [qc]);

  const handleOpenInbox = useCallback(() => router.push('/inbox'), []);
  const handleOpenHotspots = useCallback(() => router.push('/heatmap'), []);
  const handleOpenEarnings = useCallback(() => router.push('/(tabs)/earnings'), []);
  const handleOpenProfile = useCallback(() => router.push('/(tabs)/profile'), []);
  const handleOpenTrips = useCallback(() => router.push('/job-history'), []);
  const handleOpenRewards = useCallback(() => router.push('/rewards'), []);
  const handleUseFreeDay = useCallback(() => router.push('/rewards/free-day'), []);
  const handleEarnCredits = useCallback(() => router.push('/milestones'), []);
  const clearStatusError = useCallback(() => setStatusError(null), []);
  const handleRecenterPress = useCallback(() => {
    void handleRecenter();
  }, [handleRecenter]);
  const handleCycleRadar = useCallback(() => {
    const steps = [1.5, 3, 5, 8, 12] as const;
    const next = steps[(steps.indexOf(radarRadiusKm as (typeof steps)[number]) + 1) % steps.length];
    chooseRadarRadius(next);
  }, [radarRadiusKm, chooseRadarRadius]);
  const handleCycleTripPref = useCallback(() => {
    const order = ['any', 'short', 'medium', 'long'] as const;
    const next = order[(order.indexOf(tripPref) + 1) % order.length];
    chooseTripPref(next);
  }, [tripPref, chooseTripPref]);
  const handleResumeActiveRide = useCallback(() => {
    if (!activeRideBanner?.rideId) return;
    router.push({ pathname: '/active-ride', params: { rideId: activeRideBanner.rideId } });
  }, [activeRideBanner?.rideId]);
  const handleWorkspaceNavigate = useCallback(
    (route: Parameters<typeof router.push>[0]) => router.push(route),
    [],
  );

  const status = normalizedStatus.toLowerCase();
  const captainName = (me?.fullName || me?.name || 'Captain').split(' ')[0];
  const todayNetPaise = finance?.todayNetEarningsPaise ?? finance?.todayEarningsPaise ?? 0;
  const todayGrossPaise = finance?.todayGrossFarePaise ?? 0;
  const todayCommissionPaise = finance?.todayCommissionPaise ?? 0;
  const todayTrips = finance?.todayRideCount ?? 0;
  const fallbackRateBps = finance?.rateBps ?? commission?.rateBps ?? 0;

  const { onboardingSteps, completedSteps, onboardingBlockers, showOnboardingChecklist } =
    useMemo(() => {
      const blockers = me?.blockingReasons ?? [];
      const summary = me?.onboarding;
      const profileDone = summary
        ? summary.profileComplete === true
        : Boolean(String(me?.fullName ?? me?.name ?? '').trim());
      const vehicleDone = summary
        ? summary.vehicleComplete === true
        : Boolean(me?.activeVehicleId);
      const docsDone = summary
        ? summary.documentsComplete === true
        : !blockers.some((code) => ['DOCUMENT_MISSING', 'DOCUMENT_EXPIRED'].includes(String(code)));
      const kycDone = summary
        ? summary.kycComplete === true
        : ['approved', 'verified'].includes(String(me?.kycStatus ?? '').toLowerCase());
      const steps = [
        { label: 'Profile', done: profileDone, route: '/(auth)/profile-setup' as const },
        { label: 'Vehicle', done: vehicleDone, route: '/vehicles' as const },
        { label: 'Docs', done: docsDone, route: '/documents' as const },
        { label: 'KYC', done: kycDone, route: '/kyc' as const },
      ];
      const doneCount = steps.filter((step) => step.done).length;
      const mergedBlockers = summary?.blockers ?? blockers;
      return {
        onboardingSteps: steps,
        completedSteps: doneCount,
        onboardingBlockers: mergedBlockers,
        showOnboardingChecklist: Boolean(me) && (mergedBlockers.length > 0 || doneCount < 4),
      };
    }, [me]);

  const scrollBottomPad = Math.max(insets.bottom, 12) + 88;
  const parcelOffers = offersQuery.data ?? [];

  return (
    <View style={styles.container}>
      <OfferPoller
        workMode={workMode}
        isOnline={isOnline}
        onActiveRideChange={setActiveRideBanner}
      />
      <CaptainMapHeader
        mapRef={mapRef}
        coords={coords}
        topInset={insets.top}
        captainName={captainName}
        isOnline={isOnline}
        status={status}
        shiftPending={shiftMutation.isPending}
        unreadCount={inboxUnreadCount}
        vehicleClass={me?.activeVehicleClass}
        fullScreen
        onToggleStatus={handleToggleStatus}
        onOpenInbox={handleOpenInbox}
        onOpenHotspots={handleOpenHotspots}
        onOpenEarnings={handleOpenEarnings}
        onOpenProfile={handleOpenProfile}
        onRecenter={handleRecenterPress}
        todayEarningsLabel={formatInrPaise(todayNetPaise)}
        todayTrips={todayTrips}
        radarRadiusKm={radarRadiusKm}
      />

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        enablePanDownToClose={false}
        enableOverDrag={false}
        backgroundStyle={styles.sheetBg}
        handleIndicatorStyle={styles.grabber}
      >
        <BottomSheetScrollView
          showsVerticalScrollIndicator={false}
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={p.primary}
              colors={[p.primary]}
            />
          }
          contentContainerStyle={[styles.scroll, { paddingBottom: scrollBottomPad }]}
        >
          {/* Primary Shift Control Deck — always above the fold */}
          <ShiftCommandDeck
            isOnline={isOnline}
            status={status}
            workMode={workMode}
            acceptsHourlyRentals={acceptsHourlyRentals}
            rentalPending={rentalPrefMutation.isPending}
            shiftPending={shiftMutation.isPending}
            statusError={statusError}
            onDismissError={clearStatusError}
            onChangeWorkMode={handleChangeWorkMode}
            onToggleHourlyRentals={handleToggleHourlyRentals}
            onPrimaryShiftAction={handleToggleStatus}
            onGoOffline={handleGoOffline}
          />

          {/* Out-of-zone / quiet-zone real-time demand guidance */}
          {outsideActiveZone || (insideQuietZone && isOnline) ? (
            <DriveToDemandCard
              zones={nearbyZones}
              outsideActiveZone={outsideActiveZone}
            />
          ) : null}

          {/* Active Trip Resume Banner (when backing out of /active-ride) */}
          {activeRideBanner ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Resume active trip"
              onPress={handleResumeActiveRide}
              style={styles.resumeBanner}
            >
              <View style={styles.resumeDot} />
              <Text style={styles.resumeText} numberOfLines={1}>
                Active trip in progress · {activeRideBanner.status.replace(/_/g, ' ')}
              </Text>
              <Text style={styles.resumeAction}>Resume →</Text>
            </Pressable>
          ) : null}

          {/* Single 1-Line Compact Filter Strip (Radar · Trip · Go-Home) */}
          <View style={styles.filterStrip}>
            <Pressable
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={handleCycleRadar}
              style={[styles.filterChip, radarRadiusKm !== 3 && styles.filterChipActive]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  radarRadiusKm !== 3 && styles.filterChipTextActive,
                ]}
              >
                Radar {radarRadiusKm} km
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={handleCycleTripPref}
              style={[styles.filterChip, tripPref !== 'any' && styles.filterChipActive]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  tripPref !== 'any' && styles.filterChipTextActive,
                ]}
              >
                {tripPref === 'any'
                  ? 'Trip: Any'
                  : tripPref === 'short'
                    ? '≤5 km'
                    : tripPref === 'medium'
                      ? '5–15 km'
                      : '15+ km'}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => setGoHomeModalOpen(true)}
              style={[styles.filterChip, Boolean(goHomeDest) && styles.filterChipActive]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.filterChipText,
                  Boolean(goHomeDest) && styles.filterChipTextActive,
                ]}
              >
                {goHomeDest ? `To ${goHomeDest}` : 'Go-Home'}
              </Text>
            </Pressable>
          </View>

          {/* Onboarding checklist / KYC gate */}
          {showOnboardingChecklist ? (
            <View style={styles.blockerBox}>
              <Pressable
                onPress={() => router.push('/kyc')}
                accessibilityRole="button"
                accessibilityLabel={`Complete setup, ${completedSteps} of 4 done`}
                style={styles.blockerHead}
              >
                <Image
                  source={ASSETS_3D.mascot.kycCheck}
                  style={styles.blockerImg}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
                <Text style={styles.blockerTitle}>
                  Complete setup · {completedSteps}/4 done
                </Text>
                <ArrowUpRight color="#92400E" size={16} strokeWidth={2.4} />
              </Pressable>
              <View style={styles.checklistRow}>
                {onboardingSteps.map((step) => (
                  <Pressable
                    key={step.label}
                    accessibilityRole="button"
                    accessibilityLabel={`${step.label} ${step.done ? 'done' : 'pending'}`}
                    onPress={() => router.push(step.route)}
                    style={[styles.checklistStep, step.done && styles.checklistStepDone]}
                  >
                    <Text
                      style={[
                        styles.checklistStepText,
                        step.done && styles.checklistStepTextDone,
                      ]}
                    >
                      {step.done ? '✓ ' : ''}
                      {step.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {onboardingBlockers.slice(0, 4).map((reason) => {
                const code = String(reason || '').toUpperCase();
                const label =
                  code === 'DOCUMENT_EXPIRED' || code === 'DOCUMENTS_EXPIRED'
                    ? 'Document expired — update expiry in Docs'
                    : code === 'DOCUMENT_MISSING'
                      ? 'Required document missing — upload in Docs'
                      : code === 'DOCUMENT_NOT_APPROVED'
                        ? 'Document pending approval — check Docs'
                        : code === 'KYC_NOT_APPROVED'
                          ? 'KYC not approved yet — open KYC'
                          : code.includes('SELFIE')
                            ? 'Shift selfie required — take selfie in KYC'
                            : code.startsWith('VEHICLE')
                              ? 'Vehicle setup incomplete — open Vehicle'
                              : code.startsWith('PROFILE') || code.startsWith('ZONE')
                                ? 'Profile or zone incomplete — open Profile'
                                : reason;
                const route =
                  code.includes('DOCUMENT')
                    ? ('/documents' as const)
                    : code.startsWith('VEHICLE')
                      ? ('/vehicles' as const)
                      : code.startsWith('PROFILE') || code.startsWith('ZONE')
                        ? ('/(auth)/profile-setup' as const)
                        : ('/kyc' as const);
                return (
                  <Pressable
                    key={reason}
                    accessibilityRole="button"
                    onPress={() => router.push(route)}
                    style={({ pressed }) => [styles.blockerRow, pressed && styles.pressedSoft]}
                  >
                    <Text style={styles.blockerText}>• {label}</Text>
                    <ArrowUpRight color="#92400E" size={13} strokeWidth={2.4} />
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Live Parcel Offers */}
          {parcelOffers.map((offer, idx) => {
            const id = offer.offerId || offer.id || '';
            const key = id || `parcel-offer-${idx}`;
            return (
              <View key={key} style={styles.parcelOfferCard}>
                <View style={styles.parcelTop}>
                  <StatusPill label="PARCEL OFFER" tone="amber" />
                  {Number(offer.payoutPaise) > 0 ? (
                    <Text style={styles.parcelPayout}>
                      {formatInrPaise(Number(offer.payoutPaise))}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.parcelMetaRow}>
                  <Image
                    source={ASSETS_3D.parcel.boxStack}
                    style={styles.parcelImg}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                  <Text style={styles.parcelMeta}>
                    {(offer.packageSize || 'parcel').toUpperCase()}
                    {offer.weightKg ? ` · ${offer.weightKg} kg` : ''}
                    {offer.helperRequired ? ' · Helper required' : ''}
                  </Text>
                </View>
                <PrimaryButton
                  label={t('acceptParcelJob')}
                  tone="amber"
                  loading={acceptOfferMutation.isPending}
                  disabled={!id}
                  onPress={() => acceptOfferMutation.mutate(id)}
                />
              </View>
            );
          })}

          {/* Merged Earnings + Commission Slab Card */}
          <EarningsCommissionCard
            loading={financeQuery.isLoading && !finance}
            todayNetPaise={todayNetPaise}
            todayGrossPaise={todayGrossPaise}
            todayCommissionPaise={todayCommissionPaise}
            todayTrips={todayTrips}
            fallbackRateBps={fallbackRateBps}
            hasFinance={Boolean(finance)}
            commission={commission}
            freeDayCredits={freeDayCredits}
            asOf={rewardsQuery.data?.asOf}
            syncStatus={rewardsSyncStatus}
            onOpenEarnings={handleOpenEarnings}
            onOpenTrips={handleOpenTrips}
            onOpenRewards={handleOpenRewards}
            onUseFreeDay={handleUseFreeDay}
            onEarnCredits={handleEarnCredits}
          />

          {/* 2×2 Live Ops Grid + Grouped Workspace List */}
          <WorkspaceSection
            kycStatus={me?.kycStatus}
            onNavigate={handleWorkspaceNavigate}
          />
        </BottomSheetScrollView>
      </BottomSheet>
      <PilotFirstTimeGuide
        loaded={Boolean(me)}
        kycVerified={['approved', 'verified'].includes(String(me?.kycStatus ?? '').toLowerCase())}
      />

      {/* Go-Home Destination Modal */}
      <Modal
        visible={goHomeModalOpen}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setGoHomeModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setGoHomeModalOpen(false)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalGrabber} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Heading To (Go-Home)</Text>
              <Pressable hitSlop={10} onPress={() => setGoHomeModalOpen(false)}>
                <X color={p.onSurfaceVariant} size={18} strokeWidth={2.4} />
              </Pressable>
            </View>
            <Text style={styles.modalSub}>
              Saved locally on this device. Backend dispatch sync coming soon.
            </Text>
            <View style={styles.modalChipWrap}>
              {['Penukonda', 'Hindupur', 'Somandepalli', 'Hyderabad', 'Bengaluru'].map((area) => {
                const active = goHomeDest === area;
                return (
                  <Pressable
                    key={area}
                    accessibilityRole="button"
                    onPress={() => chooseGoHomeDest(area)}
                    style={[styles.modalAreaChip, active && styles.modalAreaChipActive]}
                  >
                    <Text
                      style={[
                        styles.modalAreaText,
                        active && styles.modalAreaTextActive,
                      ]}
                    >
                      {area}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {goHomeDest ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => chooseGoHomeDest('')}
                style={styles.modalClearBtn}
              >
                <Text style={styles.modalClearText}>Clear Go-Home Filter</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Go Online Readiness Blocker Modal */}
      <Modal
        visible={onlineBlockerOpen}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setOnlineBlockerOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOnlineBlockerOpen(false)} />
          <View style={styles.modalSheet}>
            <View style={styles.modalGrabber} />
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <AlertTriangle color="#B91C1C" size={18} strokeWidth={2.4} />
                <Text style={styles.modalTitle}>Complete before going online</Text>
              </View>
              <Pressable hitSlop={10} onPress={() => setOnlineBlockerOpen(false)}>
                <X color={p.onSurfaceVariant} size={18} strokeWidth={2.4} />
              </Pressable>
            </View>

            <View style={styles.modalStepList}>
              {onboardingSteps.map((step) => (
                <Pressable
                  key={step.label}
                  accessibilityRole="button"
                  onPress={() => {
                    setOnlineBlockerOpen(false);
                    router.push(step.route);
                  }}
                  style={[
                    styles.modalStepRow,
                    step.done ? styles.modalStepDone : styles.modalStepPending,
                  ]}
                >
                  {step.done ? (
                    <CheckCircle2 color="#005D42" size={16} strokeWidth={2.5} />
                  ) : (
                    <AlertTriangle color="#B91C1C" size={16} strokeWidth={2.4} />
                  )}
                  <Text
                    style={[
                      styles.modalStepLabel,
                      step.done ? styles.modalStepLabelDone : styles.modalStepLabelPending,
                    ]}
                  >
                    {step.label}
                  </Text>
                  <Text
                    style={[
                      styles.modalStepAction,
                      step.done ? styles.modalStepLabelDone : styles.modalStepLabelPending,
                    ]}
                  >
                    {step.done ? 'Ready' : 'Fix →'}
                  </Text>
                </Pressable>
              ))}
            </View>

            {onboardingBlockers.length > 0 ? (
              <View style={styles.modalReasonsBox}>
                <Text style={styles.modalReasonsTitle}>EXACT REASONS</Text>
                {onboardingBlockers.map((reason) => (
                  <Text key={reason} style={styles.modalReasonItem}>
                    • {reason.replace(/_/g, ' ')}
                  </Text>
                ))}
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => setOnlineBlockerOpen(false)}
              style={styles.modalPrimaryBtn}
            >
              <Text style={styles.modalPrimaryText}>Got it</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  filterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterChip: {
    flex: 1,
    height: 32,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: '#EBF5F0',
    borderColor: '#005D42',
  },
  filterChipText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#4F5E57',
  },
  filterChipTextActive: {
    color: '#005D42',
  },
  sheetBg: {
    backgroundColor: p.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#DDE6DF',
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    gap: 10,
  },
  blockerBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.lg,
    padding: 13,
    gap: 6,
  },
  blockerHead: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 34 },
  blockerImg: { width: 32, height: 32, borderRadius: 10 },
  blockerTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 13.5, color: '#92400E' },
  blockerText: { fontFamily: fonts.medium, fontSize: 12, color: '#92400E' },
  checklistRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  checklistStep: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  checklistStepDone: { backgroundColor: '#D1FAE5', borderColor: '#A7F3D0' },
  checklistStepText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#92400E' },
  checklistStepTextDone: { color: '#047857' },
  parcelOfferCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 10,
  },
  parcelTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  parcelPayout: {
    color: p.primary,
    fontFamily: fonts.extrabold,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  parcelMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  parcelImg: { width: 40, height: 40, borderRadius: 12 },
  parcelMeta: { flex: 1, fontFamily: fonts.semibold, fontSize: 13.5, color: p.onSurface },
  blockerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  pressedSoft: { opacity: 0.7 },
  resumeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#005D42',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  resumeDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  resumeText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#005D42' },
  resumeAction: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#005D42' },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(4,20,14,0.52)',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
    gap: 10,
  },
  modalGrabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: p.onBackground },
  modalSub: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  modalChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modalAreaChip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  modalAreaChipActive: { backgroundColor: '#EBF5F0', borderColor: '#005D42' },
  modalAreaText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onBackground },
  modalAreaTextActive: { color: '#005D42' },
  modalClearBtn: {
    height: 40,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalClearText: { fontFamily: fonts.bold, fontSize: 13, color: '#B91C1C' },
  modalStepList: { gap: 7 },
  modalStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  modalStepDone: { backgroundColor: '#EBF5F0', borderColor: '#BFE0CE' },
  modalStepPending: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  modalStepLabel: { flex: 1, fontFamily: fonts.bold, fontSize: 13 },
  modalStepAction: { fontFamily: fonts.extrabold, fontSize: 12 },
  modalStepLabelDone: { color: '#005D42' },
  modalStepLabelPending: { color: '#991B1B' },
  modalReasonsBox: {
    backgroundColor: p.surfaceContainerLow,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 10,
    gap: 4,
  },
  modalReasonsTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.6,
  },
  modalReasonItem: { fontFamily: fonts.semibold, fontSize: 12, color: '#991B1B' },
  modalPrimaryBtn: {
    height: 42,
    borderRadius: 10,
    backgroundColor: '#005D42',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
});
