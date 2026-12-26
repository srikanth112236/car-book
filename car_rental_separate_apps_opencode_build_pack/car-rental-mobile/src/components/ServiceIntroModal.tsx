import { Image } from 'expo-image';
import * as SecureStore from 'expo-secure-store';
import { ArrowRight, Sparkles, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInUp } from 'react-native-reanimated';
import { colors, elevation, radii, spacing } from '../theme/tokens';

const p = colors.light;

export type IntroFeatureKey = 'parcel' | 'pass' | 'schedule' | 'multistop' | 'pin';

type IntroSlide = {
  eyebrow: string;
  title: string;
  body: string;
  image: number;
};

const IMG_PARCEL = require('../../assets/services/parcel.jpg');
const IMG_PASS = require('../../assets/services/pass.jpg');
const IMG_SCHEDULE = require('../../assets/services/schedule.jpg');
const IMG_MULTISTOP = require('../../assets/services/multistop.jpg');
const IMG_PIN = require('../../assets/services/pin-map.jpg');
const IMG_BIKE = require('../../assets/vehicles/bike-photo.jpg');
const IMG_CAB = require('../../assets/vehicles/cab-prime-photo.jpg');

const FEATURE_SLIDES: Record<IntroFeatureKey, IntroSlide[]> = {
  parcel: [
    {
      eyebrow: 'HOW PARCEL WORKS',
      title: 'Door-to-door city courier',
      body: 'Send documents, boxes, or bulk items across Hyderabad in minutes with instant upfront pricing.',
      image: IMG_PARCEL,
    },
    {
      eyebrow: 'FLEXIBLE & SAFE',
      title: 'Choose size & handling',
      body: 'Pick Small, Medium, Large, or XL Tempo with optional Fragile and Cold-Chain protection.',
      image: IMG_BIKE,
    },
    {
      eyebrow: 'OTP VERIFIED HANDOVER',
      title: 'Live tracking & proof',
      body: 'Every parcel is secured with receiver OTP verification, live pilot tracking, and GST invoice.',
      image: IMG_PIN,
    },
  ],
  pass: [
    {
      eyebrow: 'COMMUTER PASS',
      title: 'Save on every daily ride',
      body: 'Unlock zero platform fee and discounted base fares on bikes, autos, and cabs all month.',
      image: IMG_PASS,
    },
    {
      eyebrow: 'INSTANT ACTIVATION',
      title: 'Applies automatically',
      body: 'No coupon codes needed — your Pass discount is deducted automatically at quote lock.',
      image: IMG_CAB,
    },
    {
      eyebrow: 'TRANSPARENT BILLING',
      title: 'Cancel anytime, GST ready',
      body: 'Track total monthly savings in one tap with downloadable GST invoices for every trip.',
      image: IMG_PIN,
    },
  ],
  schedule: [
    {
      eyebrow: 'BOOK AHEAD',
      title: 'Reserve airport & early rides',
      body: 'Schedule pickups up to 7 days in advance with guaranteed pilot assignment before pickup.',
      image: IMG_SCHEDULE,
    },
    {
      eyebrow: 'LOCKED PRICING',
      title: 'Zero last-minute surge',
      body: 'Lock your fare upfront at booking time — no morning rush surprises or hidden wait fees.',
      image: IMG_CAB,
    },
    {
      eyebrow: 'LIVE REMINDERS',
      title: 'On-time pilot tracking',
      body: 'Get notified when your pilot is assigned and en route with live map tracking.',
      image: IMG_PIN,
    },
  ],
  multistop: [
    {
      eyebrow: 'MULTI-STOP TRIPS',
      title: 'Up to 3 stops in one ride',
      body: 'Pick up friends or drop errands along the way without booking separate trips.',
      image: IMG_MULTISTOP,
    },
    {
      eyebrow: 'SMART ROUTING',
      title: 'Upfront combined fare',
      body: 'See total distance, stop ETAs, and locked fare before your ride begins.',
      image: IMG_CAB,
    },
    {
      eyebrow: 'SEAMLESS HANDOFF',
      title: 'Track every stop live',
      body: 'Share your live multi-stop link with family and view itemized GST receipts.',
      image: IMG_PIN,
    },
  ],
  pin: [
    {
      eyebrow: 'PRECISION PIN',
      title: 'Drop pin at exact gate',
      body: 'Drag the interactive map pin to your exact society gate, metro exit, or landmark.',
      image: IMG_PIN,
    },
    {
      eyebrow: 'ZERO CONFUSION',
      title: 'Instant address lock',
      body: 'Auto-resolves street & area name so your pilot arrives right where you stand.',
      image: IMG_BIKE,
    },
    {
      eyebrow: 'FASTER PICKUPS',
      title: 'Works everywhere in zone',
      body: 'Save frequent pinned spots for one-tap repeat bookings anytime.',
      image: IMG_CAB,
    },
  ],
};

export async function hasSeenFeatureIntro(featureKey: IntroFeatureKey): Promise<boolean> {
  const val = await SecureStore.getItemAsync(`wh_intro_seen_${featureKey}`).catch(() => null);
  return val === '1';
}

export async function markFeatureIntroSeen(featureKey: IntroFeatureKey): Promise<void> {
  await SecureStore.setItemAsync(`wh_intro_seen_${featureKey}`, '1').catch(() => undefined);
}

export function ServiceIntroModal({
  featureKey,
  visible,
  autoCheckOnMount = false,
  onDone,
}: {
  featureKey: IntroFeatureKey;
  visible?: boolean;
  autoCheckOnMount?: boolean;
  onDone?: () => void;
}) {
  const [internalVisible, setInternalVisible] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!autoCheckOnMount) return;
    let active = true;
    void hasSeenFeatureIntro(featureKey).then((seen) => {
      if (active && !seen) setInternalVisible(true);
    });
    return () => {
      active = false;
    };
  }, [autoCheckOnMount, featureKey]);

  const isOpen = visible ?? internalVisible;
  const slides = FEATURE_SLIDES[featureKey];
  const slide = slides[index] ?? slides[0];
  const isLast = index === slides.length - 1;

  const dismiss = async () => {
    await markFeatureIntroSeen(featureKey);
    setInternalVisible(false);
    setIndex(0);
    onDone?.();
  };

  if (!isOpen) return null;

  return (
    <Modal visible={isOpen} transparent animationType="fade" onRequestClose={() => void dismiss()}>
      <View style={styles.backdrop}>
        <Animated.View entering={FadeInUp.duration(280)} style={styles.card}>
          <View style={styles.topRow}>
            <View style={styles.kickerPill}>
              <Sparkles color={p.primary} size={12} strokeWidth={2.4} />
              <Text style={styles.kickerText}>{slide.eyebrow}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip intro"
              onPress={() => void dismiss()}
              hitSlop={8}
              style={styles.closeBtn}
            >
              <X color={p.onSurfaceVariant} size={18} strokeWidth={2.3} />
            </Pressable>
          </View>

          <Animated.View key={index} entering={FadeIn.duration(220)} style={styles.slideBody}>
            <View style={styles.imgFrame}>
              <Image source={slide.image} style={styles.img} contentFit="cover" transition={200} />
            </View>
            <Text style={styles.title}>{slide.title}</Text>
            <Text style={styles.body}>{slide.body}</Text>
          </Animated.View>

          <View style={styles.dots}>
            {slides.map((s, i) => (
              <Pressable
                key={s.eyebrow}
                hitSlop={8}
                onPress={() => setIndex(i)}
                style={[styles.dot, i === index && styles.dotActive]}
              />
            ))}
          </View>

          <View style={styles.actionsRow}>
            {!isLast ? (
              <Pressable onPress={() => void dismiss()} style={styles.skipBtn}>
                <Text style={styles.skipText}>Skip</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => (isLast ? void dismiss() : setIndex((v) => v + 1))}
              style={styles.nextBtn}
            >
              <Text style={styles.nextText}>{isLast ? 'Get Started' : 'Next'}</Text>
              <ArrowRight color="#FFFFFF" size={17} strokeWidth={2.4} />
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 26, 20, 0.72)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 26,
    padding: spacing.lg,
    gap: 14,
    ...elevation.floating,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kickerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  kickerText: { color: p.primary, fontSize: 10.5, fontWeight: '900', letterSpacing: 0.8 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slideBody: { alignItems: 'center', gap: 10 },
  imgFrame: {
    width: '100%',
    height: 184,
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: '#F6FBF5',
    borderWidth: 1,
    borderColor: '#DCEAE1',
  },
  img: { width: '100%', height: '100%' },
  title: { color: p.onSurface, fontSize: 22, fontWeight: '900', textAlign: 'center' },
  body: {
    color: p.onSurfaceVariant,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    fontWeight: '500',
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#DCE4DE' },
  dotActive: { width: 22, backgroundColor: p.primary },
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 2 },
  skipBtn: {
    paddingHorizontal: 18,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: '#F1F6F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipText: { color: p.onSurfaceVariant, fontSize: 14, fontWeight: '800' },
  nextBtn: {
    flex: 1,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  nextText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
