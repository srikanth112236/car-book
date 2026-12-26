import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowLeftRight, RotateCcw } from 'lucide-react-native';
import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { fetchLastRoute } from '../../lib/engagement';
import { buildRebookSummary } from '../../lib/engagement-view';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;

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

  if (!rebookSummary) return null;

  const handleRebook = () => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/book', params: { repeat: 'last' } });
  };

  const handleReturn = () => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/book', params: { repeat: 'reverse' } });
  };

  return (
    <View style={styles.card} testID="home-rebook-card">
      <View style={styles.topRow}>
        <View style={styles.iconBox}>
          <RotateCcw color={p.primary} size={17} strokeWidth={2.3} />
        </View>
        <View style={styles.body}>
          <Text style={styles.title}>Repeat last ride</Text>
          <View style={styles.routeLine}>
            <View style={styles.routeDotStart} />
            <Text style={styles.routeText} numberOfLines={1}>
              {rebookSummary.pickupLabel}
            </Text>
            <View style={styles.routeConnector} />
            <View style={styles.routeDotEnd} />
            <Text style={styles.routeText} numberOfLines={1}>
              {rebookSummary.dropLabel}
            </Text>
          </View>
        </View>
        <View style={styles.meta}>
          <Text style={styles.vehicle}>{rebookSummary.vehicleLabel}</Text>
          {typeof rebookSummary.estimatedFarePaise === 'number' ? (
            <Text style={styles.fare}>{formatInrPaise(rebookSummary.estimatedFarePaise)}</Text>
          ) : null}
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Rebook last ride"
          onPress={handleRebook}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Rebook</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Book return trip"
          onPress={handleReturn}
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
        >
          <ArrowLeftRight color={p.primary} size={15} strokeWidth={2.3} />
          <Text style={styles.secondaryText}>Return</Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 10,
    gap: 8,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: semantic.brand.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 2 },
  title: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onSurface,
  },
  routeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  routeDotStart: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: p.primary,
  },
  routeConnector: {
    width: 12,
    height: 1.5,
    borderRadius: 1,
    backgroundColor: p.outlineVariant,
  },
  routeDotEnd: {
    width: 6,
    height: 6,
    borderRadius: 1.5,
    backgroundColor: p.onBackground,
  },
  routeText: {
    flexShrink: 1,
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
  },
  meta: { alignItems: 'flex-end', gap: 1 },
  vehicle: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
  },
  fare: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  actions: { flexDirection: 'row', gap: spacing.sm },
  primaryBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    fontFamily: fonts.bold,
    color: p.onPrimary,
    fontSize: 12.5,
  },
  secondaryBtn: {
    minWidth: 96,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  secondaryText: {
    fontFamily: fonts.bold,
    color: p.primary,
    fontSize: 12.5,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.98 }] },
});
