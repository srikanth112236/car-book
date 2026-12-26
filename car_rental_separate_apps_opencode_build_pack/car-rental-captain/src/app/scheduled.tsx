import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api } from '../api/client';
import { BackHeader } from '../components/ui/BackHeader';
import { AppCard, StatusPill } from '../components/ui/Primitives';
import { CalendarClock } from 'lucide-react-native';
import { colors, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type ScheduledPreview = {
  rideId: string;
  scheduledAt: string;
  status: string;
  vehicleClass: string;
  pickupAreaLabel: string;
  dropAreaLabel?: string;
  stopsCount: number;
  estimatedTotalPaise?: number;
};

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return 'Scheduled time unavailable';
  return date.toLocaleString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Upcoming scheduled rides in the captain's company. Dispatch assigns a
 * captain automatically near pickup time (promotion lead), after which the
 * ride arrives through the normal offer flow — there is no separate claim.
 */
export default function CaptainScheduledRidesScreen() {
  const { t } = useCaptainI18n();
  const query = useQuery({
    queryKey: ['captain-scheduled-rides'],
    queryFn: () =>
      api<ScheduledPreview[]>('/rider/rides/scheduled').catch(() => [] as ScheduledPreview[]),
    refetchInterval: 60_000,
  });
  const rows = query.data ?? [];

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <BackHeader title={t('menuScheduled')} subtitle="Upcoming advance bookings" />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={p.primary} />
        }
      >
        {query.isLoading ? (
          <AppCard>
            <ActivityIndicator color={p.primary} />
          </AppCard>
        ) : query.error ? (
          <AppCard style={styles.errorCard}>
            <Text style={styles.errorText}>{(query.error as Error).message}</Text>
          </AppCard>
        ) : rows.length === 0 ? (
          <AppCard style={styles.emptyCard}>
            <View style={styles.iconBadge}>
              <CalendarClock color={p.primary} size={22} strokeWidth={2.3} />
            </View>
            <Text style={styles.title}>No scheduled rides right now</Text>
            <Text style={styles.meta}>
              Advance bookings in your city will appear here. Dispatch offers them to pilots
              shortly before pickup time — stay online to receive them like any other trip.
            </Text>
          </AppCard>
        ) : (
          rows.map((ride) => (
            <AppCard key={ride.rideId} style={styles.rideCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.when}>{formatWhen(ride.scheduledAt)} IST</Text>
                <StatusPill label={ride.vehicleClass} tone="neutral" />
              </View>
              <Text style={styles.route}>
                {ride.pickupAreaLabel}
                {ride.dropAreaLabel ? ` → ${ride.dropAreaLabel}` : ''}
              </Text>
              <View style={styles.chipRow}>
                {ride.stopsCount > 0 ? (
                  <StatusPill label={`${ride.stopsCount} stop${ride.stopsCount === 1 ? '' : 's'}`} tone="amber" />
                ) : null}
                {typeof ride.estimatedTotalPaise === 'number' ? (
                  <StatusPill label={`Fare ${formatInrPaise(ride.estimatedTotalPaise)}`} tone="emerald" />
                ) : null}
              </View>
              <Text style={styles.hint}>
                You’ll receive this as a normal offer shortly before pickup. No claim needed.
              </Text>
            </AppCard>
          ))
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to home"
          onPress={() => router.replace('/(tabs)/home')}
          style={({ pressed }) => [styles.homeLink, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.homeLinkText}>Back to home</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { padding: spacing.pageMargin, gap: spacing.md, paddingBottom: 32 },
  emptyCard: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 18, fontWeight: '800', color: p.onBackground, textAlign: 'center' },
  meta: {
    fontSize: 13.5,
    lineHeight: 20,
    color: p.onSurfaceVariant,
    textAlign: 'center',
  },
  rideCard: { gap: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  when: { fontSize: 15, fontWeight: '900', color: p.onBackground },
  route: { fontSize: 13.5, fontWeight: '700', color: p.onSurface, lineHeight: 19 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  hint: { fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  errorCard: { backgroundColor: '#FEF2F2' },
  errorText: { fontSize: 12.5, color: '#B91C1C', fontWeight: '600' },
  homeLink: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  homeLinkText: { fontSize: 13.5, fontWeight: '800', color: p.primary },
});
