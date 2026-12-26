import { router } from 'expo-router';
import { Bell, CalendarClock, Car, CreditCard, ShieldAlert, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pushEventName, resolveNotificationRoute } from '../../lib/pushPolicy';
import { fonts } from '../../theme/tokens';

export type ForegroundPushPayload = {
  id: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
};

type Listener = (payload: ForegroundPushPayload) => void;
const listeners = new Set<Listener>();
const recentKeys = new Map<string, number>();
const DEDUPE_WINDOW_MS = 8000;

export function showForegroundPushBanner(payload: Omit<ForegroundPushPayload, 'id'>): void {
  const now = Date.now();
  const data = payload.data ?? {};
  const notifId = typeof data.notificationId === 'string' ? data.notificationId.trim() : '';
  const rideId = typeof data.rideId === 'string' ? data.rideId.trim() : '';
  const ev = pushEventName(data).toLowerCase();
  const key = notifId || `${ev || payload.title.toLowerCase().trim()}|${rideId}`;
  const prev = recentKeys.get(key);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return;
  }
  recentKeys.set(key, now);
  if (recentKeys.size > 50) {
    for (const [k, ts] of recentKeys) {
      if (now - ts > DEDUPE_WINDOW_MS) recentKeys.delete(k);
    }
  }
  const item: ForegroundPushPayload = {
    ...payload,
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
  };
  listeners.forEach((fn) => fn(item));
}

function themeForEvent(data: Record<string, unknown>) {
  const ev = pushEventName(data).toLowerCase();
  if (ev.includes('offer.ride_offer') && !ev.includes('cancel')) {
    return {
      bg: '#064E3B',
      border: '#34D399',
      eyebrow: 'NEW OFFER',
      eyebrowBg: '#10B981',
      eyebrowText: '#022C22',
      accent: '#6EE7B7',
      Icon: Car,
      durationMs: 6500,
    };
  }
  if (ev.includes('cancel') || ev.includes('failed') || ev.includes('no_show')) {
    return {
      bg: '#450A0A',
      border: '#DC2626',
      eyebrow: 'ALERT',
      eyebrowBg: '#DC2626',
      eyebrowText: '#FFFFFF',
      accent: '#FCA5A5',
      Icon: ShieldAlert,
      durationMs: 6000,
    };
  }
  if (ev.includes('payment')) {
    return {
      bg: '#451A03',
      border: '#F59E0B',
      eyebrow: 'PAYMENT',
      eyebrowBg: '#F59E0B',
      eyebrowText: '#1C1917',
      accent: '#FDE68A',
      Icon: CreditCard,
      durationMs: 5500,
    };
  }
  if (ev.includes('scheduled')) {
    return {
      bg: '#042F2E',
      border: '#14B8A6',
      eyebrow: 'SCHEDULED',
      eyebrowBg: '#14B8A6',
      eyebrowText: '#042F2E',
      accent: '#99F6E4',
      Icon: CalendarClock,
      durationMs: 5500,
    };
  }
  return {
    bg: '#071A14',
    border: '#10B981',
    eyebrow: 'PILOT',
    eyebrowBg: '#005D42',
    eyebrowText: '#FFFFFF',
    accent: '#A7F3D0',
    Icon: Bell,
    durationMs: 4800,
  };
}

export function ForegroundPushBannerHost() {
  const insets = useSafeAreaInsets();
  const [item, setItem] = useState<ForegroundPushPayload | null>(null);

  useEffect(() => {
    const handler: Listener = (next) => setItem(next);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  const theme = item ? themeForEvent(item.data) : null;

  useEffect(() => {
    if (!item || !theme) return;
    const t = setTimeout(() => setItem((cur) => (cur?.id === item.id ? null : cur)), theme.durationMs);
    return () => clearTimeout(t);
  }, [item, theme]);

  if (!item || !theme) return null;

  const { Icon } = theme;
  const vehicle = typeof item.data.vehicleClass === 'string' ? item.data.vehicleClass.trim() : '';
  const pickupLabel = typeof item.data.pickupLabel === 'string' ? item.data.pickupLabel.trim() : '';
  const dropLabel = typeof item.data.dropLabel === 'string' ? item.data.dropLabel.trim() : '';
  const distanceKm = item.data.distanceKm ? String(item.data.distanceKm).trim() : '';
  const durationMin = item.data.durationMin ? String(item.data.durationMin).trim() : '';
  const routeLine =
    pickupLabel && dropLabel ? `${pickupLabel} → ${dropLabel}` : pickupLabel || dropLabel;
  const tripMeta = [
    distanceKm ? `${distanceKm} km` : '',
    durationMin ? `${durationMin} min` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const route = resolveNotificationRoute('captain', item.data);

  return (
    <Animated.View
      key={item.id}
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(140)}
      style={[styles.host, { top: insets.top + 8 }]}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setItem(null);
          if (route) {
            try {
              router.push(route as never);
            } catch {
              /* ignore */
            }
          }
        }}
        style={({ pressed }) => [
          styles.card,
          { backgroundColor: theme.bg, borderColor: theme.border },
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.iconWrap}>
          <Icon color={theme.accent} size={18} strokeWidth={2.4} />
        </View>
        <View style={styles.copy}>
          <View style={styles.topRow}>
            <View style={[styles.eyebrowPill, { backgroundColor: theme.eyebrowBg }]}>
              <Text style={[styles.eyebrowText, { color: theme.eyebrowText }]}>
                {theme.eyebrow}
              </Text>
            </View>
            {vehicle ? (
              <View style={styles.metaPill}>
                <Text style={styles.metaText}>{vehicle}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {item.title}
          </Text>
          {item.body ? (
            <Text style={styles.body} numberOfLines={2}>
              {item.body}
            </Text>
          ) : null}
          {tripMeta ? (
            <Text style={styles.metaLine} numberOfLines={1}>
              {tripMeta}
            </Text>
          ) : null}
          {routeLine ? (
            <Text style={styles.routeLine} numberOfLines={1}>
              {routeLine}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          hitSlop={10}
          onPress={() => setItem(null)}
          style={styles.closeBtn}
        >
          <X color="rgba(255,255,255,0.75)" size={15} strokeWidth={2.4} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1.25,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  pressed: { opacity: 0.92, transform: [{ scale: 0.985 }] },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  copy: { flex: 1, gap: 2 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 1 },
  eyebrowPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  eyebrowText: {
    fontFamily: fonts.extrabold,
    fontSize: 9,
    letterSpacing: 0.6,
  },
  metaPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  metaText: {
    fontFamily: fonts.extrabold,
    fontSize: 9,
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  body: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: 'rgba(255,255,255,0.82)',
    lineHeight: 15,
  },
  metaLine: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: '#6EE7B7',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  routeLine: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: 'rgba(255,255,255,0.72)',
  },
  closeBtn: {
    padding: 2,
    marginTop: 1,
  },
});
