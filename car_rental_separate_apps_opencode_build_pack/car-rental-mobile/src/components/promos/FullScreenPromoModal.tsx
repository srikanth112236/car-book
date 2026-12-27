import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Gift,
  MapPin,
  Plane,
  Share2,
  Sparkles,
  TrendingDown,
  Trophy,
  X,
  Zap,
} from 'lucide-react-native';
import type { InAppPromo } from '../../lib/inAppPromos';
import { CountdownBadge } from './CountdownBadge';
import { PassSavingsSlider } from './PassSavingsSlider';
import { PromoStoryStrip } from './PromoStoryStrip';
import { RewardWheelSpinner } from './RewardWheelSpinner';
import { ScratchCardReveal } from './ScratchCardReveal';
import { StreakProgressBar } from './StreakProgressBar';

interface ThemePalette {
  heroBg: string;
  accent: string;
  eyebrow: string;
  badgeText: string;
}

const TEMPLATE_THEMES: Record<string, ThemePalette> = {
  scratch_and_ride: {
    heroBg: '#064E3B',
    accent: '#0F766E',
    eyebrow: 'Scratch bonus',
    badgeText: 'Up to ₹75 off',
  },
  ride_streak_tracker: {
    heroBg: '#1E3A8A',
    accent: '#2563EB',
    eyebrow: 'Weekly streak',
    badgeText: '₹50 reward',
  },
  weekend_flash_drop: {
    heroBg: '#7F1D1D',
    accent: '#DC2626',
    eyebrow: 'Flash offer',
    badgeText: '25% off',
  },
  live_fare_drop_pill: {
    heroBg: '#065F46',
    accent: '#059669',
    eyebrow: 'Fare drop',
    badgeText: '20% lower now',
  },
  airport_return_loop: {
    heroBg: '#0F172A',
    accent: '#0F766E',
    eyebrow: 'Airport transfer',
    badgeText: '1-tap pickup',
  },
  post_ride_reward_wheel: {
    heroBg: '#78350F',
    accent: '#D97706',
    eyebrow: 'Trip reward',
    badgeText: '1 free spin',
  },
  pass_savings_slider: {
    heroBg: '#164E63',
    accent: '#0E7490',
    eyebrow: 'Kwiqdo Pass',
    badgeText: 'Daily savings',
  },
  story_strip_deals: {
    heroBg: '#18181B',
    accent: '#0F766E',
    eyebrow: 'Live deals',
    badgeText: 'Curated today',
  },
  refer_unlock_100: {
    heroBg: '#3B0764',
    accent: '#7C3AED',
    eyebrow: 'Invite & earn',
    badgeText: '₹100 per friend',
  },
  festival_celebration_modal: {
    heroBg: '#7C2D12',
    accent: '#EA580C',
    eyebrow: 'Festival special',
    badgeText: '₹60 instant off',
  },
};

function renderHeroIcon(key: string) {
  switch (key) {
    case 'scratch_and_ride':
    case 'post_ride_reward_wheel':
      return <Gift size={32} color="#FFFFFF" />;
    case 'ride_streak_tracker':
      return <Trophy size={32} color="#FFFFFF" />;
    case 'weekend_flash_drop':
      return <Zap size={32} color="#FFFFFF" />;
    case 'live_fare_drop_pill':
      return <TrendingDown size={32} color="#FFFFFF" />;
    case 'airport_return_loop':
      return <Plane size={32} color="#FFFFFF" />;
    case 'refer_unlock_100':
      return <Share2 size={32} color="#FFFFFF" />;
    case 'airport_route':
      return <MapPin size={32} color="#FFFFFF" />;
    default:
      return <Sparkles size={32} color="#FFFFFF" />;
  }
}

interface FullScreenPromoModalProps {
  visible: boolean;
  promo: InAppPromo | null;
  claimedRs?: number | null;
  busy?: boolean;
  onClose: () => void;
  onPrimaryAction: () => void;
  onCopyCoupon?: (code: string) => void;
  onStorySelect?: (deepLink: string) => void;
  /** Optional showcase switcher controls for previewing all 10 modals in sequence */
  showcaseIndex?: number;
  showcaseTotal?: number;
  onPrev?: () => void;
  onNext?: () => void;
}

export function FullScreenPromoModal({
  visible,
  promo,
  claimedRs = null,
  busy = false,
  onClose,
  onPrimaryAction,
  onCopyCoupon,
  onStorySelect,
  showcaseIndex,
  showcaseTotal,
  onPrev,
  onNext,
}: FullScreenPromoModalProps) {
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);

  if (!promo) return null;

  const theme = TEMPLATE_THEMES[promo.key] || {
    heroBg: '#0F172A',
    accent: promo.accentColor || '#0F766E',
    eyebrow: 'Exclusive offer',
    badgeText: 'Limited time',
  };
  const cfg = promo.interactiveConfig || {};
  const accent = promo.accentColor || theme.accent;

  const handleCopy = async () => {
    if (!promo.couponCode) return;
    await Clipboard.setStringAsync(promo.couponCode);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopied(true);
    onCopyCoupon?.(promo.couponCode);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleShare = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      await Share.share({
        message: `${promo.title} — ${promo.body} Code: ${promo.couponCode || 'KWIQDO'}`,
      });
    } catch {
      /* cancelled */
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View style={styles.card}>
          {/* Rounded colored hero banner */}
          <View style={[styles.hero, { backgroundColor: theme.heroBg }]}>
            <View style={styles.circleTopRight} />
            <View style={styles.circleBottomLeft} />

            {/* Top bar */}
            <View style={styles.topBar}>
              <View style={styles.eyebrowPill}>
                <Text style={styles.eyebrowText}>
                  {theme.eyebrow} · {theme.badgeText}
                </Text>
              </View>
              <Pressable
                onPress={onClose}
                hitSlop={12}
                style={styles.closeBtn}
                accessibilityLabel="Close offer"
              >
                <X size={18} color="#FFFFFF" />
              </Pressable>
            </View>

            {promo.imageUrl ? (
              <Image
                source={{ uri: promo.imageUrl }}
                style={styles.heroImage}
                contentFit="cover"
                transition={200}
              />
            ) : (
              <View style={styles.heroIconRow}>
                <View style={styles.heroIconCircle}>{renderHeroIcon(promo.key)}</View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.heroTitle} numberOfLines={2}>{promo.title}</Text>
                </View>
              </View>
            )}

            {promo.imageUrl ? (
              <Text style={styles.heroTitle} numberOfLines={2}>{promo.title}</Text>
            ) : null}

            <Text style={styles.heroBody} numberOfLines={2}>
              {claimedRs !== null
                ? `Unlocked ₹${claimedRs} off. Saved automatically for your next ride.`
                : promo.body}
            </Text>
          </View>

          {/* Scrollable format-specific interactive widget */}
          <ScrollView
            style={styles.contentScroll}
            contentContainerStyle={styles.contentInner}
            showsVerticalScrollIndicator={false}
          >
          {promo.format === 'countdown_hero' ? (
            <CountdownBadge
              initialSeconds={Number(cfg.countdownSeconds || 8100)}
              accentColor={accent}
              remainingClaims={promo.remainingClaims ?? 142}
            />
          ) : null}

          {promo.format === 'scratch_card' ? (
            <ScratchCardReveal
              accentColor={accent}
              minRewardRs={Number(cfg.minRewardRs || 20)}
              maxRewardRs={Number(cfg.maxRewardRs || 75)}
              revealedRewardRs={claimedRs}
              onScratchComplete={onPrimaryAction}
            />
          ) : null}

          {promo.format === 'reward_wheel' ? (
            <RewardWheelSpinner
              accentColor={accent}
              revealedRewardRs={claimedRs}
              onSpin={onPrimaryAction}
            />
          ) : null}

          {promo.format === 'interactive_slider' ? (
            <PassSavingsSlider
              accentColor={accent}
              minRidesPerWeek={Number(cfg.minRidesPerWeek || 2)}
              maxRidesPerWeek={Number(cfg.maxRidesPerWeek || 20)}
              avgSavingPerRideRs={Number(cfg.avgSavingPerRideRs || 28)}
            />
          ) : null}

          {promo.format === 'streak_bar' ? (
            <StreakProgressBar
              accentColor={accent}
              goalTrips={Number(cfg.goalTrips || 3)}
              currentTrips={Number(cfg.currentTrips || 2)}
              rewardRs={Number(cfg.rewardRs || 50)}
            />
          ) : null}

          {promo.format === 'story_strip' ? (
            <PromoStoryStrip
              stories={
                Array.isArray(cfg.stories)
                  ? cfg.stories
                  : [
                      { id: 'rain', label: 'Rain tip', deepLink: '/book', color: '#0284C7' },
                      { id: 'wknd', label: 'Weekend', deepLink: '/book', color: '#DC2626' },
                      { id: 'pass', label: 'Pass', deepLink: '/pass', color: '#0F766E' },
                      { id: 'refer', label: 'Refer ₹100', deepLink: '/refer', color: '#D97706' },
                    ]
              }
              accentColor={accent}
              onSelectStory={(story) => onStorySelect?.(story.deepLink)}
            />
          ) : null}

          {promo.format === 'route_sheet' ? (
            <View style={styles.detailCard}>
              <View style={styles.routeRow}>
                <MapPin size={18} color={accent} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.detailTitle}>1-Tap Airport Return</Text>
                  <Text style={styles.detailSub}>
                    Skip arrival queues · Save ₹{cfg.discountRs ?? 30} automatically
                  </Text>
                </View>
              </View>
            </View>
          ) : null}

          {promo.format === 'floating_pill' ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailTitle}>
                Surge dropped {cfg.dropPercent ?? 20}% near your pickup
              </Text>
              <Text style={styles.detailSub}>
                Estimated pickup wait under 4 mins. Lock your fare before peak returns.
              </Text>
            </View>
          ) : null}

          {promo.format === 'share_sheet' ? (
            <Pressable onPress={handleShare} style={styles.detailCard}>
              <Text style={styles.detailTitle}>
                {Number(cfg.joinedFriends ?? 0)} of {cfg.goalFriends ?? 3} friends joined
              </Text>
              <Text style={styles.detailSub}>
                Tap to share your invite link on WhatsApp and unlock ₹{cfg.rewardPerFriendRs ?? 100}.
              </Text>
            </Pressable>
          ) : null}

          {promo.format === 'confetti_modal' ? (
            <View style={styles.detailCard}>
              <Text style={styles.detailTitle}>Limited festive bonus ready</Text>
              <Text style={styles.detailSub}>
                Claim once and enjoy ₹{cfg.defaultRewardRs ?? 60} instant discount at checkout.
              </Text>
            </View>
          ) : null}

          {/* Coupon pill */}
          {promo.couponCode ? (
            <Pressable onPress={handleCopy} style={styles.couponCard}>
              <View>
                <Text style={styles.couponLabel}>Promo code</Text>
                <Text style={styles.couponCode}>{promo.couponCode}</Text>
              </View>
              <View style={styles.copyChip}>
                {copied ? (
                  <>
                    <Check size={15} color="#059669" />
                    <Text style={[styles.copyText, { color: '#059669' }]}>Copied</Text>
                  </>
                ) : (
                  <>
                    <Copy size={15} color="#0F172A" />
                    <Text style={styles.copyText}>Copy</Text>
                  </>
                )}
              </View>
            </Pressable>
          ) : null}

          <View style={styles.trustRow}>
            <Text style={styles.trustText}>No hidden fees · Instant checkout apply · 1-tap cancel</Text>
          </View>
        </ScrollView>

        {/* Bottom action bar */}
        <View style={styles.footer}>
          {typeof showcaseIndex === 'number' && typeof showcaseTotal === 'number' ? (
            <View style={styles.switcherRow}>
              <Pressable
                onPress={onPrev}
                style={styles.switchBtn}
                accessibilityLabel="Previous template"
              >
                <ChevronLeft size={18} color="#0F172A" />
                <Text style={styles.switchText}>Prev</Text>
              </Pressable>
              <Text style={styles.switchCount}>
                {showcaseIndex + 1} / {showcaseTotal}
              </Text>
              <Pressable
                onPress={onNext}
                style={styles.switchBtn}
                accessibilityLabel="Next template"
              >
                <Text style={styles.switchText}>Next</Text>
                <ChevronRight size={18} color="#0F172A" />
              </Pressable>
            </View>
          ) : null}

          <Pressable
            onPress={promo.format === 'share_sheet' ? handleShare : onPrimaryAction}
            disabled={busy}
            style={[styles.ctaBtn, { backgroundColor: accent, opacity: busy ? 0.7 : 1 }]}
          >
            <Text style={styles.ctaText}>
              {busy
                ? 'Claiming reward...'
                : claimedRs !== null
                  ? 'Book ride with reward'
                  : promo.ctaLabel}
            </Text>
          </Pressable>
        </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 28,
  },
  backdropDismiss: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '78%',
    backgroundColor: '#FFFFFF',
    borderRadius: 28,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 16,
  },
  hero: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
    overflow: 'hidden',
  },
  circleTopRight: {
    position: 'absolute',
    top: -60,
    right: -60,
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  circleBottomLeft: {
    position: 'absolute',
    bottom: -50,
    left: -40,
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  eyebrowPill: {
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  eyebrowText: {
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
    color: '#FFFFFF',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroImage: {
    width: '100%',
    height: 128,
    borderRadius: 16,
    marginBottom: 12,
  },
  heroIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 6,
  },
  heroIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 21,
    lineHeight: 26,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#FFFFFF',
  },
  heroBody: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
    fontFamily: 'Manrope_500Medium',
    color: 'rgba(255,255,255,0.88)',
  },
  contentScroll: {
    flexGrow: 0,
  },
  contentInner: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
  },
  detailCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  detailTitle: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  detailSub: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 19,
    fontFamily: 'Manrope_500Medium',
    color: '#475569',
  },
  couponCard: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  couponLabel: {
    fontSize: 11,
    fontFamily: 'Manrope_600SemiBold',
    color: '#64748B',
  },
  couponCode: {
    marginTop: 1,
    fontSize: 16,
    fontFamily: 'Manrope_800ExtraBold',
    color: '#0F172A',
    letterSpacing: 0.8,
  },
  copyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  copyText: {
    fontSize: 12,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  trustRow: {
    marginTop: 14,
    alignItems: 'center',
  },
  trustText: {
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
    color: '#64748B',
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  switcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  switchText: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  switchCount: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#475569',
    fontVariant: ['tabular-nums'],
  },
  ctaBtn: {
    minHeight: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  ctaText: {
    fontSize: 16,
    fontFamily: 'Manrope_700Bold',
    color: '#FFFFFF',
  },
});
