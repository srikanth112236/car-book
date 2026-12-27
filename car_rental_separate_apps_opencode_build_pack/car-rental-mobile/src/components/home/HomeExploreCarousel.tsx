import * as Haptics from 'expo-haptics';
import {
  ArrowRight,
  Building2,
  Compass,
  Hospital,
  Landmark,
  MapPin,
  Plane,
  TrainFront,
} from 'lucide-react-native';
import { memo, useRef, useState, type ComponentType } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView as RNGHScrollView } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { colors, fonts, radii } from '../../theme/tokens';

const AnimatedScrollView = Animated.createAnimatedComponent(RNGHScrollView);

const p = colors.light;

type IconComp = ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;

const SEED_CENTER = { lat: 14.011867, lng: 77.6026581 };
const SEED_RADIUS_DEG = 0.65;

const CARD_WIDTH = 204;
const CARD_GAP = 10;
const SNAP_INTERVAL = CARD_WIDTH + CARD_GAP;

type PlaceCardData = {
  key: string;
  label: string;
  meta: string;
  tag: string;
  bg: string;
  accent: string;
  Icon: IconComp;
  lat?: number;
  lng?: number;
  query?: string;
};

export const EXPLORE_PLACES = [
  {
    key: 'penukonda-fort',
    label: 'Penukonda Fort',
    lat: 14.0794,
    lng: 77.5912,
    meta: 'Historic fort · 12 min',
    tag: 'LANDMARK',
    bg: '#062318',
    accent: '#34D399',
    Icon: Landmark,
  },
  {
    key: 'kia-motors',
    label: 'Kia Motors Hub',
    lat: 14.0315,
    lng: 77.6012,
    meta: 'Erramanchi · Fast pickup',
    tag: 'WORK HUB',
    bg: '#0B253A',
    accent: '#60A5FA',
    Icon: Building2,
  },
  {
    key: 'puttaparthi',
    label: 'Puttaparthi',
    lat: 14.1652,
    lng: 77.8118,
    meta: '24 km · Outstation',
    tag: 'INTERCITY',
    bg: '#1E1B3A',
    accent: '#A78BFA',
    Icon: Compass,
  },
  {
    key: 'hindupur',
    label: 'Hindupur Town',
    lat: 13.8281,
    lng: 77.4914,
    meta: '25 km · Direct ride',
    tag: 'POPULAR',
    bg: '#231A12',
    accent: '#FBBF24',
    Icon: MapPin,
  },
] as const;

const UNIVERSAL_SPOTS: readonly PlaceCardData[] = [
  {
    key: 'airport',
    label: 'Airport Transfer',
    query: 'Airport',
    meta: 'On-time drop & pickup',
    tag: 'FLIGHT',
    bg: '#0B253A',
    accent: '#60A5FA',
    Icon: Plane,
  },
  {
    key: 'railway',
    label: 'Railway Station',
    query: 'Railway station',
    meta: 'Quick station ride',
    tag: 'TRANSIT',
    bg: '#062318',
    accent: '#34D399',
    Icon: TrainFront,
  },
  {
    key: 'city-center',
    label: 'City Center',
    query: 'City center',
    meta: 'Markets & hubs',
    tag: 'DOWNTOWN',
    bg: '#1E1B3A',
    accent: '#A78BFA',
    Icon: Building2,
  },
  {
    key: 'hospital',
    label: 'Hospital Ride',
    query: 'Hospital',
    meta: 'Direct priority pickup',
    tag: 'ESSENTIAL',
    bg: '#2B1418',
    accent: '#FB7185',
    Icon: Hospital,
  },
];

type HomeExploreCarouselProps = {
  pickupLat: number;
  pickupLng: number;
  onSelectDestination: (lat: number, lng: number, label: string) => void;
  onSearchQuery: (query: string) => void;
};

/**
 * Architectural city skyline SVG banner used at the top of the Explore section.
 */
function CitySkylineIllustration() {
  return (
    <Svg width="100%" height={86} viewBox="0 0 360 86" preserveAspectRatio="xMidYMax slice">
      {/* Subtle sun arc */}
      <Circle cx="294" cy="30" r="18" fill="rgba(52, 211, 153, 0.22)" />
      <Circle cx="294" cy="30" r="10" fill="rgba(110, 231, 183, 0.45)" />
      {/* Far skyline layer */}
      <Rect x="16" y="34" width="26" height="52" rx="2" fill="rgba(255,255,255,0.08)" />
      <Rect x="54" y="22" width="32" height="64" rx="2" fill="rgba(255,255,255,0.06)" />
      <Rect x="108" y="40" width="24" height="46" rx="2" fill="rgba(255,255,255,0.08)" />
      <Rect x="150" y="18" width="28" height="68" rx="2" fill="rgba(255,255,255,0.07)" />
      <Rect x="206" y="30" width="30" height="56" rx="2" fill="rgba(255,255,255,0.09)" />
      <Rect x="252" y="44" width="22" height="42" rx="2" fill="rgba(255,255,255,0.06)" />
      <Rect x="314" y="28" width="34" height="58" rx="2" fill="rgba(255,255,255,0.08)" />
      {/* Foreground skyline silhouettes */}
      <Rect x="0" y="54" width="36" height="32" fill="#0B3B29" />
      <Rect x="38" y="44" width="28" height="42" rx="2" fill="#0E4A33" />
      <Rect x="72" y="52" width="34" height="34" fill="#0B3B29" />
      <Rect x="128" y="36" width="26" height="50" rx="2" fill="#0E4A33" />
      <Rect x="172" y="48" width="40" height="38" fill="#0B3B29" />
      <Rect x="228" y="38" width="28" height="48" rx="2" fill="#0E4A33" />
      <Rect x="278" y="52" width="42" height="34" fill="#0B3B29" />
      <Rect x="326" y="42" width="34" height="44" fill="#0E4A33" />
      {/* Subtle route line & nodes */}
      <Path
        d="M 18 72 Q 110 56, 180 68 T 342 62"
        stroke="#34D399"
        strokeWidth="1.8"
        strokeDasharray="4 4"
        fill="none"
        opacity={0.75}
      />
      <Circle cx="18" cy="72" r="3.5" fill="#6EE7B7" />
      <Circle cx="180" cy="68" r="3.5" fill="#FFFFFF" />
      <Circle cx="342" cy="62" r="3.5" fill="#34D399" />
      {/* Base road hairline */}
      <Line x1="0" y1="84" x2="360" y2="84" stroke="rgba(16,185,129,0.35)" strokeWidth="2" />
    </Svg>
  );
}

export const HomeExploreCarousel = memo(function HomeExploreCarousel({
  pickupLat,
  pickupLng,
  onSelectDestination,
  onSearchQuery,
}: HomeExploreCarouselProps) {
  const scrollX = useRef(new Animated.Value(0)).current;
  const [activeIdx, setActiveIdx] = useState(0);

  const isNearSeedCity =
    Math.abs(pickupLat - SEED_CENTER.lat) <= SEED_RADIUS_DEG &&
    Math.abs(pickupLng - SEED_CENTER.lng) <= SEED_RADIUS_DEG;

  const cards: readonly PlaceCardData[] = isNearSeedCity ? EXPLORE_PLACES : UNIVERSAL_SPOTS;

  const handlePress = (card: PlaceCardData) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (card.lat !== undefined && card.lng !== undefined) {
      onSelectDestination(card.lat, card.lng, card.label);
    } else if (card.query) {
      onSearchQuery(card.query);
    }
  };

  return (
    <View style={styles.wrap}>
      {/* Illustrated Cities Banner */}
      <View style={styles.banner}>
        <View style={styles.bannerCopy}>
          <Text style={styles.bannerEyebrow}>
            {isNearSeedCity ? 'EXPLORE NEARBY' : 'RIDE ANYWHERE'}
          </Text>
          <Text style={styles.bannerTitle}>
            {isNearSeedCity ? 'Popular local spots' : 'Quick city destinations'}
          </Text>
        </View>
        <View pointerEvents="none" style={styles.bannerArt}>
          <CitySkylineIllustration />
        </View>
      </View>

      {/* Smooth Parallax Stacked Carousel (GestureHandler-safe inside sheet) */}
      <AnimatedScrollView
        horizontal
        nestedScrollEnabled
        disallowInterruption
        showsHorizontalScrollIndicator={false}
        snapToInterval={SNAP_INTERVAL}
        snapToAlignment="start"
        decelerationRate="fast"
        contentContainerStyle={styles.carousel}
        scrollEventThrottle={16}
        onMomentumScrollEnd={(e) => {
          const idx = Math.round(e.nativeEvent.contentOffset.x / SNAP_INTERVAL);
          setActiveIdx(Math.max(0, Math.min(cards.length - 1, idx)));
        }}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { x: scrollX } } }],
          { useNativeDriver: true },
        )}
      >
        {cards.map((card, index) => {
          const Icon = card.Icon;
          const inputRange = [
            (index - 1) * SNAP_INTERVAL,
            index * SNAP_INTERVAL,
            (index + 1) * SNAP_INTERVAL,
          ];
          const scale = scrollX.interpolate({
            inputRange,
            outputRange: [0.94, 1, 0.94],
            extrapolate: 'clamp',
          });
          const translateY = scrollX.interpolate({
            inputRange,
            outputRange: [6, 0, 6],
            extrapolate: 'clamp',
          });
          const iconParallaxX = scrollX.interpolate({
            inputRange,
            outputRange: [18, 0, -18],
            extrapolate: 'clamp',
          });
          const opacity = scrollX.interpolate({
            inputRange,
            outputRange: [0.84, 1, 0.84],
            extrapolate: 'clamp',
          });

          return (
            <Animated.View
              key={card.key}
              style={{ width: CARD_WIDTH, opacity, transform: [{ scale }, { translateY }] }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ride to ${card.label}`}
                onPress={() => handlePress(card)}
                style={({ pressed }) => [
                  styles.card,
                  { backgroundColor: card.bg },
                  pressed && styles.pressed,
                ]}
              >
                {/* Parallax decorative arc + icon */}
                <Animated.View
                  pointerEvents="none"
                  style={[styles.decoWrap, { transform: [{ translateX: iconParallaxX }] }]}
                >
                  <Svg width={120} height={120} viewBox="0 0 120 120">
                    <Circle
                      cx="84"
                      cy="38"
                      r="46"
                      stroke={card.accent}
                      strokeOpacity={0.22}
                      strokeWidth="1.2"
                      fill="none"
                    />
                    <Circle
                      cx="84"
                      cy="38"
                      r="26"
                      fill={card.accent}
                      fillOpacity={0.14}
                    />
                  </Svg>
                </Animated.View>

                <View style={styles.cardTop}>
                  <View style={styles.iconCircle}>
                    <Icon color={card.accent} size={17} strokeWidth={2.3} />
                  </View>
                  <Text style={[styles.tagText, { color: card.accent }]}>{card.tag}</Text>
                </View>

                <View style={styles.cardBottom}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {card.label}
                    </Text>
                    <Text style={styles.cardMeta} numberOfLines={1}>
                      {card.meta}
                    </Text>
                  </View>
                  <View style={styles.goDot}>
                    <ArrowRight color="#062318" size={14} strokeWidth={2.6} />
                  </View>
                </View>
              </Pressable>
            </Animated.View>
          );
        })}
      </AnimatedScrollView>

      {/* Subtle Synced Pagination Dots */}
      <View style={styles.dotsRow}>
        {cards.map((card, idx) => (
          <View
            key={card.key}
            style={[styles.dot, idx === activeIdx && styles.dotActive]}
          />
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  banner: {
    borderRadius: 16,
    backgroundColor: '#062318',
    overflow: 'hidden',
    minHeight: 96,
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.2)',
  },
  bannerCopy: {
    paddingHorizontal: 14,
    paddingTop: 12,
    zIndex: 2,
    gap: 1,
  },
  bannerEyebrow: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 1.5,
    color: '#34D399',
  },
  bannerTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    letterSpacing: -0.3,
    color: '#FFFFFF',
  },
  bannerArt: {
    width: '100%',
    height: 64,
    marginTop: -12,
  },
  carousel: {
    gap: CARD_GAP,
    paddingRight: 24,
    paddingVertical: 2,
  },
  card: {
    height: 118,
    borderRadius: 18,
    padding: 12,
    justifyContent: 'space-between',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  decoWrap: {
    position: 'absolute',
    right: -18,
    top: -16,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagText: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 1.2,
  },
  cardBottom: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 2,
  },
  cardTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    letterSpacing: -0.2,
    color: '#FFFFFF',
  },
  cardMeta: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: 'rgba(226, 232, 240, 0.78)',
  },
  goDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: -2,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#CBD5E1',
  },
  dotActive: {
    width: 18,
    backgroundColor: p.primary,
  },
  pressed: { opacity: 0.9 },
});
