import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowRight, Gift, Package, ShieldCheck, Ticket } from 'lucide-react-native';
import { memo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ScrollView as RNGHScrollView } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { fonts, radii, spacing } from '../../theme/tokens';

const AnimatedScrollView = Animated.createAnimatedComponent(RNGHScrollView);
const BANNER_HEIGHT = 200;

const BANNERS = [
  {
    key: 'pass',
    eyebrow: 'KWIQDO PASS',
    title: 'Zero platform fees\non your daily rides.',
    sub: 'Save 5%–10% on every trip with monthly plans.',
    cta: 'Explore Pass',
    route: '/pass',
    bg: '#062318',
    accent: '#34D399',
    Icon: Ticket,
  },
  {
    key: 'parcel',
    eyebrow: 'FAST PARCELS',
    title: 'Send packages across\ntown in minutes.',
    sub: 'Verified pilots with pickup & drop photo proof.',
    cta: 'Send Parcel',
    route: '/parcel/send',
    bg: '#0C2340',
    accent: '#60A5FA',
    Icon: Package,
  },
  {
    key: 'safety',
    eyebrow: 'SAFE RIDES',
    title: 'Every trip backed by\nOTP & live SOS.',
    sub: 'Real-time tracking shared with trusted contacts.',
    cta: 'Safety Hub',
    route: '/settings/safety',
    bg: '#1E1B3A',
    accent: '#A78BFA',
    Icon: ShieldCheck,
  },
  {
    key: 'refer',
    eyebrow: 'REFER & EARN',
    title: 'Invite friends.\nUnlock ride rewards.',
    sub: 'Share your code and save on your next ride.',
    cta: 'Invite Now',
    route: '/invite',
    bg: '#231810',
    accent: '#FBBF24',
    Icon: Gift,
  },
] as const;

/**
 * Full-width edge-to-edge 200px tall stacked 3D horizontal carousel.
 * Zero gap between slides while paging, smooth rotateY + scale depth physics,
 * GestureHandler-safe inside Home BottomSheetScrollView.
 */
export const HomePromoBanners = memo(function HomePromoBanners() {
  const { width } = useWindowDimensions();
  const slideWidth = Math.max(280, width - spacing.pageMargin * 2);
  const scrollX = useRef(new Animated.Value(0)).current;
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <View style={styles.wrap}>
      <View style={[styles.viewport, { width: slideWidth }]}>
        <AnimatedScrollView
          horizontal
          pagingEnabled
          nestedScrollEnabled
          disallowInterruption
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          scrollEventThrottle={16}
          onMomentumScrollEnd={(e) => {
            const idx = Math.round(e.nativeEvent.contentOffset.x / slideWidth);
            setActiveIndex(Math.max(0, Math.min(BANNERS.length - 1, idx)));
          }}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: scrollX } } }],
            { useNativeDriver: true },
          )}
        >
          {BANNERS.map((banner, index) => {
            const Icon = banner.Icon;
            const inputRange = [
              (index - 1) * slideWidth,
              index * slideWidth,
              (index + 1) * slideWidth,
            ];
            const scale = scrollX.interpolate({
              inputRange,
              outputRange: [0.92, 1, 0.92],
              extrapolate: 'clamp',
            });
            const rotateY = scrollX.interpolate({
              inputRange,
              outputRange: ['10deg', '0deg', '-10deg'],
              extrapolate: 'clamp',
            });
            const artShiftX = scrollX.interpolate({
              inputRange,
              outputRange: [34, 0, -34],
              extrapolate: 'clamp',
            });
            const opacity = scrollX.interpolate({
              inputRange,
              outputRange: [0.72, 1, 0.72],
              extrapolate: 'clamp',
            });

            return (
              <View key={banner.key} style={{ width: slideWidth, height: BANNER_HEIGHT }}>
                <Animated.View
                  style={[
                    styles.cardOuter,
                    {
                      backgroundColor: banner.bg,
                      opacity,
                      transform: [{ perspective: 900 }, { rotateY }, { scale }],
                    },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${banner.eyebrow}: ${banner.cta}`}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      router.push(banner.route as never);
                    }}
                    style={({ pressed }) => [styles.cardInner, pressed && styles.pressed]}
                  >
                    {/* Parallax architectural geometry */}
                    <Animated.View
                      pointerEvents="none"
                      style={[styles.artWrap, { transform: [{ translateX: artShiftX }] }]}
                    >
                      <Svg width={200} height={200} viewBox="0 0 200 200">
                        <Circle
                          cx="138"
                          cy="92"
                          r="74"
                          stroke={banner.accent}
                          strokeOpacity={0.22}
                          strokeWidth="1.2"
                          fill="none"
                        />
                        <Circle
                          cx="138"
                          cy="92"
                          r="48"
                          fill={banner.accent}
                          fillOpacity={0.14}
                        />
                        <Rect
                          x="96"
                          y="138"
                          width="26"
                          height="48"
                          rx="3"
                          fill="rgba(255,255,255,0.08)"
                        />
                        <Rect
                          x="128"
                          y="120"
                          width="32"
                          height="66"
                          rx="3"
                          fill="rgba(255,255,255,0.11)"
                        />
                        <Path
                          d="M 48 164 Q 112 132, 186 154"
                          stroke={banner.accent}
                          strokeWidth="2"
                          strokeDasharray="4 5"
                          fill="none"
                          opacity={0.65}
                        />
                        <Line
                          x1="20"
                          y1="186"
                          x2="190"
                          y2="186"
                          stroke={banner.accent}
                          strokeOpacity={0.25}
                          strokeWidth="1.5"
                        />
                      </Svg>
                    </Animated.View>

                    <View style={styles.topRow}>
                      <View style={styles.badge}>
                        <Icon color={banner.accent} size={13} strokeWidth={2.4} />
                        <Text style={[styles.eyebrow, { color: banner.accent }]}>
                          {banner.eyebrow}
                        </Text>
                      </View>
                      <Text style={styles.slideCount}>
                        {index + 1}/{BANNERS.length}
                      </Text>
                    </View>

                    <View style={styles.copyBlock}>
                      <Text style={styles.title} numberOfLines={2}>
                        {banner.title}
                      </Text>
                      <Text style={styles.sub} numberOfLines={1}>
                        {banner.sub}
                      </Text>
                    </View>

                    <View style={styles.ctaRow}>
                      <View style={styles.ctaPill}>
                        <Text style={styles.ctaText}>{banner.cta}</Text>
                        <ArrowRight color="#062318" size={14} strokeWidth={2.6} />
                      </View>
                    </View>
                  </Pressable>
                </Animated.View>
              </View>
            );
          })}
        </AnimatedScrollView>

        {/* Bottom-right overlay pagination pills */}
        <View pointerEvents="none" style={styles.dotsOverlay}>
          {BANNERS.map((b, idx) => (
            <View
              key={b.key}
              style={[styles.dot, idx === activeIndex && styles.dotActive]}
            />
          ))}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  viewport: {
    height: BANNER_HEIGHT,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#062318',
  },
  cardOuter: {
    flex: 1,
    overflow: 'hidden',
  },
  cardInner: {
    flex: 1,
    paddingHorizontal: 18,
    paddingVertical: 16,
    justifyContent: 'space-between',
  },
  artWrap: {
    position: 'absolute',
    right: -12,
    bottom: -10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 1.2,
  },
  slideCount: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: 'rgba(255,255,255,0.55)',
    fontVariant: ['tabular-nums'],
  },
  copyBlock: {
    gap: 4,
    maxWidth: '82%',
    zIndex: 2,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    lineHeight: 27,
    letterSpacing: -0.4,
    color: '#FFFFFF',
  },
  sub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(226,232,240,0.82)',
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 2,
  },
  ctaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
  },
  ctaText: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#062318',
  },
  dotsOverlay: {
    position: 'absolute',
    right: 16,
    bottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  dotActive: {
    width: 18,
    backgroundColor: '#FFFFFF',
  },
  pressed: { opacity: 0.92 },
});
