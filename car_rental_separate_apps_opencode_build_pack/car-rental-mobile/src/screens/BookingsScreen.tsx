import { FlashList } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ArrowRight, CarFront, ChevronRight, RotateCcw, Search, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise, TERMINAL_RIDE_STATUSES, type RideStatus } from '../../../wheelhouse-shared';
import { api } from '../api/client';
import { useI18n } from '../lib/i18n';
import { CUSTOMER_TAB_BAR_CLEARANCE } from '../components/navigation/FloatingCustomerTabBar';
import { ScreenHeader } from '../components/ScreenHeader';
import { ListRowSkeleton } from '../components/Skeleton';
import { EmptyState, StatusPill, type PillTone } from '../components/ui/Primitives';
import { ASSETS_3D, type Vehicle3DKey } from '../constants/assets3d';
import { buildRebookConfirmParams } from '../lib/engagement-view';
import { colors, fonts, radii, semantic, spacing } from '../theme/tokens';

const p = colors.light;
const dateFmt = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

type RideRow = {
  rideId: string;
  status: RideStatus;
  vehicleClass?: string;
  lockedFarePaise?: number;
  fare?: { totalChargePaise?: number };
  pickup?: { lat?: number; lng?: number; label?: string; address?: string };
  drop?: { lat?: number; lng?: number; label?: string; address?: string };
  createdAt?: string;
};

type FilterKey = 'all' | 'completed' | 'active' | 'cancelled';

const FILTERS: readonly { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'active', label: 'Active' },
  { key: 'cancelled', label: 'Cancelled' },
];

function formatHumanStatus(status: string): string {
  const s = String(status || '').toLowerCase();
  if (s === 'completed' || s === 'closed') return 'Completed';
  if (s === 'payment_pending') return 'Due';
  if (s === 'searching_driver') return 'Searching';
  if (s === 'driver_assigned') return 'Assigned';
  if (s === 'en_route_pickup') return 'Arriving';
  if (s === 'arrived_pickup') return 'At Pickup';
  if (s === 'in_progress') return 'On Trip';
  if (s === 'arrived_drop') return 'At Drop';
  if (s === 'no_driver_found') return 'No Pilot';
  if (s.startsWith('cancelled')) return 'Cancelled';
  if (s === 'expired') return 'Expired';
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatVehicleName(cls?: string): string {
  const v = String(cls || '').toUpperCase();
  if (v === 'SCOOTY') return 'Scooty';
  if (v === 'BIKE_LITE') return 'Bike Lite';
  if (v === 'BIKE') return 'Bike';
  if (v === 'E_AUTO') return 'E-Auto';
  if (v === 'AUTO') return 'Auto';
  if (v === 'CAB_ECONOMY') return 'Cab Eco';
  if (v === 'CAB_MINI') return 'Cab Mini';
  if (v === 'CAB_PRIME') return 'Cab Prime';
  if (v === 'CAB_SUV') return 'Cab SUV';
  return 'Ride';
}

function resolveVehicleAsset(cls?: string) {
  const v = String(cls || '').toUpperCase() as Vehicle3DKey;
  if (v in ASSETS_3D.vehicles) return ASSETS_3D.vehicles[v];
  return ASSETS_3D.vehicles.CAB_PRIME;
}

function toneForStatus(status: string): PillTone {
  if (status === 'completed' || status === 'closed') return 'emerald';
  if (status === 'payment_pending' || status === 'searching_driver') return 'amber';
  if (status.startsWith('cancelled') || status === 'expired' || status === 'no_driver_found') return 'danger';
  return 'dark';
}

function isCancelledLike(status: string): boolean {
  return status.startsWith('cancelled') || status === 'expired' || status === 'no_driver_found';
}

export function BookingsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');

  const { data: rides = [], isLoading, isRefetching, refetch, error } = useQuery({
    queryKey: ['customer-rides-history'],
    queryFn: async () => {
      const raw = await api<any>('/portal/rides?limit=30');
      const rows: RideRow[] = Array.isArray(raw)
        ? raw
        : Array.isArray(raw?.rows)
          ? raw.rows
          : Array.isArray(raw?.items)
            ? raw.items
            : Array.isArray(raw?.rides)
              ? raw.rides
              : [];
      return rows;
    },
    staleTime: 10_000,
  });

  const stats = useMemo(() => {
    let completed = 0;
    let cancelled = 0;
    for (const r of rides) {
      if (r.status === 'completed' || r.status === 'closed') completed += 1;
      else if (isCancelledLike(r.status)) cancelled += 1;
    }
    return { total: rides.length, completed, cancelled };
  }, [rides]);

  const filteredRides = useMemo(() => {
    const byStatus =
      filter === 'all'
        ? rides
        : filter === 'completed'
          ? rides.filter((r) => r.status === 'completed' || r.status === 'closed')
          : filter === 'cancelled'
            ? rides.filter((r) => isCancelledLike(r.status))
            : rides.filter((r) => !TERMINAL_RIDE_STATUSES.has(r.status));
    const q = query.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((r) => {
      const hay = [
        r.pickup?.label,
        r.pickup?.address,
        r.drop?.label,
        r.drop?.address,
        formatVehicleName(r.vehicleClass),
        r.rideId,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rides, filter, query]);

  const rebookRide = (row: RideRow) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const pickup = {
      lat: Number(row.pickup?.lat),
      lng: Number(row.pickup?.lng),
      ...(row.pickup?.label ? { label: row.pickup.label } : {}),
      ...(row.pickup?.address ? { addressLabel: row.pickup.address } : {}),
    };
    const drop = {
      lat: Number(row.drop?.lat),
      lng: Number(row.drop?.lng),
      ...(row.drop?.label ? { label: row.drop.label } : {}),
      ...(row.drop?.address ? { addressLabel: row.drop.address } : {}),
    };
    const params = buildRebookConfirmParams(
      {
        pickup,
        drop,
        vehicleType: row.vehicleClass,
        vehicleClass: row.vehicleClass,
        reverseRoute: { pickup: drop, drop: pickup },
      },
      'last',
    );
    if (params) {
      router.push({ pathname: '/ride/confirm', params });
      return;
    }
    router.push({ pathname: '/book', params: { repeat: 'last' } });
  };

  const openRide = (row: RideRow) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (row.status === 'searching_driver') {
      router.push({ pathname: '/ride/searching', params: { rideId: row.rideId } });
    } else if (row.status === 'payment_pending') {
      router.push(`/ride/payment/${row.rideId}` as const);
    } else if (TERMINAL_RIDE_STATUSES.has(row.status)) {
      router.push({
        pathname: '/ride/receipt/[rideId]',
        params: { rideId: row.rideId, from: 'bookings' },
      });
    } else {
      router.push({ pathname: '/ride/active', params: { rideId: row.rideId } });
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScreenHeader title={t('myRides')} subtitle={t('tripsAndReceipts')} />

      {/* Compact Obsidian-Emerald Summary Strip */}
      <View style={styles.statsBar}>
        <View style={styles.statCell}>
          <Text style={styles.statVal}>{stats.total}</Text>
          <Text style={styles.statLbl}>{t('total')}</Text>
        </View>
        <View style={styles.statDiv} />
        <View style={styles.statCell}>
          <Text style={styles.statVal}>{stats.completed}</Text>
          <Text style={styles.statLbl}>{t('completed')}</Text>
        </View>
        <View style={styles.statDiv} />
        <View style={styles.statCell}>
          <Text style={styles.statVal}>{stats.cancelled}</Text>
          <Text style={styles.statLbl}>{t('cancelled')}</Text>
        </View>
      </View>

      {/* Compact live search */}
      <View style={styles.searchWrap}>
        <Search color={p.outline} size={15} strokeWidth={2.2} />
        <TextInput
          accessibilityLabel="Search rides by pickup, drop, or vehicle"
          placeholder={t('searchRidesPlaceholder')}
          placeholderTextColor={p.outline}
          value={query}
          onChangeText={setQuery}
          style={styles.searchInput}
          returnKeyType="search"
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            onPress={() => setQuery('')}
          >
            <X color={p.onSurfaceVariant} size={15} strokeWidth={2.3} />
          </Pressable>
        ) : null}
      </View>

      {/* Filter Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
        style={styles.filterScroll}
      >
        {FILTERS.map((f) => {
          const active = filter === f.key;
          const count =
            f.key === 'all'
              ? stats.total
              : f.key === 'completed'
                ? stats.completed
                : f.key === 'cancelled'
                  ? stats.cancelled
                  : Math.max(0, stats.total - stats.completed - stats.cancelled);
          return (
            <Pressable
              key={f.key}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setFilter(f.key);
              }}
              style={({ pressed }) => [
                styles.filterPill,
                active && styles.filterPillActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.filterText, active && styles.filterTextActive]}>
                {f.key === 'all'
                  ? t('all')
                  : f.key === 'completed'
                    ? t('completed')
                    : f.key === 'cancelled'
                      ? t('cancelled')
                      : t('active')}
                {count > 0 ? ` (${count})` : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {error ? (
        <Pressable accessibilityRole="button" onPress={() => void refetch()} style={styles.errBox}>
          <Text style={styles.errText}>{(error as Error).message} · Tap to retry</Text>
        </Pressable>
      ) : null}

      {isLoading ? (
        <ListRowSkeleton rows={5} />
      ) : (
        <View style={styles.flex}>
          <FlashList
            data={filteredRides}
            keyExtractor={(item) => item.rideId}
            contentContainerStyle={[
              styles.listPad,
              { paddingBottom: insets.bottom + CUSTOMER_TAB_BAR_CLEARANCE },
            ]}
            refreshControl={
              <RefreshControl
                refreshing={isRefetching}
                onRefresh={() => void refetch()}
                tintColor={p.primary}
                colors={[p.primary]}
              />
            }
            ListEmptyComponent={
              <EmptyState
                Icon={CarFront}
                title="No rides found"
                body="Try another filter or book your next ride in seconds."
                ctaLabel="Book a Ride"
                onCta={() => router.replace('/(tabs)/home')}
              />
            }
            renderItem={({ item }) => {
              const amountPaise = item.lockedFarePaise ?? item.fare?.totalChargePaise ?? 0;
              const dateLabel = item.createdAt ? dateFmt.format(new Date(item.createdAt)) : '';
              const canRebook = item.status === 'completed' || item.status === 'closed';

              return (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => openRide(item)}
                  style={({ pressed }) => [styles.card, pressed && styles.pressed]}
                >
                  <View style={styles.vehThumb}>
                    <Image
                      source={resolveVehicleAsset(item.vehicleClass)}
                      style={styles.vehImg}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                  </View>

                  <View style={styles.cardBody}>
                    <View style={styles.topLine}>
                      <Text style={styles.vehName} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                        {formatVehicleName(item.vehicleClass)}
                      </Text>
                      <StatusPill label={formatHumanStatus(item.status)} tone={toneForStatus(item.status)} />
                    </View>

                    <View style={styles.routeLine}>
                      <View style={styles.dotStart} />
                      <Text style={styles.routeTxt} numberOfLines={1}>
                        {item.pickup?.label || 'Pickup'}
                      </Text>
                      <View style={styles.dotConnector} />
                      <View style={styles.dotEnd} />
                      <Text style={styles.routeTxt} numberOfLines={1}>
                        {item.drop?.label || 'Drop'}
                      </Text>
                    </View>

                    <View style={styles.metaLine}>
                      <Text style={styles.dateTxt} numberOfLines={1}>
                        {dateLabel}
                      </Text>
                      {canRebook ? (
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation();
                            rebookRide(item);
                          }}
                          style={({ pressed }) => [styles.rebookChip, pressed && styles.pressed]}
                        >
                          <RotateCcw color={p.primary} size={11} strokeWidth={2.5} />
                          <Text style={styles.rebookTxt}>{t('rebook')}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>

                  <View style={styles.rightCol}>
                    <Text style={styles.fareTxt} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                      {amountPaise > 0 ? formatInrPaise(amountPaise) : '—'}
                    </Text>
                    <ChevronRight color={p.outline} size={15} strokeWidth={2.2} />
                  </View>
                </Pressable>
              );
            }}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.pageMargin,
    marginBottom: 8,
    backgroundColor: semantic.darkSurface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.2)',
    paddingVertical: 7,
    paddingHorizontal: spacing.md,
  },
  statCell: { flex: 1, alignItems: 'center', gap: 1 },
  statVal: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    color: p.onPrimary,
    fontVariant: ['tabular-nums'],
  },
  statLbl: {
    fontFamily: fonts.semibold,
    fontSize: 10,
    color: p.onPrimaryContainer,
  },
  statDiv: { width: 1, height: 20, backgroundColor: 'rgba(159, 253, 211, 0.18)' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.pageMargin,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurface,
    paddingVertical: 0,
  },
  filterScroll: { flexGrow: 0, marginBottom: 6 },
  filterRow: { paddingHorizontal: spacing.pageMargin, gap: 6 },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 5.5,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  filterPillActive: { backgroundColor: p.primary, borderColor: p.primary },
  filterText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurfaceVariant },
  filterTextActive: { color: p.onPrimary },
  errBox: {
    marginHorizontal: spacing.pageMargin,
    marginBottom: 8,
    padding: 10,
    borderRadius: radii.md,
    backgroundColor: semantic.danger.bg,
    borderWidth: 1,
    borderColor: semantic.danger.border,
  },
  errText: { fontFamily: fonts.semibold, fontSize: 12, color: semantic.danger.fg },
  listPad: { paddingHorizontal: spacing.pageMargin },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginBottom: 7,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 9,
  },
  vehThumb: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vehImg: { width: 34, height: 28 },
  cardBody: { flex: 1, gap: 3 },
  topLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  vehName: { fontFamily: fonts.extrabold, fontSize: 13, color: p.onSurface },
  routeLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dotStart: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: p.primary },
  dotConnector: { width: 10, height: 1.5, borderRadius: 1, backgroundColor: p.outlineVariant },
  dotEnd: { width: 5, height: 5, borderRadius: 1, backgroundColor: p.onBackground },
  routeTxt: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  metaLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dateTxt: { fontFamily: fonts.medium, fontSize: 10, color: p.outline, fontVariant: ['tabular-nums'] },
  rebookChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  rebookTxt: { fontFamily: fonts.bold, fontSize: 10, color: p.primary },
  rightCol: { alignItems: 'flex-end', gap: 3 },
  fareTxt: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
});
