import { FlashList } from '@shopify/flash-list';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  CheckCheck,
  ChevronRight,
  Inbox as InboxIcon,
  RefreshCw,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/ScreenHeader';
import { ListRowSkeleton } from '../components/Skeleton';
import { useRewardsSync } from '../hooks/useRewardsSync';
import {
  fetchInbox,
  markAllInboxRead,
  markInboxItemRead,
  submitEngagementFeedback,
  type InboxNotificationItem,
} from '../lib/engagement';
import {
  inboxActionPlan,
  inboxItemActions,
  pushFeedbackTarget,
} from '../lib/engagement-view';
import { resolveNotificationRoute } from '../lib/pushPolicy';
import { colors, elevation, fonts, radii, semantic, spacing } from '../theme/tokens';
import { useI18n } from '../lib/i18n';

const p = colors.light;
const inboxTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

type InboxTab = 'all' | 'unread' | 'read';

function formatInboxTime(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return inboxTimeFmt.format(date);
}

function formatCategory(item: InboxNotificationItem): string {
  const raw = String(item.category || item.templateId || item.eventType || 'update');
  return raw
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 28);
}

function withQuickSchedule15m(data: Record<string, unknown>): Record<string, unknown> {
  const raw = typeof data.deepLink === 'string' ? data.deepLink.trim() : '';
  if (!raw) return data;
  const separator = raw.includes('?') ? '&' : '?';
  const deepLink = /[?&]schedule=15m\b/.test(raw) ? raw : `${raw}${separator}schedule=15m`;
  return { ...data, deepLink };
}

export default function CustomerInboxScreen() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<InboxTab>('all');
  const [actionError, setActionError] = useState<string | null>(null);
  useRewardsSync('customer');

  const inboxQuery = useInfiniteQuery({
    queryKey: ['customer-inbox'],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchInbox(Number(pageParam) || 1, 30),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 10_000,
  });

  const pages = useMemo(() => inboxQuery.data?.pages ?? [], [inboxQuery.data?.pages]);
  const items = useMemo(() => pages.flatMap((page) => page.items ?? []), [pages]);
  const unreadCount = pages[0]?.unreadCount ?? 0;
  const total = pages[0]?.total ?? items.length;

  const filteredItems = useMemo(() => {
    if (activeTab === 'unread') return items.filter((item) => !item.read);
    if (activeTab === 'read') return items.filter((item) => item.read);
    return items;
  }, [items, activeTab]);

  const invalidateInbox = () => {
    void qc.invalidateQueries({ queryKey: ['customer-inbox'] });
    void qc.invalidateQueries({ queryKey: ['customer-inbox-unread'] });
  };

  const markAllMutation = useMutation({
    mutationFn: () => markAllInboxRead(),
    onSuccess: () => {
      setActionError(null);
      invalidateInbox();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const openItem = async (item: InboxNotificationItem) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setActionError(null);
    if (!item.read) {
      void markInboxItemRead(item.notificationId)
        .then(invalidateInbox)
        .catch(() => undefined);
    }
    const target = pushFeedbackTarget({
      ...(item.data ?? {}),
      templateId: item.templateId,
    });
    if (target) {
      void submitEngagementFeedback({ ...target, action: 'opened' }).catch(() => undefined);
    }
    const route = resolveNotificationRoute('customer', {
      ...(item.data ?? {}),
      event: item.templateId ?? item.eventType ?? '',
      deepLink: item.deepLink ?? '',
      notificationId: item.notificationId,
    });
    if (route) {
      try {
        router.push(route as never);
      } catch {
        // Navigation not ready; keep inbox open.
      }
    }
  };

  const runItemAction = async (item: InboxNotificationItem, identifier: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setActionError(null);
    const plan = inboxActionPlan(identifier);
    const target = pushFeedbackTarget({
      ...(item.data ?? {}),
      templateId: item.templateId,
    });
    if (target) {
      try {
        await submitEngagementFeedback({ ...target, action: plan.action });
      } catch (err: any) {
        setActionError(err?.message || 'Could not record action');
      }
    }
    if (!item.read) {
      void markInboxItemRead(item.notificationId)
        .then(invalidateInbox)
        .catch(() => undefined);
    }
    if (plan.navigate === 'none') return;
    const base = {
      ...(item.data ?? {}),
      event: item.templateId ?? item.eventType ?? '',
      deepLink: item.deepLink ?? '',
      notificationId: item.notificationId,
    };
    const route = resolveNotificationRoute(
      'customer',
      plan.navigate === 'quick15' ? withQuickSchedule15m(base) : base,
    );
    if (route) {
      try {
        router.push(route as never);
      } catch {
        // Ignore navigation race.
      }
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('inboxMenu')}
        subtitle={
          unreadCount > 0
            ? `${unreadCount} unread · ${total} total`
            : total > 0
              ? `${total} notifications`
              : 'Updates, rewards & alerts'
        }
        right={
          unreadCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mark all notifications as read"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                markAllMutation.mutate();
              }}
              disabled={markAllMutation.isPending}
              style={({ pressed }) => [styles.headerBtn, pressed && styles.pressed]}
            >
              <CheckCheck color={p.primary} size={18} strokeWidth={2.3} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh inbox"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                void inboxQuery.refetch();
              }}
              style={({ pressed }) => [styles.headerBtn, pressed && styles.pressed]}
            >
              <RefreshCw color={p.primary} size={17} strokeWidth={2.2} />
            </Pressable>
          )
        }
      />

      {/* Compact 3-Tab Organizer */}
      <View style={styles.tabWrap}>
        <View style={styles.tabBar} accessibilityRole="tablist">
          {(
            [
              { key: 'all', label: `All${total > 0 ? ` (${total})` : ''}` },
              { key: 'unread', label: `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}` },
              { key: 'read', label: 'Read' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setActiveTab(tab.key);
                }}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text
                  style={[styles.tabPillText, active && styles.tabPillTextActive]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {actionError ? (
        <Text role="alert" style={styles.errorBanner}>
          {actionError}
        </Text>
      ) : null}

      {inboxQuery.isLoading ? (
        <ListRowSkeleton rows={6} />
      ) : inboxQuery.error && items.length === 0 ? (
        <View style={styles.pad}>
          <View style={[styles.card, styles.emptyCard]}>
            <Text style={styles.emptyTitle}>Could not load your inbox</Text>
            <Text style={styles.hint}>{(inboxQuery.error as Error).message}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void inboxQuery.refetch()}
              style={styles.retryBtn}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.flex}>
          <FlashList
            data={filteredItems}
            keyExtractor={(item) => item.notificationId}
            contentContainerStyle={styles.listPad}
            refreshControl={
              <RefreshControl
                refreshing={inboxQuery.isRefetching && !inboxQuery.isLoading}
                onRefresh={() => void inboxQuery.refetch()}
                tintColor={p.primary}
                colors={[p.primary]}
              />
            }
            ListEmptyComponent={
              <View style={[styles.card, styles.emptyCard]}>
                <View style={styles.emptyIcon}>
                  <InboxIcon color={p.primary} size={24} strokeWidth={2.1} />
                </View>
                <Text style={styles.emptyTitle}>
                  {activeTab === 'unread' ? 'No unread notifications' : 'You’re all caught up'}
                </Text>
                <Text style={styles.hint}>
                  Ride updates, discount alerts, and scheduled pickup reminders appear here.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.replace('/(tabs)/home')}
                  style={styles.retryBtn}
                >
                  <Text style={styles.retryText}>Book a ride</Text>
                </Pressable>
              </View>
            }
            ListFooterComponent={
              inboxQuery.hasNextPage ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void inboxQuery.fetchNextPage()}
                  disabled={inboxQuery.isFetchingNextPage}
                  style={styles.loadMoreBtn}
                >
                  {inboxQuery.isFetchingNextPage ? (
                    <ActivityIndicator color={p.primary} />
                  ) : (
                    <Text style={styles.loadMoreText}>Load older notifications</Text>
                  )}
                </Pressable>
              ) : null
            }
            renderItem={({ item }) => {
              const actions = inboxItemActions(item.data);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.read ? '' : 'Unread '}${item.title}`}
                  onPress={() => void openItem(item)}
                  style={({ pressed }) => [
                    styles.card,
                    !item.read && styles.cardUnread,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.itemTop}>
                    <View style={styles.itemMetaRow}>
                      {!item.read ? <View style={styles.unreadDot} /> : null}
                      <Text style={styles.itemCategory} numberOfLines={1}>
                        {formatCategory(item)}
                      </Text>
                    </View>
                    <Text style={styles.itemTime}>{formatInboxTime(item.createdAt)}</Text>
                  </View>

                  <Text style={[styles.itemTitle, !item.read && styles.itemTitleUnread]} numberOfLines={1}>
                    {item.title}
                  </Text>

                  {item.body ? (
                    <Text style={styles.itemBody} numberOfLines={2}>
                      {item.body}
                    </Text>
                  ) : null}

                  {actions.length > 0 ? (
                    <View style={styles.actionRow}>
                      {actions.map((action) => (
                        <Pressable
                          key={action.identifier}
                          accessibilityRole="button"
                          accessibilityLabel={action.title}
                          onPress={(event) => {
                            event.stopPropagation?.();
                            void runItemAction(item, action.identifier);
                          }}
                          style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                        >
                          <Text style={styles.actionChipText}>{action.title}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : (
                    <View style={styles.itemFoot}>
                      <Text style={styles.itemLink}>Open</Text>
                      <ChevronRight color={p.primary} size={14} strokeWidth={2.4} />
                    </View>
                  )}
                </Pressable>
              );
            }}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  pad: { padding: spacing.pageMargin },
  listPad: { paddingHorizontal: spacing.pageMargin, paddingBottom: 32 },
  headerBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabWrap: {
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 10,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.full,
    padding: 4,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    gap: 4,
  },
  tabPill: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  tabPillActive: { backgroundColor: p.primary },
  tabPillText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  tabPillTextActive: { color: p.onPrimary },
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
  errorBanner: {
    marginHorizontal: spacing.pageMargin,
    marginBottom: 8,
    padding: 10,
    borderRadius: radii.md,
    backgroundColor: semantic.danger.bg,
    color: semantic.danger.fg,
    fontFamily: fonts.semibold,
    fontSize: 12.5,
  },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    padding: 13,
    gap: 5,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    ...elevation.floating,
  },
  cardUnread: {
    borderColor: semantic.brand.border,
    backgroundColor: '#FAFFFC',
  },
  itemTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  itemMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: p.primary },
  itemCategory: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.6,
    color: p.onSurfaceVariant,
    textTransform: 'uppercase',
  },
  itemTime: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: p.outline,
    fontVariant: ['tabular-nums'],
  },
  itemTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface, lineHeight: 19 },
  itemTitleUnread: { fontFamily: fonts.extrabold, color: p.onBackground },
  itemBody: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: p.onSurfaceVariant },
  itemFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 },
  itemLink: { fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 3 },
  actionChip: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionChipText: { fontFamily: fonts.bold, fontSize: 11, color: p.primary },
  emptyCard: { alignItems: 'center', paddingVertical: 28, gap: 10 },
  emptyIcon: {
    width: 52,
    height: 52,
    borderRadius: radii.full,
    backgroundColor: semantic.brand.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontFamily: fonts.extrabold, fontSize: 16.5, color: p.onBackground },
  hint: {
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 18,
    color: p.onSurfaceVariant,
    textAlign: 'center',
  },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onPrimary },
  loadMoreBtn: {
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  loadMoreText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
});
