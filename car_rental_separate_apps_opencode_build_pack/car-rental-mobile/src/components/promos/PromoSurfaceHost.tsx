import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, usePathname } from 'expo-router';
import Animated, {
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X, Copy, Check, MapPin } from 'lucide-react-native';
import { CountdownBadge } from './CountdownBadge';
import { PromoStoryStrip } from './PromoStoryStrip';
import { ScratchCardReveal } from './ScratchCardReveal';
import { RewardWheelSpinner } from './RewardWheelSpinner';
import { PassSavingsSlider } from './PassSavingsSlider';
import { StreakProgressBar } from './StreakProgressBar';
import { FullScreenPromoModal } from './FullScreenPromoModal';
import { useSession } from '../../auth/SessionContext';
import {
  claimPromoReward,
  connectPromoSocket,
  fetchActivePromos,
  isBlockedPromoRoute,
  savePendingPromoCoupon,
  trackPromoEvent,
  type InAppPromo,
} from '../../lib/inAppPromos';
import { canAutoShowPromo, markPromoShown } from '../../lib/promoCooldown';

/**
 * Global non-intrusive promo overlay host for Kwiqdo Customer App.
 * - Fetches active promos on app open & foreground resume.
 * - Listens to live Socket.IO `promo.in_app` broadcasts from Superadmin Studio.
 * - Never interrupts active rides, payments, OTP, or SOS screens.
 * - Max 1 passive modal/sheet shown per session.
 */
export function PromoSurfaceHost() {
  const { ready, user } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [activePromo, setActivePromo] = useState<InAppPromo | null>(null);
  const [copied, setCopied] = useState(false);
  const [claimedRs, setClaimedRs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const passiveShownRef = useRef(false);
  const shownIdsRef = useRef<Set<string>>(new Set());

  const showPromo = useCallback(
    async (promo: InAppPromo) => {
      if (isBlockedPromoRoute(pathname)) return;
      if (promo.expiresAt) {
        const expMs = new Date(promo.expiresAt).getTime();
        if (Number.isFinite(expMs) && expMs <= Date.now()) return;
      }
      if (!promo.isLiveBroadcast) {
        if (passiveShownRef.current) return;
        if (shownIdsRef.current.has(promo.id)) return;
        const allowed = await canAutoShowPromo(promo.id);
        if (!allowed || isBlockedPromoRoute(pathname)) return;
        passiveShownRef.current = true;
      }
      shownIdsRef.current.add(promo.id);
      void markPromoShown(promo.id);
      setCopied(false);
      setClaimedRs(null);
      setActivePromo(promo);
      trackPromoEvent(promo.id, 'impression', { live: Boolean(promo.isLiveBroadcast) });
    },
    [pathname],
  );

  // Initial app_open fetch
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    void fetchActivePromos('app_open', 1).then((items) => {
      if (mounted && items[0]) void showPromo(items[0]);
    });
    return () => {
      mounted = false;
    };
  }, [ready, showPromo]);

  // App resume fetch + real-time Socket.IO listener (reconnects on auth change)
  useEffect(() => {
    if (!ready || !user) return;
    const disconnectSocket = connectPromoSocket((promo) => void showPromo(promo));
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void fetchActivePromos('app_resume', 1).then((items) => {
          if (items[0]) void showPromo(items[0]);
        });
      }
    });
    return () => {
      disconnectSocket();
      sub.remove();
    };
  }, [ready, user, showPromo]);

  // Hide automatically if user navigates into a protected screen
  useEffect(() => {
    if (activePromo && isBlockedPromoRoute(pathname)) {
      setActivePromo(null);
    }
  }, [pathname, activePromo]);

  // Auto-dismiss when a flash-live broadcast hits its expiresAt timer
  useEffect(() => {
    if (!activePromo?.expiresAt) return;
    const msLeft = new Date(activePromo.expiresAt).getTime() - Date.now();
    if (msLeft <= 0) {
      setActivePromo(null);
      return;
    }
    const timer = setTimeout(() => setActivePromo(null), msLeft);
    return () => clearTimeout(timer);
  }, [activePromo]);

  const handleDismiss = useCallback(() => {
    if (!activePromo) return;
    trackPromoEvent(activePromo.id, 'dismiss');
    setActivePromo(null);
  }, [activePromo]);

  const handleCopyCoupon = useCallback(async () => {
    if (!activePromo?.couponCode) return;
    await Clipboard.setStringAsync(activePromo.couponCode);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopied(true);
    trackPromoEvent(activePromo.id, 'coupon_copy', { coupon: activePromo.couponCode });
    setTimeout(() => setCopied(false), 2000);
  }, [activePromo]);

  const handleCta = useCallback(async () => {
    if (!activePromo || busy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    if (activePromo.format === 'share_sheet') {
      trackPromoEvent(activePromo.id, 'interact', { share: true });
      try {
        await Share.share({
          message: `${activePromo.title} — ${activePromo.body} Code: ${activePromo.couponCode || 'KWIQDO'}`,
        });
      } catch {
        /* user cancelled share */
      }
      return;
    }

    const isClaimable = ['scratch_card', 'reward_wheel', 'confetti_modal'].includes(
      activePromo.format,
    );

    if (isClaimable && claimedRs === null) {
      setBusy(true);
      try {
        const result = await claimPromoReward(activePromo.id);
        setClaimedRs(result.rewardAmountRs);
        setBusy(false);
        return;
      } catch {
        setBusy(false);
      }
    }

    if (activePromo.couponCode) {
      savePendingPromoCoupon(activePromo.couponCode, claimedRs ?? 0);
    }
    trackPromoEvent(activePromo.id, 'apply');
    const target = activePromo.deepLink || '/book';
    setActivePromo(null);
    try {
      router.push(target as never);
    } catch {
      /* ignore navigation error */
    }
  }, [activePromo, busy, claimedRs]);

  if (!activePromo) return null;

  const accent = activePromo.accentColor || '#0F766E';
  const cfg = activePromo.interactiveConfig || {};
  const isPill = activePromo.format === 'floating_pill';
  const isStory = activePromo.format === 'story_strip';
  const isFloatingCardModal = !isPill && !isStory;

  if (isFloatingCardModal) {
    return (
      <FullScreenPromoModal
        visible={true}
        promo={activePromo}
        claimedRs={claimedRs}
        busy={busy}
        onClose={handleDismiss}
        onPrimaryAction={() => {
          void handleCta();
        }}
        onCopyCoupon={(code) => {
          trackPromoEvent(activePromo.id, 'coupon_copy', { coupon: code });
        }}
        onStorySelect={(deepLink) => {
          trackPromoEvent(activePromo.id, 'interact', { deepLink });
          setActivePromo(null);
          try {
            router.push((deepLink || '/book') as never);
          } catch {
            /* ignore navigation error */
          }
        }}
      />
    );
  }

  if (isStory) {
    const stories = Array.isArray(cfg.stories) ? cfg.stories : [];
    return (
      <Animated.View
        entering={FadeIn.duration(220)}
        exiting={FadeOut.duration(160)}
        style={[styles.storyWrap, { top: Math.max(insets.top, 12) + 8 }]}
      >
        <View style={styles.storyHeader}>
          <Text style={styles.storyTitle}>{activePromo.title}</Text>
          <Pressable
            onPress={handleDismiss}
            hitSlop={10}
            accessibilityLabel="Dismiss stories"
          >
            <X size={18} color="#475569" />
          </Pressable>
        </View>
        <PromoStoryStrip
          stories={stories}
          accentColor={accent}
          onSelectStory={(story) => {
            trackPromoEvent(activePromo.id, 'interact', { storyId: story.id });
            setActivePromo(null);
            try {
              router.push((story.deepLink || '/book') as never);
            } catch {
              /* ignore navigation error */
            }
          }}
        />
      </Animated.View>
    );
  }

  if (isPill) {
    return (
      <Animated.View
        entering={SlideInDown.duration(260)}
        exiting={SlideOutDown.duration(200)}
        style={[
          styles.pillWrap,
          { bottom: Math.max(insets.bottom, 16) + 64 },
        ]}
      >
        <Pressable
          onPress={handleCta}
          style={[styles.pillCard, { borderLeftColor: accent }]}
        >
          {typeof cfg.dropPercent === 'number' ? (
            <View style={[styles.dropBadge, { backgroundColor: accent }]}>
              <Text style={styles.dropBadgeText}>-{cfg.dropPercent}%</Text>
            </View>
          ) : null}
          <View style={styles.pillTextWrap}>
            <Text style={styles.pillTitle} numberOfLines={1}>
              {activePromo.title}
            </Text>
          </View>
          <Text style={[styles.pillCta, { color: accent }]}>
            {activePromo.ctaLabel}
          </Text>
          <Pressable
            onPress={handleDismiss}
            hitSlop={10}
            style={styles.pillClose}
            accessibilityLabel="Dismiss offer"
          >
            <X size={16} color="#525252" />
          </Pressable>
        </Pressable>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(160)}
      style={styles.backdrop}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={handleDismiss} />
      <Animated.View
        entering={SlideInDown.springify().damping(18)}
        exiting={SlideOutDown.duration(180)}
        style={[
          styles.sheet,
          {
            paddingBottom: Math.max(insets.bottom, 20),
            borderTopColor: accent,
          },
        ]}
      >
        <Pressable
          onPress={handleDismiss}
          hitSlop={12}
          style={styles.closeBtn}
          accessibilityLabel="Close offer"
        >
          <X size={20} color="#404040" />
        </Pressable>

        {activePromo.imageUrl ? (
          <Image
            source={{ uri: activePromo.imageUrl }}
            style={styles.heroImage}
            contentFit="cover"
            transition={180}
          />
        ) : null}

        {activePromo.format === 'countdown_hero' ? (
          <CountdownBadge
            initialSeconds={Number(cfg.countdownSeconds || 3600)}
            accentColor={accent}
            remainingClaims={activePromo.remainingClaims}
          />
        ) : null}

        {activePromo.format === 'route_sheet' ? (
          <View style={styles.routeCard}>
            <MapPin size={16} color={accent} />
            <Text style={styles.routeText} numberOfLines={1}>
              Pre-filled route ready · {cfg.discountRs ? `Save ₹${cfg.discountRs}` : '1-tap lock'}
            </Text>
          </View>
        ) : null}

        {activePromo.format === 'scratch_card' ? (
          <ScratchCardReveal
            accentColor={accent}
            minRewardRs={Number(cfg.minRewardRs || 20)}
            maxRewardRs={Number(cfg.maxRewardRs || 75)}
            revealedRewardRs={claimedRs}
            onScratchComplete={() => {
              void handleCta();
            }}
          />
        ) : null}

        {activePromo.format === 'reward_wheel' ? (
          <RewardWheelSpinner
            accentColor={accent}
            revealedRewardRs={claimedRs}
            onSpin={() => {
              void handleCta();
            }}
          />
        ) : null}

        {activePromo.format === 'interactive_slider' ? (
          <PassSavingsSlider
            accentColor={accent}
            minRidesPerWeek={Number(cfg.minRidesPerWeek || 2)}
            maxRidesPerWeek={Number(cfg.maxRidesPerWeek || 20)}
            avgSavingPerRideRs={Number(cfg.avgSavingPerRideRs || 28)}
          />
        ) : null}

        {activePromo.format === 'streak_bar' ? (
          <StreakProgressBar
            accentColor={accent}
            goalTrips={Number(cfg.goalTrips || 3)}
            currentTrips={Number(cfg.currentTrips || 2)}
            rewardRs={Number(cfg.rewardRs || 50)}
          />
        ) : null}

        <Text style={styles.title}>{activePromo.title}</Text>
        <Text style={styles.body}>
          {claimedRs !== null
            ? `Unlocked ₹${claimedRs} off your next ride.`
            : activePromo.body}
        </Text>

        {activePromo.couponCode ? (
          <Pressable
            onPress={handleCopyCoupon}
            style={styles.couponRow}
            accessibilityLabel="Copy coupon code"
          >
            <Text style={styles.couponCode}>{activePromo.couponCode}</Text>
            {copied ? (
              <Check size={16} color="#059669" />
            ) : (
              <Copy size={16} color="#525252" />
            )}
          </Pressable>
        ) : null}

        <Pressable
          onPress={handleCta}
          disabled={busy}
          style={[styles.ctaBtn, { backgroundColor: accent, opacity: busy ? 0.7 : 1 }]}
        >
          <Text style={styles.ctaText}>
            {busy
              ? 'Claiming...'
              : claimedRs !== null
                ? 'Book with reward'
                : activePromo.ctaLabel}
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
    zIndex: 999,
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 4,
    paddingHorizontal: 20,
    paddingTop: 22,
  },
  closeBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F5F5F5',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  heroImage: {
    width: '100%',
    height: 150,
    borderRadius: 16,
    marginBottom: 14,
  },
  title: {
    fontSize: 20,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
    paddingRight: 36,
  },
  body: {
    marginTop: 6,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: 'Manrope_500Medium',
    color: '#475569',
  },
  couponRow: {
    marginTop: 14,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
  },
  couponCode: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
    letterSpacing: 0.6,
  },
  ctaBtn: {
    marginTop: 18,
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  ctaText: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    color: '#FFFFFF',
  },
  pillWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 998,
  },
  pillCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderLeftWidth: 4,
    paddingVertical: 12,
    paddingLeft: 14,
    paddingRight: 10,
    minHeight: 48,
    shadowColor: '#0F172A',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  pillTextWrap: {
    flex: 1,
    paddingRight: 10,
  },
  pillTitle: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  pillCta: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    marginRight: 8,
  },
  pillClose: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropBadge: {
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    marginRight: 8,
  },
  dropBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: 'Manrope_800ExtraBold',
  },
  storyWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingTop: 12,
    paddingBottom: 6,
    shadowColor: '#0F172A',
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    zIndex: 997,
  },
  storyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
  },
  storyTitle: {
    fontSize: 13,
    fontFamily: 'Manrope_700Bold',
    color: '#0F172A',
  },
  routeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  routeText: {
    fontSize: 13,
    fontFamily: 'Manrope_600SemiBold',
    color: '#0F172A',
    flex: 1,
  },
});
