import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { ArrowRight } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ASSETS_3D } from '../../constants/assets3d';
import { fonts, radii } from '../../theme/tokens';

const GUIDE_SEEN_KEY = 'kwiqdo_pilot_guide_seen_v1';

const IMG_VERIFY = require('../../../assets/auth/captain-auth-hero.jpg');
const IMG_EARNINGS = require('../../../assets/earnings/cap_earnings_payout_success_3d.jpg');
const IMG_START = require('../../../assets/onboarding/captain-payments.jpg');

type TextPlacement = 'left' | 'center' | 'right' | 'top-left' | 'finale';

const SLIDES = [
  {
    id: 'welcome',
    code: '01',
    accent: '#A7F3D0',
    bg: '#051510',
    eyebrow: 'ONE APP, TWO STREAMS',
    title: 'Rides & Parcels.\nOne Shift.',
    body: 'Switch cleanly between passenger rides and parcel drops from one shift deck.',
    meta: 'Live Dispatch  ·  Clear Fares  ·  Fair Queue',
    image: ASSETS_3D.mascot.onlineHelmet,
    placement: 'left' as TextPlacement,
  },
  {
    id: 'kyc',
    code: '02',
    accent: '#6EE7B7',
    bg: '#041A14',
    eyebrow: 'INSTANT VERIFICATION',
    title: 'Verify Once.\nStored Forever.',
    body: 'Validate RC and DL by number or photo. Approved passes stay locked until expiry.',
    meta: 'VAHAN RC  ·  Sarathi DL  ·  Bank Check',
    image: IMG_VERIFY,
    placement: 'center' as TextPlacement,
  },
  {
    id: 'map',
    code: '03',
    accent: '#99F6E4',
    bg: '#041618',
    eyebrow: 'GARAGE & DISPATCH',
    title: 'Go Online.\nStay in Control.',
    body: 'Manage bikes, autos, or cabs in one tap and jump into high-demand zones.',
    meta: 'Heatmaps  ·  1-Tap Accept  ·  Active Garage',
    image: ASSETS_3D.vehicles.CAB_MINI,
    placement: 'right' as TextPlacement,
  },
  {
    id: 'earnings',
    code: '04',
    accent: '#FDE68A',
    bg: '#09110D',
    eyebrow: 'EARNINGS & PAYOUTS',
    title: 'Transparent\nEvery Trip.',
    body: 'Track exact fare, bonus streaks, and direct payouts to your verified bank.',
    meta: 'Daily Fares  ·  Direct Bank  ·  Streaks',
    image: IMG_EARNINGS,
    placement: 'top-left' as TextPlacement,
  },
  {
    id: 'start',
    code: '05',
    accent: '#D1FAE5',
    bg: '#051610',
    eyebrow: '2-MINUTE SETUP',
    title: 'Ready to\nGo Online?',
    body: 'Finish your verification once — cards stay saved and synced to your dashboard.',
    meta: '~2 Minutes  ·  Encrypted  ·  No Re-Uploads',
    image: IMG_START,
    placement: 'finale' as TextPlacement,
  },
] as const;

type GuideSlide = (typeof SLIDES)[number];

const LAST_INDEX = SLIDES.length - 1;
const BG_INPUT = SLIDES.map((_, i) => i);
const BG_OUTPUT = SLIDES.map((s) => s.bg);

function EditorialGuideSlide({
  slide,
  pageIndex,
  width,
  height,
  topInset,
  bottomInset,
  scrollX,
  reducedMotion,
}: {
  slide: GuideSlide;
  pageIndex: number;
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  scrollX: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const isTop = slide.placement === 'top-left';
  const isCenter = slide.placement === 'center' || slide.placement === 'finale';
  const isRight = slide.placement === 'right';
  const isFinale = slide.placement === 'finale';

  // Subtle living film-frame Ken-Burns drift
  const kenBurns = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    kenBurns.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 7200, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 7200, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(kenBurns);
  }, [reducedMotion, kenBurns]);

  const imageStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 1) * width, pageIndex * width, (pageIndex + 1) * width];
    return {
      transform: [
        {
          translateX: interpolate(scrollX.value, input, [-width * 0.22, 0, width * 0.22], Extrapolation.CLAMP),
        },
        {
          scale: interpolate(scrollX.value, input, [1.12, 1.02, 1.12], Extrapolation.CLAMP) + kenBurns.value * 0.035,
        },
      ],
    };
  });

  // Layered staggered scroll choreography: kicker → rule → title → body → meta
  const kickerStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.85) * width, pageIndex * width, (pageIndex + 0.85) * width];
    const dir = isRight ? -1 : 1;
    return {
      opacity: interpolate(scrollX.value, input, [0, 1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: isCenter ? 0 : interpolate(scrollX.value, input, [dir * 26, 0, -dir * 26], Extrapolation.CLAMP) },
        { translateY: isTop ? interpolate(scrollX.value, input, [-16, 0, -16], Extrapolation.CLAMP) : interpolate(scrollX.value, input, [12, 0, 12], Extrapolation.CLAMP) },
      ],
    };
  });

  const ruleExpandStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.65) * width, pageIndex * width, (pageIndex + 0.65) * width];
    return {
      transform: [{ scaleX: interpolate(scrollX.value, input, [0.15, 1, 0.15], Extrapolation.CLAMP) }],
      opacity: interpolate(scrollX.value, input, [0.2, 1, 0.2], Extrapolation.CLAMP),
    };
  });

  const titleStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.78) * width, pageIndex * width, (pageIndex + 0.78) * width];
    const dir = isRight ? -1 : 1;
    return {
      opacity: interpolate(scrollX.value, input, [0, 1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: isCenter ? 0 : interpolate(scrollX.value, input, [dir * 42, 0, -dir * 42], Extrapolation.CLAMP) },
        { translateY: isTop ? interpolate(scrollX.value, input, [-20, 0, -20], Extrapolation.CLAMP) : interpolate(scrollX.value, input, [20, 0, 16], Extrapolation.CLAMP) },
        { scale: isCenter ? interpolate(scrollX.value, input, [0.93, 1, 0.93], Extrapolation.CLAMP) : 1 },
      ],
    };
  });

  const bodyStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.68) * width, pageIndex * width, (pageIndex + 0.68) * width];
    const dir = isRight ? -1 : 1;
    return {
      opacity: interpolate(scrollX.value, input, [0, 1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: isCenter ? 0 : interpolate(scrollX.value, input, [dir * 58, 0, -dir * 58], Extrapolation.CLAMP) },
        { translateY: isTop ? interpolate(scrollX.value, input, [-12, 0, -12], Extrapolation.CLAMP) : interpolate(scrollX.value, input, [24, 0, 18], Extrapolation.CLAMP) },
      ],
    };
  });

  const metaStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.56) * width, pageIndex * width, (pageIndex + 0.56) * width];
    return {
      opacity: interpolate(scrollX.value, input, [0, 1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(scrollX.value, input, [18, 0, 14], Extrapolation.CLAMP) },
      ],
    };
  });

  const accentBarStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 0.6) * width, pageIndex * width, (pageIndex + 0.6) * width];
    return {
      transform: [{ scaleY: interpolate(scrollX.value, input, [0.1, 1, 0.1], Extrapolation.CLAMP) }],
      opacity: interpolate(scrollX.value, input, [0.15, 1, 0.15], Extrapolation.CLAMP),
    };
  });

  const watermarkStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const input = [(pageIndex - 1) * width, pageIndex * width, (pageIndex + 1) * width];
    return {
      opacity: interpolate(scrollX.value, input, [0, 0.085, 0], Extrapolation.CLAMP),
      transform: [
        {
          translateX: interpolate(scrollX.value, input, [isRight ? -76 : 76, 0, isRight ? 76 : -76], Extrapolation.CLAMP),
        },
        {
          scale: interpolate(scrollX.value, input, [0.88, 1, 0.88], Extrapolation.CLAMP),
        },
      ],
    };
  });

  const baseBottom = Math.max(bottomInset, 20) + 114;

  const textContent = (
    <>
      <Animated.View
        style={[
          styles.kickerRow,
          isRight && styles.kickerRowReverse,
          isCenter && styles.justifyCenter,
          kickerStyle,
        ]}
      >
        <Animated.View
          style={[
            styles.kickerLine,
            { backgroundColor: slide.accent, transformOrigin: isRight ? 'right center' : 'left center' },
            ruleExpandStyle,
          ]}
        />
        <Text style={[styles.kickerText, { color: slide.accent }]}>{slide.eyebrow}</Text>
        {isCenter ? (
          <Animated.View
            style={[
              styles.kickerLine,
              { backgroundColor: slide.accent, transformOrigin: 'left center' },
              ruleExpandStyle,
            ]}
          />
        ) : null}
      </Animated.View>

      <Animated.Text
        style={[
          isFinale ? styles.titleFinale : styles.title,
          isCenter && styles.textCenter,
          isRight && styles.textRight,
          titleStyle,
        ]}
      >
        {slide.title}
      </Animated.Text>

      {isFinale ? (
        <Animated.View
          style={[styles.finaleDivider, { backgroundColor: slide.accent }, ruleExpandStyle]}
        />
      ) : null}

      <Animated.Text
        style={[
          styles.body,
          isCenter && styles.textCenter,
          isRight && styles.textRight,
          bodyStyle,
        ]}
      >
        {slide.body}
      </Animated.Text>

      <Animated.View
        style={[
          styles.metaRow,
          isCenter && styles.justifyCenter,
          isRight && styles.justifyEnd,
          metaStyle,
        ]}
      >
        <View style={[styles.metaDot, { backgroundColor: slide.accent }]} />
        <Text
          style={[
            styles.meta,
            isCenter && styles.textCenter,
            isRight && styles.textRight,
          ]}
        >
          {slide.meta}
        </Text>
      </Animated.View>
    </>
  );

  return (
    <View style={[styles.page, isTop && styles.pageTop, { width, height }]}>
      <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>
        <Image
          source={slide.image}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={220}
        />
      </Animated.View>

      {/* Scrim tailored to text placement so artwork stays crisp */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs>
            {isTop ? (
              <LinearGradient id={`pg-${slide.id}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={slide.bg} stopOpacity="0.94" />
                <Stop offset="0.34" stopColor={slide.bg} stopOpacity="0.72" />
                <Stop offset="0.56" stopColor={slide.bg} stopOpacity="0.12" />
                <Stop offset="0.8" stopColor={slide.bg} stopOpacity="0.52" />
                <Stop offset="1" stopColor={slide.bg} stopOpacity="0.96" />
              </LinearGradient>
            ) : (
              <LinearGradient id={`pg-${slide.id}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={slide.bg} stopOpacity="0.44" />
                <Stop offset="0.26" stopColor={slide.bg} stopOpacity="0.05" />
                <Stop offset="0.52" stopColor={slide.bg} stopOpacity="0.48" />
                <Stop offset="0.78" stopColor={slide.bg} stopOpacity="0.9" />
                <Stop offset="1" stopColor={slide.bg} stopOpacity="0.98" />
              </LinearGradient>
            )}
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#pg-${slide.id})`} />
        </Svg>
      </View>

      {/* Depth watermark placed opposite the text focal point */}
      <Animated.Text
        pointerEvents="none"
        style={[
          styles.watermark,
          isTop
            ? { bottom: baseBottom + 8, right: 20 }
            : isRight
              ? { bottom: baseBottom + 86, left: 18 }
              : isCenter
                ? { bottom: baseBottom + 108, alignSelf: 'center', right: undefined }
                : { bottom: baseBottom + 86, right: 20 },
          watermarkStyle,
        ]}
      >
        {slide.code}
      </Animated.Text>

      {/* Slide 04 uses an architectural vertical accent rail; all others lock to clean grid */}
      {isTop ? (
        <View style={[styles.topLeadWrap, { paddingTop: Math.max(topInset, 14) + 74 }]}>
          <Animated.View
            style={[styles.verticalAccent, { backgroundColor: slide.accent }, accentBarStyle]}
          />
          <View style={styles.topLeadInner}>{textContent}</View>
        </View>
      ) : (
        <View
          style={[
            styles.copyWrap,
            { paddingBottom: isCenter ? baseBottom + 20 : baseBottom },
            isCenter && styles.alignCenter,
            isRight && styles.alignRight,
          ]}
        >
          {textContent}
        </View>
      )}
    </View>
  );
}

/** GPU-only continuous progress track synced 1:1 with horizontal scroll. */
function SyncedProgressRail({
  width,
  scrollX,
  accent,
  onSelect,
}: {
  width: number;
  scrollX: SharedValue<number>;
  accent: string;
  onSelect: (index: number) => void;
}) {
  const maxScroll = Math.max(1, width * LAST_INDEX);

  const fillStyle = useAnimatedStyle(() => {
    const progress = Math.max(0.06, Math.min(1, scrollX.value / maxScroll));
    return {
      transform: [{ scaleX: progress }],
    };
  });

  return (
    <View style={styles.railSection}>
      <View style={styles.railTrack} pointerEvents="none">
        <Animated.View style={[styles.railFill, { backgroundColor: accent }, fillStyle]} />
      </View>

      <View style={styles.railTapRow}>
        {SLIDES.map((item, i) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`Go to slide ${i + 1}`}
            hitSlop={{ top: 14, bottom: 14, left: 0, right: 0 }}
            onPress={() => onSelect(i)}
            style={styles.railTapSegment}
          />
        ))}
      </View>
    </View>
  );
}

export function PilotFirstTimeGuide({
  loaded,
  kycVerified,
}: {
  loaded: boolean;
  kycVerified: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = Boolean(useReducedMotion());
  const scrollRef = useRef<Animated.ScrollView>(null);
  const scrollX = useSharedValue(0);
  const [visible, setVisible] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!loaded || kycVerified) return;
    let active = true;
    void SecureStore.getItemAsync(GUIDE_SEEN_KEY)
      .then((seen) => {
        if (active && seen !== '1') setVisible(true);
      })
      .catch(() => {
        if (active) setVisible(true);
      });
    return () => {
      active = false;
    };
  }, [loaded, kycVerified]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollX.value = e.contentOffset.x;
    },
  });

  const bgAnimStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      scrollX.value / Math.max(1, width),
      BG_INPUT,
      BG_OUTPUT,
    ),
  }));

  const skipFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollX.value,
      [(LAST_INDEX - 1) * width, (LAST_INDEX - 0.35) * width],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const swipeNudge = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) return;
    swipeNudge.value = withRepeat(
      withSequence(
        withTiming(5, { duration: 900, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 900, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(swipeNudge);
  }, [reducedMotion, swipeNudge]);

  const swipeArrowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeNudge.value }],
  }));

  const swipeCueStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollX.value,
      [0, width * 0.65, width * 2.5, (LAST_INDEX - 0.35) * width],
      [1, 0.72, 0.55, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const ctaRevealStyle = useAnimatedStyle(() => {
    const start = (LAST_INDEX - 0.7) * width;
    const end = LAST_INDEX * width;
    return {
      opacity: interpolate(scrollX.value, [start, end], [0, 1], Extrapolation.CLAMP),
      transform: [
        {
          translateY: interpolate(scrollX.value, [start, end], [16, 0], Extrapolation.CLAMP),
        },
        {
          scale: interpolate(scrollX.value, [start, end], [0.96, 1], Extrapolation.CLAMP),
        },
      ],
    };
  });

  const goTo = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(LAST_INDEX, target));
      void Haptics.selectionAsync().catch(() => {});
      setIndex(clamped);
      scrollRef.current?.scrollTo({
        x: clamped * width,
        animated: !reducedMotion,
      });
    },
    [width, reducedMotion],
  );

  const handleMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width));
      if (next >= 0 && next < SLIDES.length && next !== index) {
        setIndex(next);
        void Haptics.selectionAsync().catch(() => {});
      }
    },
    [index, width],
  );

  const close = useCallback((goToDocs: boolean) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    void SecureStore.setItemAsync(GUIDE_SEEN_KEY, '1').catch(() => {});
    setVisible(false);
    if (goToDocs) router.push('/documents');
  }, []);

  if (!visible) return null;

  const slide = SLIDES[index];
  const isLast = index === LAST_INDEX;

  return (
    <Modal visible={visible} animationType="fade" presentationStyle="fullScreen" statusBarTranslucent>
      <StatusBar style="light" />
      <Animated.View style={[styles.root, bgAnimStyle]}>
        <Animated.ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          bounces={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onMomentumScrollEnd={handleMomentumEnd}
          decelerationRate="fast"
          style={StyleSheet.absoluteFill}
        >
          {SLIDES.map((item, i) => (
            <EditorialGuideSlide
              key={item.id}
              slide={item}
              pageIndex={i}
              width={width}
              height={height}
              topInset={insets.top}
              bottomInset={insets.bottom}
              scrollX={scrollX}
              reducedMotion={reducedMotion}
            />
          ))}
        </Animated.ScrollView>

        {/* Top Chrome: Quiet brand mark + Skip fading out on final slide */}
        <View style={[styles.topBar, { top: Math.max(insets.top, 14) + 12 }]} pointerEvents="box-none">
          <View style={styles.brandMark}>
            <View style={[styles.brandDot, { backgroundColor: slide.accent }]} />
            <Text style={styles.brandText}>KWIQDO PILOT</Text>
          </View>

          <Animated.View style={skipFadeStyle} pointerEvents={isLast ? 'none' : 'auto'}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip guide"
              onPress={() => close(false)}
              hitSlop={12}
              style={({ pressed }) => [styles.skipBtn, pressed && styles.pressed]}
            >
              <Text style={styles.skipText}>Skip</Text>
            </Pressable>
          </Animated.View>
        </View>

        {/* Bottom Synced Chrome: Continuous progress rail + counter / swipe cue OR Start Verification */}
        <View
          style={[styles.bottomDock, { bottom: Math.max(insets.bottom, 20) + 12 }]}
          pointerEvents="box-none"
        >
          <SyncedProgressRail
            width={width}
            scrollX={scrollX}
            accent={slide.accent}
            onSelect={goTo}
          />

          <View style={styles.footerRow} pointerEvents="box-none">
            <View style={styles.counterRow}>
              <Text style={styles.counterActive}>{slide.code}</Text>
              <Text style={styles.counterTotal}>/ 0{SLIDES.length}</Text>
            </View>

            <View style={styles.rightSlot} pointerEvents="box-none">
              <Animated.View style={[styles.swipeCue, swipeCueStyle]} pointerEvents="none">
                <Text style={styles.swipeText}>Swipe</Text>
                <Animated.View style={swipeArrowStyle}>
                  <ArrowRight color="rgba(255,255,255,0.68)" size={14} strokeWidth={2.2} />
                </Animated.View>
              </Animated.View>

              <Animated.View
                style={[styles.ctaLayer, ctaRevealStyle]}
                pointerEvents={isLast ? 'auto' : 'none'}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start Verification"
                  onPress={() => close(true)}
                  style={({ pressed }) => [
                    styles.ctaBtn,
                    { backgroundColor: slide.accent },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.ctaText}>Start Verification</Text>
                  <ArrowRight color="#04150F" size={16} strokeWidth={2.6} />
                </Pressable>
              </Animated.View>
            </View>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  page: { overflow: 'hidden', justifyContent: 'flex-end' },
  pageTop: { justifyContent: 'flex-start' },

  watermark: {
    position: 'absolute',
    fontFamily: fonts.extrabold,
    fontSize: 120,
    lineHeight: 120,
    color: '#FFFFFF',
    letterSpacing: -5,
    fontVariant: ['tabular-nums'],
  },

  copyWrap: {
    paddingHorizontal: 26,
    gap: 11,
    alignItems: 'flex-start',
  },
  topLeadWrap: {
    paddingHorizontal: 26,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 15,
  },
  topLeadInner: {
    flex: 1,
    gap: 11,
    alignItems: 'flex-start',
  },
  verticalAccent: {
    width: 2.5,
    borderRadius: 2,
    transformOrigin: 'top center',
    marginVertical: 2,
  },
  alignCenter: { alignItems: 'center' },
  alignRight: { alignItems: 'flex-end' },
  justifyCenter: { justifyContent: 'center' },
  justifyEnd: { justifyContent: 'flex-end' },
  textCenter: { textAlign: 'center' },
  textRight: { textAlign: 'right' },
  kickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  kickerRowReverse: { flexDirection: 'row-reverse' },
  kickerLine: {
    width: 26,
    height: 2,
    borderRadius: 1,
  },
  kickerText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 2.6,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 38,
    lineHeight: 41,
    color: '#FFFFFF',
    letterSpacing: -1.3,
  },
  titleFinale: {
    fontFamily: fonts.extrabold,
    fontSize: 44,
    lineHeight: 47,
    color: '#FFFFFF',
    letterSpacing: -1.6,
  },
  finaleDivider: {
    width: 44,
    height: 2,
    borderRadius: 1,
    marginVertical: 2,
  },
  body: {
    fontFamily: fonts.medium,
    fontSize: 14.5,
    lineHeight: 21.5,
    color: 'rgba(244, 248, 245, 0.8)',
    maxWidth: 296,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  metaDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    opacity: 0.9,
  },
  meta: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    lineHeight: 16,
    color: 'rgba(244, 248, 245, 0.6)',
    letterSpacing: 0.5,
  },

  topBar: {
    position: 'absolute',
    left: 26,
    right: 26,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandMark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  brandText: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#FFFFFF',
    letterSpacing: 2.6,
  },
  skipBtn: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  skipText: {
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: 'rgba(255,255,255,0.76)',
    letterSpacing: 0.2,
  },

  bottomDock: {
    position: 'absolute',
    left: 26,
    right: 26,
    gap: 16,
  },
  railSection: {
    height: 16,
    justifyContent: 'center',
  },
  railTrack: {
    height: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
  },
  railFill: {
    width: '100%',
    height: '100%',
    transformOrigin: 'left center',
  },
  railTapRow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  railTapSegment: {
    flex: 1,
  },

  footerRow: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  counterActive: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.5,
  },
  counterTotal: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.44)',
    fontVariant: ['tabular-nums'],
  },

  rightSlot: {
    minWidth: 168,
    height: 48,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  swipeCue: {
    position: 'absolute',
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  swipeText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: 'rgba(255,255,255,0.62)',
    letterSpacing: 0.4,
  },
  ctaLayer: {
    position: 'absolute',
    right: 0,
  },
  ctaBtn: {
    height: 48,
    paddingHorizontal: 22,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctaText: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: '#04150F',
    letterSpacing: -0.1,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.96 }],
  },
});
