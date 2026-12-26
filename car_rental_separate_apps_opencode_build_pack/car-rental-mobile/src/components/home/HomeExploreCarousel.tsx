import * as Haptics from 'expo-haptics';
import {
  Building2,
  ChevronRight,
  Compass,
  Hospital,
  Landmark,
  MapPin,
  Plane,
  TrainFront,
} from 'lucide-react-native';
import { memo, type ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;

type IconComp = ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;

const SEED_CENTER = { lat: 14.011867, lng: 77.6026581 };
const SEED_RADIUS_DEG = 0.65;

export const EXPLORE_PLACES = [
  { label: 'Penukonda Fort', lat: 14.0794, lng: 77.5912, meta: 'Landmark', Icon: Landmark },
  { label: 'Kia Motors', lat: 14.0315, lng: 77.6012, meta: 'Erramanchi', Icon: Building2 },
  { label: 'Puttaparthi', lat: 14.1652, lng: 77.8118, meta: '24 km away', Icon: Compass },
  { label: 'Hindupur', lat: 13.8281, lng: 77.4914, meta: '25 km away', Icon: MapPin },
] as const;

const UNIVERSAL_SPOTS: readonly {
  label: string;
  query: string;
  meta: string;
  Icon: IconComp;
}[] = [
  { label: 'Airport', query: 'Airport', meta: 'Drop or pickup', Icon: Plane },
  { label: 'Railway', query: 'Railway station', meta: 'Quick transfer', Icon: TrainFront },
  { label: 'City Center', query: 'City center', meta: 'Popular area', Icon: Building2 },
  { label: 'Hospital', query: 'Hospital', meta: 'Direct ride', Icon: Hospital },
];

type HomeExploreCarouselProps = {
  pickupLat: number;
  pickupLng: number;
  onSelectDestination: (lat: number, lng: number, label: string) => void;
  onSearchQuery: (query: string) => void;
};

export const HomeExploreCarousel = memo(function HomeExploreCarousel({
  pickupLat,
  pickupLng,
  onSelectDestination,
  onSearchQuery,
}: HomeExploreCarouselProps) {
  const isNearSeedCity =
    Math.abs(pickupLat - SEED_CENTER.lat) <= SEED_RADIUS_DEG &&
    Math.abs(pickupLng - SEED_CENTER.lng) <= SEED_RADIUS_DEG;

  const handleSelectPlace = (lat: number, lng: number, label: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onSelectDestination(lat, lng, label);
  };

  const handleSelectQuery = (query: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onSearchQuery(query);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>
          {isNearSeedCity ? 'Explore nearby' : 'Quick destinations'}
        </Text>
        <Text style={styles.sectionHint}>1-tap ride</Text>
      </View>

      <ScrollView
        horizontal
        nestedScrollEnabled
        disallowInterruption
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.carousel}
      >
        {isNearSeedCity
          ? EXPLORE_PLACES.map((pl) => {
              const Icon = pl.Icon;
              return (
                <Pressable
                  key={pl.label}
                  accessibilityRole="button"
                  accessibilityLabel={`Ride to ${pl.label}`}
                  onPress={() => handleSelectPlace(pl.lat, pl.lng, pl.label)}
                  style={({ pressed }) => [styles.card, pressed && styles.pressed]}
                >
                  <View style={styles.cardTop}>
                    <View style={styles.iconBadge}>
                      <Icon color={p.primary} size={16} strokeWidth={2.2} />
                    </View>
                    <ChevronRight color={p.outline} size={14} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {pl.label}
                  </Text>
                  <Text style={styles.cardMeta} numberOfLines={1}>
                    {pl.meta}
                  </Text>
                </Pressable>
              );
            })
          : UNIVERSAL_SPOTS.map((spot) => {
              const Icon = spot.Icon;
              return (
                <Pressable
                  key={spot.label}
                  accessibilityRole="button"
                  accessibilityLabel={`Find ${spot.label}`}
                  onPress={() => handleSelectQuery(spot.query)}
                  style={({ pressed }) => [styles.card, pressed && styles.pressed]}
                >
                  <View style={styles.cardTop}>
                    <View style={styles.iconBadge}>
                      <Icon color={p.primary} size={16} strokeWidth={2.2} />
                    </View>
                    <ChevronRight color={p.outline} size={14} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {spot.label}
                  </Text>
                  <Text style={styles.cardMeta} numberOfLines={1}>
                    {spot.meta}
                  </Text>
                </Pressable>
              );
            })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: p.onBackground,
    letterSpacing: -0.1,
  },
  sectionHint: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: p.onSurfaceVariant,
  },
  carousel: { gap: spacing.sm, paddingRight: spacing.lg },
  card: {
    width: 128,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    padding: 12,
    gap: 5,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
  },
  cardMeta: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
});
