import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { AlertTriangle, Bell, ShieldAlert, Sparkles, X } from 'lucide-react-native';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  FadeInUp,
  FadeOutUp,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUiStore, type UiBanner } from '../store/uiStore';
import { elevation, fonts, radii, spacing } from '../theme/tokens';

const AUTO_DISMISS_MS: Record<UiBanner['tier'], number> = {
  T1: 3600,
  T2: 4400,
  T3: 5400,
  T4: 7500,
};

const TIER_THEME: Record<
  UiBanner['tier'],
  {
    bg: string;
    border: string;
    accent: string;
    iconBg: string;
    badge: string;
    Icon: typeof Bell;
  }
> = {
  T1: {
    bg: '#0C1B16',
    border: 'rgba(148, 163, 184, 0.28)',
    accent: '#CBD5E1',
    iconBg: 'rgba(148, 163, 184, 0.14)',
    badge: 'NOTICE',
    Icon: Bell,
  },
  T2: {
    bg: '#051610',
    border: 'rgba(159, 253, 211, 0.32)',
    accent: '#9FFDD3',
    iconBg: 'rgba(159, 253, 211, 0.14)',
    badge: 'UPDATE',
    Icon: Sparkles,
  },
  T3: {
    bg: '#1A1407',
    border: 'rgba(251, 191, 36, 0.42)',
    accent: '#FCD34D',
    iconBg: 'rgba(251, 191, 36, 0.16)',
    badge: 'ATTENTION',
    Icon: AlertTriangle,
  },
  T4: {
    bg: '#1F090A',
    border: 'rgba(248, 113, 113, 0.5)',
    accent: '#FCA5A5',
    iconBg: 'rgba(239, 68, 68, 0.22)',
    badge: 'URGENT',
    Icon: ShieldAlert,
  },
};

/**
 * Global foreground in-app alert overlay host (M08.5).
 * Displays queued T1–T4 banners with Obsidian-Emerald glass styling,
 * distinct tier accents, spring motion, haptics, and GPU progress bar.
 */
export function AlertOverlayHost() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const banners = useUiStore((s) => s.banners);
  const dismissBanner = useUiStore((s) => s.dismissBanner);
  const active = banners[banners.length - 1];
  const progress = useSharedValue(1);

  useEffect(() => {
    if (!active) return;
    const duration = AUTO_DISMISS_MS[active.tier] ?? 4500;

    if (active.tier === 'T4') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
    } else if (active.tier === 'T3') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }

    progress.value = 1;
    if (!reduceMotion) {
      progress.value = withTiming(0, { duration });
    }
    const timer = setTimeout(() => {
      dismissBanner(active.id);
    }, duration);

    return () => {
      clearTimeout(timer);
      cancelAnimation(progress);
    };
  }, [active?.id, active?.tier, dismissBanner, progress, reduceMotion]);

  const progressStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: progress.value }],
  }));

  if (!active) return null;

  const theme = TIER_THEME[active.tier] ?? TIER_THEME.T2;
  const Icon = theme.Icon;
  const queuedCount = Math.max(0, banners.length - 1);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: Math.max(insets.top, 10) + 6 }]}
    >
      <Animated.View
        key={active.id}
        entering={reduceMotion ? undefined : FadeInUp.springify().damping(18).stiffness(210)}
        exiting={reduceMotion ? undefined : FadeOutUp.duration(180)}
        style={[styles.shell, { backgroundColor: theme.bg, borderColor: theme.border }]}
      >
        <Pressable
          accessibilityRole="alert"
          accessibilityLabel={`${active.title}. ${active.body}`}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            dismissBanner(active.id);
            if (active.deepLink) {
              const match = active.deepLink.match(/ride\/([^/]+)/);
              if (match?.[1]) {
                router.push({ pathname: '/ride/active', params: { rideId: match[1] } });
              }
            }
          }}
          style={({ pressed }) => [styles.contentRow, pressed && styles.pressed]}
        >
          <View style={[styles.iconBadge, { backgroundColor: theme.iconBg }]}>
            <Icon color={theme.accent} size={18} strokeWidth={2.4} />
          </View>

          <View style={styles.textWrap}>
            <View style={styles.metaRow}>
              <Text style={[styles.badgeText, { color: theme.accent }]}>{theme.badge}</Text>
              <Text style={styles.metaDot}>·</Text>
              <Text style={styles.nowText}>NOW</Text>
              {queuedCount > 0 ? (
                <View style={[styles.queuePill, { backgroundColor: theme.iconBg }]}>
                  <Text style={[styles.queueText, { color: theme.accent }]}>+{queuedCount}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.title} numberOfLines={1}>
              {active.title}
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {active.body}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss alert"
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              dismissBanner(active.id);
            }}
            style={styles.dismissBtn}
          >
            <X color="#94A3B8" size={16} strokeWidth={2.4} />
          </Pressable>
        </Pressable>

        {/* GPU-composited auto-dismiss timer bar */}
        <View style={styles.progressTrack}>
          <Animated.View
            style={[
              styles.progressFill,
              { backgroundColor: theme.accent },
              progressStyle,
            ]}
          />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    zIndex: 999,
  },
  shell: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    ...elevation.floating,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 11,
  },
  pressed: { opacity: 0.9 },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1, gap: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  badgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  metaDot: { fontFamily: fonts.bold, fontSize: 10, color: 'rgba(255,255,255,0.35)' },
  nowText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: 'rgba(255,255,255,0.55)',
  },
  queuePill: {
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 1,
    marginLeft: 2,
  },
  queueText: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: '#FFFFFF',
    lineHeight: 19,
  },
  body: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: 'rgba(255,255,255,0.78)',
    lineHeight: 16.5,
  },
  dismissBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  progressFill: {
    height: '100%',
    width: '100%',
    transformOrigin: 'left',
  },
});
