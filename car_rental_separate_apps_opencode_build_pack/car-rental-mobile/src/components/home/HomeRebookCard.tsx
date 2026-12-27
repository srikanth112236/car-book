import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowLeftRight, RotateCcw } from 'lucide-react-native';
import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { fetchLastRoute } from '../../lib/engagement';
import { buildRebookSummary } from '../../lib/engagement-view';
import { colors, fonts, radii } from '../../theme/tokens';
import { CardSkeleton } from '../Skeleton';

const p = colors.light;
const OBSIDIAN = '#062318';

export const HomeRebookCard = memo(function HomeRebookCard() {
  const lastRouteQuery = useQuery({
    queryKey: ['customer-last-route'],
    queryFn: fetchLastRoute,
    staleTime: 30_000,
    retry: 1,
  });

  const rebookSummary = useMemo(
    () => buildRebookSummary(lastRouteQuery.data, 'last'),
    [lastRouteQuery.data],
  );

  if (lastRouteQuery.isLoading && !lastRouteQuery.data) {
    return <CardSkeleton lines={2} />;
  }

  if (!rebookSummary) return null;

  const handleRebook = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    router.push({ pathname: '/book', params: { repeat: 'last' } });
  };

  const handleReturn = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    router.push({ pathname: '/book', params: { repeat: 'reverse' } });
  };

  return (
    <View style={styles.card} testID="home-rebook-card">
      <View style={styles.topRow}>
        <View style={styles.routeWrap}>
          <Text style={styles.eyebrow}>REPEAT LAST RIDE</Text>
          <View style={styles.routeLine}>
            <View style={styles.dotStart} />
            <Text style={styles.routeText} numberOfLines={1}>
              {rebookSummary.pickupLabel}
            </Text>
            <View style={styles.dash} />
            <View style={styles.dotEnd} />
            <Text style={styles.routeText} numberOfLines={1}>
              {rebookSummary.dropLabel}
            </Text>
          </View>
        </View>
        <View style={styles.fareWrap}>
          {typeof rebookSummary.estimatedFarePaise === 'number' ? (
            <Text style={styles.fare}>{formatInrPaise(rebookSummary.estimatedFarePaise)}</Text>
          ) : null}
          <Text style={styles.vehicle}>{rebookSummary.vehicleLabel}</Text>
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Rebook last ride"
          onPress={handleRebook}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <RotateCcw color="#FFFFFF" size={14} strokeWidth={2.5} />
          <Text style={styles.primaryText}>Rebook</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Book return trip"
          onPress={handleReturn}
          style={({ pressed }) => [styles.returnBtn, pressed && styles.pressed]}
        >
          <ArrowLeftRight color={OBSIDIAN} size={14} strokeWidth={2.4} />
          <Text style={styles.returnText}>Return</Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  routeWrap: { flex: 1, gap: 4 },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 1.2,
    color: p.primary,
  },
  routeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dotStart: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  dash: {
    width: 14,
    height: 1.5,
    backgroundColor: '#CBD5E1',
    borderRadius: 1,
  },
  dotEnd: {
    width: 6,
    height: 6,
    borderRadius: 1.5,
    backgroundColor: OBSIDIAN,
  },
  routeText: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#0F172A',
  },
  fareWrap: { alignItems: 'flex-end', gap: 1 },
  fare: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    letterSpacing: -0.3,
    color: OBSIDIAN,
    fontVariant: ['tabular-nums'],
  },
  vehicle: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: '#64748B',
    textTransform: 'uppercase',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryBtn: {
    flex: 1.4,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: OBSIDIAN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#FFFFFF',
  },
  returnBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  returnText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: OBSIDIAN,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
});
