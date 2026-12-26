import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  Bell,
  Route,
  ScanLine,
  Search,
  Send,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { useI18n } from '../../lib/i18n';
import { useParcelSync } from '../../hooks/useParcelSync';
import { CUSTOMER_TAB_BAR_CLEARANCE } from '../../components/navigation/FloatingCustomerTabBar';
import { ServiceIntroModal } from '../../components/ServiceIntroModal';
import {
  ActiveParcelCard,
  type DeliveryBookingItem,
} from '../../components/parcel/ActiveParcelCard';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';
import { CardSkeleton, ShimmerProvider } from '../../components/Skeleton';
import { fonts } from '../../theme/tokens';

type DeliveryBookingList = {
  items?: DeliveryBookingItem[];
};

function firstName(full?: string): string {
  const clean = (full || '').trim();
  if (!clean) return 'there';
  return clean.split(/\s+/)[0] || 'there';
}

function initials(full?: string): string {
  const parts = (full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function CustomerParcelScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  const { user } = useSession();
  const [trackingQuery, setTrackingQuery] = useState('');
  const { isLive: parcelWsLive } = useParcelSync();

  const bookingsQuery = useQuery({
    queryKey: ['portal-delivery-bookings'],
    refetchInterval: parcelWsLive ? 30_000 : 5_000,
    queryFn: () =>
      api<DeliveryBookingList | DeliveryBookingItem[]>(
        '/portal/marketplace/delivery/bookings?page=1&limit=10',
      ).catch(() => ({ items: [] })),
  });

  const bookings = Array.isArray(bookingsQuery.data)
    ? bookingsQuery.data
    : bookingsQuery.data?.items ?? [];

  const handleTrackSubmit = () => {
    const trimmed = trackingQuery.trim();
    if (!trimmed) {
      router.push('/parcel/track' as const);
      return;
    }
    router.push(`/parcel/${encodeURIComponent(trimmed)}` as const);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ServiceIntroModal featureKey="parcel" autoCheckOnMount />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + CUSTOMER_TAB_BAR_CLEARANCE },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={bookingsQuery.isRefetching}
            onRefresh={() => void bookingsQuery.refetch()}
            tintColor={PARCEL_COLORS.accent}
          />
        }
      >
        {/* Curved Obsidian Hero Header */}
        <Animated.View entering={FadeInDown.duration(320)} style={styles.hero}>
          <View style={styles.topBar}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(user?.name)}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Parcel notifications"
              onPress={() => router.push('/inbox' as const)}
              style={styles.bellBtn}
            >
              <Bell color={PARCEL_COLORS.white} size={18} strokeWidth={2.1} />
              <View style={styles.bellDot} />
            </Pressable>
          </View>

          <View style={styles.greetingBlock}>
            <Text style={styles.greetingLight}>Hello,</Text>
            <Text style={styles.greetingBold}>{firstName(user?.name)}!</Text>
          </View>

          <View style={styles.searchPill}>
            <Search color={PARCEL_COLORS.textSecondary} size={18} strokeWidth={2.2} />
            <TextInput
              style={styles.searchInput}
              placeholder={t('trackYourParcel')}
              placeholderTextColor={PARCEL_COLORS.textTertiary}
              value={trackingQuery}
              onChangeText={setTrackingQuery}
              onSubmitEditing={handleTrackSubmit}
              returnKeyType="search"
              autoCapitalize="characters"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scan parcel QR code"
              onPress={() => router.push('/parcel/scan' as const)}
              style={styles.scanChip}
            >
              <ScanLine color={PARCEL_COLORS.textPrimary} size={17} strokeWidth={2.2} />
            </Pressable>
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push('/parcel/send' as const);
              }}
              style={({ pressed }) => [styles.actionPill, pressed && styles.pillPressed]}
            >
              <View style={styles.actionIconCircle}>
                <Send color={PARCEL_COLORS.white} size={14} strokeWidth={2.3} />
              </View>
              <Text style={styles.actionLabel}>{t('sendParcel')}</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                router.push('/parcel/track' as const);
              }}
              style={({ pressed }) => [styles.actionPill, pressed && styles.pillPressed]}
            >
              <View style={styles.actionIconCircle}>
                <Route color={PARCEL_COLORS.white} size={14} strokeWidth={2.3} />
              </View>
              <Text style={styles.actionLabel}>{t('trackOrder')}</Text>
            </Pressable>
          </View>
        </Animated.View>

        {/* Active Delivery Section */}
        <Animated.View entering={FadeInUp.delay(60).duration(280)} style={styles.body}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{t('activeDelivery')}</Text>
            <View style={styles.headerMetaRow}>
              <View style={styles.liveSyncPill}>
                <View style={styles.liveSyncDot} />
                <Text style={styles.liveSyncText}>{t('live')}</Text>
              </View>
              {bookings.length > 0 ? (
                <View style={styles.countPill}>
                  <Text style={styles.countText}>{bookings.length}</Text>
                </View>
              ) : null}
            </View>
          </View>

          {bookingsQuery.isLoading ? (
            <ShimmerProvider>
              <CardSkeleton lines={3} />
            </ShimmerProvider>
          ) : bookings.length > 0 ? (
            <View style={styles.list}>
              {bookings.map((b, idx) => {
                const id = b.jobId || b.id || `parcel-${idx}`;
                return (
                  <ActiveParcelCard
                    key={id}
                    booking={b}
                    onPress={() => {
                      const target = b.jobId || b.id;
                      if (target) router.push(`/parcel/${encodeURIComponent(target)}` as const);
                    }}
                  />
                );
              })}
            </View>
          ) : (
            <View style={styles.emptyCard}>
              <Image
                source={PARCEL_ASSETS.emptyParcel}
                style={styles.emptyImg}
                contentFit="contain"
                transition={200}
              />
              <Text style={styles.emptyTitle}>{t('noActiveParcels')}</Text>
              <Text style={styles.emptySub}>
                Send documents or boxes door-to-door with live pilot tracking and OTP handoff.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/parcel/send' as const)}
                style={({ pressed }) => [styles.emptyCta, pressed && styles.pillPressed]}
              >
                <Send color={PARCEL_COLORS.white} size={15} strokeWidth={2.3} />
                <Text style={styles.emptyCtaText}>{t('sendFirstParcel')}</Text>
              </Pressable>
            </View>
          )}
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  scroll: {
    flexGrow: 1,
    backgroundColor: PARCEL_COLORS.surface,
  },
  hero: {
    backgroundColor: PARCEL_COLORS.obsidian,
    borderBottomLeftRadius: PARCEL_RADIUS.heroBottom,
    borderBottomRightRadius: PARCEL_RADIUS.heroBottom,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    gap: 12,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: PARCEL_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: PARCEL_COLORS.accent,
  },
  avatarText: {
    color: PARCEL_COLORS.obsidian,
    fontSize: 15,
    fontFamily: fonts.extrabold,
  },
  bellBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: PARCEL_COLORS.obsidianElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: 9,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: PARCEL_COLORS.accent,
    borderWidth: 1.5,
    borderColor: PARCEL_COLORS.obsidianElevated,
  },
  greetingBlock: {
    gap: 0,
  },
  greetingLight: {
    color: PARCEL_COLORS.textOnDarkMuted,
    fontSize: 15,
    fontFamily: fonts.regular,
    lineHeight: 19,
  },
  greetingBold: {
    color: PARCEL_COLORS.white,
    fontSize: 21,
    fontFamily: fonts.extrabold,
    lineHeight: 25,
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.pill,
    paddingLeft: 14,
    paddingRight: 5,
    height: 46,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.semibold,
    color: PARCEL_COLORS.textPrimary,
    paddingVertical: 8,
  },
  scanChip: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: PARCEL_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.pill,
    paddingVertical: 9,
    paddingHorizontal: 10,
    ...PARCEL_SHADOWS.card,
  },
  pillPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  actionIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: PARCEL_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 13,
    fontFamily: fonts.extrabold,
  },
  body: {
    paddingHorizontal: 18,
    paddingTop: 20,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 16.5,
    fontFamily: fonts.extrabold,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveSyncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: PARCEL_COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: PARCEL_RADIUS.pill,
  },
  liveSyncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: PARCEL_COLORS.accent,
  },
  liveSyncText: {
    color: PARCEL_COLORS.accent,
    fontSize: 10.5,
    fontFamily: fonts.bold,
  },
  countPill: {
    backgroundColor: PARCEL_COLORS.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: PARCEL_RADIUS.pill,
  },
  countText: {
    color: PARCEL_COLORS.accent,
    fontSize: 11.5,
    fontFamily: fonts.extrabold,
    fontVariant: ['tabular-nums'],
  },
  list: {
    gap: 12,
  },
  emptyCard: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.xl,
    paddingVertical: 26,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    ...PARCEL_SHADOWS.card,
  },
  emptyImg: {
    width: 140,
    height: 120,
  },
  emptyTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 16,
    fontFamily: fonts.extrabold,
  },
  emptySub: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12.5,
    fontFamily: fonts.regular,
    lineHeight: 18,
    textAlign: 'center',
    maxWidth: 270,
  },
  emptyCta: {
    marginTop: 4,
    backgroundColor: PARCEL_COLORS.obsidian,
    borderRadius: PARCEL_RADIUS.pill,
    paddingHorizontal: 20,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyCtaText: {
    color: PARCEL_COLORS.white,
    fontSize: 13.5,
    fontFamily: fonts.extrabold,
  },
});
