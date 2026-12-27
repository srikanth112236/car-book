import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Maximize2 } from 'lucide-react-native';
import { FullScreenPromoModal } from '../../components/promos/FullScreenPromoModal';
import type { InAppPromo } from '../../lib/inAppPromos';

const ALL_10_MODALS: InAppPromo[] = [
  {
    id: 'demo_1',
    key: 'scratch_and_ride',
    format: 'scratch_card',
    title: 'Scratch to reveal your ride bonus',
    body: 'Rub the card to unlock ₹20–₹75 off your next ride.',
    ctaLabel: 'Apply reward',
    deepLink: '/book',
    couponCode: 'SCRATCH50',
    accentColor: '#0F766E',
    interactiveConfig: { minRewardRs: 20, maxRewardRs: 75 },
  },
  {
    id: 'demo_2',
    key: 'ride_streak_tracker',
    format: 'streak_bar',
    title: '2 of 3 rides done this week',
    body: 'Take 1 more ride to unlock ₹50 instant wallet credit.',
    ctaLabel: 'Complete streak',
    deepLink: '/book',
    couponCode: 'STREAK50',
    accentColor: '#2563EB',
    interactiveConfig: { goalTrips: 3, currentTrips: 2, rewardRs: 50 },
  },
  {
    id: 'demo_3',
    key: 'weekend_flash_drop',
    format: 'countdown_hero',
    title: 'Weekend rides at 25% off',
    body: 'Limited claims left before tonight’s window closes.',
    ctaLabel: 'Claim & ride',
    deepLink: '/book',
    couponCode: 'WKND25',
    accentColor: '#DC2626',
    remainingClaims: 142,
    interactiveConfig: { countdownSeconds: 8100 },
  },
  {
    id: 'demo_4',
    key: 'live_fare_drop_pill',
    format: 'floating_pill',
    title: 'Surge dropped 20% near you',
    body: 'Lock your fare now before peak returns.',
    ctaLabel: 'Book now',
    deepLink: '/book',
    couponCode: '',
    accentColor: '#059669',
    interactiveConfig: { dropPercent: 20 },
  },
  {
    id: 'demo_5',
    key: 'airport_return_loop',
    format: 'route_sheet',
    title: 'Need an airport pickup?',
    body: 'Pre-book in 1 tap and skip the arrival queue.',
    ctaLabel: 'Lock airport ride',
    deepLink: '/book?preset=airport_return',
    couponCode: 'AIRPORT30',
    accentColor: '#0F766E',
    interactiveConfig: { discountRs: 30 },
  },
  {
    id: 'demo_6',
    key: 'post_ride_reward_wheel',
    format: 'reward_wheel',
    title: 'Spin for a trip reward',
    body: 'You earned 1 free spin for completing your ride.',
    ctaLabel: 'Spin now',
    deepLink: '/rewards',
    couponCode: 'SPINWIN',
    accentColor: '#D97706',
    interactiveConfig: {},
  },
  {
    id: 'demo_7',
    key: 'pass_savings_slider',
    format: 'interactive_slider',
    title: 'See what Kwiqdo Pass saves you',
    body: 'Adjust your weekly rides to preview monthly savings.',
    ctaLabel: 'Get Kwiqdo Pass',
    deepLink: '/pass',
    couponCode: 'PASS99',
    accentColor: '#0E7490',
    interactiveConfig: { minRidesPerWeek: 2, maxRidesPerWeek: 20, avgSavingPerRideRs: 28 },
  },
  {
    id: 'demo_8',
    key: 'story_strip_deals',
    format: 'story_strip',
    title: 'Live offers near you',
    body: 'Tap any circle for rain tips, weekend deals, and rewards.',
    ctaLabel: 'Explore offers',
    deepLink: '/book',
    couponCode: '',
    accentColor: '#0F766E',
    interactiveConfig: {},
  },
  {
    id: 'demo_9',
    key: 'refer_unlock_100',
    format: 'share_sheet',
    title: 'Give ₹50, earn ₹100',
    body: 'Share your invite link with friends who ride daily.',
    ctaLabel: 'Share invite',
    deepLink: '/refer',
    couponCode: 'REFER100',
    accentColor: '#7C3AED',
    interactiveConfig: { goalFriends: 3, rewardPerFriendRs: 100 },
  },
  {
    id: 'demo_10',
    key: 'festival_celebration_modal',
    format: 'confetti_modal',
    title: 'Celebrate with ₹60 off today',
    body: 'Special festive rides with instant checkout discount.',
    ctaLabel: 'Claim festive offer',
    deepLink: '/book',
    couponCode: 'FESTIVE60',
    accentColor: '#EA580C',
    interactiveConfig: { defaultRewardRs: 60 },
  },
];

export default function PromoShowcaseScreen() {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [claimedMap, setClaimedMap] = useState<Record<string, number>>({});

  const activePromo = activeIdx !== null ? ALL_10_MODALS[activeIdx] : null;
  if (!__DEV__) return null;

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          style={styles.backBtn}
          accessibilityLabel="Back"
        >
          <ArrowLeft size={20} color="#0F172A" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>10 Full-Screen Promo Modals</Text>
          <Text style={styles.sub}>Tap any card or switch inside the modal</Text>
        </View>
        <Pressable
          onPress={() => setActiveIdx(0)}
          style={styles.launchBtn}
        >
          <Text style={styles.launchText}>Open all</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.grid}>
        {ALL_10_MODALS.map((item, idx) => (
          <Pressable
            key={item.key}
            onPress={() => setActiveIdx(idx)}
            style={styles.card}
          >
            <View style={[styles.swatch, { backgroundColor: item.accentColor }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{item.title}</Text>
              <Text style={styles.cardMeta}>
                #{idx + 1} · {item.format}
              </Text>
            </View>
            <Maximize2 size={18} color="#475569" />
          </Pressable>
        ))}
      </ScrollView>

      <FullScreenPromoModal
        visible={activeIdx !== null}
        promo={activePromo}
        claimedRs={activePromo ? claimedMap[activePromo.id] ?? null : null}
        onClose={() => setActiveIdx(null)}
        onPrimaryAction={() => {
          if (!activePromo) return;
          if (['scratch_card', 'reward_wheel', 'confetti_modal'].includes(activePromo.format)) {
            setClaimedMap((prev) => ({
              ...prev,
              [activePromo.id]: activePromo.format === 'confetti_modal' ? 60 : 50,
            }));
          } else {
            setActiveIdx(null);
          }
        }}
        showcaseIndex={activeIdx ?? 0}
        showcaseTotal={ALL_10_MODALS.length}
        onPrev={() =>
          setActiveIdx((i) =>
            i === null ? 0 : (i - 1 + ALL_10_MODALS.length) % ALL_10_MODALS.length,
          )
        }
        onNext={() =>
          setActiveIdx((i) => (i === null ? 0 : (i + 1) % ALL_10_MODALS.length))
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0F172A',
  },
  sub: {
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
    color: '#64748B',
  },
  launchBtn: {
    borderRadius: 10,
    backgroundColor: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  launchText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontFamily: 'Manrope_700Bold',
  },
  grid: {
    padding: 16,
    gap: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    minHeight: 68,
  },
  swatch: {
    width: 10,
    height: 40,
    borderRadius: 5,
  },
  cardTitle: {
    fontSize: 14,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  cardMeta: {
    marginTop: 2,
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
    color: '#64748B',
  },
});
