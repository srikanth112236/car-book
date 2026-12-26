import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Bell,
  Car,
  CheckCheck,
  ChevronRight,
  Gift,
  RefreshCw,
  Settings,
  ShieldCheck,
  Wallet,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ASSETS_3D } from '../constants/assets3d';
import { useRewardsSync } from '../hooks/useRewardsSync';
import {
  fetchInbox,
  markAllInboxRead,
  markInboxItemRead,
  submitEngagementFeedback,
} from '../lib/engagement';
import {
  captainActionRoute,
  inboxActionPlan,
  inboxItemActions,
  pushFeedbackTarget,
  type InboxAction,
} from '../lib/engagement-view';
import { resolveNotificationRoute } from '../lib/pushPolicy';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type InboxFilter = 'all' | 'unread' | 'payouts' | 'rewards';

type InboxRow = {
  key: string;
  notificationId: string;
  title: string;
  body?: string;
  label: string;
  category: string;
  read: boolean;
  createdAt?: string;
  actions: InboxAction[];
  data?: Record<string, unknown>;
  templateId?: string;
  eventType?: string;
  deepLink?: string;
  route: string | null;
};

const FILTERS: { id: InboxFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'payouts', label: 'Payouts' },
  { id: 'rewards', label: 'Rewards' },
];

function formatTime(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (diffMin >= 0 && diffMin < 1) return 'Just now';
  if (diffMin >= 1 && diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function labelFor(item: any): string {
  const raw = String(item.category || item.templateId || item.eventType || 'update');
  return raw.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 28);
}

function inferCategory(label: string, route: string | null): string {
  const s = `${label} ${route ?? ''}`.toLowerCase();
  if (s.includes('payout') || s.includes('earning') || s.includes('ledger') || s.includes('advance')) {
    return 'payouts';
  }
  if (s.includes('reward') || s.includes('slab') || s.includes('milestone') || s.includes('free-day')) {
    return 'rewards';
  }
  if (s.includes('kyc') || s.includes('doc') || s.includes('safety') || s.includes('sos')) {
    return 'kyc';
  }
  if (s.includes('ride') || s.includes('job') || s.includes('offer') || s.includes('heat')) {
    return 'rides';
  }
  return 'system';
}

function renderCategoryIcon(category: string) {
  switch (category) {
    case 'payouts':
      return <Wallet color="#047857" size={16} strokeWidth={2.3} />;
    case 'rewards':
      return <Gift color="#B45309" size={16} strokeWidth={2.3} />;
    case 'rides':
      return <Car color="#0F766E" size={16} strokeWidth={2.3} />;
    case 'kyc':
    case 'safety':
      return <ShieldCheck color="#4338CA" size={16} strokeWidth={2.3} />;
    default:
      return <Bell color={p.primary} size={16} strokeWidth={2.3} />;
  }
}

export default function CaptainInboxScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<InboxFilter>('all');
  useRewardsSync('captain');

  const unifiedQuery = useInfiniteQuery({
    queryKey: ['captain-inbox'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchInbox(Number(pageParam) || 1, 30),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 10_000,
  });

  const unifiedPages = useMemo(
    () => unifiedQuery.data?.pages ?? [],
    [unifiedQuery.data?.pages],
  );

  const rows = useMemo<InboxRow[]>(() => {
    const unifiedRows: InboxRow[] = unifiedPages
      .flatMap((page) => page.items ?? [])
      .map((item) => {
        const data = item.data ?? {};
        const route = resolveNotificationRoute('captain', {
          ...data,
          event: item.templateId ?? item.eventType ?? '',
          deepLink: item.deepLink ?? '',
          notificationId: item.notificationId,
        });
        const label = labelFor(item);
        return {
          key: `u:${item.notificationId}`,
          notificationId: item.notificationId,
          title: item.title || 'Kwiqdo update',
          ...(item.body ? { body: item.body } : {}),
          label,
          category: inferCategory(label, route),
          read: item.read === true,
          ...(item.createdAt ? { createdAt: item.createdAt } : {}),
          actions: inboxItemActions(data),
          data,
          ...(item.templateId ? { templateId: item.templateId } : {}),
          ...(item.eventType ? { eventType: item.eventType } : {}),
          ...(item.deepLink ? { deepLink: item.deepLink } : {}),
          route,
        };
      });
    return unifiedRows.sort((a, b) =>
      String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
    );
  }, [unifiedPages]);

  const visibleRows = useMemo(() => {
    if (filter === 'all') return rows;
    if (filter === 'unread') return rows.filter((r) => !r.read);
    return rows.filter((r) => r.category === filter);
  }, [filter, rows]);

  const unreadCount = unifiedPages[0]?.unreadCount ?? 0;
  const total = unifiedPages[0]?.total ?? rows.length;

  const invalidateInbox = () => {
    void qc.invalidateQueries({ queryKey: ['captain-inbox'] });
    void qc.invalidateQueries({ queryKey: ['captain-inbox-unread'] });
  };

  const markAllMutation = useMutation({
    mutationFn: async () => {
      await markAllInboxRead();
    },
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setActionError(null);
      invalidateInbox();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const markOne = async (row: InboxRow) => {
    if (row.read) return;
    await markInboxItemRead(row.notificationId).catch(() => undefined);
    invalidateInbox();
  };

  const openRow = (row: InboxRow) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setActionError(null);
    void markOne(row);
    const target = pushFeedbackTarget({
      ...(row.data ?? {}),
      templateId: row.templateId,
    });
    if (target) {
      void submitEngagementFeedback({ ...target, action: 'opened' }).catch(() => undefined);
    }
    if (row.route) {
      try {
        router.push(row.route as never);
      } catch {
        /* navigation not ready */
      }
    }
  };

  const runAction = async (row: InboxRow, identifier: string) => {
    setActionError(null);
    const plan = inboxActionPlan(identifier);
    const target = pushFeedbackTarget({
      ...(row.data ?? {}),
      templateId: row.templateId,
    });
    if (target) {
      try {
        await submitEngagementFeedback({ ...target, action: plan.action });
      } catch (err: any) {
        setActionError(err?.message || 'Could not record action');
      }
    }
    void markOne(row);
    if (plan.navigate === 'none') return;
    const special = captainActionRoute(identifier);
    const route =
      special ??
      resolveNotificationRoute('captain', {
        ...(row.data ?? {}),
        event: row.templateId ?? row.eventType ?? '',
        deepLink: row.deepLink ?? '',
        notificationId: row.notificationId,
      });
    if (route) {
      try {
        router.push(route as never);
      } catch {
        /* ignore navigation race */
      }
    }
  };

  const loading = unifiedQuery.isLoading;
  const refreshing = unifiedQuery.isRefetching;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.iconCircle, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('notificationsTitle')}</Text>
          <Text style={styles.topSub}>
            {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Notification preferences"
          onPress={() => router.push('/settings/notifications')}
          style={({ pressed }) => [styles.iconCircle, pressed && styles.pressed]}
        >
          <Settings color={p.onSurface} size={18} strokeWidth={2.2} />
        </Pressable>
      </View>

      {actionError ? (
        <View style={styles.errWrap}>
          <Text role="alert" style={styles.errorBanner}>
            {actionError}
          </Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing && !loading}
            onRefresh={() => {
              void unifiedQuery.refetch();
            }}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Obsidian-Emerald Summary Hero */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(240)}
          style={styles.heroCard}
        >
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="inboxGlow" cx="88%" cy="18%" rx="68%" ry="76%">
                  <Stop offset="0" stopColor="#10B981" stopOpacity="0.32" />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="inboxSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                  <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#inboxGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#inboxSheen)" />
            </Svg>
          </View>

          <View style={styles.heroTop}>
            <View style={styles.heroCopy}>
              <Text style={styles.heroKicker}>CAPTAIN INBOX</Text>
              <Text style={styles.heroTitle}>
                {unreadCount > 0 ? `${unreadCount} unread alert${unreadCount === 1 ? '' : 's'}` : 'All caught up'}
              </Text>
              <Text style={styles.heroSub}>
                {total} total · payouts, slabs, free days &amp; trip alerts
              </Text>
            </View>
            <View style={styles.artWrap}>
              <Image
                source={ASSETS_3D.utility.inboxBell}
                style={styles.artImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View pointerEvents="none" style={styles.artRim} />
            </View>
          </View>

          <View style={styles.heroActions}>
            {unreadCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                disabled={markAllMutation.isPending}
                onPress={() => markAllMutation.mutate()}
                style={({ pressed }) => [styles.heroBtnPrimary, pressed && styles.pressed]}
              >
                <CheckCheck color={captainTheme.obsidian} size={15} strokeWidth={2.5} />
                <Text style={styles.heroBtnPrimaryText}>Mark All Read</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void unifiedQuery.refetch();
                }}
                style={({ pressed }) => [styles.heroBtnGhost, pressed && styles.pressed]}
              >
                <RefreshCw color="#D1FAE5" size={14} strokeWidth={2.4} />
                <Text style={styles.heroBtnGhostText}>Refresh</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/settings/notifications')}
              style={({ pressed }) => [styles.heroBtnGhost, pressed && styles.pressed]}
            >
              <Settings color="#D1FAE5" size={14} strokeWidth={2.3} />
              <Text style={styles.heroBtnGhostText}>Preferences</Text>
            </Pressable>
          </View>
        </Animated.View>

        {/* Recessed Filter Segment */}
        <View style={styles.segment} accessibilityRole="tablist">
          {FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setFilter(item.id);
                }}
                style={({ pressed }) => [
                  styles.segItem,
                  active && styles.segItemActive,
                  pressed && !active && styles.segPressed,
                ]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {item.label}
                  {item.id === 'unread' && unreadCount > 0 ? ` (${unreadCount})` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {loading ? (
          <View style={styles.skelWrap}>
            {[0, 1, 2, 3].map((i) => (
              <SkeletonBlock key={i} width="100%" height={86} borderRadius={radii.xl} />
            ))}
          </View>
        ) : visibleRows.length === 0 ? (
          <View style={styles.emptyCard}>
            <Bell color={p.primary} size={26} strokeWidth={2.1} />
            <Text style={styles.emptyTitle}>No notifications in this view</Text>
            <Text style={styles.emptyBody}>
              Payouts, commission slabs, free-day expiry, and KYC alerts appear here.
            </Text>
          </View>
        ) : (
          <View style={styles.listStack}>
            {visibleRows.map((row, idx) => (
              <Animated.View
                key={row.key}
                entering={reduceMotion ? undefined : FadeInUp.delay(Math.min(idx, 5) * 30).duration(220)}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${row.read ? '' : 'Unread '}${row.title}`}
                  onPress={() => openRow(row)}
                  style={({ pressed }) => [
                    styles.card,
                    !row.read && styles.cardUnread,
                    pressed && styles.pressed,
                  ]}
                >
                  {!row.read ? <View style={styles.unreadRail} /> : null}
                  <View style={[styles.catBadge, row.read && styles.catBadgeRead]}>
                    {renderCategoryIcon(row.category)}
                  </View>
                  <View style={styles.cardBodyCol}>
                    <View style={styles.cardTop}>
                      <Text style={styles.typeLabel}>{row.label.toUpperCase()}</Text>
                      {row.createdAt ? (
                        <Text style={styles.time}>{formatTime(row.createdAt)}</Text>
                      ) : null}
                    </View>
                    <Text style={[styles.title, !row.read && styles.titleUnread]}>
                      {row.title}
                    </Text>
                    {row.body ? <Text style={styles.body}>{row.body}</Text> : null}

                    {row.actions.length > 0 ? (
                      <View style={styles.actionRow}>
                        {row.actions.map((action) => (
                          <Pressable
                            key={action.identifier}
                            accessibilityRole="button"
                            onPress={(event) => {
                              event.stopPropagation?.();
                              void runAction(row, action.identifier);
                            }}
                            style={({ pressed: ap }) => [styles.actionChip, ap && styles.pressed]}
                          >
                            <Text style={styles.actionChipText}>{action.title}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : row.route ? (
                      <View style={styles.routeHintRow}>
                        <Text style={styles.routeHintText}>
                          {row.route === '/rewards/free-day'
                            ? 'Open Free-day Wallet'
                            : row.route === '/milestones' || row.route === '/rewards'
                              ? 'View rewards'
                              : row.route === '/job-history'
                                ? 'Open jobs'
                                : 'Open'}
                        </Text>
                        <ChevronRight color={p.primary} size={13} strokeWidth={2.5} />
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              </Animated.View>
            ))}
          </View>
        )}

        {unifiedQuery.hasNextPage ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void unifiedQuery.fetchNextPage()}
            disabled={unifiedQuery.isFetchingNextPage}
            style={styles.loadMoreBtn}
          >
            {unifiedQuery.isFetchingNextPage ? (
              <ActivityIndicator color={p.primary} />
            ) : (
              <Text style={styles.loadMoreText}>Load older notifications</Text>
            )}
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/help')}
          style={({ pressed }) => [styles.helpLink, pressed && styles.pressed]}
        >
          <Bell color={p.primary} size={14} strokeWidth={2.3} />
          <Text style={styles.helpLinkText}>Need help with an alert? Open Help Assistant</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 18 },
  topSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 12 },
  errWrap: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    marginBottom: 8,
  },
  errorBanner: {
    padding: 10,
    borderRadius: radii.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    color: '#B91C1C',
    fontFamily: fonts.semibold,
    fontSize: 12.5,
  },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 44,
    gap: 12,
  },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroCopy: { flex: 1, gap: 3 },
  heroKicker: {
    fontFamily: fonts.extrabold,
    color: captainTheme.goldAccent,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  heroTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 21 },
  heroSub: {
    fontFamily: fonts.medium,
    color: captainTheme.emeraldMist,
    fontSize: 12.5,
    lineHeight: 17,
  },
  artWrap: {
    width: 56,
    height: 56,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 17,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  heroActions: { flexDirection: 'row', gap: 8 },
  heroBtnPrimary: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: captainTheme.goldAccent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroBtnPrimaryText: {
    fontFamily: fonts.extrabold,
    color: captainTheme.obsidian,
    fontSize: 12.5,
  },
  heroBtnGhost: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.24)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroBtnGhostText: { fontFamily: fonts.bold, color: '#D1FAE5', fontSize: 12.5 },
  segment: {
    flexDirection: 'row',
    backgroundColor: captainTheme.segmentTrack,
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  segItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segPressed: { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  segText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: captainTheme.obsidian },
  skelWrap: { gap: 10 },
  listStack: { gap: 9 },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 13,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  cardUnread: { borderColor: '#6EE7B7', backgroundColor: '#F6FEF9' },
  unreadRail: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3.5,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: '#10B981',
  },
  catBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  catBadgeRead: {
    backgroundColor: captainTheme.surfaceMuted,
    borderColor: captainTheme.borderHairline,
  },
  cardBodyCol: { flex: 1, gap: 3 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  typeLabel: {
    color: p.primary,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.7,
  },
  time: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11 },
  title: { color: p.onSurface, fontFamily: fonts.bold, fontSize: 14 },
  titleUnread: { fontFamily: fonts.extrabold, color: p.onBackground },
  body: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 17.5 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 5 },
  actionChip: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionChipText: { color: p.primary, fontFamily: fonts.bold, fontSize: 11.5 },
  routeHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    alignSelf: 'flex-start',
    marginTop: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  routeHintText: { color: p.primary, fontFamily: fonts.bold, fontSize: 11 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    padding: 26,
    gap: 6,
  },
  emptyTitle: { fontFamily: fonts.extrabold, color: p.onBackground, fontSize: 15 },
  emptyBody: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12.5,
    lineHeight: 17.5,
    textAlign: 'center',
  },
  loadMoreBtn: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: '#E8F3EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: { color: p.primary, fontFamily: fonts.bold, fontSize: 12.5 },
  helpLink: {
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  helpLinkText: { color: p.primary, fontFamily: fonts.bold, fontSize: 12.5 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
