import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Bell, ChevronRight } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchInbox } from '../../lib/engagement';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../theme/tokens';
import { SkeletonBlock } from '../Skeleton';

const p = colors.light;

const ACTIVE_STATUS_COPY: Record<string, string> = {
  searching_driver: 'Finding your Pilot',
  driver_assigned: 'Pilot assigned',
  en_route_pickup: 'Pilot on the way',
  arrived_pickup: 'Pilot arrived',
  in_progress: 'Trip in progress',
  arrived_drop: 'Arrived at drop',
  payment_pending: 'Payment pending',
};

function formatActiveRideStatus(status: string): string {
  return ACTIVE_STATUS_COPY[status] ?? status.replace(/_/g, ' ');
}

export type ActiveHomeRide = {
  rideId: string;
  status: string;
  rideType?: string;
};

type HomeTopOverlayProps = {
  pickupLabel: string;
  pickupReady: boolean;
  onPressPickup: () => void;
  activeRide: ActiveHomeRide | null;
  isFocused?: boolean;
};

export const HomeTopOverlay = memo(function HomeTopOverlay({
  pickupLabel,
  pickupReady,
  onPressPickup,
  activeRide,
  isFocused = true,
}: HomeTopOverlayProps) {
  const inboxQuery = useQuery({
    queryKey: ['customer-inbox-unread'],
    queryFn: () => fetchInbox(1, 1),
    staleTime: 15_000,
    refetchInterval: isFocused ? 60_000 : false,
  });
  const unreadInboxCount = inboxQuery.data?.unreadCount ?? 0;

  const dotPulse = useSharedValue(1);
  useEffect(() => {
    if (!isFocused) {
      cancelAnimation(dotPulse);
      dotPulse.value = 1;
      return;
    }
    dotPulse.value = withRepeat(
      withTiming(1.6, { duration: 1150, easing: Easing.out(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(dotPulse);
  }, [dotPulse, isFocused]);

  const dotPulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: dotPulse.value }],
    opacity: Math.max(0, Math.min(0.65, 1.75 - dotPulse.value)),
  }));

  const handlePickupPress = () => {
    void Haptics.selectionAsync();
    onPressPickup();
  };

  const handleInboxPress = () => {
    void Haptics.selectionAsync();
    router.push('/inbox');
  };

  const handleActiveRidePress = () => {
    if (!activeRide) return;
    void Haptics.selectionAsync();
    router.push(`/ride/active?rideId=${activeRide.rideId}` as const);
  };

  return (
    <SafeAreaView style={styles.topOverlay} edges={['top']} pointerEvents="box-none">
      <View style={styles.topRow}>
        <Animated.View entering={FadeInDown.duration(280)} style={styles.pickupWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change pickup location"
            onPress={handlePickupPress}
            style={({ pressed }) => [styles.pickupPill, pressed && styles.pressed]}
          >
            <View style={styles.dotWrap}>
              <Animated.View style={[styles.dotRing, dotPulseStyle]} />
              <View style={styles.dot} />
            </View>
            {pickupReady ? (
              <View style={styles.pickupTextWrap}>
                <Text style={styles.pickupEyebrow}>Pickup</Text>
                <Text style={styles.pickupText} numberOfLines={1}>
                  {pickupLabel}
                </Text>
              </View>
            ) : (
              <View style={styles.pickupSkeletonWrap}>
                <SkeletonBlock width="72%" height={14} radius={6} />
              </View>
            )}
            <Text style={styles.changeText}>Change</Text>
          </Pressable>
        </Animated.View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            unreadInboxCount > 0 ? `Open inbox, ${unreadInboxCount} unread` : 'Open inbox'
          }
          testID="home-inbox-button"
          onPress={handleInboxPress}
          style={({ pressed }) => [styles.inboxBtn, pressed && styles.pressed]}
        >
          <Bell color={p.onBackground} size={20} strokeWidth={2.2} />
          {unreadInboxCount > 0 ? (
            <View style={styles.inboxBadge}>
              <Text style={styles.inboxBadgeText}>
                {unreadInboxCount > 9 ? '9+' : String(unreadInboxCount)}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {activeRide ? (
        <Animated.View entering={FadeInDown.delay(80).duration(240)}>
          <Pressable
            accessibilityRole="button"
            onPress={handleActiveRidePress}
            style={({ pressed }) => [styles.activeBanner, pressed && styles.pressed]}
          >
            <View style={styles.activeDot} />
            <Text style={styles.activeBannerText} numberOfLines={1}>
              {formatActiveRideStatus(activeRide.status)} · Tap to track
            </Text>
            <ChevronRight color={p.onPrimary} size={16} strokeWidth={2.5} />
          </Pressable>
        </Animated.View>
      ) : null}
    </SafeAreaView>
  );
});

const styles = StyleSheet.create({
  topOverlay: {
    position: 'absolute',
    top: 8,
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    gap: spacing.sm,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pickupWrap: { flex: 1 },
  pickupPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.full,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    ...elevation.floating,
  },
  dotWrap: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  dotRing: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 93, 66, 0.24)',
  },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: p.primary },
  pickupTextWrap: { flex: 1 },
  pickupEyebrow: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.onSurfaceVariant,
    lineHeight: 15,
  },
  pickupText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: p.onBackground,
    lineHeight: 19,
  },
  pickupSkeletonWrap: { flex: 1 },
  changeText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: p.primary,
  },
  inboxBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: p.surfaceContainerLowest,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    ...elevation.floating,
  },
  inboxBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: semantic.danger.fg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inboxBadgeText: {
    fontFamily: fonts.extrabold,
    color: p.onPrimary,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  activeBanner: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    ...elevation.floating,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: p.onPrimaryContainer,
  },
  activeBannerText: {
    flex: 1,
    fontFamily: fonts.bold,
    color: p.onPrimary,
    fontSize: 13.5,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.975 }] },
});
