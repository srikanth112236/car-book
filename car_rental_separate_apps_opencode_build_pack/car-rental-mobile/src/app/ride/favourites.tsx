import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, Car, Heart, Star, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  listFavouriteCaptains,
  removeFavouriteCaptain,
  type FavouriteCaptainItem,
} from '../../api/favourites';
import { fonts, radii } from '../../theme/tokens';

export default function FavouriteCaptainsScreen() {
  const [items, setItems] = useState<FavouriteCaptainItem[]>([]);
  const [limit, setLimit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await listFavouriteCaptains();
      setItems(Array.isArray(res?.items) ? res.items : []);
      if (typeof res?.limit === 'number') setLimit(res.limit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load favourite captains.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRemove = useCallback(async (riderId: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setItems((prev) => prev.filter((item) => item.riderId !== riderId));
    try {
      await removeFavouriteCaptain(riderId);
    } catch {
      void load(true);
    }
  }, [load]);

  return (
    <View style={s.root}>
      <StatusBar style="light" />
      <SafeAreaView style={s.safe} edges={['top']}>
        <View style={s.header}>
          <Pressable
            accessibilityRole="button"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
            style={s.backBtn}
          >
            <ArrowLeft color="#FFFFFF" size={19} strokeWidth={2.4} />
          </Pressable>
          <View style={s.headerCopy}>
            <Text style={s.title}>Favourite Captains</Text>
            <Text style={s.sub}>
              {items.length} / {limit} saved · Priority match within 3 km
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={s.body}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void load(true)}
              tintColor="#A7E8CC"
            />
          }
        >
          {loading ? (
            <View style={s.center}>
              <ActivityIndicator color="#A7E8CC" />
            </View>
          ) : error ? (
            <View style={s.emptyCard}>
              <Text style={s.emptyTitle}>Couldn’t load favourites</Text>
              <Text style={s.emptySub}>{error}</Text>
            </View>
          ) : items.length === 0 ? (
            <View style={s.emptyCard}>
              <View style={s.emptyIcon}>
                <Heart color="#F6D28B" size={26} strokeWidth={2.2} />
              </View>
              <Text style={s.emptyTitle}>No favourite captains yet</Text>
              <Text style={s.emptySub}>
                After a great ride, tap Save as Favourite Captain for priority matching next time.
              </Text>
            </View>
          ) : (
            items.map((item) => (
              <View key={item.riderId} style={s.card}>
                <View style={s.avatar}>
                  <Text style={s.avatarText}>
                    {(item.riderName || 'C').charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={s.cardCopy}>
                  <View style={s.nameRow}>
                    <Text style={s.name} numberOfLines={1}>
                      {item.riderName}
                    </Text>
                    <View style={s.starBadge}>
                      <Star color="#F6D28B" size={11} fill="#F6D28B" />
                      <Text style={s.starText}>Fav</Text>
                    </View>
                  </View>
                  <View style={s.metaRow}>
                    <Car color="#A7E8CC" size={12} />
                    <Text style={s.metaText}>
                      {item.vehicleClass || 'Cab'} · {item.totalTripsWith}{' '}
                      {item.totalTripsWith === 1 ? 'trip' : 'trips'} together
                    </Text>
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.riderName}`}
                  onPress={() => void handleRemove(item.riderId)}
                  hitSlop={8}
                  style={s.removeBtn}
                >
                  <Trash2 color="#FCA5A5" size={16} strokeWidth={2.2} />
                </Pressable>
              </View>
            ))
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#071612' },
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { fontFamily: fonts.extrabold, fontSize: 22, color: '#FFFFFF', letterSpacing: -0.4 },
  sub: { fontFamily: fonts.medium, fontSize: 12, color: 'rgba(167, 232, 204, 0.78)' },
  body: { padding: 20, gap: 12, flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60 },
  emptyCard: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 26,
    alignItems: 'center',
    gap: 10,
    marginTop: 24,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(246, 210, 139, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontFamily: fonts.extrabold, fontSize: 17, color: '#FFFFFF', textAlign: 'center' },
  emptySub: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: 'rgba(233, 245, 238, 0.68)',
    textAlign: 'center',
    lineHeight: 19,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(167, 232, 204, 0.2)',
    padding: 14,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#0E3529',
    borderWidth: 1,
    borderColor: '#A7E8CC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.extrabold, fontSize: 18, color: '#A7E8CC' },
  cardCopy: { flex: 1, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontFamily: fonts.extrabold, fontSize: 15, color: '#FFFFFF' },
  starBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: 'rgba(246, 210, 139, 0.16)',
  },
  starText: { fontFamily: fonts.bold, fontSize: 10, color: '#F6D28B' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontFamily: fonts.medium, fontSize: 12, color: 'rgba(233, 245, 238, 0.72)' },
  removeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
