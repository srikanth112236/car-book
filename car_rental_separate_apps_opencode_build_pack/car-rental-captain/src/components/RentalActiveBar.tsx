import { useQuery } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import { ChevronDown, ChevronUp, Clock, Gauge, Navigation } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import {
  computeRentalClock,
  type HandoverMode,
  type RentalOdometer,
  type RentalSnapshot,
  type RentalTimer,
} from '../api/rental';
import { useSession } from '../auth/SessionContext';
import { colors, elevation, fonts, radii } from '../theme/tokens';

const p = colors.light;

type ActiveRentalSummary = {
  rideId: string;
  status: string;
  rideType?: string;
  startedAt?: string;
  handoverMode?: HandoverMode;
  odometer?: RentalOdometer;
  rentalTimer?: RentalTimer;
  rentalSnapshot?: RentalSnapshot;
};

const TERMINAL_STATUSES = new Set(['completed', 'cancelled', 'expired', 'closed']);

export function RentalActiveBar() {
  const { rider, ready } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isAuthScreen = pathname?.startsWith('/(auth)') || pathname === '/';
  const isActiveRideScreen = pathname === '/active-ride';
  const enabled = Boolean(ready && rider && !isAuthScreen && !isActiveRideScreen);

  const { data: ride } = useQuery({
    queryKey: ['captain-active-rental-bar'],
    enabled,
    refetchInterval: enabled ? 10000 : false,
    queryFn: () => api<ActiveRentalSummary>('/rider/rides/active').catch(() => null),
  });

  const isRentalActive = Boolean(
    enabled &&
      ride?.rideId &&
      ride.rideType === 'rental' &&
      !TERMINAL_STATUSES.has(String(ride.status || '').toLowerCase()),
  );

  useEffect(() => {
    if (!isRentalActive) return;
    const t = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(t);
  }, [isRentalActive]);

  if (!isRentalActive || !ride) return null;

  const includedMinutes = Number(
    ride.rentalSnapshot?.includedMinutes ?? Number(ride.rentalSnapshot?.includedHours ?? 1) * 60,
  );
  const clock = computeRentalClock({
    timer: ride.rentalTimer,
    startedAt: ride.startedAt,
    includedMinutes,
    nowMs,
  });
  const pkgLabel =
    ride.rentalSnapshot?.label ||
    `${ride.rentalSnapshot?.includedHours ?? 1}h / ${ride.rentalSnapshot?.includedKm ?? 10}km`;
  const onTabs = pathname?.includes('/(tabs)') || pathname === '/home' || pathname === '/earnings' || pathname === '/profile';
  const bottomOffset = (onTabs ? 68 : 12) + Math.max(insets.bottom, 6);

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <View style={[styles.bar, clock.isOver && styles.barOver]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Minimize active rental bar' : 'Expand active rental bar'}
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.headerRow}
        >
          <View style={[styles.dot, clock.isOver && styles.dotOver]} />
          <View style={styles.titleBlock}>
            <Text style={styles.kicker}>HOURLY RENTAL · {pkgLabel}</Text>
            <Text style={styles.timerText}>
              {clock.started ? `${clock.elapsedLabel} · ${clock.remainingLabel}` : 'Awaiting Start OTP'}
            </Text>
          </View>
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
                  {ride.handoverMode === 'customer_pickup' ? 'Customer Pickup' : 'Owner Delivers'}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Gauge color="#A7F3D0" size={13} strokeWidth={2.4} />
                <Text style={styles.metaText}>
                  {typeof ride.odometer?.startKm === 'number'
                    ? `Start ${ride.odometer.startKm} km`
                    : 'Odo pending'}
                </Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setExpanded(false);
                router.push({ pathname: '/active-ride', params: { rideId: ride.rideId } });
              }}
              style={styles.openBtn}
            >
              <Navigation color="#064E3B" size={14} strokeWidth={2.6} />
              <Text style={styles.openBtnText}>Open Rental Ride</Text>
            </Pressable>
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
