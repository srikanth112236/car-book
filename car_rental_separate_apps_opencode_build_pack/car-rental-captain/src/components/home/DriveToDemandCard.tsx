import { AlertTriangle, Clock, MapPin, Navigation, Users } from 'lucide-react-native';
import { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

export interface NearbyDemandZone {
  zoneId: string;
  name: string;
  city: string;
  distanceKm: number | null;
  centroid?: { lat: number; lng: number };
  searchingRidesCount: number;
  oldestWaitSec: number;
  onlinePilotsCount: number;
  medianFarePaise?: number;
  peakHint?: string;
}

type Props = {
  zones: readonly NearbyDemandZone[];
  outsideActiveZone?: boolean;
};

/**
 * Pilot Out-of-Zone & High-Demand guidance card.
 * Displays ONLY real server stats from GET /rider/rides/nearby-demand — zero fake data.
 */
export const DriveToDemandCard = memo(function DriveToDemandCard({
  zones,
  outsideActiveZone = false,
}: Props) {
  if (!zones || zones.length === 0) return null;

  // Prioritize zones with urgent waiting riders (oldestWaitSec > 30), then closest/highest demand.
  const ordered = [...zones].sort((a, b) => {
    const aUrgent = a.oldestWaitSec > 30 && a.searchingRidesCount > 0 ? 1 : 0;
    const bUrgent = b.oldestWaitSec > 30 && b.searchingRidesCount > 0 ? 1 : 0;
    if (bUrgent !== aUrgent) return bUrgent - aUrgent;
    if (b.searchingRidesCount !== a.searchingRidesCount) {
      return b.searchingRidesCount - a.searchingRidesCount;
    }
    return (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY);
  });

  const topZones = ordered.slice(0, 3);
  const top = topZones[0];
  const isUrgent = top.oldestWaitSec > 30 && top.searchingRidesCount > 0;

  const openNavigation = (zone: NearbyDemandZone) => {
    if (!zone.centroid) return;
    const url = `https://www.google.com/maps/dir/?api=1&destination=${zone.centroid.lat},${zone.centroid.lng}&travelmode=driving`;
    void Linking.openURL(url).catch(() => undefined);
  };

  return (
    <View
      accessibilityLabel="Nearby zone demand guidance"
      style={[styles.card, isUrgent && styles.cardUrgent]}
    >
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, isUrgent && styles.iconWrapUrgent]}>
          {isUrgent ? (
            <AlertTriangle color="#B45309" size={16} strokeWidth={2.4} />
          ) : (
            <MapPin color={p.primary} size={16} strokeWidth={2.4} />
          )}
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>
            {outsideActiveZone
              ? 'OUTSIDE ACTIVE ZONE'
              : isUrgent
                ? 'RIDERS WAITING OVER 30S'
                : 'NEARBY DEMAND'}
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {top.name}
            {top.city ? ` · ${top.city}` : ''}
          </Text>
        </View>
        {typeof top.distanceKm === 'number' ? (
          <View style={styles.distBadge}>
            <Text style={styles.distText}>{top.distanceKm.toFixed(1)} km</Text>
          </View>
        ) : null}
      </View>

      {top.searchingRidesCount > 0 ? (
        <View style={styles.statsRow}>
          <View style={[styles.statPill, isUrgent && styles.statPillUrgent]}>
            <Clock color={isUrgent ? '#92400E' : p.primary} size={13} strokeWidth={2.4} />
            <Text style={[styles.statText, isUrgent && styles.statTextUrgent]}>
              {top.searchingRidesCount} waiting
              {top.oldestWaitSec > 0 ? ` · ${top.oldestWaitSec}s` : ''}
            </Text>
          </View>
          <View style={styles.statPill}>
            <Users color={p.onSurfaceVariant} size={13} strokeWidth={2.4} />
            <Text style={styles.statText}>
              {top.onlinePilotsCount} pilot{top.onlinePilotsCount === 1 ? '' : 's'} online
            </Text>
          </View>
          {typeof top.medianFarePaise === 'number' && top.medianFarePaise > 0 ? (
            <View style={styles.statPill}>
              <Text style={styles.statText}>Median {formatInrPaise(top.medianFarePaise)}</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <Text style={styles.hintText}>
          {top.peakHint || 'Quiet right now — typical peaks 8–11 AM & 5–9 PM'}
        </Text>
      )}

      {top.centroid ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Navigate to hot zone ${top.name}`}
          onPress={() => openNavigation(top)}
          style={({ pressed }) => [styles.navBtn, isUrgent && styles.navBtnUrgent, pressed && styles.pressed]}
        >
          <Navigation color="#FFFFFF" size={16} strokeWidth={2.4} />
          <Text style={styles.navBtnText}>Navigate to Hot Zone</Text>
        </Pressable>
      ) : null}

      {topZones.length > 1 ? (
        <View style={styles.otherList}>
          {topZones.slice(1).map((z) => {
            const zUrgent = z.oldestWaitSec > 30 && z.searchingRidesCount > 0;
            return (
              <Pressable
                key={z.zoneId}
                accessibilityRole="button"
                accessibilityLabel={`Navigate to ${z.name}`}
                disabled={!z.centroid}
                onPress={() => openNavigation(z)}
                style={styles.otherRow}
              >
                <View style={styles.otherCopy}>
                  <Text style={styles.otherName} numberOfLines={1}>
                    {z.name}
                    {typeof z.distanceKm === 'number' ? ` · ${z.distanceKm.toFixed(1)} km` : ''}
                  </Text>
                  <Text style={[styles.otherMeta, zUrgent && styles.statTextUrgent]} numberOfLines={1}>
                    {z.searchingRidesCount > 0
                      ? `${z.searchingRidesCount} waiting · ${z.onlinePilotsCount} online${
                          typeof z.medianFarePaise === 'number' && z.medianFarePaise > 0
                            ? ` · ${formatInrPaise(z.medianFarePaise)}`
                            : ''
                        }`
                      : z.peakHint || 'Quiet right now'}
                  </Text>
                </View>
                {z.centroid ? <Navigation color={p.primary} size={15} strokeWidth={2.4} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: p.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 10,
  },
  cardUrgent: {
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E6F7EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapUrgent: {
    backgroundColor: '#FEF3C7',
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.6,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    color: p.onBackground,
  },
  distBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: '#EFF6F2',
  },
  distText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onBackground,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: '#F1F5F2',
  },
  statPillUrgent: {
    backgroundColor: '#FEF3C7',
  },
  statText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onBackground,
  },
  statTextUrgent: {
    color: '#92400E',
  },
  hintText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: p.onSurfaceVariant,
    lineHeight: 18,
  },
  navBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  navBtnUrgent: {
    backgroundColor: '#B45309',
  },
  navBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: '#FFFFFF',
  },
  otherList: {
    borderTopWidth: 1,
    borderTopColor: p.outlineVariant,
    paddingTop: 6,
    gap: 4,
  },
  otherRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  otherCopy: {
    flex: 1,
    gap: 1,
  },
  otherName: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onBackground,
  },
  otherMeta: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  pressed: {
    opacity: 0.85,
  },
});
