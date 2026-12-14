import { memo, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';

type BookingRow = {
  _id: string;
  bookingNumber?: string;
  status?: string;
  trip?: { pickup?: string; drop?: string };
  scheduledAt?: string;
};

const STATUS_TONE: Record<string, string> = {
  Confirmed: '#059669',
  Pending: '#d97706',
  Completed: '#2563eb',
  Cancelled: '#dc2626',
};

// Item component is memoized: FlatList re-renders the list on refresh.
const BookingItem = memo(function BookingItem({ row }: { row: BookingRow }) {
  const tone = STATUS_TONE[String(row.status)] ?? '#475569';
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.number}>{row.bookingNumber ?? row._id.slice(-6)}</Text>
        <Text style={[styles.status, { color: tone, borderColor: tone }]}>{row.status ?? 'Unknown'}</Text>
      </View>
      <Text style={styles.trip} numberOfLines={1}>
        {row.trip?.pickup || 'Pickup'} → {row.trip?.drop || 'Drop'}
      </Text>
      {row.scheduledAt ? (
        <Text style={styles.when}>{new Date(row.scheduledAt).toLocaleString()}</Text>
      ) : null}
    </View>
  );
});

// Stable references outside render.
const keyExtractor = (row: BookingRow) => row._id;

export function BookingsScreen() {
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const fetchRows = useCallback(async () => {
    const data = await api<BookingRow[] | { data: BookingRow[] }>('/bookings?limit=30');
    return Array.isArray(data) ? data : data.data ?? [];
  }, []);

  // User-triggered reload (pull to refresh / retry): setState is allowed here.
  const load = useCallback(async () => {
    try {
      setRows(await fetchRows());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load bookings');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fetchRows]);

  // Mount fetch: state is only set from the async callbacks (cancellation-safe).
  useEffect(() => {
    let active = true;
    fetchRows()
      .then((next) => {
        if (!active) return;
        setRows(next);
        setError('');
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load bookings');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRows]);

  const renderItem = useCallback(({ item }: { item: BookingRow }) => <BookingItem row={item} />, []);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {error ? (
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.errorBox}>
          <Text style={styles.error}>{error} (tap to retry)</Text>
        </Pressable>
      ) : null}
      <FlatList
        data={rows}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
          />
        }
        ListEmptyComponent={<Text style={styles.empty}>No bookings for this account yet.</Text>}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc' },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e2e8f0', padding: 14, gap: 4 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  number: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
  status: { fontSize: 11, fontWeight: '700', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  trip: { fontSize: 13, color: '#334155' },
  when: { fontSize: 11, color: '#64748b' },
  empty: { textAlign: 'center', color: '#64748b', paddingVertical: 40, fontSize: 13 },
  errorBox: { backgroundColor: '#fef2f2', borderRadius: 10, padding: 10, marginBottom: 10 },
  error: { color: '#b91c1c', fontSize: 12, fontWeight: '600' },
});
