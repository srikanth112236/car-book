import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeftRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { ScreenHeader } from '../components/ScreenHeader';
import { SkeletonBlock } from '../components/Skeleton';
import { PrimaryButton, SecondaryButton, StatusPill } from '../components/ui/Primitives';
import {
  fetchLastRoute,
  scheduleRideIn15,
  type ScheduledRideResponse,
} from '../lib/engagement';
import {
  buildRebookConfirmParams,
  buildRebookSummary,
  buildScheduleRidePayload,
  quickScheduleAt,
  type RebookMode,
} from '../lib/engagement-view';
import { formatScheduledAt } from '../lib/scheduled-view';
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useI18n } from '../lib/i18n';

const p = colors.light;

export default function CustomerRebookScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    repeat?: string;
    schedule?: string;
    captainId?: string;
  }>();
  const qc = useQueryClient();
  const initialMode: RebookMode = String(params.repeat ?? '').toLowerCase() === 'reverse' ? 'reverse' : 'last';
  const [mode, setMode] = useState<RebookMode>(initialMode);
  const [scheduled, setScheduled] = useState<ScheduledRideResponse | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const wantsQuickSchedule = String(params.schedule ?? '').toLowerCase() === '15m';

  const lastRouteQuery = useQuery({
    queryKey: ['customer-last-route'],
    queryFn: fetchLastRoute,
    staleTime: 30_000,
    retry: 1,
  });
  const route = lastRouteQuery.data ?? null;
  const summary = useMemo(() => buildRebookSummary(route, mode), [route, mode]);
  const confirmParams = useMemo(() => buildRebookConfirmParams(route, mode), [route, mode]);

  const scheduleMutation = useMutation({
    mutationFn: async () => {
      const payload = buildScheduleRidePayload({
        route,
        mode,
        scheduledAt: quickScheduleAt(new Date()),
      });
      if (!payload) throw new Error('No previous route available to schedule.');
      return scheduleRideIn15(payload);
    },
    onSuccess: (res) => {
      setScheduleError(null);
      setScheduled(res);
      void qc.invalidateQueries({ queryKey: ['customer-last-route'] });
    },
    onError: (err: Error) => setScheduleError(err.message),
  });

  const continueToFare = () => {
    if (!confirmParams) return;
    setScheduleError(null);
    router.push({
      pathname: '/ride/confirm',
      params: confirmParams,
    });
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('rebookARide')}
        subtitle="1-tap repeat · return trip · schedule"
        onBack={() => router.back()}
      />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={lastRouteQuery.isRefetching && !lastRouteQuery.isLoading}
            onRefresh={() => void lastRouteQuery.refetch()}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {lastRouteQuery.isLoading ? (
          <View style={styles.card}>
            <SkeletonBlock width="55%" height={18} />
            <SkeletonBlock width="100%" height={64} radius={14} />
            <SkeletonBlock width="70%" height={14} />
          </View>
        ) : null}

        {lastRouteQuery.error && !route ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>No previous ride yet</Text>
            <Text style={styles.hint}>
              Complete a ride once and it will show here for 1-tap rebooking and return trips.
            </Text>
            <PrimaryButton label="Book a ride" onPress={() => router.replace('/(tabs)/home')} />
          </View>
        ) : null}

        {route && summary ? (
          <>
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.eyebrow}>LAST COMPLETED ROUTE</Text>
                  <Text style={styles.cardTitle}>
                    {summary.vehicleLabel} · {summary.mode === 'reverse' ? 'Return trip' : 'Same route'}
                  </Text>
                </View>
                {typeof summary.estimatedFarePaise === 'number' ? (
                  <StatusPill label={formatInrPaise(summary.estimatedFarePaise)} tone="emerald" />
                ) : null}
              </View>

              <View style={styles.routeBox}>
                <View style={styles.routeRow}>
                  <View style={[styles.dot, { backgroundColor: p.primary }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pointLabel}>PICKUP</Text>
                    <Text style={styles.pointValue} numberOfLines={2}>
                      {summary.pickupLabel}
                    </Text>
                  </View>
                </View>
                <View style={styles.routeLine} />
                <View style={styles.routeRow}>
                  <View style={[styles.dot, { backgroundColor: '#D97706' }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pointLabel}>DROP</Text>
                    <Text style={styles.pointValue} numberOfLines={2}>
                      {summary.dropLabel}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.modeRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Use same route"
                  onPress={() => setMode('last')}
                  style={[styles.modeChip, mode === 'last' && styles.modeChipActive]}
                >
                  <MapPin color={mode === 'last' ? p.primary : p.onSurfaceVariant} size={14} />
                  <Text style={[styles.modeText, mode === 'last' && styles.modeTextActive]}>
                    Same route
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Use return trip route"
                  onPress={() => setMode('reverse')}
                  style={[styles.modeChip, mode === 'reverse' && styles.modeChipActive]}
                >
                  <ArrowLeftRight
                    color={mode === 'reverse' ? p.primary : p.onSurfaceVariant}
                    size={14}
                  />
                  <Text style={[styles.modeText, mode === 'reverse' && styles.modeTextActive]}>
                    Return trip
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.hint}>
                Fare and availability are refreshed by the live server quote on the next screen.
                {params.captainId ? ' Your favourite pilot request is noted.' : ''}
              </Text>

              <PrimaryButton label="Continue to fare" onPress={continueToFare} />
              <SecondaryButton
                label={
                  scheduleMutation.isPending
                    ? 'Scheduling...'
                    : wantsQuickSchedule
                      ? 'Schedule pickup in 15 mins'
                      : 'In 15 mins · schedule pickup'
                }
                disabled={scheduleMutation.isPending}
                onPress={() => {
                  setScheduleError(null);
                  scheduleMutation.mutate();
                }}
              />
              {wantsQuickSchedule ? (
                <Text style={styles.quickHint}>
                  <Clock color="#92400E" size={12} /> Quick schedule requested from your notification.
                </Text>
              ) : null}
              {scheduleError ? (
                <Text role="alert" style={styles.errorText}>
                  {scheduleError}
                </Text>
              ) : null}
            </View>

            {scheduled ? (
              <View style={[styles.card, styles.successCard]} testID="rebook-scheduled-card">
                <View style={styles.successHead}>
                  <CheckCircle2 color="#047857" size={20} strokeWidth={2.4} />
                  <Text style={styles.successTitle}>Ride scheduled</Text>
                </View>
                <Text style={styles.hint}>
                  Pickup at {formatScheduledAt(scheduled.scheduledAt)} IST ·{' '}
                  {String(scheduled.vehicleType).replace(/_/g, ' ')}. We will assign a captain shortly
                  before pickup.
                </Text>
                {scheduled.cancellationDisclosure ? (
                  <Text style={styles.hint}>{scheduled.cancellationDisclosure}</Text>
                ) : null}
                <PrimaryButton
                  label="View scheduled ride"
                  onPress={() =>
                    router.replace({
                      pathname: '/ride/active',
                      params: { rideId: scheduled.rideId },
                    })
                  }
                />
              </View>
            ) : null}
          </>
        ) : null}

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <CalendarClock color={p.primary} size={18} strokeWidth={2.2} />
            <Text style={styles.smallTitle}>Need a different time or stops?</Text>
          </View>
          <Text style={styles.hint}>
            Use multi-stop & schedule for future pickups, repeat weekdays, or extra stops.
          </Text>
          <SecondaryButton
            label="Open multi-stop & schedule"
            onPress={() =>
              router.push({
                pathname: '/ride/scheduled',
                params: {
                  ...(confirmParams?.pickupLat ? { pickupLat: confirmParams.pickupLat } : {}),
                  ...(confirmParams?.pickupLng ? { pickupLng: confirmParams.pickupLng } : {}),
                  ...(confirmParams?.pickupLabel ? { pickupLabel: confirmParams.pickupLabel } : {}),
                  ...(confirmParams?.dropLat ? { dropLat: confirmParams.dropLat } : {}),
                  ...(confirmParams?.dropLng ? { dropLng: confirmParams.dropLng } : {}),
                  ...(confirmParams?.dropLabel ? { dropLabel: confirmParams.dropLabel } : {}),
                },
              })
            }
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { padding: spacing.pageMargin, gap: spacing.md, paddingBottom: 40 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    ...elevation.floating,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eyebrow: { fontFamily: fonts.bold, fontSize: 10.5, letterSpacing: 0.8, color: p.onSurfaceVariant },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 19, color: p.onBackground },
  smallTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground, flex: 1 },
  routeBox: { backgroundColor: '#F6FAF7', borderRadius: radii.lg, padding: 14, gap: 6 },
  routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  routeLine: { width: 1.5, height: 16, backgroundColor: '#CBD5E1', marginLeft: 3 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  pointLabel: { fontFamily: fonts.bold, fontSize: 9.5, letterSpacing: 0.6, color: p.onSurfaceVariant },
  pointValue: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface, lineHeight: 19 },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: '#E1E8E2',
    backgroundColor: '#F8FAF8',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  modeChipActive: { borderColor: p.primary, backgroundColor: '#ECFDF5' },
  modeText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurfaceVariant },
  modeTextActive: { color: p.primary },
  hint: { fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 18, color: p.onSurfaceVariant },
  quickHint: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#92400E',
    backgroundColor: '#FEF3C7',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  successCard: { borderColor: '#A7F3D0', backgroundColor: '#F0FDF4' },
  successHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  successTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: '#065F46' },
});
