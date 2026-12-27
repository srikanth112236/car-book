import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  Minimize2,
  Navigation,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../../api/client';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import {
  RENTAL_REQUEST_TTL_MS,
  formatCountdown,
  getRentalRequestDraft,
  handoverModeLabel,
  type HandoverMode,
  type RentalSnapshot,
} from '../../lib/rental';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

type RentalRideResponse = {
  rideId: string;
  status: string;
  rideType?: string;
  createdAt?: string;
  handoverMode?: HandoverMode;
  rentalSnapshot?: RentalSnapshot;
  pickup?: { addressLabel?: string; lat?: number; lng?: number };
  drop?: { addressLabel?: string; lat?: number; lng?: number };
  vehicleClass?: string;
  fare?: { totalChargePaise?: number };
  fareSnapshot?: { totalChargePaise?: number };
  driver?: {
    displayName?: string;
    vehicleNumber?: string;
    vehicleModel?: string;
    rating?: number;
    identityVerified?: boolean;
  };
  pickupOtp?: string;
};

const BOOKED_STATUSES = new Set([
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
  'completed',
]);

const NOT_FOUND_STATUSES = new Set([
  'no_driver_found',
  'cancelled_by_driver',
  'cancelled_by_customer',
  'expired',
]);

function formatInr(paise?: number): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise) || paise <= 0) return '—';
  return formatInrPaise(paise);
}

export default function RentalRequestScreen() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{
    rideId?: string;
    handoverMode?: string;
    vehicleClass?: string;
    rentalPackageCode?: string;
    pkgLabel?: string;
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
    totalPaise?: string;
  }>();

  const rideId = String(params.rideId || '');
  const draft = getRentalRequestDraft(rideId);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timedOutLocally, setTimedOutLocally] = useState(false);
  const autoExpiredRef = useRef(false);
  const pulse = useMemo(() => new Animated.Value(1), []);

  const { data: ride } = useQuery<RentalRideResponse | null>({
    queryKey: ['rental-request-status', rideId],
    enabled: Boolean(rideId),
    refetchInterval: (query) => {
      const s = String(query.state.data?.status || '').toLowerCase();
      if (BOOKED_STATUSES.has(s) || NOT_FOUND_STATUSES.has(s)) return false;
      return 3_000;
    },
    staleTime: 1_500,
    queryFn: async () => {
      if (!rideId) return null;
      return api<RentalRideResponse>(`/portal/rides/${encodeURIComponent(rideId)}`);
    },
  });

  const status = String(ride?.status || 'searching').toLowerCase();
  const isBooked = BOOKED_STATUSES.has(status);
  const isCancelledByUser = status === 'cancelled_by_customer';
  const isNotFound = !isBooked && (NOT_FOUND_STATUSES.has(status) || timedOutLocally);
  const isWaiting = !isBooked && !isNotFound;

  const anchorCreatedMs = useMemo(() => {
    if (ride?.createdAt) {
      const parsed = new Date(ride.createdAt).getTime();
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return draft?.createdAtMs ?? nowMs;
  }, [ride?.createdAt, draft?.createdAtMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const remainingMs = Math.max(0, anchorCreatedMs + RENTAL_REQUEST_TTL_MS - nowMs);
  const progressRatio = Math.min(1, Math.max(0, remainingMs / RENTAL_REQUEST_TTL_MS));

  useEffect(() => {
    if (!isWaiting) return;
    const t = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [isWaiting]);

  useEffect(() => {
    if (!isWaiting) return;
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.08, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [isWaiting, pulse]);

  const cancelMutation = useMutation({
    mutationFn: (reasonCode: string) =>
      api(`/portal/rides/${encodeURIComponent(rideId)}/cancel`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { reasonCode },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      qc.invalidateQueries({ queryKey: ['rental-request-status', rideId] });
    },
  });

  useEffect(() => {
    if (!isWaiting || remainingMs > 0 || autoExpiredRef.current || !rideId) return;
    autoExpiredRef.current = true;
    setTimedOutLocally(true);
    cancelMutation.mutate('rental_request_timeout');
  }, [isWaiting, remainingMs, rideId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isBooked) {
      qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
    }
  }, [isBooked, qc]);

  const resolvedPickupLabel =
    ride?.pickup?.addressLabel || params.pickupLabel || draft?.pickupLabel || 'Selected pickup';
  const resolvedDropLabel =
    ride?.drop?.addressLabel || params.dropLabel || draft?.dropLabel || '';
  const resolvedPkgLabel =
    ride?.rentalSnapshot?.label || params.pkgLabel || draft?.pkgLabel || 'Hourly Package';
  const resolvedHandover: HandoverMode =
    ride?.handoverMode ||
    (params.handoverMode === 'customer_pickup' ? 'customer_pickup' : undefined) ||
    draft?.handoverMode ||
    'owner_delivers';
  const resolvedTotalPaise =
    ride?.fare?.totalChargePaise ??
    ride?.fareSnapshot?.totalChargePaise ??
    (params.totalPaise ? Number(params.totalPaise) : draft?.totalPaise);

  const handleMinimizeToBackground = () => {
    qc.invalidateQueries({ queryKey: ['customer-active-rental-bar'] });
    qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
    router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } });
  };

  const handleRebookSameDetails = () => {
    const pickupLat =
      ride?.pickup?.lat !== undefined ? String(ride.pickup.lat) : params.pickupLat || draft?.pickupLat || '';
    const pickupLng =
      ride?.pickup?.lng !== undefined ? String(ride.pickup.lng) : params.pickupLng || draft?.pickupLng || '';
    const dropLat =
      ride?.drop?.lat !== undefined ? String(ride.drop.lat) : params.dropLat || draft?.dropLat || '';
    const dropLng =
      ride?.drop?.lng !== undefined ? String(ride.drop.lng) : params.dropLng || draft?.dropLng || '';

    router.replace({
      pathname: '/ride/rentals',
      params: {
        ...(pickupLat && pickupLng ? { pickupLat, pickupLng, pickupLabel: resolvedPickupLabel } : {}),
        ...(dropLat && dropLng && resolvedDropLabel
          ? { dropLat, dropLng, dropLabel: resolvedDropLabel }
          : {}),
        vehicleClass: ride?.vehicleClass || params.vehicleClass || draft?.vehicleClass || 'CAB_ECONOMY',
        rentalPackageCode:
          ride?.rentalSnapshot?.packageCode || params.rentalPackageCode || draft?.rentalPackageCode || '2H_20KM',
        handoverMode: resolvedHandover,
      },
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue in background"
          onPress={handleMinimizeToBackground}
          style={styles.iconBtn}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.4} />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerKicker}>{t('hourlyRentalRequest')}</Text>
          <Text style={styles.headerTitle}>{resolvedPkgLabel}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Minimize to floating bar"
          onPress={handleMinimizeToBackground}
          style={styles.iconBtn}
        >
          <Minimize2 color={p.onSurface} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isWaiting ? (
          <View style={styles.statusCard}>
            <Animated.View style={[styles.pulseCircle, { transform: [{ scale: pulse }] }]}>
              <Clock color="#065F46" size={34} strokeWidth={2.2} />
            </Animated.View>
            <Text style={styles.statusTitle}>Request Sent to Pilots</Text>
            <Text style={styles.statusSub}>
              Waiting for an opted-in hourly rental pilot to confirm. You can stay here or continue
              in the background — we will notify you either way.
            </Text>

            <View style={styles.countdownBox}>
              <Text style={styles.countdownLabel}>RESPONSE WINDOW</Text>
              <Text style={styles.countdownValue}>{formatCountdown(remainingMs)}</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.round(progressRatio * 100)}%` }]} />
              </View>
            </View>
          </View>
        ) : null}

        {isBooked ? (
          <View style={[styles.statusCard, styles.bookedCard]}>
            <View style={styles.bookedIconWrap}>
              <CheckCircle2 color="#065F46" size={38} strokeWidth={2.3} />
            </View>
            <Text style={styles.statusTitle}>Hourly Rental Booked!</Text>
            <Text style={styles.statusSub}>
              {ride?.driver?.displayName
                ? `${ride.driver.displayName} confirmed your rental.`
                : 'An opted-in rental pilot confirmed your request.'}
            </Text>

            {ride?.driver ? (
              <View style={styles.driverStrip}>
                <View style={styles.driverInfo}>
                  <Text style={styles.driverName}>{ride.driver.displayName || 'Rental Pilot'}</Text>
                  {ride.driver.identityVerified === true ? (
                    <View style={styles.verifiedPill} accessibilityLabel="Verified Pilot">
                      <ShieldCheck color="#047857" size={11} strokeWidth={2.6} />
                      <Text style={styles.verifiedText}>Verified Pilot</Text>
                    </View>
                  ) : null}
                  <Text style={styles.driverVehicle}>
                    {[ride.driver.vehicleModel, ride.driver.vehicleNumber].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {ride.pickupOtp ? (
                  <View style={styles.otpChip}>
                    <Text style={styles.otpChipLabel}>OTP</Text>
                    <Text style={styles.otpChipValue}>{ride.pickupOtp}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {isNotFound ? (
          <View style={[styles.statusCard, styles.notFoundCard]}>
            <View style={styles.notFoundIconWrap}>
              <XCircle color="#9A3412" size={38} strokeWidth={2.3} />
            </View>
            <Text style={styles.statusTitle}>
              {isCancelledByUser ? 'Request Cancelled' : 'No Rental Pilot Found'}
            </Text>
            <Text style={styles.statusSub}>
              {isCancelledByUser
                ? 'Your hourly rental request was cancelled. You can rebook instantly with the same details.'
                : 'No opted-in pilot accepted within 3 minutes. Rebook with the same details to send a fresh request.'}
            </Text>
          </View>
        ) : null}

        <View style={styles.summaryCard}>
          <Text style={styles.summaryHeading}>REQUEST SUMMARY</Text>
          <View style={styles.summaryRow}>
            <MapPin color="#065F46" size={16} strokeWidth={2.3} />
            <Text style={styles.summaryText} numberOfLines={2}>
              Pickup: {resolvedPickupLabel}
            </Text>
          </View>
          {resolvedDropLabel ? (
            <View style={styles.summaryRow}>
              <Navigation color={p.onSurfaceVariant} size={15} strokeWidth={2.2} />
              <Text style={styles.summaryText} numberOfLines={2}>
                Drop: {resolvedDropLabel}
              </Text>
            </View>
          ) : null}
          <View style={styles.metaGrid}>
            <View style={styles.metaTile}>
              <Text style={styles.metaLabel}>HANDOVER</Text>
              <Text style={styles.metaValue}>{handoverModeLabel(resolvedHandover)}</Text>
            </View>
            <View style={styles.metaTile}>
              <Text style={styles.metaLabel}>PACKAGE FARE</Text>
              <Text style={styles.metaValue}>{formatInr(resolvedTotalPaise)}</Text>
            </View>
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        {isWaiting ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={handleMinimizeToBackground}
              style={styles.primaryBtn}
            >
              <Minimize2 color="#FFFFFF" size={17} strokeWidth={2.3} />
              <Text style={styles.primaryBtnText}>Continue in Background</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={cancelMutation.isPending}
              onPress={() => cancelMutation.mutate('customer_cancelled_rental_request')}
              style={styles.secondaryBtn}
            >
              {cancelMutation.isPending ? (
                <ActivityIndicator color="#9A3412" size="small" />
              ) : (
                <Text style={styles.cancelText}>Cancel Request</Text>
              )}
            </Pressable>
          </>
        ) : null}

        {isBooked ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                router.replace({ pathname: '/ride/active', params: { rideId } })
              }
              style={styles.primaryBtn}
            >
              <Navigation color="#FFFFFF" size={17} strokeWidth={2.3} />
              <Text style={styles.primaryBtnText}>Open Active Rental</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={handleMinimizeToBackground}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>Minimize to Bar</Text>
            </Pressable>
          </>
        ) : null}

        {isNotFound ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={handleRebookSameDetails}
              style={styles.primaryBtn}
            >
              <RefreshCw color="#FFFFFF" size={17} strokeWidth={2.3} />
              <Text style={styles.primaryBtnText}>Rebook with Same Details</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={handleMinimizeToBackground}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>Back to Home</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#F3F7F6',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: p.outlineVariant,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    alignItems: 'center',
    gap: 1,
  },
  headerKicker: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#065F46',
  },
  headerTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: p.onSurface,
  },
  scroll: {
    padding: spacing.md,
    gap: 14,
  },
  statusCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    ...elevation.floating,
  },
  bookedCard: {
    borderColor: '#10B981',
    backgroundColor: '#ECFDF5',
  },
  notFoundCard: {
    borderColor: '#FDBA74',
    backgroundColor: '#FFF7ED',
  },
  pulseCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  bookedIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  notFoundIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FED7AA',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  statusTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 19,
    color: p.onSurface,
    textAlign: 'center',
  },
  statusSub: {
    marginTop: 6,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    lineHeight: 19,
    color: p.onSurfaceVariant,
    textAlign: 'center',
  },
  countdownBox: {
    width: '100%',
    marginTop: 18,
    backgroundColor: '#F0FDF4',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  countdownLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#065F46',
  },
  countdownValue: {
    fontFamily: fonts.extrabold,
    fontSize: 32,
    color: '#064E3B',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D1FAE5',
    overflow: 'hidden',
    marginTop: 4,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#059669',
  },
  driverStrip: {
    width: '100%',
    marginTop: 16,
    padding: 12,
    borderRadius: radii.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  driverInfo: {
    flex: 1,
    gap: 2,
  },
  driverName: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: p.onSurface,
  },
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 3,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.full,
    marginTop: 2,
  },
  verifiedText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#047857', letterSpacing: 0.1 },
  driverVehicle: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurfaceVariant,
  },
  otpChip: {
    backgroundColor: '#064E3B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
    alignItems: 'center',
  },
  otpChipLabel: {
    fontFamily: fonts.bold,
    fontSize: 9,
    color: '#A7F3D0',
    letterSpacing: 0.6,
  },
  otpChipValue: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    gap: 10,
  },
  summaryHeading: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: p.onSurfaceVariant,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  summaryText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: p.onSurface,
    lineHeight: 19,
  },
  metaGrid: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  metaTile: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: radii.md,
    padding: 10,
    gap: 2,
  },
  metaLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.5,
  },
  metaValue: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onSurface,
  },
  footer: {
    padding: spacing.md,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: p.outlineVariant,
    gap: 10,
  },
  primaryBtn: {
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: '#064E3B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  secondaryBtn: {
    height: 44,
    borderRadius: radii.lg,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onSurface,
  },
  cancelText: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: '#9A3412',
  },
});
