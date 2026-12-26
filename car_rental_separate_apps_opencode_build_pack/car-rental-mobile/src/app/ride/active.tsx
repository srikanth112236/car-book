import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, LocateFixed, ShieldAlert } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Dimensions,
  Linking,
  PanResponder,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MapView, { Marker, Polyline, UrlTile } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatInrPaise,
  TERMINAL_RIDE_STATUSES,
  type RideStatus,
} from '../../../../wheelhouse-shared';
import { API_BASE, api, getAccessToken, newIdempotencyKey } from '../../api/client';
import {
  ActionIconBar,
  CaptainRow,
  OtpPill,
  RideDetailsModal,
  RideProgressBar,
  RouteFareTrigger,
  RoutePillHeader,
  TripMetricsRow,
} from '../../components/active-ride/ActiveRideParts';
import { CancelRideModal } from '../../components/CancelRideModal';
import { DriverMarker } from '../../components/DriverMarker';
import { NoticeModal } from '../../components/NoticeModal';
import { SkeletonBlock } from '../../components/Skeleton';
import {
  computeRentalClock,
  handoverModeLabel,
  type HandoverMode,
  type RentalOdometer,
  type RentalSnapshot,
  type RentalTimer,
} from '../../lib/rental';
import { playRideSound } from '../../lib/rideSounds';
import {
  buildScheduledStopsView,
  formatScheduledAt,
  scheduledCountdownLabel,
} from '../../lib/scheduled-view';
import { fareDiscountLabel, fareTotals } from '../../lib/ride-payment-view';
import { enqueueOfflineAction, isOfflineFailure } from '../../lib/offlineQueue';
import { RidesRealtimeClient } from '../../realtime/ridesRealtimeClient';
import { clearAllOtpsForRide, clearRideOtp, getRideOtp, saveRideOtp } from '../../storage/otpStore';
import { RidePaymentSplitSummary } from '../../components/fare/RidePaymentSplitSummary';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

type RideSnapshot = {
  rideId: string;
  status: RideStatus;
  vehicleClass?: string;
  eventSequence?: number;
  etaMin?: number;
  distanceKm?: number;
  durationMin?: number;
  paymentMode?: string;
  paymentStatus?: string;
  bookingPaymentMode?: string;
  split?: Record<string, any> | null;
  companyCollectPaise?: number;
  pilotDirectPaise?: number;
  pilotWalletCreditPaise?: number;
  companyShareStatus?: string;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  savingsLines?: { code?: string; label?: string; amountPaise?: number }[];
  fareBreakdown?: Record<string, any> | null;
  fare?: {
    baseFarePaise?: number;
    distanceFarePaise?: number;
    timeFarePaise?: number;
    nightFarePaise?: number;
    waitingFarePaise?: number;
    platformFeeChargePaise?: number;
    taxPaise?: number;
    totalChargePaise?: number;
  };
  lineItems?: { code?: string; label?: string; amountPaise?: number }[];
  pickup?: { lat: number; lng: number; label?: string; addressLabel?: string; address?: string };
  drop?: { lat: number; lng: number; label?: string; addressLabel?: string; address?: string };
  scheduledAt?: string;
  scheduling?: { cancellationDisclosure?: string; promotedAt?: string };
  stops?: { lat?: number; lng?: number; label?: string; addressLabel?: string }[];
  stopEvents?: { stopIndex?: number; index?: number; action?: string; type?: string; at?: string }[];
  currentStopIndex?: number;
  driver?: {
    displayName?: string;
    name?: string;
    vehicleClass?: string;
    vehicleNumber?: string;
    vehicleModel?: string;
    rating?: number;
    identityVerified?: boolean;
    lat?: number;
    lng?: number;
    heading?: number;
  };
  waiting?: {
    running?: boolean;
    waitedMinutes?: number;
    billableMinutes?: number;
    billablePaise?: number;
    freeMinutes?: number;
  };
  poolEnabled?: boolean;
  poolConsent?: {
    requestId?: string;
    coRiderRideId?: string;
    pickupLabel?: string;
    dropLabel?: string;
    seats?: number;
    detourKm?: number;
    detourPct?: number;
    coRiderFarePaise?: number;
    discountPaise?: number;
    primaryRebatePaise?: number;
    status?: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
    expiresAt?: string;
  };
  poolCoRiders?: {
    coRiderRideId?: string;
    pickupLabel?: string;
    dropLabel?: string;
    seats?: number;
    status?: string;
  }[];
  rideType?: string;
  startedAt?: string;
  handoverMode?: HandoverMode;
  odometer?: RentalOdometer;
  rentalTimer?: RentalTimer;
  rentalSnapshot?: RentalSnapshot;
};

function stepIndexForStatus(status?: string): number {
  if (status === 'arrived_pickup') return 1;
  if (status === 'in_progress') return 2;
  if (status === 'arrived_drop' || status === 'payment_pending' || status === 'completed') return 3;
  return 0;
}

function statusCopy(status?: string): { title: string; subtitle: string } {
  switch (status) {
    case 'scheduled':
      return { title: 'Ride scheduled', subtitle: 'We will assign a pilot shortly before pickup' };
    case 'searching_driver':
      return { title: 'Finding your pilot', subtitle: 'Matching nearby pilots to your trip' };
    case 'driver_assigned':
      return { title: 'Pilot assigned', subtitle: 'Preparing to head to pickup' };
    case 'en_route_pickup':
      return { title: 'Pilot on the way', subtitle: 'Heading to your pickup point' };
    case 'arrived_pickup':
      return { title: 'Pilot arrived', subtitle: 'Share OTP to begin your ride' };
    case 'in_progress':
      return { title: 'On the way', subtitle: 'Enjoy a safe Kwiqdo ride' };
    case 'arrived_drop':
      return { title: 'Reached drop', subtitle: 'Share drop OTP to complete' };
    case 'payment_pending':
      return { title: 'Payment pending', subtitle: 'Complete payment to finish' };
    case 'completed':
      return { title: 'Ride completed', subtitle: 'Thank you for riding with us' };
    default:
      return { title: 'Connecting…', subtitle: 'Loading live trip status' };
  }
}

function initialsOf(name?: string): string {
  const parts = String(name || 'Captain').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'WH';
  return parts.length === 1
    ? parts[0].slice(0, 2).toUpperCase()
    : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function ActiveRideScreen() {
  const { t } = useI18n();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const mapRef = useRef<MapView | null>(null);
  const rtRef = useRef<RidesRealtimeClient | null>(null);
  const lastSoundStatusRef = useRef<string | null>(null);

  const [pickupOtp, setPickupOtp] = useState<string | null>(null);
  const [dropOtp, setDropOtp] = useState<string | null>(null);
  const [driverPos, setDriverPos] = useState<{ lat: number; lng: number; heading?: number } | null>(null);
  const [simProgress, setSimProgress] = useState(0);
  const [lastLiveTickAt, setLastLiveTickAt] = useState<number>(0);
  const [simClock, setSimClock] = useState<number>(0);
  const [conn, setConn] = useState<'live' | 'reconnecting' | 'offline'>('reconnecting');
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [seenMsgCount, setSeenMsgCount] = useState(0);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [poolNowMs, setPoolNowMs] = useState(() => Date.now());
  const [rentalNowMs, setRentalNowMs] = useState(() => Date.now());
  const screenH = Dimensions.get('window').height;
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gs) => Math.abs(gs.dy) > 10,
        onPanResponderRelease: (_evt, gs) => {
          if (gs.dy < -35) setSheetExpanded(true);
          else if (gs.dy > 35) setSheetExpanded(false);
        },
      }),
    [],
  );
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [shareLink, setShareLink] = useState<{ url: string; expiresAt?: string } | null>(null);
  const reduceMotion = useReducedMotion();

  const { data: ride, isLoading, isError: rideError, dataUpdatedAt, refetch } = useQuery({
    queryKey: ['ride-snapshot', rideId],
    enabled: Boolean(rideId),
    refetchInterval: 4000,
    queryFn: () => api<RideSnapshot>(`/portal/rides/${rideId}`),
    staleTime: 2500,
  });

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setIsOffline(state.isConnected === false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!rideId) return;
    void getRideOtp(rideId, 'pickup').then(setPickupOtp);
    void getRideOtp(rideId, 'drop').then(setDropOtp);
  }, [rideId]);

  const poolPending = ride?.poolConsent?.status === 'pending' && Boolean(ride?.poolConsent?.expiresAt);
  useEffect(() => {
    if (!poolPending) return;
    const id = setInterval(() => setPoolNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [poolPending]);

  const isRental = ride?.rideType === 'rental';
  useEffect(() => {
    if (!isRental) return;
    const id = setInterval(() => setRentalNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [isRental]);

  const rentalIncludedMin = Number(
    ride?.rentalSnapshot?.includedMinutes ??
      Number(ride?.rentalSnapshot?.includedHours ?? 1) * 60,
  );
  const rentalClock = useMemo(
    () =>
      computeRentalClock({
        timer: ride?.rentalTimer,
        startedAt: ride?.startedAt,
        includedMinutes: rentalIncludedMin,
        nowMs: rentalNowMs,
      }),
    [ride?.rentalTimer, ride?.startedAt, rentalIncludedMin, rentalNowMs],
  );
  const rentalPkgLabel =
    ride?.rentalSnapshot?.label ||
    `${ride?.rentalSnapshot?.includedHours ?? 1}h / ${ride?.rentalSnapshot?.includedKm ?? 10}km`;

  const poolExpiresAtMs =
    poolPending && ride?.poolConsent?.expiresAt ? new Date(ride.poolConsent.expiresAt).getTime() : 0;
  const poolRemainingSec =
    Number.isFinite(poolExpiresAtMs) && poolExpiresAtMs > 0
      ? Math.max(0, Math.ceil((poolExpiresAtMs - poolNowMs) / 1000))
      : 0;

  const poolConsentMutation = useMutation({
    mutationFn: (decision: 'accept' | 'decline') =>
      api(`/portal/rides/${rideId}/pool/consent`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: JSON.stringify({ requestId: ride?.poolConsent?.requestId, decision }),
      }),
    onSuccess: (_data, decision) => {
      void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] });
      setNotice({
        title: decision === 'accept' ? 'Co-rider accepted' : 'Co-rider declined',
        message:
          decision === 'accept'
            ? 'Separate OTP and receipt created for the co-rider.'
            : 'Continuing your ride solo.',
      });
    },
    onError: (err: any) => {
      setNotice({
        title: 'Pool update failed',
        message: String(err?.message || 'Consent request may have expired.'),
      });
      void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] });
    },
  });

  const { data: chatMessages = [] } = useQuery<any[]>({
    queryKey: ['ride-chat', rideId],
    enabled: Boolean(rideId),
    refetchInterval: 4000,
    queryFn: async () => {
      const raw = await api<any>(`/portal/rides/${rideId}/chat`).catch(() => ({ messages: [] }));
      return Array.isArray(raw) ? raw : Array.isArray(raw?.messages) ? raw.messages : [];
    },
  });
  const incomingCount = chatMessages.filter((m) => m?.senderRole !== 'customer').length;
  const unreadChatCount = Math.max(0, incomingCount - seenMsgCount);

  useEffect(() => {
    if (unreadChatCount > 0) {
      void playRideSound('chat', { title: 'New message from Pilot', body: 'Tap Chat to read.' });
    }
  }, [unreadChatCount]);

  useEffect(() => {
    if (!ride?.status || !rideId) return;
    if (lastSoundStatusRef.current !== ride.status) {
      const prev = lastSoundStatusRef.current;
      lastSoundStatusRef.current = ride.status;
      if (prev !== null) {
        if (ride.status === 'driver_assigned') {
          void playRideSound('accepted', { body: 'Pilot accepted your ride.' });
        } else if (ride.status === 'arrived_pickup') {
          void playRideSound('arrived_pickup', { body: 'Share your start OTP to begin.' });
        } else if (ride.status === 'in_progress') {
          void playRideSound('in_progress', { body: 'Have a safe ride!' });
        } else if (ride.status === 'arrived_drop') {
          void playRideSound('arrived_drop', { body: 'Share drop OTP to complete.' });
        } else if (ride.status === 'payment_pending') {
          void playRideSound('payment_paid', { title: 'Complete Payment', body: 'Proceed to pay exact locked fare.' });
        } else if (ride.status === 'completed') {
          void playRideSound('completed', { body: 'Thank you for riding with Kwiqdo.' });
        }
      }
    }
    AccessibilityInfo.announceForAccessibility(`Ride status: ${ride.status.replace(/_/g, ' ')}`);
    if (ride.status === 'in_progress') void clearRideOtp(rideId, 'pickup');
    if (ride.status === 'payment_pending' || TERMINAL_RIDE_STATUSES.has(ride.status)) {
      void clearRideOtp(rideId, 'pickup');
      void clearRideOtp(rideId, 'drop');
    }
    if (ride.status === 'payment_pending') {
      router.replace(`/ride/payment/${rideId}` as const);
    } else if (ride.status === 'completed') {
      router.replace(`/ride/receipt/${rideId}` as const);
    } else if (TERMINAL_RIDE_STATUSES.has(ride.status)) {
      qc.setQueryData(['customer-active-ride'], null);
      void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } });
    }
  }, [ride?.status, rideId, qc]);

  useEffect(() => {
    if (!rideId) return;
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    const client = new RidesRealtimeClient(
      origin,
      getAccessToken,
      {
        onLifecycleEvent: () => void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] }),
        onDriverLocation: (event) => {
          const d = event.data;
          if (typeof d?.lat === 'number' && typeof d?.lng === 'number') {
            setLastLiveTickAt(Date.now());
            setDriverPos({ lat: d.lat, lng: d.lng, heading: typeof d.heading === 'number' ? d.heading : 0 });
          }
        },
        onGapDetected: () => void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] }),
        onConnectionChange: setConn,
      },
      async () => {
        await qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] });
      },
    );
    rtRef.current = client;
    client.connectAndSubscribe(rideId, ride?.eventSequence ?? 0);
    return () => {
      client.disconnect();
      rtRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, qc]);

  useEffect(() => {
    rtRef.current?.syncFromSnapshotSeq(ride?.eventSequence);
  }, [ride?.eventSequence]);

  // DEV-only smooth vehicle animation when no live Socket.IO GPS tick arrived recently
  useEffect(() => {
    if (!__DEV__ || !ride?.status) return;
    if (Date.now() - lastLiveTickAt < 8000 && lastLiveTickAt > 0) return;
    const moving =
      ride.status === 'driver_assigned' ||
      ride.status === 'en_route_pickup' ||
      ride.status === 'in_progress';
    if (!moving) return;
    const id = setInterval(() => {
      setSimClock(Date.now());
      setSimProgress((prev) => (prev >= 0.96 ? 0.12 : Number((prev + 0.06).toFixed(2))));
    }, 2500);
    return () => clearInterval(id);
  }, [ride?.status, lastLiveTickAt]);

  const pickupCoord = ride?.pickup ?? { lat: 14.011867, lng: 77.6026581 };
  const dropCoord = ride?.drop ?? { lat: 14.0826, lng: 77.5944 };
  const useSimMarker =
    __DEV__ &&
    (!driverPos || (lastLiveTickAt > 0 && simClock - lastLiveTickAt >= 8000)) &&
    (ride?.status === 'driver_assigned' ||
      ride?.status === 'en_route_pickup' ||
      ride?.status === 'in_progress');
  const simLat =
    ride?.status === 'in_progress'
      ? pickupCoord.lat + (dropCoord.lat - pickupCoord.lat) * simProgress
      : pickupCoord.lat + 0.008 * (1 - simProgress);
  const simLng =
    ride?.status === 'in_progress'
      ? pickupCoord.lng + (dropCoord.lng - pickupCoord.lng) * simProgress
      : pickupCoord.lng - 0.006 * (1 - simProgress);
  const markerLat = useSimMarker ? simLat : (driverPos?.lat ?? ride?.driver?.lat);
  const markerLng = useSimMarker ? simLng : (driverPos?.lng ?? ride?.driver?.lng);
  const hasDriverCoord = typeof markerLat === 'number' && typeof markerLng === 'number';
  const liveEtaMin =
    ride?.etaMin !== undefined
      ? Math.max(1, Math.round(ride.etaMin))
      : ride?.status === 'in_progress'
        ? Math.max(1, Math.round((ride?.durationMin ?? 20) * (1 - simProgress * 0.7)))
        : ride?.status === 'arrived_pickup'
          ? 0
          : Math.max(1, Math.round(5 * (1 - simProgress * 0.65)));

  const fitMap = () => {
    if (!mapRef.current) return;
    const coords = [
      { latitude: pickupCoord.lat, longitude: pickupCoord.lng },
      { latitude: dropCoord.lat, longitude: dropCoord.lng },
    ];
    if (hasDriverCoord) coords.push({ latitude: markerLat!, longitude: markerLng! });
    mapRef.current.fitToCoordinates(coords, {
      edgePadding: { top: 100, right: 56, bottom: 72, left: 56 },
      animated: !reduceMotion,
    });
  };

  useEffect(() => {
    if (!ride) return;
    const t = setTimeout(fitMap, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ride?.rideId, ride?.status]);

  const reissueMutation = useMutation({
    mutationFn: (stage: 'pickup' | 'drop') =>
      api<{ otp: string }>(`/portal/rides/${rideId}/otp/reissue`, {
        method: 'POST',
        body: { stage },
      }),
    onSuccess: async (res, stage) => {
      if (!rideId) return;
      await saveRideOtp(rideId, stage, res.otp);
      if (stage === 'pickup') setPickupOtp(res.otp);
      else setDropOtp(res.otp);
    },
    onError: (err: Error) => {
      setNotice({ title: 'Could not refresh OTP', message: err.message || 'Please retry shortly.' });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (payload: {
      reasonCode: string;
      note?: string;
      idempotencyKey: string;
    }) => {
      const body = {
        reasonCode: payload.reasonCode,
        ...(payload.note ? { note: payload.note } : {}),
      };
      try {
        await api(`/portal/rides/${rideId}/cancel`, {
          method: 'POST',
          idempotencyKey: payload.idempotencyKey,
          body,
        });
        return { queued: false as const };
      } catch (err) {
        if (await isOfflineFailure(err)) {
          await enqueueOfflineAction({
            kind: 'customer-cancel',
            rideId: String(rideId || ''),
            body,
            idempotencyKey: payload.idempotencyKey,
          });
          return {
            queued: true as const,
            message:
              'Cancellation saved offline. It will replay with the same idempotency key when online; no fee or refund is calculated locally.',
          };
        }
        throw err;
      }
    },
    onSuccess: async (res) => {
      setCancelModalOpen(false);
      if (res.queued) {
        setNotice({
          title: 'Cancellation saved offline',
          message:
            res.message ||
            'It will replay automatically when online; the ride stays active until the server confirms.',
        });
        return;
      }
      qc.setQueryData(['customer-active-ride'], null);
      void qc.removeQueries({ queryKey: ['ride-snapshot', rideId] });
      void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      if (rideId) await clearAllOtpsForRide(rideId);
      router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } });
    },
    onError: (err: Error) => {
      setCancelModalOpen(false);
      setNotice({ title: 'Could not cancel ride', message: err.message || 'Please try again.' });
    },
  });

  const shareLinkMutation = useMutation({
    mutationFn: () =>
      api<{ url: string; token: string; expiresAt: string }>(
        `/portal/rides/${rideId}/share-link`,
        {
          method: 'POST',
          idempotencyKey: newIdempotencyKey(),
          body: {},
        },
      ),
    onSuccess: async (res) => {
      setShareLink({ url: res.url, expiresAt: res.expiresAt });
      const trackName = ride?.driver?.displayName || ride?.driver?.name || 'your pilot';
      const plate = ride?.driver?.vehicleNumber ? ` (${ride.driver.vehicleNumber})` : '';
      const expiry = res.expiresAt
        ? ` Link expires at ${new Date(res.expiresAt).toLocaleTimeString('en-IN', {
            hour: 'numeric',
            minute: '2-digit',
          })}.`
        : '';
      await Share.share({
        title: 'Share live trip',
        message: `Track ${trackName}${plate} on Kwiqdo live: ${res.url}.${expiry}`,
      }).catch(() => undefined);
    },
    onError: (err: Error) => {
      setNotice({
        title: 'Could not share live trip',
        message: err.message || 'Please try again in a moment.',
      });
    },
  });

  const callSessionMutation = useMutation({
    mutationFn: () =>
      api<{
        maskedNumber?: string;
        provider?: string;
        live?: boolean;
        devMode?: boolean;
        disclosure?: string;
        expiresAt?: string;
      }>(`/portal/rides/${rideId}/call-session`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          purpose:
            ride?.status === 'in_progress' || ride?.status === 'arrived_drop' ? 'drop' : 'pickup',
        },
      }),
    onSuccess: async (session) => {
      const dialable = session.live === true && session.maskedNumber;
      if (dialable) {
        const telUrl = `tel:${String(session.maskedNumber).replace(/[^\d+]/g, '')}`;
        const supported = await Linking.canOpenURL(telUrl).catch(() => false);
        if (supported) {
          await Linking.openURL(telUrl).catch(() => undefined);
          return;
        }
      }
      setNotice({
        title: 'Masked call',
        message: `${session.maskedNumber ? `Relay number: ${session.maskedNumber}. ` : ''}${
          session.disclosure ||
          'Call masking protects your number. Use in-app Chat if calling is unavailable.'
        }`,
      });
    },
    onError: (err: Error) => {
      setNotice({
        title: 'Call unavailable',
        message: err.message || 'Use in-app Chat to contact your captain.',
      });
    },
  });

  const copy = useMemo(() => statusCopy(ride?.status), [ride?.status]);
  const activeStep = stepIndexForStatus(ride?.status);
  const showPickupOtp =
    ride?.status === 'driver_assigned' ||
    ride?.status === 'en_route_pickup' ||
    ride?.status === 'arrived_pickup';
  const showDropOtp = ride?.status === 'in_progress' || ride?.status === 'arrived_drop';
  const canCancel = showPickupOtp;
  const otpStage = showDropOtp ? 'drop' : 'pickup';
  const otpValue = (showDropOtp ? dropOtp : pickupOtp) || '••••';

  const captainName = ride?.driver?.displayName || ride?.driver?.name || 'Assigned Pilot';
  const vehicleLabel = (ride?.driver?.vehicleClass || ride?.vehicleClass || 'RIDE').replace(/_/g, ' ');
  const fareSummary = fareTotals(ride);
  const grossFarePaise = fareSummary.fareBeforeDiscountPaise;
  const discountPaise = fareSummary.discountPaise;
  const farePaise = fareSummary.totalPayablePaise;
  const discountLabel = fareDiscountLabel(ride);
  const connColor = conn === 'live' ? '#10B981' : conn === 'reconnecting' ? '#F59E0B' : '#EF4444';
  const lastVerifiedLabel = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;
  const showNetBanner = isOffline || conn !== 'live';
  const shareLinkExpiryLabel = shareLink?.expiresAt
    ? new Date(shareLink.expiresAt).toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  const handleShareLiveTrip = () => {
    if (!rideId || shareLinkMutation.isPending) return;
    shareLinkMutation.mutate();
  };

  const handleMaskedCall = () => {
    if (!rideId || callSessionMutation.isPending) return;
    callSessionMutation.mutate();
  };

  const fallbackFareRows = [
    { label: 'Base fare', amountPaise: ride?.fare?.baseFarePaise ?? 0 },
    { label: 'Distance fare', amountPaise: ride?.fare?.distanceFarePaise ?? 0 },
    { label: 'Time fare', amountPaise: ride?.fare?.timeFarePaise ?? 0 },
    { label: 'Night fare', amountPaise: ride?.fare?.nightFarePaise ?? 0 },
    { label: 'Waiting charge', amountPaise: ride?.fare?.waitingFarePaise ?? 0 },
    { label: 'Platform fee', amountPaise: ride?.fare?.platformFeeChargePaise ?? 0 },
    { label: 'GST / Tax', amountPaise: ride?.fare?.taxPaise ?? 0 },
  ].filter((r) => r.amountPaise > 0);

  return (
    <View style={styles.container}>
      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={styles.map}
          mapType={getMapTileUrlTemplate('osm-carto') ? 'none' : 'standard'}
          initialRegion={{
            latitude: (pickupCoord.lat + dropCoord.lat) / 2,
            longitude: (pickupCoord.lng + dropCoord.lng) / 2,
            latitudeDelta: 0.045,
            longitudeDelta: 0.045,
          }}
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
          <Polyline
            coordinates={[
              { latitude: pickupCoord.lat, longitude: pickupCoord.lng },
              { latitude: dropCoord.lat, longitude: dropCoord.lng },
            ]}
            strokeColor={p.primary}
            strokeWidth={4}
          />
          {hasDriverCoord && showPickupOtp ? (
            <Polyline
              coordinates={[
                { latitude: markerLat!, longitude: markerLng! },
                { latitude: pickupCoord.lat, longitude: pickupCoord.lng },
              ]}
              strokeColor="#10B981"
              strokeWidth={3}
              lineDashPattern={[6, 6]}
            />
          ) : null}
          <Marker
            coordinate={{ latitude: pickupCoord.lat, longitude: pickupCoord.lng }}
            title={t('pickup')}
            pinColor={p.primary}
            tracksViewChanges={false}
          />
          <Marker
            coordinate={{ latitude: dropCoord.lat, longitude: dropCoord.lng }}
            title="Drop"
            pinColor="#D97706"
            tracksViewChanges={false}
          />
          {hasDriverCoord ? (
            <DriverMarker
              key={ride?.driver?.vehicleClass || ride?.vehicleClass || 'RIDE'}
              latitude={markerLat!}
              longitude={markerLng!}
              heading={driverPos?.heading ?? ride?.driver?.heading}
              vehicleClass={ride?.driver?.vehicleClass || ride?.vehicleClass}
            />
          ) : null}
        </MapView>

        <View style={[styles.topOverlay, { top: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={6}
            onPress={() => router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } })}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <ChevronLeft color={p.onBackground} size={20} strokeWidth={2.4} />
          </Pressable>

          <View style={styles.topRight}>
            <View style={styles.connChip}>
              <View style={[styles.connDot, { backgroundColor: connColor }]} />
              <Text style={styles.connText}>{conn.toUpperCase()}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Safety SOS"
              hitSlop={6}
              onPress={() => rideId && router.push(`/ride/sos/${rideId}` as const)}
              style={({ pressed }) => [styles.sosChip, pressed && styles.pressed]}
            >
              <ShieldAlert color="#FFFFFF" size={13} strokeWidth={2.5} />
              <Text style={styles.sosText}>SOS</Text>
            </Pressable>
          </View>
        </View>

        {showNetBanner ? (
          <View
            accessibilityLiveRegion="polite"
            style={[styles.netBanner, { top: insets.top + 58 }]}
          >
            <Text style={styles.netBannerText} numberOfLines={2}>
              {isOffline ? 'You are offline' : 'Reconnecting live updates'} · Showing last
              verified {lastVerifiedLabel || 'status'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry live ride status"
              onPress={() => void refetch()}
              style={({ pressed }) => [styles.netRetryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.netRetryText}>{t('retry')}</Text>
            </Pressable>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Recenter map"
          hitSlop={6}
          onPress={fitMap}
          style={({ pressed }) => [styles.recenterBtn, pressed && styles.pressed]}
        >
          <LocateFixed color={p.primary} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>

      <Animated.View
        entering={reduceMotion ? undefined : FadeIn.duration(180)}
        style={[
          styles.sheet,
          sheetExpanded && { height: Math.round(screenH * 0.88), maxHeight: '88%' },
          { paddingBottom: Math.max(insets.bottom, 10) },
        ]}
      >
        <View {...panResponder.panHandlers}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sheetExpanded ? 'Collapse ride panel' : 'Expand ride details'}
            onPress={() => setSheetExpanded((v) => !v)}
            style={styles.grabberHit}
          >
            <View style={styles.grabber} />
          </Pressable>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          scrollEnabled={sheetExpanded}
          contentContainerStyle={sheetExpanded ? styles.scrollExpanded : undefined}
        >

        {isLoading && !ride ? (
          <View style={styles.loadingSkeleton}>
            <SkeletonBlock width="58%" height={20} radius={8} />
            <SkeletonBlock width="100%" height={4} radius={2} />
            <SkeletonBlock width="100%" height={40} radius={18} />
            <SkeletonBlock width="100%" height={48} radius={14} />
          </View>
        ) : rideError && !ride ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>
              Could not load live ride details. Check your connection and retry.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void refetch()}
              style={styles.errorBtn}
            >
              <Text style={styles.errorBtnText}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.sheetBody}>
            <View style={styles.headerRow}>
              <Text style={styles.headline} numberOfLines={1}>{copy.title}</Text>
              <Text style={styles.etaInline}>
                {liveEtaMin === 0 ? 'Arrived' : `ETA ${liveEtaMin} min`}
              </Text>
            </View>

            <RideProgressBar step={activeStep} />

            {ride?.status === 'arrived_pickup' ? (() => {
              const waitedMin = Math.max(0, Number(ride?.waiting?.waitedMinutes ?? 0));
              const freeMin = Math.max(1, Number(ride?.waiting?.freeMinutes ?? 3));
              const billable = (ride?.waiting?.billablePaise ?? 0) > 0;
              const pct = Math.min(100, Math.round((waitedMin / freeMin) * 100));
              const barColor = billable ? '#DC2626' : pct >= 65 ? '#D97706' : '#059669';
              return (
                <View style={[styles.waitingBar, billable && styles.waitingBarBillable]}>
                  <View style={styles.waitingRowTop}>
                    <Text
                      style={[styles.waitingText, billable && styles.waitingTextBillable]}
                      numberOfLines={1}
                    >
                      {billable
                        ? `Waiting (${ride?.waiting?.billableMinutes ?? 0}m after ${freeMin}m free)`
                        : `Pilot arrived · ${freeMin}m free wait (then ₹1.50/min)`}
                    </Text>
                    {billable ? (
                      <Text style={styles.waitingAmt}>
                        +{formatInrPaise(ride?.waiting?.billablePaise ?? 0)}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.waitTrack}>
                    <View
                      style={[
                        styles.waitFill,
                        { width: `${Math.max(billable ? 100 : 8, pct)}%`, backgroundColor: barColor },
                      ]}
                    />
                  </View>
                </View>
              );
            })() : null}

            {showPickupOtp || showDropOtp ? (
              <OtpPill
                label={otpStage === 'drop' ? 'DROP OTP' : 'START OTP'}
                code={otpValue}
                refreshing={reissueMutation.isPending}
                onRefresh={() => reissueMutation.mutate(otpStage)}
              />
            ) : null}

            <CaptainRow
              initials={initialsOf(captainName)}
              name={captainName}
              rating={ride?.driver?.rating}
              identityVerified={ride?.driver?.identityVerified === true}
              vehicleLabel={
                ride?.driver?.vehicleModel
                  ? `${ride.driver.vehicleModel} · ${vehicleLabel}`
                  : vehicleLabel
              }
              plate={ride?.driver?.vehicleNumber || 'TS09'}
            />

            <RoutePillHeader
              pickup={ride?.pickup?.label || ride?.pickup?.addressLabel || ride?.pickup?.address || 'Pickup'}
              drop={ride?.drop?.label || ride?.drop?.addressLabel || ride?.drop?.address || 'Drop'}
            />

            <TripMetricsRow
              distanceText={typeof ride?.distanceKm === 'number' ? `${ride.distanceKm.toFixed(1)} km` : '—'}
              timeText={typeof ride?.durationMin === 'number' ? `${Math.round(ride.durationMin)} min` : `${liveEtaMin} min`}
            />

            <RouteFareTrigger
              fareText={farePaise > 0 ? formatInrPaise(farePaise) : 'Locked'}
              metaText={`${String(ride?.paymentMode || 'online').replace(/_/g, ' ').toUpperCase()}${typeof ride?.distanceKm === 'number' ? ` · ${ride.distanceKm.toFixed(1)} km` : ''}${discountPaise > 0 ? ` · −${formatInrPaise(discountPaise)}` : ''}`}
              onPress={() => setDetailsOpen(true)}
            />

            <ActionIconBar
              chatBadgeCount={unreadChatCount}
              onChat={() => {
                setSeenMsgCount(incomingCount);
                if (rideId) router.push(`/ride/chat/${rideId}` as const);
              }}
              onCall={handleMaskedCall}
              onShare={handleShareLiveTrip}
              onSos={() => rideId && router.push(`/ride/sos/${rideId}` as const)}
            />

            {shareLink ? (
              <Text style={styles.safetyLinkNote}>
                Live tracking link active
                {shareLinkExpiryLabel ? ` until ${shareLinkExpiryLabel}` : ''} · expires automatically
              </Text>
            ) : null}

            {ride?.scheduledAt && ride.status === 'scheduled' ? (
              <View style={styles.scheduledBanner} testID="active-scheduled-banner">
                <Text style={styles.scheduledBannerTitle}>
                  Scheduled pickup · {formatScheduledAt(ride.scheduledAt)} IST
                </Text>
                <Text style={styles.scheduledBannerSub}>
                  {scheduledCountdownLabel(ride.scheduledAt)} — a captain will be assigned shortly
                  before pickup.
                  {ride.scheduling?.cancellationDisclosure
                    ? ` ${ride.scheduling.cancellationDisclosure}`
                    : ''}
                </Text>
              </View>
            ) : null}

            {(() => {
              const stopRows = buildScheduledStopsView({
                stops: ride?.stops,
                stopEvents: ride?.stopEvents,
                currentStopIndex: ride?.currentStopIndex,
              });
              if (stopRows.length === 0) return null;
              return (
                <View style={styles.stopsCard} testID="active-stops-card">
                  <Text style={styles.stopsTitle}>
                    Stops ({stopRows.length})
                  </Text>
                  {stopRows.map((stop) => (
                    <View key={stop.key} style={styles.stopRow}>
                      <View
                        style={[
                          styles.stopDot,
                          stop.status === 'departed' && styles.stopDotDone,
                          stop.status === 'arrived' && styles.stopDotCurrent,
                        ]}
                      />
                      <Text style={styles.stopLabel} numberOfLines={1}>
                        {stop.index + 1}. {stop.label}
                      </Text>
                      <Text
                        style={[
                          styles.stopStatus,
                          stop.status === 'departed' && styles.stopStatusDone,
                        ]}
                      >
                        {stop.statusLabel}
                      </Text>
                    </View>
                  ))}
                </View>
              );
            })()}

            {isRental ? (
              <View style={[styles.rentalDeck, rentalClock.isOver && styles.rentalDeckOver]}>
                <View style={styles.rentalHeader}>
                  <Text style={[styles.rentalKicker, rentalClock.isOver && styles.rentalKickerOver]}>
                    HOURLY RENTAL · {rentalPkgLabel}
                  </Text>
                  <View style={styles.rentalHandoverBadge}>
                    <Text style={styles.rentalHandoverText}>
                      {handoverModeLabel(ride?.handoverMode)}
                    </Text>
                  </View>
                </View>

                <View style={styles.rentalStatsRow}>
                  <View style={styles.rentalStatBox}>
                    <Text style={styles.rentalStatLabel}>TIMER</Text>
                    <Text style={[styles.rentalStatVal, rentalClock.isOver && styles.rentalStatOver]}>
                      {rentalClock.started
                        ? `${rentalClock.elapsedLabel} · ${rentalClock.remainingLabel}`
                        : 'Awaiting Start OTP'}
                    </Text>
                  </View>
                </View>

                <View style={styles.rentalOdoRow}>
                  <View style={styles.rentalOdoCell}>
                    <Text style={styles.rentalStatLabel}>START KM</Text>
                    <Text style={styles.rentalOdoVal}>
                      {typeof ride?.odometer?.startKm === 'number' ? `${ride.odometer.startKm} km` : '—'}
                    </Text>
                  </View>
                  <View style={styles.rentalOdoDivider} />
                  <View style={styles.rentalOdoCell}>
                    <Text style={styles.rentalStatLabel}>END KM</Text>
                    <Text style={styles.rentalOdoVal}>
                      {typeof ride?.odometer?.endKm === 'number' ? `${ride.odometer.endKm} km` : '—'}
                    </Text>
                  </View>
                  <View style={styles.rentalOdoDivider} />
                  <View style={styles.rentalOdoCell}>
                    <Text style={styles.rentalStatLabel}>DRIVEN</Text>
                    <Text style={styles.rentalOdoVal}>
                      {typeof ride?.odometer?.drivenKm === 'number' ? `${ride.odometer.drivenKm} km` : '—'}
                    </Text>
                  </View>
                </View>

                {typeof ride?.odometer?.overagePaise === 'number' && ride.odometer.overagePaise > 0 ? (
                  <View style={styles.rentalOverageBar}>
                    <Text style={styles.rentalOverageText}>
                      Overage: {formatInrPaise(ride.odometer.overagePaise)}
                      {ride.odometer.extraKm ? ` · +${ride.odometer.extraKm} km` : ''}
                      {ride.odometer.extraMinutes ? ` · +${ride.odometer.extraMinutes} min` : ''}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {ride?.poolEnabled && (ride?.poolCoRiders?.length ?? 0) > 0 ? (
              <View style={styles.poolActivePill}>
                <Text style={styles.poolActiveText}>
                  Shared Pool · {ride.poolCoRiders!.length} co-rider{ride.poolCoRiders!.length > 1 ? 's' : ''}
                </Text>
              </View>
            ) : null}

            {poolPending && poolRemainingSec > 0 ? (
              <View style={styles.poolCard}>
                <View style={styles.poolHeader}>
                  <Text style={styles.poolTitle}>Co-rider request</Text>
                  <Text style={styles.poolTimer}>{poolRemainingSec}s</Text>
                </View>
                <Text style={styles.poolMeta} numberOfLines={2}>
                  {ride?.poolConsent?.pickupLabel || 'Nearby'} → {ride?.poolConsent?.dropLabel || 'Along route'}
                  {` · +${Number(ride?.poolConsent?.detourKm ?? 0).toFixed(1)} km (${Number(ride?.poolConsent?.detourPct ?? 0).toFixed(0)}%)`}
                </Text>
                <Text style={styles.poolSub}>
                  {ride?.poolConsent?.primaryRebatePaise
                    ? `Earn ${formatInrPaise(ride.poolConsent.primaryRebatePaise)} rebate · Separate OTP & receipt`
                    : 'Mutual consent required · Separate OTP & receipt'}
                </Text>
                <View style={styles.poolTrack}>
                  <View
                    style={[
                      styles.poolTrackFill,
                      { width: `${Math.min(100, Math.round((poolRemainingSec / 20) * 100))}%` },
                    ]}
                  />
                </View>
                <View style={styles.poolActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={poolConsentMutation.isPending}
                    onPress={() => poolConsentMutation.mutate('decline')}
                    style={[styles.poolBtn, styles.poolBtnDecline]}
                  >
                    <Text style={styles.poolDeclineText}>Decline</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={poolConsentMutation.isPending}
                    onPress={() => poolConsentMutation.mutate('accept')}
                    style={[styles.poolBtn, styles.poolBtnAccept]}
                  >
                    <Text style={styles.poolAcceptText}>Accept Co-Rider</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {sheetExpanded ? (
              <>
                <View style={styles.expandedDetails}>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Order ID</Text>
                  <Text style={styles.expVal} selectable>{ride?.rideId || rideId || '—'}</Text>
                </View>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Status</Text>
                  <Text style={styles.expVal}>{String(ride?.status || '—').replace(/_/g, ' ').toUpperCase()}</Text>
                </View>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Payment Mode</Text>
                  <Text style={styles.expVal}>{String(ride?.paymentMode || 'online').replace(/_/g, ' ').toUpperCase()}</Text>
                </View>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Fare before discount</Text>
                  <Text style={styles.expVal}>{formatInrPaise(grossFarePaise)}</Text>
                </View>
                {discountPaise > 0 ? (
                  <View style={styles.expRow}>
                    <Text style={styles.expLabel}>Ride discount</Text>
                    <Text style={styles.expVal}>
                      -{formatInrPaise(discountPaise)} · {discountLabel}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Total payable</Text>
                  <Text style={styles.expVal}>{formatInrPaise(farePaise)}</Text>
                </View>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Pickup</Text>
                  <Text style={styles.expVal} numberOfLines={2}>{ride?.pickup?.label || ride?.pickup?.addressLabel || ride?.pickup?.address || '—'}</Text>
                </View>
                <View style={styles.expRow}>
                  <Text style={styles.expLabel}>Drop</Text>
                  <Text style={styles.expVal} numberOfLines={2}>{ride?.drop?.label || ride?.drop?.addressLabel || ride?.drop?.address || '—'}</Text>
                </View>
              </View>
              </>
            ) : null}

            {canCancel ? (
              <Pressable
                accessibilityRole="button"
                disabled={cancelMutation.isPending}
                onPress={() => setCancelModalOpen(true)}
                style={styles.cancelLink}
              >
                <Text style={styles.cancelText}>
                  {cancelMutation.isPending ? 'Cancelling…' : 'Cancel ride'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
        </ScrollView>
      </Animated.View>

      <RideDetailsModal
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        data={{
          rideId: ride?.rideId || rideId || '—',
          status: String(ride?.status || '—').replace(/_/g, ' ').toUpperCase(),
          vehicleLabel,
          plate: ride?.driver?.vehicleNumber || '—',
          distanceText: `${typeof ride?.distanceKm === 'number' ? `${ride.distanceKm.toFixed(1)} km` : '—'}${typeof ride?.durationMin === 'number' ? ` · ${Math.round(ride.durationMin)} min` : ''}`,
          paymentText: `${String(ride?.paymentMode || 'online').replace(/_/g, ' ').toUpperCase()}${ride?.paymentStatus ? ` (${ride.paymentStatus})` : ''}`,
          pickupLabel:
            ride?.pickup?.label || ride?.pickup?.addressLabel || ride?.pickup?.address || `${pickupCoord.lat.toFixed(5)}, ${pickupCoord.lng.toFixed(5)}`,
          dropLabel:
            ride?.drop?.label || ride?.drop?.addressLabel || ride?.drop?.address || `${dropCoord.lat.toFixed(5)}, ${dropCoord.lng.toFixed(5)}`,
          captainName,
          rating: ride?.driver?.rating,
          identityVerified: ride?.driver?.identityVerified === true,
          vehicleModel: ride?.driver?.vehicleModel,
          lineItems: ride?.lineItems,
          fareBreakdown: ride?.fareBreakdown,
          totalPaise: farePaise,
          fareBeforeDiscountPaise: grossFarePaise,
          discountPaise,
          discountLabel,
          fallbackFareRows,
          paymentSplit: {
            bookingPaymentMode: ride?.bookingPaymentMode,
            split: ride?.split ?? null,
            companyCollectPaise: ride?.companyCollectPaise,
            pilotDirectPaise: ride?.pilotDirectPaise,
            pilotWalletCreditPaise: ride?.pilotWalletCreditPaise,
            companyShareStatus: ride?.companyShareStatus,
            totalChargePaise: ride?.fare?.totalChargePaise,
            totalPayablePaise: farePaise,
            discountAppliedPaise: discountPaise,
            status: ride?.paymentStatus,
          },
        }}
      />

      <CancelRideModal
        visible={cancelModalOpen}
        loading={cancelMutation.isPending}
        title="Cancel this ride?"
        policyNote="Cancellation fees depend on ride stage and zone policy. Any applicable fee is calculated by the server before refund; Pass free-cancellation benefits apply automatically."
        onClose={() => setCancelModalOpen(false)}
        onConfirm={(payload) =>
          cancelMutation.mutate({
            ...payload,
            idempotencyKey: newIdempotencyKey(),
          })
        }
      />

      <NoticeModal
        visible={Boolean(notice)}
        tone="info"
        title={notice?.title ?? ''}
        message={notice?.message ?? ''}
        onClose={() => setNotice(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  splitSummary: { marginTop: 8 },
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
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  connChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(4, 20, 14, 0.88)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  connDot: { width: 6, height: 6, borderRadius: 3 },
  connText: { color: '#FFFFFF', fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5 },
  sosChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    ...elevation.floating,
  },
  sosText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  recenterBtn: {
    position: 'absolute',
    right: spacing.pageMargin,
    bottom: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.97 }] },
  sheet: {
    maxHeight: '62%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderColor: '#E6ECE8',
    paddingHorizontal: 12,
    paddingTop: 4,
    ...elevation.floating,
  },
  grabberHit: { alignItems: 'center', justifyContent: 'center', paddingVertical: 5 },
  grabber: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  scrollExpanded: { paddingBottom: 16 },
  loadingSkeleton: { gap: 10, paddingVertical: 6 },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    alignItems: 'center',
  },
  errorText: { fontFamily: fonts.bold, fontSize: 13, color: '#991B1B', textAlign: 'center' },
  errorBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: radii.full,
    backgroundColor: '#005D42',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBtnText: { fontFamily: fonts.extrabold, fontSize: 13, color: '#FFFFFF' },
  waitingBar: {
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 5,
  },
  waitingRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  waitTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(0,93,66,0.12)',
    overflow: 'hidden',
  },
  waitFill: {
    height: 3,
    borderRadius: 2,
  },
  waitingBarBillable: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  waitingText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#005D42', flex: 1 },
  waitingTextBillable: { color: '#991B1B' },
  waitingAmt: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#B91C1C',
    fontVariant: ['tabular-nums'],
  },
  sheetBody: { gap: 5 },
  safetyLinkNote: { fontFamily: fonts.medium, fontSize: 10.5, color: '#047857', textAlign: 'center' },
  netBanner: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
    ...elevation.floating,
  },
  netBannerText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: '#92400E',
    lineHeight: 15,
  },
  netRetryBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE68A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  netRetryText: { fontFamily: fonts.bold, fontSize: 11, color: '#92400E' },
  expandedDetails: {
    backgroundColor: '#F6F8F7',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 9,
    gap: 4,
  },
  expRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  expLabel: { fontFamily: fonts.semibold, fontSize: 11, color: '#4F5E57' },
  expVal: { fontFamily: fonts.bold, fontSize: 11.5, color: '#0B1712', flex: 1, textAlign: 'right' },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  headline: { fontFamily: fonts.extrabold, fontSize: 15, color: '#0B1712', letterSpacing: -0.3 },
  scheduledBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.lg,
    padding: 12,
    gap: 4,
  },
  scheduledBannerTitle: { fontFamily: fonts.extrabold, color: '#065F46', fontSize: 13.5 },
  scheduledBannerSub: { fontFamily: fonts.medium, color: '#047857', fontSize: 12, lineHeight: 17 },
  stopsCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    borderRadius: radii.lg,
    padding: 12,
    gap: 8,
  },
  stopsTitle: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 13.5 },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  stopDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: p.outlineVariant,
  },
  stopDotDone: { backgroundColor: '#059669' },
  stopDotCurrent: { backgroundColor: '#D97706' },
  stopLabel: { flex: 1, fontFamily: fonts.semibold, color: p.onSurface, fontSize: 13 },
  stopStatus: { fontFamily: fonts.bold, color: p.onSurfaceVariant, fontSize: 11.5 },
  stopStatusDone: { color: '#047857' },
  subtitle: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  etaBadge: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  etaInline: { fontFamily: fonts.bold, fontSize: 12, color: '#6E7A73', fontVariant: ['tabular-nums'] },
  etaText: { fontFamily: fonts.extrabold, fontSize: 11.5, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  cancelLink: { alignSelf: 'center', paddingTop: 0 },
  cancelText: { fontFamily: fonts.bold, color: '#DC2626', fontSize: 11.5 },
  poolActivePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  poolActiveText: { fontFamily: fonts.bold, fontSize: 11, color: '#065F46' },
  poolCard: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    gap: 6,
  },
  poolHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  poolTitle: { fontFamily: fonts.extrabold, fontSize: 13, color: '#065F46' },
  poolTimer: { fontFamily: fonts.extrabold, fontSize: 12, color: '#B45309', fontVariant: ['tabular-nums'] },
  poolMeta: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#14532D' },
  poolSub: { fontFamily: fonts.medium, fontSize: 10.5, color: '#166534' },
  poolTrack: { height: 4, borderRadius: 2, backgroundColor: '#DCFCE7', overflow: 'hidden' },
  poolTrackFill: { height: 4, borderRadius: 2, backgroundColor: '#16A34A' },
  poolActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  poolBtn: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  poolBtnDecline: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' },
  poolBtnAccept: { backgroundColor: '#15803D' },
  poolDeclineText: { fontFamily: fonts.bold, fontSize: 12, color: '#334155' },
  poolAcceptText: { fontFamily: fonts.extrabold, fontSize: 12, color: '#FFFFFF' },
  rentalDeck: {
    backgroundColor: '#F0FDFA',
    borderColor: '#5EEAD4',
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    gap: 7,
  },
  rentalDeckOver: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
  },
  rentalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rentalKicker: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#0F766E',
    letterSpacing: 0.4,
    flex: 1,
  },
  rentalKickerOver: { color: '#B45309' },
  rentalHandoverBadge: {
    backgroundColor: '#FFFFFF',
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  rentalHandoverText: { fontFamily: fonts.bold, fontSize: 10, color: '#115E59' },
  rentalStatsRow: { flexDirection: 'row', alignItems: 'center' },
  rentalStatBox: { flex: 1, gap: 1 },
  rentalStatLabel: { fontFamily: fonts.extrabold, fontSize: 9, color: '#64748B', letterSpacing: 0.5 },
  rentalStatVal: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  rentalStatOver: { color: '#B45309' },
  rentalOdoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    paddingVertical: 6,
  },
  rentalOdoCell: { flex: 1, alignItems: 'center', gap: 1 },
  rentalOdoVal: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  rentalOdoDivider: { width: 1, height: 22, backgroundColor: '#CCFBF1' },
  rentalOverageBar: {
    backgroundColor: '#FEF3C7',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  rentalOverageText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#92400E',
    fontVariant: ['tabular-nums'],
  },
});
