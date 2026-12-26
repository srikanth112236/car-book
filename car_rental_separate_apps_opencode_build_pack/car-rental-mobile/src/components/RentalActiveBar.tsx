import { useQuery } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import { ChevronDown, ChevronUp, Clock, Gauge, Navigation, RefreshCw, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { useSession } from '../auth/SessionContext';
import {
  RENTAL_REQUEST_TTL_MS,
  computeRentalClock,
  dismissNotFoundRental,
  formatCountdown,
  getRentalRequestDraft,
  handoverModeLabel,
  isNotFoundRentalDismissed,
  type HandoverMode,
  type RentalOdometer,
  type RentalSnapshot,
  type RentalTimer,
} from '../lib/rental';
import { colors, elevation, fonts, radii } from '../theme/tokens';

const p = colors.light;

type ActiveRentalSummary = {
  rideId: string;
  status: string;
  rideType?: string;
  createdAt?: string;
  startedAt?: string;
  vehicleClass?: string;
  pickup?: { lat?: number; lng?: number; addressLabel?: string };
  drop?: { lat?: number; lng?: number; addressLabel?: string };
  handoverMode?: HandoverMode;
  odometer?: RentalOdometer;
  rentalTimer?: RentalTimer;
  rentalSnapshot?: RentalSnapshot;
};

const ACTIVE_STATUSES = new Set([
  'searching',
  'searching_driver',
  'requested',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
]);

const NOT_FOUND_STATUSES = new Set(['no_driver_found', 'cancelled_by_driver', 'expired']);
const NOT_FOUND_WINDOW_MS = 15 * 60 * 1000;

export function RentalActiveBar() {
  const { user, ready } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [, setDismissTick] = useState(0);

  const hiddenRoute =
    !pathname ||
    pathname === '/' ||
    pathname.startsWith('/(auth)') ||
    pathname.startsWith('/ride/active') ||
    pathname.startsWith('/ride/payment') ||
    pathname.startsWith('/ride/receipt') ||
    pathname.startsWith('/ride/searching') ||
    pathname.startsWith('/ride/rental-request');

  const enabled = Boolean(ready && user && !hiddenRoute);

  const { data: activeRide } = useQuery<ActiveRentalSummary | null>({
    queryKey: ['customer-active-rental-bar'],
    enabled,
    refetchInterval: enabled ? 6_000 : false,
    staleTime: 3_000,
    queryFn: async () => {
      const raw = await api<any>('/portal/rides?limit=10').catch(() => []);
      const rows: ActiveRentalSummary[] = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.rows)
          ? raw.rows
          : Array.isArray(raw?.items)
            ? raw.items
            : Array.isArray(raw?.rides)
              ? raw.rides
              : [];
      const active = rows.find((r) => r && ACTIVE_STATUSES.has(String(r.status || '').toLowerCase()));
      if (active) return active;
      // Surface recent expired/unmatched rental so user can rebook from any screen.
      const recentMissedRental = rows.find((r) => {
        if (!r || r.rideType !== 'rental') return false;
        const s = String(r.status || '').toLowerCase();
        if (!NOT_FOUND_STATUSES.has(s)) return false;
        if (isNotFoundRentalDismissed(r.rideId)) return false;
        const createdMs = r.createdAt ? new Date(r.createdAt).getTime() : 0;
        return createdMs > 0 && Date.now() - createdMs <= NOT_FOUND_WINDOW_MS;
      });
      return recentMissedRental ?? null;
    },
  });

  const normalizedStatus = String(activeRide?.status || '').toLowerCase();
  const isWaitingRequest =
    activeRide?.rideType === 'rental' &&
    (normalizedStatus === 'searching' ||
      normalizedStatus === 'searching_driver' ||
      normalizedStatus === 'requested');
  const isMissedRental =
    activeRide?.rideType === 'rental' &&
    NOT_FOUND_STATUSES.has(normalizedStatus) &&
    !isNotFoundRentalDismissed(activeRide?.rideId);
  const isRentalActive = Boolean(
    enabled &&
      activeRide?.rideId &&
      activeRide.rideType === 'rental' &&
      (ACTIVE_STATUSES.has(normalizedStatus) || isMissedRental),
  );

  useEffect(() => {
    if (!isRentalActive) return;
    const t = setInterval(() => setNowMs(Date.now()), isWaitingRequest ? 1000 : 5000);
    return () => clearInterval(t);
  }, [isRentalActive, isWaitingRequest]);

  if (!isRentalActive || !activeRide) return null;

  const draft = getRentalRequestDraft(activeRide.rideId);
  const createdMs = activeRide.createdAt
    ? new Date(activeRide.createdAt).getTime()
    : draft?.createdAtMs ?? nowMs;
  const requestRemainingMs = Math.max(0, createdMs + RENTAL_REQUEST_TTL_MS - nowMs);
  const isBookedAwaitingStart =
    !isWaitingRequest && !isMissedRental && normalizedStatus !== 'in_progress';

  const includedMinutes = Number(
    activeRide.rentalSnapshot?.includedMinutes ??
      Number(activeRide.rentalSnapshot?.includedHours ?? 1) * 60,
  );
  const clock = computeRentalClock({
    timer: activeRide.rentalTimer,
    startedAt: activeRide.startedAt,
    includedMinutes,
    nowMs,
  });
  const pkgLabel =
    activeRide.rentalSnapshot?.label ||
    `${activeRide.rentalSnapshot?.includedHours ?? 1}h / ${activeRide.rentalSnapshot?.includedKm ?? 10}km`;
  const onTabs =
    pathname.includes('/(tabs)') ||
    pathname === '/home' ||
    pathname === '/services' ||
    pathname === '/history' ||
    pathname === '/account';
  const bottomOffset = (onTabs ? 68 : 12) + Math.max(insets.bottom, 6);

  const openRebook = () => {
    setExpanded(false);
    dismissNotFoundRental(activeRide.rideId);
    const pickupLat =
      activeRide.pickup?.lat !== undefined ? String(activeRide.pickup.lat) : draft?.pickupLat || '';
    const pickupLng =
      activeRide.pickup?.lng !== undefined ? String(activeRide.pickup.lng) : draft?.pickupLng || '';
    const pickupLabel = activeRide.pickup?.addressLabel || draft?.pickupLabel || '';
    const dropLat =
      activeRide.drop?.lat !== undefined ? String(activeRide.drop.lat) : draft?.dropLat || '';
    const dropLng =
      activeRide.drop?.lng !== undefined ? String(activeRide.drop.lng) : draft?.dropLng || '';
    const dropLabel = activeRide.drop?.addressLabel || draft?.dropLabel || '';
    router.push({
      pathname: '/ride/rentals',
      params: {
        ...(pickupLat && pickupLng ? { pickupLat, pickupLng, pickupLabel } : {}),
        ...(dropLat && dropLng && dropLabel ? { dropLat, dropLng, dropLabel } : {}),
        vehicleClass: activeRide.vehicleClass || draft?.vehicleClass || 'CAB_ECONOMY',
        rentalPackageCode:
          activeRide.rentalSnapshot?.packageCode || draft?.rentalPackageCode || '2H_20KM',
        handoverMode: activeRide.handoverMode || draft?.handoverMode || 'owner_delivers',
      },
    });
  };

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <View style={[styles.bar, (clock.isOver || isMissedRental) && styles.barOver]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Minimize active rental bar' : 'Expand active rental bar'}
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.headerRow}
        >
          <View style={[styles.dot, (clock.isOver || isMissedRental) && styles.dotOver]} />
          <View style={styles.titleBlock}>
            <Text style={styles.kicker}>
              {isMissedRental
                ? 'RENTAL NOT FOUND'
                : isWaitingRequest
                  ? `RENTAL REQUEST · ${pkgLabel}`
                  : `HOURLY RENTAL · ${pkgLabel}`}
            </Text>
            <Text style={styles.timerText}>
              {isMissedRental
                ? 'No pilot accepted · Tap to rebook'
                : isWaitingRequest
                  ? `Waiting for pilot · ${formatCountdown(requestRemainingMs)}`
                  : clock.started
                    ? `${clock.elapsedLabel} · ${clock.remainingLabel}`
                    : isBookedAwaitingStart
                      ? 'Booked · Awaiting Start OTP'
                      : 'Active rental'}
            </Text>
          </View>
          {isMissedRental ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss rental notice"
              onPress={() => {
                dismissNotFoundRental(activeRide.rideId);
                setDismissTick((n) => n + 1);
              }}
              style={styles.chevronBtn}
            >
              <X color="#FFFFFF" size={15} strokeWidth={2.5} />
            </Pressable>
          ) : null}
          <View style={styles.chevronBtn}>
            {expanded ? (
              <ChevronDown color="#FFFFFF" size={16} strokeWidth={2.5} />
            ) : (
              <ChevronUp color="#FFFFFF" size={16} strokeWidth={2.5} />
            )}
          </View>
        </Pressable>

        {expanded ? (
          <View style={styles.details}>
            <View style={styles.metaRow}>
              <View style={styles.metaItem}>
                <Clock color="#A7F3D0" size={13} strokeWidth={2.4} />
                <Text style={styles.metaText}>
                  {handoverModeLabel(activeRide.handoverMode || draft?.handoverMode)}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Gauge color="#A7F3D0" size={13} strokeWidth={2.4} />
                <Text style={styles.metaText}>
                  {isMissedRental
                    ? 'Same details saved'
                    : isWaitingRequest
                      ? 'Opted-in pilots notified'
                      : typeof activeRide.odometer?.startKm === 'number'
                        ? `Start ${activeRide.odometer.startKm} km`
                        : 'Odo pending'}
                </Text>
              </View>
            </View>
            {isMissedRental ? (
              <Pressable accessibilityRole="button" onPress={openRebook} style={styles.openBtn}>
                <RefreshCw color="#064E3B" size={14} strokeWidth={2.6} />
                <Text style={styles.openBtnText}>Rebook Same Details</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setExpanded(false);
                  if (isWaitingRequest) {
                    router.push({
                      pathname: '/ride/rental-request',
                      params: { rideId: activeRide.rideId },
                    });
                  } else {
                    router.push({
                      pathname: '/ride/active',
                      params: { rideId: activeRide.rideId },
                    });
                  }
                }}
                style={styles.openBtn}
              >
                <Navigation color="#064E3B" size={14} strokeWidth={2.6} />
                <Text style={styles.openBtnText}>
                  {isWaitingRequest ? 'View Request Status' : 'Open Active Rental'}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 90,
  },
  bar: {
    backgroundColor: '#064E3B',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...elevation.floating,
  },
  barOver: {
    backgroundColor: '#78350F',
    borderColor: '#F59E0B',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#34D399',
  },
  dotOver: {
    backgroundColor: '#FBBF24',
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  kicker: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    color: '#A7F3D0',
    letterSpacing: 0.6,
  },
  timerText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  chevronBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  details: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.16)',
    gap: 8,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#ECFDF5',
  },
  openBtn: {
    height: 36,
    borderRadius: radii.md,
    backgroundColor: '#D1FAE5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  openBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: p.primary,
  },
});
