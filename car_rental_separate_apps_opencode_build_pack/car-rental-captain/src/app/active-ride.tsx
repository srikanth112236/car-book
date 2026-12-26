import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Check,
  ChevronLeft,
  Crosshair,
  KeyRound,
  MessageSquare,
  Navigation,
  Percent,
  Phone,
  RefreshCw,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../services/mapTiles';
import { LeafletMapView } from '../components/maps/LeafletMapView';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { API_BASE, api, getAccessToken, newIdempotencyKey } from '../api/client';
import {
  computeRentalClock,
  type HandoverMode,
  type RentalOdometer,
  type RentalSnapshot,
  type RentalTimer,
  recordRentalEndOdometer,
  recordRentalStartOdometer,
  setRentalHandover,
} from '../api/rental';
import { CaptainPaymentPanel } from '../components/CaptainPaymentPanel';
import { ActiveRideOtpPad } from '../components/active-ride/ActiveRideOtpPad';
import { ActiveRideStatusBanner } from '../components/active-ride/ActiveRideStatusBanner';
import { CALM_EMERALD_MAP_STYLE } from '../components/active-ride/activeRideTheme';
import { buildCurvedRoute } from '../components/active-ride/routeGeometry';
import {
  MOCK_ACTIVE_RIDE,
  PREVIEW_STAGES,
  type PreviewRideStatus,
} from '../components/active-ride/mockActiveRide';
import { ASSETS_3D } from '../constants/assets3d';
import { CaptainVehicleMarker } from '../components/CaptainVehicleMarker';
import { SlideToConfirm } from '../components/SlideToConfirm';
import { useRewardsSnapshotQuery } from '../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../hooks/useRewardsSync';
import { playRideSound } from '../lib/rideSounds';
import { enqueueOfflineAction, isOfflineFailure } from '../lib/offlineQueue';
import {
  commissionNextTripLabel,
  commissionSlabProgress,
  formatCommissionRate,
  type CaptainCommissionView,
} from '../lib/rewards-view';
import { CaptainRealtimeClient } from '../realtime/ridesRealtimeClient';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;
const STAGES = ['Pickup', 'Start OTP', 'On Trip', 'Drop & Pay'] as const;
const QUICK_REPLIES = ["I've arrived", 'On my way (2 min)', 'Share landmark'] as const;
const FREE_WAIT_SEC = 180;

function formatTimer(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function cashChangeHint(farePaise?: number): string | null {
  if (typeof farePaise !== 'number' || farePaise <= 0) return null;
  const rupees = Math.round(farePaise / 100);
  const note = rupees <= 100 ? 100 : rupees <= 200 ? 200 : 500;
  const change = note - rupees;
  if (change <= 0) return null;
  return `Cash helper: from ₹${note} note → return ₹${change}`;
}

type CaptainActiveRide = {
  rideId: string;
  status: string;
  eventSequence?: number;
  vehicleClass?: string;
  paymentMode?: string;
  paymentStatus?: string;
  bookingPaymentMode?: string;
  split?: Record<string, any>;
  companyCollectPaise?: number;
  pilotDirectPaise?: number;
  pilotWalletCreditPaise?: number;
  companyShareStatus?: string;
  nsfRecovery?: Record<string, any>;
  nsfCarryOver?: Record<string, any>;
  amountDuePaise?: number;
  splitFare?: boolean;
  combined?: {
    combinedId?: string;
    jobId?: string;
    parcel?: { category?: string; weightKg?: number; description?: string };
    sequence?: { key?: string; label?: string }[];
  };
  lockedFarePaise?: number;
  distanceKm?: number;
  durationMin?: number;
  pickup?: { lat: number; lng: number; addressLabel?: string; label?: string; address?: string };
  drop?: { lat: number; lng: number; addressLabel?: string; label?: string; address?: string };
  stops?: { lat: number; lng: number; addressLabel?: string; label?: string }[];
  currentStopIndex?: number;
  stopEvents?: { index: number; arrivedAt?: string; departedAt?: string; waitedSeconds?: number }[];
  rideType?: string;
  startedAt?: string;
  handoverMode?: HandoverMode;
  odometer?: RentalOdometer;
  rentalTimer?: RentalTimer;
  rentalSnapshot?: RentalSnapshot;
  waiting?: { billableMinutes?: number; billablePaise?: number; freeMinutes?: number };
  poolEnabled?: boolean;
  poolConsent?: {
    requestId?: string;
    pickupLabel?: string;
    dropLabel?: string;
    detourKm?: number;
    status?: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
    expiresAt?: string;
  };
  poolCoRiders?: { coRiderRideId?: string; pickupLabel?: string; dropLabel?: string; seats?: number }[];
};

function stepIndex(status?: string): number {
  if (status === 'arrived_pickup') return 1;
  if (status === 'in_progress') return 2;
  if (status === 'arrived_drop' || status === 'payment_pending' || status === 'completed') return 3;
  return 0;
}

export default function CaptainActiveRideScreen() {
  const { t } = useCaptainI18n();
  const { rideId: paramRideId } = useLocalSearchParams<{ rideId?: string }>();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [otp, setOtp] = useState('');
  const [otpErrorCount, setOtpErrorCount] = useState(0);
  const [quickSentMsg, setQuickSentMsg] = useState<string | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [offlineMessage, setOfflineMessage] = useState<string | null>(null);
  const [paymentActive, setPaymentActive] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [seenMsgCount, setSeenMsgCount] = useState(0);
  const [conn, setConn] = useState<'live' | 'reconnecting' | 'offline'>('reconnecting');
  // Reward hints invalidate ['captain-commission'] so the preview reflects the
  // latest server slab while the trip is active.
  useRewardsSync('captain');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [startKmInput, setStartKmInput] = useState('');
  const [endKmInput, setEndKmInput] = useState('');
  const [previewEnabled] = useState(false);
  const [previewStatus, setPreviewStatus] = useState<PreviewRideStatus>('en_route_pickup');
  const mapRef = useRef<MapView | null>(null);
  const rtRef = useRef<CaptainRealtimeClient | null>(null);
  const lastSoundStatusRef = useRef<string | null>(null);

  const { data: serverRide, refetch, isFetching, isError: rideError } = useQuery({
    queryKey: ['captain-active-ride', paramRideId],
    refetchInterval: paymentActive ? 5000 : 4000,
    queryFn: () => api<CaptainActiveRide>('/rider/rides/active'),
    retry: 1,
  });

  // 100% live mode: never fall back to demo/mock rides.
  const usingPreview = false;
  const ride: CaptainActiveRide | null | undefined = serverRide;

  const commissionQuery = useRewardsSnapshotQuery<CaptainCommissionView & { asOf?: string }>(
    ['captain-commission'],
    async () => {
      const current = await api<CaptainCommissionView>('/rider/commission/current');
      return { ...current, asOf: current.generatedAt };
    },
    { enabled: Boolean(ride) },
  );
  const commission = commissionQuery.data;
  const commissionProgress = commissionSlabProgress(commission);

  useEffect(() => {
    if (!ride?.status) return;
    if (lastSoundStatusRef.current !== ride.status) {
      const prev = lastSoundStatusRef.current;
      lastSoundStatusRef.current = ride.status;
      if (prev !== null) {
        if (ride.status === 'arrived_pickup') {
          void playRideSound('arrived_pickup', { body: 'Ask customer for pickup OTP.' });
        } else if (ride.status === 'in_progress') {
          void playRideSound('in_progress', { body: 'Navigating to drop location.' });
        } else if (ride.status === 'arrived_drop') {
          void playRideSound('arrived_drop', { body: 'Ask customer for drop OTP.' });
        } else if (ride.status === 'payment_pending') {
          void playRideSound('payment_paid', { title: 'Collect Payment', body: 'Complete fare collection.' });
        } else if (ride.status === 'completed') {
          void playRideSound('completed', { body: 'Trip saved to your ledger.' });
        }
      }
    }
    if (
      ride.status === 'cancelled' ||
      ride.status === 'cancelled_by_customer' ||
      ride.status === 'cancelled_by_driver' ||
      ride.status === 'expired' ||
      ride.status === 'closed'
    ) {
      qc.setQueryData(['captain-active-ride', paramRideId], null);
      router.replace('/(tabs)/home');
    }
  }, [ride?.status, qc, paramRideId]);

  const activeId = ride?.rideId || paramRideId || '';
  const showPayment = usingPreview
    ? previewStatus === 'payment_pending'
    : paymentActive || ride?.status === 'payment_pending';
  const currentStage = stepIndex(ride?.status);
  const isRental = ride?.rideType === 'rental';
  useEffect(() => {
    if (!isRental) return;
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [isRental]);
  const rentalIncludedMin = Number(ride?.rentalSnapshot?.includedMinutes ?? (Number(ride?.rentalSnapshot?.includedHours ?? 1) * 60));
  const rentalClock = computeRentalClock({
    timer: ride?.rentalTimer,
    startedAt: ride?.startedAt,
    includedMinutes: rentalIncludedMin,
    nowMs,
  });

  const { data: chatMessages = [] } = useQuery<any[]>({
    queryKey: ['captain-chat', activeId],
    enabled: Boolean(activeId && !showPayment),
    refetchInterval: 4000,
    queryFn: async () => {
      const raw = await api<any>(`/rider/rides/${activeId}/chat`).catch(() => ({ messages: [] }));
      return Array.isArray(raw) ? raw : Array.isArray(raw?.messages) ? raw.messages : [];
    },
  });
  const incomingCount = chatMessages.filter(
    (m) => m?.senderRole !== 'rider' && m?.senderRole !== 'captain',
  ).length;
  const unreadChatCount = Math.max(0, incomingCount - seenMsgCount);

  useEffect(() => {
    if (unreadChatCount > 0) {
      void playRideSound('chat', { title: 'New message from Customer', body: 'Tap Chat to read.' });
    }
  }, [unreadChatCount]);

  useEffect(() => {
    if (!activeId) return;
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    const client = new CaptainRealtimeClient(origin, getAccessToken, {
      onLifecycleEvent: () => void qc.invalidateQueries({ queryKey: ['captain-active-ride'] }),
      onGapDetected: () => void qc.invalidateQueries({ queryKey: ['captain-active-ride'] }),
      onConnectionChange: setConn,
    });
    rtRef.current = client;
    client.connectAndSubscribe(activeId, ride?.eventSequence ?? 0);
    return () => {
      client.disconnect();
      rtRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, qc]);

  useEffect(() => {
    rtRef.current?.syncFromSnapshotSeq(ride?.eventSequence);
  }, [ride?.eventSequence]);

  useEffect(() => {
    if (!ride?.pickup?.lat || !ride?.drop?.lat || !mapRef.current) return;
    const t = setTimeout(() => {
      mapRef.current?.fitToCoordinates(
        [
          { latitude: ride.pickup!.lat, longitude: ride.pickup!.lng },
          { latitude: ride.drop!.lat, longitude: ride.drop!.lng },
        ],
        { edgePadding: { top: 96, right: 56, bottom: 72, left: 56 }, animated: true },
      );
    }, 250);
    return () => clearTimeout(t);
  }, [ride?.pickup, ride?.drop]);

  const atPickup = ride?.status === 'arrived_pickup';
  const atDrop = ride?.status === 'arrived_drop';
  const inProgress = ride?.status === 'in_progress';
  const validOtp = /^[0-9]{4}$/.test(otp.trim());

  useEffect(() => {
    if (!atPickup) return;
    const id = setInterval(() => setWaitSeconds((s) => s + 1), 1000);
    return () => {
      clearInterval(id);
      setWaitSeconds(0);
    };
  }, [atPickup]);

  const sendQuickReply = async (text: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (!activeId) return;
    try {
      await api(`/rider/rides/${activeId}/chat`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { text },
      });
      setQuickSentMsg(`Sent: "${text}"`);
      setTimeout(() => setQuickSentMsg((cur) => (cur === `Sent: "${text}"` ? null : cur)), 2500);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to send reply. Please retry.');
    }
  };

  const arriveMutation = useMutation({
    mutationFn: async (vars: {
      stage: 'arrived-pickup' | 'arrived-drop';
      idempotencyKey: string;
    }) => {
      if (usingPreview) {
        setPreviewStatus(vars.stage === 'arrived-pickup' ? 'arrived_pickup' : 'arrived_drop');
        return { queued: false as const, res: { ok: true } };
      }
      const targetPt = vars.stage === 'arrived-pickup' ? ride?.pickup : ride?.drop;
      let lat = targetPt?.lat;
      let lng = targetPt?.lng;
      let accuracyM = 12;
      let capturedAt = new Date().toISOString();
      if (!__DEV__ || typeof lat !== 'number' || typeof lng !== 'number') {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
        accuracyM = pos.coords.accuracy ?? 20;
        capturedAt = new Date(pos.timestamp).toISOString();
      } else {
        await api('/rider/location', {
          method: 'POST',
          body: { lat, lng, accuracyM, seq: Math.floor(Date.now() / 1000), ts: capturedAt, platform: 'android' },
        }).catch(() => undefined);
      }
      const body = { lat, lng, accuracyM, capturedAt };
      try {
        const res = await api(`/rider/rides/${activeId}/${vars.stage}`, {
          method: 'POST',
          idempotencyKey: vars.idempotencyKey,
          body,
        });
        return { queued: false as const, res };
      } catch (err) {
        if (await isOfflineFailure(err)) {
          await enqueueOfflineAction({
            kind: vars.stage,
            rideId: activeId,
            body,
            idempotencyKey: vars.idempotencyKey,
          });
          return {
            queued: true as const,
            message:
              'Saved offline. Arrival will replay with the same idempotency key when online; nothing is marked arrived locally.',
          };
        }
        throw err;
      }
    },
    onSuccess: (res) => {
      setActionError(null);
      if (res.queued) {
        setOfflineMessage(res.message || 'Saved offline.');
        return;
      }
      setOfflineMessage(null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => {
      setOfflineMessage(null);
      setOtp('');
      setOtpErrorCount((c) => c + 1);
      setActionError(err.message);
    },
  });

  const verifyOtpMutation = useMutation({
    mutationFn: async (vars: {
      stage: 'pickup-verify' | 'drop-verify';
      idempotencyKey: string;
      otpCode?: string;
    }) => {
      if (usingPreview) {
        setPreviewStatus(vars.stage === 'pickup-verify' ? 'in_progress' : 'payment_pending');
        return { queued: false as const, res: { ok: true } };
      }
      const body = { otp: (vars.otpCode ?? otp).trim() };
      try {
        const res = await api(`/rider/rides/${activeId}/${vars.stage}`, {
          method: 'POST',
          idempotencyKey: vars.idempotencyKey,
          body,
        });
        return { queued: false as const, res };
      } catch (err) {
        if (await isOfflineFailure(err)) {
          await enqueueOfflineAction({
            kind: vars.stage,
            rideId: activeId,
            body,
            idempotencyKey: vars.idempotencyKey,
          });
          return {
            queued: true as const,
            message:
              'Saved offline. OTP verification will replay with the same idempotency key when online; the ride is not marked verified locally.',
          };
        }
        throw err;
      }
    },
    onSuccess: (res, vars) => {
      setOtp('');
      setActionError(null);
      if (res.queued) {
        setOfflineMessage(res.message || 'Saved offline.');
        return;
      }
      setOfflineMessage(null);
      if (vars.stage === 'drop-verify') setPaymentActive(true);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => {
      setOfflineMessage(null);
      setOtp('');
      setOtpErrorCount((c) => c + 1);
      setActionError(err.message);
    },
  });

  const stopMutation = useMutation({
    mutationFn: ({ index, action }: { index: number; action: 'arrive' | 'depart' }) =>
      api(`/rider/rides/${activeId}/stops/${index}/${action}`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const handoverMutation = useMutation({
    mutationFn: (mode: HandoverMode) => setRentalHandover(activeId, mode),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const startOdometerMutation = useMutation({
    mutationFn: (startKm: number) => recordRentalStartOdometer(activeId, startKm),
    onSuccess: () => {
      setStartKmInput('');
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const endOdometerMutation = useMutation({
    mutationFn: (endKm: number) => recordRentalEndOdometer(activeId, endKm),
    onSuccess: () => {
      setEndKmInput('');
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const stops = Array.isArray(ride?.stops) ? ride.stops : [];
  const currentStopIdx = Math.max(0, Math.trunc(Number(ride?.currentStopIndex) || 0));
  const pendingStop = inProgress && currentStopIdx < stops.length ? stops[currentStopIdx] : null;
  const activeStopEvent = ride?.stopEvents?.find((e) => Number(e.index) === currentStopIdx);
  const arrivedAtActiveStop = Boolean(activeStopEvent?.arrivedAt && !activeStopEvent?.departedAt);

  const pickupCoord = ride?.pickup ?? { lat: 14.011867, lng: 77.6026581 };
  const dropCoord = ride?.drop ?? { lat: 14.0826, lng: 77.5944 };
  const pickupLabel =
    ride?.pickup?.addressLabel || ride?.pickup?.label || ride?.pickup?.address || 'Pickup location';
  const dropLabel =
    ride?.drop?.addressLabel || ride?.drop?.label || ride?.drop?.address || 'Drop location';
  const targetCoord = pendingStop ? pendingStop : inProgress || atDrop ? dropCoord : pickupCoord;
  const [simProgress, setSimProgress] = useState(0.2);

  useEffect(() => {
    if (!ride?.status) return;
    const moving =
      ride.status === 'driver_assigned' ||
      ride.status === 'en_route_pickup' ||
      ride.status === 'in_progress';
    if (!moving) return;
    const timer = setInterval(() => {
      setSimProgress((prev) => (prev >= 0.96 ? 0.15 : Number((prev + 0.06).toFixed(2))));
    }, 2200);
    return () => clearInterval(timer);
  }, [ride?.status]);

  const captainLat =
    ride?.status === 'arrived_pickup'
      ? pickupCoord.lat
      : ride?.status === 'arrived_drop' || ride?.status === 'payment_pending'
        ? dropCoord.lat
        : ride?.status === 'in_progress'
          ? pickupCoord.lat + (dropCoord.lat - pickupCoord.lat) * simProgress
          : pickupCoord.lat + 0.008 * (1 - simProgress);
  const captainLng =
    ride?.status === 'arrived_pickup'
      ? pickupCoord.lng
      : ride?.status === 'arrived_drop' || ride?.status === 'payment_pending'
        ? dropCoord.lng
        : ride?.status === 'in_progress'
          ? pickupCoord.lng + (dropCoord.lng - pickupCoord.lng) * simProgress
          : pickupCoord.lng - 0.006 * (1 - simProgress);

  const approachCoords = buildCurvedRoute(
    { latitude: captainLat, longitude: captainLng },
    { latitude: targetCoord.lat, longitude: targetCoord.lng },
    -0.18,
    18,
  );
  const routeCoords = buildCurvedRoute(
    { latitude: pickupCoord.lat, longitude: pickupCoord.lng },
    { latitude: dropCoord.lat, longitude: dropCoord.lng },
    0.16,
    24,
  );

  const recenterMap = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (!mapRef.current) return;
    mapRef.current.fitToCoordinates(
      [
        { latitude: pickupCoord.lat, longitude: pickupCoord.lng },
        { latitude: dropCoord.lat, longitude: dropCoord.lng },
      ],
      { edgePadding: { top: 96, right: 56, bottom: 72, left: 56 }, animated: true },
    );
  };

  const openNav = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${targetCoord.lat},${targetCoord.lng}`,
    );
  };

  if (showPayment && activeId) {
    return (
      <View
        style={[
          styles.paymentScreen,
          { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) },
        ]}
      >
        <View style={styles.paymentHeader}>
          <View style={styles.paymentHeaderCopy}>
            <Text style={styles.paymentHeaderTitle}>{t('paymentTitle')}</Text>
            <Text style={styles.paymentHeaderSub}>
              {usingPreview ? 'DEMO preview · Complete fare collection' : 'Complete fare collection to finish'}
            </Text>
          </View>
          {usingPreview ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setPreviewStatus('arrived_drop')}
              style={({ pressed }) => [styles.demoBackPill, pressed && styles.pressed]}
            >
              <Text style={styles.demoBackPillText}>← Trip</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh payment status"
            onPress={() => void refetch()}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <RefreshCw color={p.primary} size={18} strokeWidth={2.2} opacity={isFetching ? 0.5 : 1} />
          </Pressable>
        </View>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.paymentScroll}
          keyboardShouldPersistTaps="handled"
        >
          {/* Obsidian-Emerald Fare Hero */}
          <View style={styles.payHero}>
            <View style={styles.payHeroCopy}>
              <Text style={styles.payHeroKicker} maxFontSizeMultiplier={1.1}>
                {usingPreview ? 'DEMO COLLECTION' : 'COLLECT FARE'}
              </Text>
              <Text style={styles.payHeroAmount} maxFontSizeMultiplier={1.15}>
                {typeof ride?.lockedFarePaise === 'number'
                  ? formatInrPaise(ride.lockedFarePaise)
                  : '₹0.00'}
              </Text>
              <Text style={styles.payHeroSub} numberOfLines={1}>
                {pickupLabel} → {dropLabel}
              </Text>
            </View>
            <View style={styles.payHeroArt}>
              <Image
                source={ASSETS_3D.bonus.paymentSuccess}
                style={styles.payHeroImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </View>
          </View>

          <CaptainPaymentPanel
            rideId={activeId}
            lockedFarePaise={ride?.lockedFarePaise}
            vehicleClass={ride?.vehicleClass}
            initialPaymentMode={ride?.paymentMode}
            pickupLabel={ride?.pickup?.label || ride?.pickup?.addressLabel}
            dropLabel={ride?.drop?.label || ride?.drop?.addressLabel}
            distanceKm={ride?.distanceKm}
            durationMin={ride?.durationMin}
            rideSplit={{
              bookingPaymentMode: ride?.bookingPaymentMode,
              ...(ride?.split ? { split: ride.split } : {}),
              ...(ride?.companyCollectPaise !== undefined
                ? { companyCollectPaise: ride.companyCollectPaise }
                : {}),
              ...(ride?.pilotDirectPaise !== undefined
                ? { pilotDirectPaise: ride.pilotDirectPaise }
                : {}),
              ...(ride?.pilotWalletCreditPaise !== undefined
                ? { pilotWalletCreditPaise: ride.pilotWalletCreditPaise }
                : {}),
              ...(ride?.companyShareStatus ? { companyShareStatus: ride.companyShareStatus } : {}),
              paymentStatus: ride?.paymentStatus,
              ...(ride?.amountDuePaise !== undefined ? { amountDuePaise: ride.amountDuePaise } : {}),
              ...(ride?.nsfRecovery ? { nsfRecovery: ride.nsfRecovery } : {}),
              ...(ride?.nsfCarryOver ? { nsfCarryOver: ride.nsfCarryOver } : {}),
              ...(ride?.paymentMode ? { paymentMode: ride.paymentMode } : {}),
            }}
          />
          {ride?.paymentMode === 'cash' && cashChangeHint(ride?.lockedFarePaise) ? (
            <View style={styles.changeHelperPill}>
              <Text style={styles.changeHelperText} maxFontSizeMultiplier={1.15}>
                {cashChangeHint(ride?.lockedFarePaise)}
              </Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip and return to Home"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.replace('/(tabs)/home');
            }}
            style={({ pressed }) => [styles.skipDoneBtn, pressed && styles.pressed]}
          >
            <Text style={styles.skipDoneText} maxFontSizeMultiplier={1.15}>
              Done · Back to Online Radar →
            </Text>
          </Pressable>

          {!atPickup && !atDrop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Safety SOS & Support"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.push('/support');
            }}
            style={({ pressed }) => [styles.sosDeskBar, pressed && styles.pressed]}
          >
            <Image
              source={ASSETS_3D.utility.sos}
              style={styles.sosDeskImg}
              contentFit="cover"
            />
            <Text style={styles.sosDeskTitle}>Safety &amp; SOS Desk</Text>
            <Text style={styles.sosDeskMeta}>24×7 →</Text>
          </Pressable>
          ) : null}

          {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
        {offlineMessage ? <Text style={styles.offlineInfo}>{offlineMessage}</Text> : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Live Route Map */}
      <View style={styles.mapWrap}>
        {getMapTileUrlTemplate('osm-carto') ? (
          <LeafletMapView
            style={styles.map}
            tileUrl={getMapTileUrlTemplate('osm-carto')!}
            initialLat={(pickupCoord.lat + dropCoord.lat) / 2}
            initialLng={(pickupCoord.lng + dropCoord.lng) / 2}
            initialZoom={14}
            markers={[
              { id: 'pickup', lat: pickupCoord.lat, lng: pickupCoord.lng, color: '#047857' },
              { id: 'drop', lat: dropCoord.lat, lng: dropCoord.lng, color: '#DC2626' },
            ]}
            polylines={[
              {
                id: 'route',
                coordinates: routeCoords,
                color: inProgress || atDrop ? '#047857' : '#334155',
                width: 5,
              },
            ]}
          />
        ) : (
        <MapView
          ref={mapRef}
          style={styles.map}
          mapType="standard"
          customMapStyle={CALM_EMERALD_MAP_STYLE}
          showsCompass={false}
          showsTraffic={false}
          initialRegion={{
            latitude: (pickupCoord.lat + dropCoord.lat) / 2,
            longitude: (pickupCoord.lng + dropCoord.lng) / 2,
            latitudeDelta: 0.045,
            longitudeDelta: 0.045,
          }}
        >
          {/* Main Route Casing + Emerald Core */}
          <Polyline
            coordinates={routeCoords}
            strokeColor="rgba(6, 95, 70, 0.25)"
            strokeWidth={9}
            lineCap="round"
            lineJoin="round"
          />
          <Polyline
            coordinates={routeCoords}
            strokeColor={inProgress || atDrop ? '#047857' : '#94A3B8'}
            strokeWidth={5}
            lineCap="round"
            lineJoin="round"
          />

          {/* Active Captain Approach Corridor (Glow + Bold Navigation Line) */}
          <Polyline
            coordinates={approachCoords}
            strokeColor="rgba(16, 185, 129, 0.28)"
            strokeWidth={11}
            lineCap="round"
            lineJoin="round"
          />
          <Polyline
            coordinates={approachCoords}
            strokeColor="#059669"
            strokeWidth={5}
            lineDashPattern={[10, 6]}
            lineCap="round"
            lineJoin="round"
          />

          {/* Custom 3D-style Pickup & Drop Markers */}
          <Marker
            coordinate={{ latitude: pickupCoord.lat, longitude: pickupCoord.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
          >
            <View style={styles.mapPinPickup}>
              <View style={styles.mapPinPickupCore} />
            </View>
          </Marker>
          <Marker
            coordinate={{ latitude: dropCoord.lat, longitude: dropCoord.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
          >
            <View style={styles.mapPinDrop}>
              <View style={styles.mapPinDropCore} />
            </View>
          </Marker>
          <CaptainVehicleMarker
            key={ride?.vehicleClass || 'CAPTAIN'}
            latitude={captainLat}
            longitude={captainLng}
            vehicleClass={ride?.vehicleClass}
          />
        </MapView>
        )}

        <View style={[styles.topOverlay, { top: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={6}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <ChevronLeft color={p.onBackground} size={20} strokeWidth={2.4} />
          </Pressable>

          <View style={styles.etaPill}>
            <View style={[styles.liveDot, conn === 'live' && styles.liveDotOn]} />
            <Text style={styles.etaText}>
              {isRental
                ? `RENTAL · ${ride?.rentalSnapshot?.label || `${ride?.rentalSnapshot?.includedHours ?? 1}h`} · ${rentalClock.elapsedMin}/${rentalIncludedMin}m${rentalClock.overMin > 0 ? ` (+${rentalClock.overMin}m)` : ''}`
                : `${conn === 'live' ? 'LIVE' : conn.toUpperCase()}${ride?.durationMin ? ` · ${Math.round(ride.durationMin)} min` : ''}${ride?.distanceKm ? ` · ${ride.distanceKm.toFixed(1)} km` : ''}`}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Recenter route map"
            hitSlop={6}
            onPress={recenterMap}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <Crosshair color={p.onBackground} size={17} strokeWidth={2.2} />
          </Pressable>
        </View>

        {/* Sleek Top Maneuver Banner */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open turn-by-turn navigation"
          onPress={openNav}
          style={[styles.maneuverBanner, { top: insets.top + 52 }]}
        >
          <View style={[styles.maneuverIcon, (inProgress || atDrop) && styles.maneuverIconAmber]}>
            <Navigation color="#FFFFFF" size={13} strokeWidth={2.6} />
          </View>
          <View style={styles.maneuverCopy}>
            <Text style={styles.maneuverKicker} maxFontSizeMultiplier={1.1}>
              {inProgress || atDrop ? 'HEAD TO DROP' : 'HEAD TO PICKUP'}
            </Text>
            <Text style={styles.maneuverAddr} numberOfLines={1}>
              {inProgress || atDrop ? dropLabel : pickupLabel}
            </Text>
          </View>
          <Text style={styles.maneuverGo} maxFontSizeMultiplier={1.1}>Maps →</Text>
        </Pressable>
      </View>

      {/* Clean Matching Control Sheet (matches Customer Active Ride design) */}
      <View
        style={[
          styles.sheet,
          (atPickup || atDrop) && styles.sheetOtp,
          sheetExpanded && !(atPickup || atDrop) && { minHeight: '70%', maxHeight: '70%' },
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={sheetExpanded ? 'Collapse panel' : 'Expand panel to 70%'}
          onPress={() => setSheetExpanded((v) => !v)}
          style={styles.grabberHit}
        >
          <View style={styles.grabber} />
        </Pressable>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetScroll}>
          {usingPreview ? (
            <View style={styles.previewBar}>
              <Text style={styles.previewLabel}>DEMO STAGES (any 4-digit OTP works)</Text>
              <View style={styles.previewChipRow}>
                {PREVIEW_STAGES.map((st) => {
                  const active = previewStatus === st.id;
                  return (
                    <Pressable
                      key={st.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setActionError(null);
                        setPreviewStatus(st.id);
                      }}
                      style={[styles.previewChip, active && styles.previewChipActive]}
                    >
                      <Text style={[styles.previewChipText, active && styles.previewChipTextActive]}>
                        {st.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          {/* Full trip info hidden during OTP verification for laser-focused compact card */}
          {!atPickup && !atDrop ? (
          <>
          {/* Signature Obsidian-Emerald Status Banner */}
          <ActiveRideStatusBanner
            status={ride?.status}
            vehicleClass={ride?.vehicleClass}
            lockedFarePaise={ride?.lockedFarePaise}
            distanceKm={ride?.distanceKm}
            durationMin={ride?.durationMin}
            paymentMode={ride?.paymentMode}
            isAtPickup={atPickup}
            isAtDrop={atDrop}
            isInProgress={inProgress}
          />

          {/* Compact Vertical Pickup -> Drop Route Card (no duplicate Go button) */}
          <View style={styles.routeCard}>
            <View style={styles.routeRail}>
              <View style={styles.pickupRing}>
                <View style={styles.pickupCore} />
              </View>
              <View style={styles.routeStem} />
              <View style={styles.dropSquare} />
            </View>
            <View style={styles.routeCopyCol}>
              <View style={styles.routeTextWrap}>
                <Text style={styles.routeKickerPickup} maxFontSizeMultiplier={1.1}>
                  {!inProgress && !atDrop ? 'ACTIVE PICKUP' : 'PICKUP'}
                </Text>
                <Text style={styles.routeAddr} numberOfLines={2}>
                  {pickupLabel}
                </Text>
              </View>
              <View style={styles.routeCardDivider} />
              <View style={styles.routeTextWrap}>
                <Text style={styles.routeKickerDrop} maxFontSizeMultiplier={1.1}>
                  {inProgress || atDrop ? 'ACTIVE DROP' : 'DROP'}
                </Text>
                <Text style={styles.routeAddr} numberOfLines={2}>
                  {dropLabel}
                </Text>
              </View>
            </View>
          </View>

          {/* P2.2: combined Ride + Parcel sequential stops (separate OTP/proof per leg) */}
          {ride?.combined?.jobId ? (
            <View style={styles.combinedBanner}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.combinedTitle}>RIDE + PARCEL · SEQUENTIAL STOPS</Text>
                <Text style={styles.combinedText}>
                  1 Pickup passenger OTP  2 Pickup parcel OTP + proof  3 Drop passenger OTP  4 Deliver
                  parcel OTP + proof. Combined completes only when both legs verify. Payout is ride +
                  parcel.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open parcel job"
                onPress={() => router.push('/delivery-job' as any)}
                style={styles.combinedBtn}
              >
                <Text style={styles.combinedBtnText}>Parcel Job</Text>
              </Pressable>
            </View>
          ) : null}

          {/* P2.1: split-fare indicator only - platform settles captain payout unchanged */}
          {ride?.splitFare ? (
            <View style={styles.splitFareBanner}>
              <Text style={styles.splitFareText} numberOfLines={2}>
                Split fare - customers split the fare; Kwiqdo settles your payout as usual.
              </Text>
            </View>
          ) : null}

          {/* Compact Trip Commission Pill Card */}
          {commission ? (
            <View
              style={[
                styles.commCard,
                commission.freeDayActive && styles.commCardFree,
              ]}
            >
              <View
                style={[
                  styles.commRateBadge,
                  commission.freeDayActive && styles.commRateBadgeFree,
                ]}
              >
                <Percent
                  color={commission.freeDayActive ? '#065F46' : captainTheme.goldAccent}
                  size={12}
                  strokeWidth={2.8}
                />
                <Text
                  style={[
                    styles.commRateText,
                    commission.freeDayActive && styles.commRateTextFree,
                  ]}
                  maxFontSizeMultiplier={1.1}
                >
                  {commission.freeDayActive
                    ? '0% FREE'
                    : commission.rateBps !== undefined && commission.rateBps !== null
                      ? formatCommissionRate(commission.rateBps)
                      : '—'}
                </Text>
              </View>
              <View style={styles.commCopy}>
                <Text style={styles.commTitle} numberOfLines={1}>
                  {commissionNextTripLabel(commission)}
                </Text>
                <Text style={styles.commSub} numberOfLines={1}>
                  {commission.freeDayActive
                    ? 'Free-day credit active · keep 100% fare'
                    : commissionProgress.nextSlabHint}
                </Text>
              </View>
            </View>
          ) : null}

          {/* Compact Single-Line Horizontal Timeline */}
          <View style={styles.timelineRow}>
            {STAGES.map((label, idx) => {
              const done = idx < currentStage;
              const active = idx === currentStage;
              return (
                <View key={label} style={styles.timelineStep}>
                  <View style={styles.timelineNodeWrap}>
                    <View
                      style={[
                        styles.timelineDot,
                        done && styles.timelineDotDone,
                        active && styles.timelineDotActive,
                      ]}
                    >
                      {done ? <Check color="#FFFFFF" size={9} strokeWidth={3.2} /> : null}
                    </View>
                    {idx < STAGES.length - 1 ? (
                      <View style={[styles.timelineLine, done && styles.timelineLineDone]} />
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.timelineLbl,
                      active && styles.timelineLblActive,
                      done && styles.timelineLblDone,
                    ]}
                  >
                    {label}
                  </Text>
                </View>
              );
            })}
          </View>

          {/* Unified Icon-Only Action Dock + Quick Reply Chips (hidden during OTP entry) */}
          <View style={styles.navDockWrap}>
              <View style={styles.navDock}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Navigate"
                  hitSlop={6}
                  onPress={openNav}
                  style={({ pressed }) => [styles.navDockPrimary, pressed && styles.pressed]}
                >
                  <Navigation color="#FFFFFF" size={16} strokeWidth={2.4} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={unreadChatCount > 0 ? `Chat, ${unreadChatCount} new messages` : 'Chat'}
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSeenMsgCount(incomingCount);
                    if (activeId) router.push(`/chat/${activeId}` as const);
                  }}
                  style={({ pressed }) => [styles.navDockBtn, pressed && styles.pressed]}
                >
                  <MessageSquare color={p.onBackground} size={16} strokeWidth={2.3} />
                  {unreadChatCount > 0 ? (
                    <View style={styles.unreadPillFloat}>
                      <Text style={styles.unreadPillText}>
                        {unreadChatCount > 9 ? '9+' : unreadChatCount}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Call customer"
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    Alert.alert('Masked Calling', 'Customer phone is masked. Use in-app Chat in dev mode.');
                  }}
                  style={({ pressed }) => [styles.navDockBtn, pressed && styles.pressed]}
                >
                  <Phone color="#B45309" size={16} strokeWidth={2.3} />
                </Pressable>
              </View>

              {!inProgress ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickReplyRow}
                >
                  {QUICK_REPLIES.map((txt) => (
                    <Pressable
                      key={txt}
                      accessibilityRole="button"
                      onPress={() => void sendQuickReply(txt)}
                      style={({ pressed }) => [styles.quickReplyChip, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickReplyText} maxFontSizeMultiplier={1.1}>
                        {txt}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
              {quickSentMsg ? (
                <Text style={styles.quickSentText} maxFontSizeMultiplier={1.15}>
                  {quickSentMsg}
                </Text>
              ) : null}
          </View>
          </>
          ) : null}

          {isRental ? (
            <View
              style={{
                backgroundColor: rentalClock.isOver ? '#FFFBEB' : '#F0FDFA',
                borderColor: rentalClock.isOver ? '#F59E0B' : '#5EEAD4',
                borderWidth: 1,
                borderRadius: 12,
                padding: 10,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontFamily: fonts.extrabold, fontSize: 12, color: rentalClock.isOver ? '#92400E' : '#0F766E' }}>
                  RENTAL · {ride?.rentalSnapshot?.label || `${ride?.rentalSnapshot?.includedHours ?? 1}h / ${ride?.rentalSnapshot?.includedKm ?? 10}km`}
                </Text>
                <Text style={{ fontFamily: fonts.extrabold, fontSize: 12, color: rentalClock.isOver ? '#B45309' : '#065F46', fontVariant: ['tabular-nums'] }}>
                  {rentalClock.started ? `${rentalClock.elapsedLabel} · ${rentalClock.remainingLabel}` : 'Awaiting Start OTP'}
                </Text>
              </View>

              {/* Handover Mode Picker */}
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {(['owner_delivers', 'customer_pickup'] as const).map((mode) => {
                  const active = (ride?.handoverMode || 'owner_delivers') === mode;
                  return (
                    <Pressable
                      key={mode}
                      accessibilityRole="button"
                      disabled={handoverMutation.isPending}
                      onPress={() => handoverMutation.mutate(mode)}
                      style={{
                        flex: 1,
                        paddingVertical: 7,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: active ? '#0F766E' : '#CBD5E1',
                        backgroundColor: active ? '#0F766E' : '#FFFFFF',
                        alignItems: 'center',
                      }}
                    >
                      <Text style={{ fontFamily: fonts.bold, fontSize: 11.5, color: active ? '#FFFFFF' : '#334155' }}>
                        {mode === 'owner_delivers' ? 'Owner Delivers' : 'Customer Pickup'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Start Odometer */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TextInput
                  accessibilityLabel="Start odometer km"
                  keyboardType="decimal-pad"
                  value={startKmInput}
                  onChangeText={setStartKmInput}
                  placeholder={
                    typeof ride?.odometer?.startKm === 'number'
                      ? `Start: ${ride.odometer.startKm} km`
                      : 'Start odometer (km)'
                  }
                  placeholderTextColor="#64748B"
                  style={{
                    flex: 1,
                    height: 36,
                    backgroundColor: '#FFFFFF',
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    paddingHorizontal: 10,
                    fontSize: 12.5,
                    color: '#0F172A',
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={startOdometerMutation.isPending || !startKmInput.trim()}
                  onPress={() => {
                    const val = Number(startKmInput.trim());
                    if (!Number.isFinite(val) || val < 0) {
                      setActionError('Enter a valid start odometer km.');
                      return;
                    }
                    startOdometerMutation.mutate(val);
                  }}
                  style={{
                    height: 36,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: '#0F766E',
                    justifyContent: 'center',
                    opacity: !startKmInput.trim() || startOdometerMutation.isPending ? 0.5 : 1,
                  }}
                >
                  <Text style={{ fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF' }}>
                    Save Start
                  </Text>
                </Pressable>
              </View>

              {/* End Odometer */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TextInput
                  accessibilityLabel="End odometer km"
                  keyboardType="decimal-pad"
                  value={endKmInput}
                  onChangeText={setEndKmInput}
                  placeholder={
                    typeof ride?.odometer?.endKm === 'number'
                      ? `End: ${ride.odometer.endKm} km`
                      : 'End odometer (km)'
                  }
                  placeholderTextColor="#64748B"
                  style={{
                    flex: 1,
                    height: 36,
                    backgroundColor: '#FFFFFF',
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    paddingHorizontal: 10,
                    fontSize: 12.5,
                    color: '#0F172A',
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={endOdometerMutation.isPending || !endKmInput.trim()}
                  onPress={() => {
                    const val = Number(endKmInput.trim());
                    if (!Number.isFinite(val) || val < 0) {
                      setActionError('Enter a valid end odometer km.');
                      return;
                    }
                    endOdometerMutation.mutate(val);
                  }}
                  style={{
                    height: 36,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: '#B45309',
                    justifyContent: 'center',
                    opacity: !endKmInput.trim() || endOdometerMutation.isPending ? 0.5 : 1,
                  }}
                >
                  <Text style={{ fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF' }}>
                    Save End
                  </Text>
                </Pressable>
              </View>

              {typeof ride?.odometer?.drivenKm === 'number' ? (
                <Text style={{ fontFamily: fonts.semibold, fontSize: 11.5, color: '#0F172A' }}>
                  Driven {ride.odometer.drivenKm.toFixed(1)} km · Extra {Number(ride.odometer.extraKm ?? 0).toFixed(1)} km ·{' '}
                  Extra {Math.round(Number(ride.odometer.extraMinutes ?? 0))} min ·{' '}
                  Overage {formatInrPaise(Number(ride.odometer.overagePaise ?? 0))}
                </Text>
              ) : null}
            </View>
          ) : null}

          {!inProgress && !atDrop && !atPickup && !showPayment ? (
            <Pressable
              accessibilityRole="button"
              disabled={arriveMutation.isPending}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                arriveMutation.mutate({
                  stage: 'arrived-pickup',
                  idempotencyKey: newIdempotencyKey(),
                });
              }}
              style={({ pressed }) => [styles.cta3d, pressed && styles.cta3dPressed]}
            >
              <Text style={styles.ctaText}>
                {arriveMutation.isPending ? 'Verifying arrival…' : 'I arrived at pickup'}
              </Text>
            </Pressable>
          ) : null}

          {inProgress && pendingStop ? (
            <View style={styles.stopCard}>
              <Text style={styles.stopKicker} maxFontSizeMultiplier={1.15}>
                STOP {currentStopIdx + 1} OF {stops.length} · 3 MIN FREE WAIT
              </Text>
              <Text style={styles.stopAddr} numberOfLines={2}>
                {pendingStop.addressLabel || pendingStop.label || `Intermediate Stop ${currentStopIdx + 1}`}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={stopMutation.isPending}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                  stopMutation.mutate({
                    index: currentStopIdx,
                    action: arrivedAtActiveStop ? 'depart' : 'arrive',
                  });
                }}
                style={({ pressed }) => [
                  styles.cta3d,
                  { backgroundColor: arrivedAtActiveStop ? '#059669' : '#EA580C' },
                  pressed && styles.cta3dPressed,
                ]}
              >
                <Text style={styles.ctaText}>
                  {stopMutation.isPending
                    ? 'Updating stop…'
                    : arrivedAtActiveStop
                      ? currentStopIdx + 1 < stops.length
                        ? `Continue to Stop ${currentStopIdx + 2}`
                        : 'Continue to Final Drop'
                      : `Arrived at Stop ${currentStopIdx + 1}`}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {inProgress && !pendingStop ? (
            <Pressable
              accessibilityRole="button"
              disabled={arriveMutation.isPending}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                arriveMutation.mutate({
                  stage: 'arrived-drop',
                  idempotencyKey: newIdempotencyKey(),
                });
              }}
              style={({ pressed }) => [styles.cta3d, styles.cta3dAmber, pressed && styles.cta3dPressed]}
            >
              <Text style={styles.ctaText}>
                {arriveMutation.isPending ? 'Verifying arrival…' : 'I arrived at drop'}
              </Text>
            </Pressable>
          ) : null}

          {atPickup || atDrop ? (
            <Animated.View
              entering={FadeIn.duration(160)}
              style={[styles.otpCard, atDrop && styles.otpCardAmber]}
            >
              <View style={styles.otpHeadRow}>
                <View style={styles.otpTitleCol}>
                  <Text style={styles.otpTitle}>
                    {atPickup ? 'Customer Pickup OTP' : 'Customer Drop OTP'}
                  </Text>
                  <Text style={styles.otpHint} maxFontSizeMultiplier={1.15}>
                    Ask in person · never by phone
                  </Text>
                </View>
                {validOtp ? (
                  <View style={[styles.otpReadyPill, atDrop && styles.otpReadyPillAmber]}>
                    <Check color="#FFFFFF" size={10} strokeWidth={3.2} />
                    <Text style={styles.otpReadyText} maxFontSizeMultiplier={1.1}>
                      READY
                    </Text>
                  </View>
                ) : (
                  <KeyRound color={atDrop ? '#B45309' : p.primary} size={16} strokeWidth={2.3} />
                )}
              </View>

              {atPickup ? (() => {
                const isOver = waitSeconds > FREE_WAIT_SEC;
                const pct = Math.min(100, Math.round((waitSeconds / FREE_WAIT_SEC) * 100));
                const isWarn = !isOver && pct >= 65;
                const fillColor = isOver ? '#DC2626' : isWarn ? '#D97706' : '#059669';
                return (
                  <View
                    style={[
                      styles.waitTimerBar,
                      isWarn && styles.waitTimerBarWarn,
                      isOver && styles.waitTimerBarOver,
                    ]}
                  >
                    <Text
                      style={[
                        styles.waitTimerText,
                        isWarn && styles.waitTimerTextWarn,
                        isOver && styles.waitTimerTextOver,
                      ]}
                      maxFontSizeMultiplier={1.1}
                    >
                      {!isOver
                        ? `Free wait left: ${formatTimer(FREE_WAIT_SEC - waitSeconds)} (then ₹1.50/min)`
                        : `Extra wait: +${formatTimer(waitSeconds - FREE_WAIT_SEC)} · +₹${(
                            Math.ceil((waitSeconds - FREE_WAIT_SEC) / 60) * 1.5
                          ).toFixed(2)}`}
                    </Text>
                    <View style={styles.waitTrack}>
                      <View
                        style={[
                          styles.waitFill,
                          { width: `${Math.max(4, pct)}%`, backgroundColor: fillColor },
                        ]}
                      />
                    </View>
                  </View>
                );
              })() : null}

              <ActiveRideOtpPad
                value={otp}
                onChange={setOtp}
                tone={atDrop ? 'amber' : 'emerald'}
                autoFocus
                errorCount={otpErrorCount}
                onComplete={(code) => {
                  if (verifyOtpMutation.isPending) return;
                  verifyOtpMutation.mutate({
                    stage: atPickup ? 'pickup-verify' : 'drop-verify',
                    idempotencyKey: newIdempotencyKey(),
                    otpCode: code,
                  });
                }}
              />

              <SlideToConfirm
                label={atPickup ? 'Slide to verify & start ride' : 'Slide to drop & end ride'}
                tone={atDrop ? 'amber' : 'emerald'}
                disabled={!validOtp || verifyOtpMutation.isPending}
                onConfirm={() => {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                  verifyOtpMutation.mutate({
                    stage: atPickup ? 'pickup-verify' : 'drop-verify',
                    idempotencyKey: newIdempotencyKey(),
                  });
                }}
              />
            </Animated.View>
          ) : null}

          {inProgress && !isRental && ['AUTO', 'E_AUTO', 'CAB_ECONOMY', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'].includes(String(ride?.vehicleClass || '').toUpperCase()) ? (() => {
            const pc = ride?.poolConsent;
            const pendingExp = pc?.status === 'pending' && pc.expiresAt ? new Date(pc.expiresAt).getTime() : 0;
            const secLeft = pendingExp ? Math.max(0, Math.ceil((pendingExp - nowMs) / 1000)) : 0;
            const isPending = pc?.status === 'pending' && secLeft > 0;
            const acceptedCount = ride?.poolCoRiders?.length ?? 0;
            return (
              <View style={styles.poolCard}>
                <View style={styles.poolRow}>
                  <Text style={styles.poolTitle} numberOfLines={1}>
                    {acceptedCount > 0
                      ? `Shared Pool · ${acceptedCount} co-rider`
                      : isPending
                        ? `Waiting for consent · ${secLeft}s`
                        : pc?.status === 'declined' || pc?.status === 'expired'
                          ? `Pool request ${pc.status}`
                          : 'Shared Pool eligible'}
                  </Text>
                  {isPending ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={async () => {
                        try {
                          await api(`/rider/rides/${activeId}/pool/cancel`, {
                            method: 'POST',
                            idempotencyKey: newIdempotencyKey(),
                          });
                          void refetch();
                        } catch (err: any) {
                          setActionError(String(err?.message || 'Cancel failed'));
                        }
                      }}
                      style={styles.poolCancelBtn}
                    >
                      <Text style={styles.poolCancelText}>Cancel</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={async () => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        try {
                          setActionError(null);
                          await api(`/rider/rides/${activeId}/pool/request`, {
                            method: 'POST',
                            idempotencyKey: newIdempotencyKey(),
                            body: {
                              pickupLabel: 'En-route pickup (0.6 km)',
                              dropLabel: 'Along drop corridor',
                              seats: 1,
                              detourKm: 0.6,
                            },
                          });
                          void refetch();
                        } catch (err: any) {
                          setActionError(String(err?.message || 'Pool request rejected'));
                        }
                      }}
                      style={styles.poolReqBtn}
                    >
                      <Text style={styles.poolReqText}>Request Co-Rider</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })() : null}

          {!atPickup && !atDrop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Safety SOS & Support"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.push('/support');
            }}
            style={({ pressed }) => [styles.sosDeskBar, pressed && styles.pressed]}
          >
            <Image
              source={ASSETS_3D.utility.sos}
              style={styles.sosDeskImg}
              contentFit="cover"
            />
            <Text style={styles.sosDeskTitle}>Safety &amp; SOS Desk</Text>
            <Text style={styles.sosDeskMeta}>24×7 →</Text>
          </Pressable>
          ) : null}

          {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
        {offlineMessage ? <Text style={styles.offlineInfo}>{offlineMessage}</Text> : null}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F4F8F5' },
  paymentScreen: { flex: 1, backgroundColor: '#F4F8F5', paddingHorizontal: 14 },
  paymentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    gap: 10,
  },
  paymentHeaderCopy: { flex: 1, gap: 1 },
  paymentHeaderTitle: { fontFamily: fonts.extrabold, fontSize: 22, color: p.onBackground, letterSpacing: -0.4 },
  paymentHeaderSub: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  paymentScroll: { paddingBottom: 16, gap: 12 },
  payHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    ...elevation.floating,
  },
  payHeroCopy: { flex: 1, gap: 2 },
  payHeroKicker: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.75,
    color: captainTheme.goldAccent,
  },
  payHeroAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 30,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  payHeroSub: { fontFamily: fonts.medium, fontSize: 12, color: captainTheme.emeraldMist },
  payHeroArt: {
    width: 54,
    height: 54,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  payHeroImg: { width: '100%', height: '100%' },
  cta3d: {
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#059669',
    borderBottomWidth: 2,
    borderBottomColor: '#047857',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cta3dAmber: {
    backgroundColor: '#D97706',
    borderBottomColor: '#B45309',
  },
  cta3dPressed: { opacity: 0.9, transform: [{ translateY: 2 }] },
  stopCard: {
    backgroundColor: '#FFF7ED',
    borderRadius: radii.xl,
    padding: 13,
    borderWidth: 1,
    borderColor: '#FED7AA',
    gap: 8,
  },
  stopKicker: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#C2410C',
    letterSpacing: 0.5,
  },
  stopAddr: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground },
  poolCard: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
    borderWidth: 1,
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  poolRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  poolTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#065F46' },
  poolReqBtn: {
    backgroundColor: '#059669',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  poolReqText: { fontFamily: fonts.bold, fontSize: 11, color: '#FFFFFF' },
  poolCancelBtn: {
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  poolCancelText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#B91C1C' },
  mapPinPickup: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(16, 185, 129, 0.25)',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapPinPickupCore: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#059669',
  },
  mapPinDrop: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.28)',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapPinDropCore: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: '#D97706',
  },
  routeCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 9,
  },
  routeRail: {
    alignItems: 'center',
    paddingVertical: 5,
    width: 14,
  },
  routeStem: {
    flex: 1,
    width: 2,
    marginVertical: 3,
    backgroundColor: '#CBD5E1',
    borderRadius: 1,
  },
  dropSquare: {
    width: 10,
    height: 10,
    borderRadius: 3,
    backgroundColor: '#D97706',
  },
  routeCopyCol: { flex: 1, gap: 5 },
  routeItemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  routeTextWrap: { flex: 1, gap: 0 },
  routeKickerPickup: {
    fontFamily: fonts.extrabold,
    fontSize: 9,
    letterSpacing: 0.65,
    color: '#047857',
  },
  routeKickerDrop: {
    fontFamily: fonts.extrabold,
    fontSize: 9,
    letterSpacing: 0.65,
    color: '#B45309',
  },
  routeAddr: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
  },
  routeCardDivider: { height: 1, backgroundColor: captainTheme.dividerLight },
  inlineNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#059669',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  inlineNavAmber: { backgroundColor: '#D97706' },
  inlineNavText: { fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF' },
  commCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  commCardFree: { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' },
  commRateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  commRateBadgeFree: { backgroundColor: '#A7F3D0' },
  commRateText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: captainTheme.goldAccent,
    fontVariant: ['tabular-nums'],
  },
  commRateTextFree: { color: '#065F46' },
  commCopy: { flex: 1, gap: 0 },
  commTitle: { fontFamily: fonts.bold, fontSize: 12, color: p.onBackground },
  commSub: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant },
  navDockWrap: { gap: 5 },
  navDock: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  navDockPrimary: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: captainTheme.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navDockPrimaryText: { fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF' },
  navDockBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  navDockBtnText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onBackground },
  unreadPillFloat: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  unreadPill: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  unreadPillText: { fontFamily: fonts.extrabold, fontSize: 10, color: '#FFFFFF' },
  maneuverBanner: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(7, 26, 20, 0.92)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.25)',
    paddingHorizontal: 10,
    paddingVertical: 7,
    ...elevation.floating,
  },
  maneuverIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverIconAmber: { backgroundColor: '#D97706' },
  maneuverCopy: { flex: 1, gap: 0 },
  maneuverKicker: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.65,
    color: captainTheme.goldAccent,
  },
  maneuverAddr: { fontFamily: fonts.bold, fontSize: 12.5, color: '#FFFFFF' },
  maneuverGo: { fontFamily: fonts.extrabold, fontSize: 11.5, color: '#6EE7B7' },
  quickReplyRow: { gap: 5 },
  quickReplyChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  quickReplyText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#065F46' },
  quickSentText: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: '#047857',
    paddingLeft: 2,
  },
  waitTimerBar: {
    alignSelf: 'stretch',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 4,
  },
  waitTimerBarWarn: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  waitTimerBarOver: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  waitTimerText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  waitTimerTextWarn: { color: '#92400E' },
  waitTimerTextOver: { color: '#B91C1C' },
  waitTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(6,95,70,0.12)',
    overflow: 'hidden',
  },
  waitFill: {
    height: 3,
    borderRadius: 2,
  },
  changeHelperPill: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.lg,
    paddingHorizontal: 13,
    paddingVertical: 9,
    alignItems: 'center',
  },
  changeHelperText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: '#92400E',
    fontVariant: ['tabular-nums'],
  },
  skipDoneBtn: {
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipDoneText: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#065F46',
  },
  actionLbl: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.onSurfaceVariant,
    marginTop: 4,
  },
  sosDeskBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: captainTheme.obsidian,
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.35)',
  },
  sosDeskImg: { width: 26, height: 26, borderRadius: 7 },
  sosDeskTitle: { flex: 1, fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 12 },
  sosDeskMeta: { fontFamily: fonts.bold, color: '#FCA5A5', fontSize: 11 },
  otpCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.25,
    borderColor: '#BFE0CE',
    padding: 9,
    gap: 6,
    ...elevation.floating,
  },
  otpCardAmber: { borderColor: '#FCD34D', backgroundColor: '#FFFEF8' },
  otpHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  otpTitleCol: { flex: 1, gap: 0 },
  otpTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#0B1712' },
  otpHint: { fontFamily: fonts.medium, fontSize: 10.5, color: '#4F5E57' },
  otpReadyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#005D42',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  otpReadyPillAmber: { backgroundColor: '#D97706' },
  otpReadyText: { fontFamily: fonts.extrabold, fontSize: 9, color: '#FFFFFF', letterSpacing: 0.4 },
  demoBackPill: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoBackPillText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#4338CA' },
  previewBar: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 12,
    padding: 9,
    gap: 6,
  },
  previewLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: '#4338CA',
  },
  previewChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  previewChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  previewChipActive: { backgroundColor: '#4F46E5', borderColor: '#4338CA' },
  previewChipText: { fontFamily: fonts.bold, fontSize: 11, color: '#4338CA' },
  previewChipTextActive: { color: '#FFFFFF' },
  mapWrap: { flex: 1, position: 'relative' },
  map: { flex: 1 },
  topOverlay: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  circleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0B1712',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  pressed: { opacity: 0.86, transform: [{ scale: 0.96 }] },
  etaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0B1712',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    shadowColor: '#0B1712',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#FBBF24' },
  liveDotOn: { backgroundColor: '#34D399' },
  etaText: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 11, letterSpacing: 0.4 },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderColor: '#E6ECE8',
    marginTop: -22,
    paddingTop: 4,
    paddingHorizontal: 12,
    minHeight: '46%',
    maxHeight: '62%',
    ...elevation.floating,
  },
  sheetOtp: {
    minHeight: undefined,
    maxHeight: '54%',
  },
  grabberHit: { alignItems: 'center', justifyContent: 'center', paddingVertical: 5 },
  grabber: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  sheetScroll: { gap: 6, paddingBottom: 8 },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E6ECE8',
  },
  routeStop: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  routeStopRight: { justifyContent: 'flex-end' },
  pickupRing: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2.5,
    borderColor: '#005D42',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickupCore: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#005D42' },
  routeStopText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#0E1A14', lineHeight: 16, flexShrink: 1 },
  routeArrowCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#0E1A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusKicker: { fontFamily: fonts.extrabold, color: '#0E1A14', fontSize: 15.5, letterSpacing: -0.2 },
  sub: { fontFamily: fonts.medium, color: '#46564E', fontSize: 12, marginTop: 1 },
  farePill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  fareText: { fontFamily: fonts.extrabold, color: '#005D42', fontSize: 15, fontVariant: ['tabular-nums'] },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E6ECE8',
  },
  combinedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  combinedTitle: { fontFamily: fonts.extrabold, fontSize: 10.5, color: '#92400E', letterSpacing: 0.5 },
  combinedText: { fontFamily: fonts.medium, fontSize: 11, color: '#78350F', lineHeight: 15 },
  combinedBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  combinedBtnText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#FFFFFF' },
  splitFareBanner: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  splitFareText: { fontFamily: fonts.semibold, fontSize: 12, color: '#065F46', lineHeight: 16 },
  commissionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#F4F8F5',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  commissionBannerFree: {
    backgroundColor: '#F0FDF4',
    borderColor: '#A7F3D0',
  },
  commissionBannerIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  commissionBannerIconFree: { backgroundColor: '#D1FAE5' },
  commissionBannerTitle: { color: p.onSurface, fontSize: 12.5, fontWeight: '800' },
  commissionBannerSub: { color: p.onSurfaceVariant, fontSize: 11, fontWeight: '600', marginTop: 1 },
  metricCell: { flex: 1, alignItems: 'center', gap: 1 },
  metricDivider: { width: 1, height: 24, backgroundColor: '#E6ECE8' },
  metricVal: { fontFamily: fonts.extrabold, fontSize: 13, color: '#0E1A14', fontVariant: ['tabular-nums'] },
  metricLbl: { fontFamily: fonts.semibold, fontSize: 10, color: '#46564E' },
  stepperCard: {
    backgroundColor: '#FEFFFE',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E1EAE4',
    borderBottomWidth: 3,
    borderBottomColor: '#D2DDD6',
    padding: 11,
    gap: 9,
    shadowColor: '#0B1A14',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  timelineStep: { flex: 1, gap: 4 },
  timelineNodeWrap: { flexDirection: 'row', alignItems: 'center' },
  timelineDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#DCE4DE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineDotDone: { backgroundColor: p.primary },
  timelineDotActive: {
    backgroundColor: '#0B1A14',
    borderWidth: 3,
    borderColor: '#10B981',
    shadowColor: '#10B981',
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 4,
  },
  timelineLine: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#DCE4DE', marginHorizontal: 3 },
  timelineLineDone: { backgroundColor: p.primary },
  timelineLbl: { fontFamily: fonts.semibold, fontSize: 10, color: '#6E7A73' },
  timelineLblDone: { color: p.primary },
  timelineLblActive: { fontFamily: fonts.extrabold, color: '#0B1A14' },
  progressTrack: { height: 6, borderRadius: 99, backgroundColor: '#E3ECE7', overflow: 'hidden' },
  progressFill: {
    width: '100%',
    height: '100%',
    backgroundColor: p.primary,
    transformOrigin: 'left center',
  },
  stagePillsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  stageItem: { alignItems: 'center', gap: 4, flex: 1 },
  stageDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageDotDone: { backgroundColor: '#047857' },
  stageDotActive: { backgroundColor: '#071A14', borderWidth: 2, borderColor: '#F59E0B' },
  stageLabel: { fontSize: 11, fontWeight: '700', color: p.onSurfaceVariant },
  stageLabelActive: { color: p.onSurface, fontWeight: '900' },
  actionBar: {
    flexDirection: 'row',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#F4F7F5',
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  actionItem: { alignItems: 'center', justifyContent: 'center' },
  actionCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  unreadBadgeText: { fontFamily: fonts.extrabold, fontSize: 9.5, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  actionText: { fontFamily: fonts.bold, fontSize: 11, color: p.onSurface },
  cta: {
    backgroundColor: '#005D42',
    borderRadius: 12,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  otpBox: {
    backgroundColor: '#F6F8F7',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE4DE',
    padding: 10,
    gap: 7,
  },
  otpHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { fontSize: 12.5, fontWeight: '800', color: '#0B1712' },
  otpInput: {
    height: 44,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    borderRadius: 11,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 8,
    color: '#0B1712',
  },
  error: { fontSize: 12.5, fontWeight: '700', color: '#B91C1C', textAlign: 'center' },
  offlineInfo: { fontSize: 12, fontWeight: '700', color: '#92400E', textAlign: 'center', lineHeight: 16 },
});
