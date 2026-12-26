import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  AlertCircle,
  ArrowLeft,
  Car,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  History,
  MapPin,
  Package,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api } from '../api/client';
import { EmptyState } from '../components/ui/Primitives';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { useCaptainI18n } from '../lib/language';
import { captainTheme, colors, fonts, spacing } from '../theme/tokens';

const p = colors.light;

type UnifiedHistoryItem = {
  kind: 'ride' | 'parcel';
  id: string;
  refId: string;
  status: string;
  title: string;
  vehicleClass?: string;
  packageSize?: string;
  pickupLabel?: string;
  dropLabel?: string;
  distanceKm?: number;
  farePaise?: number;
  commissionPaise?: number;
  waitingChargePaise?: number;
  netEarningsPaise?: number;
  payoutPaise: number;
  paymentMode?: string;
  mandatoryPlatformPay?: boolean;
  timestamp: string;
  tsMs: number;
};

type ListRowItem =
  | { type: 'header'; id: string; label: string; count: number; totalPaise: number }
  | { type: 'item'; id: string; data: UnifiedHistoryItem; index: number };

type RideHistoryResponse = {
  items: Array<{
    kind?: 'ride';
    rideId?: string;
    jobId?: string;
    status?: string;
    vehicleClass?: string;
    pickupLabel?: string;
    dropLabel?: string;
    distanceKm?: number;
    farePaise?: number;
    commissionPaise?: number;
    waitingChargePaise?: number;
    netEarningsPaise?: number;
    payoutPaise?: number;
    paymentMode?: string;
    mandatoryPlatformPay?: boolean;
    completedAt?: string;
    cancelledAt?: string;
    timestamp?: string;
  }>;
  page?: number;
  hasMore?: boolean;
  total?: number;
};

type ParcelJobItem = {
  jobId: string;
  status: string;
  packageSize?: string;
  payoutPaise?: number;
  completedAt?: string;
  scheduledAt?: string;
};

type JobFilter = 'all' | 'rides' | 'parcels' | 'issues';
type DateRange = 'all' | 'today' | '7d' | '30d';

type HistoryPage = {
  page: number;
  items: UnifiedHistoryItem[];
  hasMore: boolean;
};

type SearchSuggestion = {
  id: string;
  value: string;
  label: string;
  kind: 'place' | 'payment' | 'class' | 'ref';
};

const FILTERS: { id: JobFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'rides', label: 'Rides' },
  { id: 'parcels', label: 'Parcels' },
  { id: 'issues', label: 'Issues' },
];

const DATE_RANGES: { id: DateRange; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
];

const TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const DAY_FMT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

function formatTimeShort(tsMs: number): string {
  return Number.isFinite(tsMs) && tsMs > 0 ? TIME_FMT.format(new Date(tsMs)) : '';
}

function dayBucketKey(tsMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return 'Other';
  const d = new Date(tsMs);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startThat) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return DAY_FMT.format(d);
}

function isIssueStatus(status: string): boolean {
  const s = status.toLowerCase();
  return (
    s.includes('rto') ||
    s.includes('cancel') ||
    s.includes('fail') ||
    s.includes('expire') ||
    s.includes('disput') ||
    s.includes('no_show')
  );
}

function formatPaymentBadge(mode?: string, mandatory?: boolean): string {
  if (mandatory) return 'PLATFORM';
  const m = String(mode ?? '').toLowerCase();
  if (m.includes('online') || m.includes('upi') || m.includes('razorpay')) return 'UPI';
  if (m.includes('cash')) return 'CASH';
  return '';
}

const keyExtractor = (row: ListRowItem) => row.id;

const HistorySkeleton = memo(function HistorySkeleton() {
  return (
    <View style={styles.skeletonWrap} accessibilityLabel="Loading trip history">
      <View style={styles.skelSummary}>
        <SkeletonBlock width="28%" height={28} borderRadius={8} />
        <SkeletonBlock width="32%" height={28} borderRadius={8} />
        <SkeletonBlock width="28%" height={28} borderRadius={8} />
      </View>
      <View style={styles.skelHdrRow}>
        <SkeletonBlock width={90} height={10} borderRadius={4} />
        <SkeletonBlock width={54} height={10} borderRadius={4} />
      </View>
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <View key={idx} style={styles.skelRow}>
          <SkeletonBlock width={34} height={34} borderRadius={10} />
          <View style={styles.skelBody}>
            <SkeletonBlock width={idx % 2 === 0 ? '68%' : '54%'} height={12} borderRadius={5} />
            <SkeletonBlock width="44%" height={10} borderRadius={4} />
          </View>
          <SkeletonBlock width={52} height={14} borderRadius={5} />
        </View>
      ))}
    </View>
  );
});

const HistoryRow = memo(function HistoryRow({
  item,
  index,
  onSelect,
}: {
  item: UnifiedHistoryItem;
  index: number;
  onSelect: (item: UnifiedHistoryItem) => void;
}) {
  const isIssue = isIssueStatus(item.status);
  const payBadge =
    item.kind === 'ride' ? formatPaymentBadge(item.paymentMode, item.mandatoryPlatformPay) : '';
  const timeLabel = formatTimeShort(item.tsMs);
  const metaParts = [
    timeLabel,
    typeof item.distanceKm === 'number' && item.distanceKm > 0
      ? `${item.distanceKm.toFixed(1)} km`
      : '',
    item.vehicleClass ? item.vehicleClass.replace(/_/g, ' ') : '',
    item.packageSize ? item.packageSize.toUpperCase() : '',
  ].filter(Boolean);

  return (
    <Animated.View entering={FadeIn.duration(180).delay(Math.min(index, 8) * 20)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${formatInrPaise(item.payoutPaise)}`}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => {});
          onSelect(item);
        }}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      >
        <View
          style={[
            styles.iconWrap,
            isIssue
              ? styles.iconWrapIssue
              : item.kind === 'parcel'
                ? styles.iconWrapParcel
                : null,
          ]}
        >
          {isIssue ? (
            <AlertCircle color="#B91C1C" size={16} strokeWidth={2.3} />
          ) : item.kind === 'parcel' ? (
            <Package color="#B45309" size={16} strokeWidth={2.2} />
          ) : (
            <Car color={p.primary} size={16} strokeWidth={2.2} />
          )}
        </View>

        <View style={styles.rowBody}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.title}
          </Text>
          <View style={styles.metaLine}>
            <Text style={[styles.rowMeta, isIssue && styles.issueText]} numberOfLines={1}>
              {isIssue ? `${item.status.replace(/_/g, ' ').toUpperCase()} · ` : ''}
              {metaParts.join(' · ')}
            </Text>
            {payBadge ? (
              <View
                style={[
                  styles.badge,
                  payBadge === 'PLATFORM'
                    ? styles.badgePlatform
                    : payBadge === 'UPI'
                      ? styles.badgeUpi
                      : styles.badgeCash,
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    payBadge === 'PLATFORM'
                      ? styles.badgeTextPlatform
                      : payBadge === 'UPI'
                        ? styles.badgeTextUpi
                        : styles.badgeTextCash,
                  ]}
                >
                  {payBadge}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.amtCol}>
          <Text style={[styles.amt, isIssue && styles.amtMuted]}>
            {formatInrPaise(item.payoutPaise)}
          </Text>
          {item.kind === 'ride' &&
          Number(item.farePaise) > 0 &&
          Number(item.commissionPaise) > 0 ? (
            <Text style={styles.amtSub}>net</Text>
          ) : null}
        </View>
        <ChevronRight color={p.outline} size={14} strokeWidth={2.2} />
      </Pressable>
    </Animated.View>
  );
});

export default function CaptainJobHistoryScreen() {
  const { t } = useCaptainI18n();
  const [filter, setFilter] = useState<JobFilter>('all');
  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [searchText, setSearchText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [throttledSuggestions, setThrottledSuggestions] = useState<SearchSuggestion[]>([]);
  const lastSuggestAtRef = useRef(0);
  const suggestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selected, setSelected] = useState<UnifiedHistoryItem | null>(null);
  const [copied, setCopied] = useState(false);

  // Debounce list filtering (220ms) so typing never janks FlashList.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchText.trim().toLowerCase());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = useInfiniteQuery<HistoryPage>({
    queryKey: ['captain-job-history-infinite'],
    initialPageParam: 1,
    getNextPageParam: (lastPage: HistoryPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    queryFn: async ({ pageParam }) => {
      const pageNum = Number(pageParam) || 1;
      const [ridesRes, jobsRes] = await Promise.all([
        api<RideHistoryResponse>(`/rider/rides/history?page=${pageNum}&limit=25`),
        api<ParcelJobItem[]>(`/rider/jobs?page=${pageNum}&limit=25`),
      ]);

      const rideItems: UnifiedHistoryItem[] = (
        Array.isArray(ridesRes?.items) ? ridesRes.items : []
      ).map((r) => {
        const refId = String(r.rideId ?? r.jobId ?? '');
        const routeTitle =
          r.pickupLabel && r.dropLabel
            ? `${r.pickupLabel} → ${r.dropLabel}`
            : r.pickupLabel || r.dropLabel || refId || 'Ride';
        const ts = r.timestamp || r.completedAt || r.cancelledAt || new Date().toISOString();
        const tsMs = new Date(ts).getTime();
        return {
          kind: 'ride',
          id: `ride:${refId}`,
          refId,
          status: String(r.status ?? 'completed'),
          title: routeTitle,
          vehicleClass: r.vehicleClass,
          pickupLabel: r.pickupLabel,
          dropLabel: r.dropLabel,
          distanceKm: r.distanceKm,
          farePaise: Number(r.farePaise ?? 0),
          commissionPaise: Number(r.commissionPaise ?? 0),
          waitingChargePaise: Number(r.waitingChargePaise ?? 0),
          netEarningsPaise: Number(r.netEarningsPaise ?? r.payoutPaise ?? 0),
          payoutPaise: Number(r.netEarningsPaise ?? r.payoutPaise ?? 0),
          paymentMode: r.paymentMode,
          mandatoryPlatformPay: Boolean(r.mandatoryPlatformPay),
          timestamp: ts,
          tsMs: Number.isFinite(tsMs) ? tsMs : 0,
        };
      });

      const parcelItems: UnifiedHistoryItem[] = (Array.isArray(jobsRes) ? jobsRes : []).map(
        (j) => {
          const ts = j.completedAt || j.scheduledAt || new Date().toISOString();
          const tsMs = new Date(ts).getTime();
          return {
            kind: 'parcel',
            id: `parcel:${j.jobId}`,
            refId: j.jobId,
            status: String(j.status ?? 'delivered'),
            title: `Parcel · ${j.jobId}`,
            packageSize: j.packageSize,
            payoutPaise: Number(j.payoutPaise ?? 0),
            timestamp: ts,
            tsMs: Number.isFinite(tsMs) ? tsMs : 0,
          };
        },
      );

      const merged = [...rideItems, ...parcelItems];
      const hasMore = Boolean(ridesRes?.hasMore) || parcelItems.length >= 25;
      return { page: pageNum, items: merged, hasMore };
    },
  });

  const allItems = useMemo(() => {
    const seen = new Set<string>();
    const list: UnifiedHistoryItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          list.push(item);
        }
      }
    }
    return list.sort((a, b) => b.tsMs - a.tsMs);
  }, [query.data?.pages]);

  // Compute live ranked suggestions from real trip history, throttled at 180ms.
  const suggestionPool = useMemo<SearchSuggestion[]>(() => {
    const seen = new Set<string>();
    const out: SearchSuggestion[] = [];
    const add = (value: string | undefined, kind: SearchSuggestion['kind'], label?: string) => {
      const clean = String(value ?? '').trim();
      if (!clean) return;
      const key = `${kind}:${clean.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ id: key, value: clean, label: label || clean, kind });
    };
    for (const item of allItems) {
      add(item.pickupLabel, 'place');
      add(item.dropLabel, 'place');
      if (item.vehicleClass) add(item.vehicleClass.replace(/_/g, ' '), 'class');
      if (item.mandatoryPlatformPay) add('platform', 'payment', 'Platform UPI');
      else if (item.paymentMode) {
        const b = formatPaymentBadge(item.paymentMode, false);
        if (b) add(b.toLowerCase(), 'payment', b);
      }
      if (item.refId) add(item.refId, 'ref', item.refId);
    }
    return out;
  }, [allItems]);

  useEffect(() => {
    const compute = () => {
      const q = searchText.trim().toLowerCase();
      if (!q) {
        const defaults = suggestionPool.filter((s) => s.kind !== 'ref').slice(0, 5);
        setThrottledSuggestions(defaults);
        return;
      }
      const starts: SearchSuggestion[] = [];
      const contains: SearchSuggestion[] = [];
      for (const s of suggestionPool) {
        const hay = `${s.label} ${s.value}`.toLowerCase();
        if (hay.startsWith(q) || s.value.toLowerCase().startsWith(q)) starts.push(s);
        else if (hay.includes(q)) contains.push(s);
      }
      setThrottledSuggestions([...starts, ...contains].slice(0, 5));
    };

    const elapsed = Date.now() - lastSuggestAtRef.current;
    if (elapsed >= 180) {
      lastSuggestAtRef.current = Date.now();
      compute();
      return;
    }
    if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    suggestTimerRef.current = setTimeout(() => {
      lastSuggestAtRef.current = Date.now();
      compute();
    }, 180 - elapsed);
    return () => {
      if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);
    };
  }, [searchText, suggestionPool]);

  const filteredItems = useMemo(() => {
    const q = debouncedQuery;
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const cutoff =
      dateRange === 'today'
        ? startToday
        : dateRange === '7d'
          ? startToday - 6 * 86_400_000
          : dateRange === '30d'
            ? startToday - 29 * 86_400_000
            : 0;

    return allItems.filter((item) => {
      if (filter === 'rides' && item.kind !== 'ride') return false;
      if (filter === 'parcels' && item.kind !== 'parcel') return false;
      if (filter === 'issues' && !isIssueStatus(item.status)) return false;
      if (cutoff > 0 && item.tsMs < cutoff) return false;
      if (q) {
        const hay = [
          item.title,
          item.refId,
          item.status,
          item.vehicleClass,
          item.paymentMode,
          item.mandatoryPlatformPay ? 'platform upi' : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, filter, dateRange, debouncedQuery]);

  const listData = useMemo<ListRowItem[]>(() => {
    const grouped: ListRowItem[] = [];
    const bucketMap = new Map<string, UnifiedHistoryItem[]>();
    for (const item of filteredItems) {
      const key = dayBucketKey(item.tsMs);
      const arr = bucketMap.get(key) ?? [];
      arr.push(item);
      bucketMap.set(key, arr);
    }
    let idx = 0;
    for (const [label, items] of bucketMap.entries()) {
      const totalPaise = items.reduce(
        (sum, x) => sum + (isIssueStatus(x.status) ? 0 : x.payoutPaise),
        0,
      );
      grouped.push({
        type: 'header',
        id: `hdr:${label}`,
        label,
        count: items.length,
        totalPaise,
      });
      for (const item of items) {
        grouped.push({ type: 'item', id: item.id, data: item, index: idx });
        idx += 1;
      }
    }
    return grouped;
  }, [filteredItems]);

  const summary = useMemo(() => {
    const completed = filteredItems.filter((x) => !isIssueStatus(x.status));
    const totalPaise = completed.reduce((sum, x) => sum + x.payoutPaise, 0);
    const avgPaise = completed.length > 0 ? Math.round(totalPaise / completed.length) : 0;
    return { totalCount: filteredItems.length, completedCount: completed.length, totalPaise, avgPaise };
  }, [filteredItems]);

  const handleSelect = useCallback((item: UnifiedHistoryItem) => {
    setCopied(false);
    setSelected(item);
  }, []);

  const handleCopyRef = useCallback(async () => {
    if (!selected?.refId) return;
    await Clipboard.setStringAsync(selected.refId).catch(() => {});
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [selected?.refId]);

  const handleReportIssue = useCallback(() => {
    setSelected(null);
    router.push('/support');
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: ListRowItem }) => {
      if (item.type === 'header') {
        return (
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>
              {item.label} · {item.count}
            </Text>
            <Text style={styles.sectionTotal}>{formatInrPaise(item.totalPaise)}</Text>
          </View>
        );
      }
      return <HistoryRow item={item.data} index={item.index} onSelect={handleSelect} />;
    },
    [handleSelect],
  );

  const handleEndReached = useCallback(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) {
      void query.fetchNextPage();
    }
  }, [query]);

  const handleClearFilters = useCallback(() => {
    setSearchText('');
    setDebouncedQuery('');
    setSearchFocused(false);
    setDateRange('all');
    setFilter('all');
    Keyboard.dismiss();
  }, []);

  const handlePickSuggestion = useCallback((s: SearchSuggestion) => {
    void Haptics.selectionAsync().catch(() => {});
    setSearchText(s.label);
    setDebouncedQuery(s.value.toLowerCase());
    setSearchFocused(false);
    Keyboard.dismiss();
  }, []);

  const hasActiveFilter = filter !== 'all' || dateRange !== 'all' || searchText.trim().length > 0;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Compact Header */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={6}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={18} strokeWidth={2.3} />
        </Pressable>
        <Text style={styles.topTitle}>{t('jobHistoryTitle')}</Text>
        {hasActiveFilter ? (
          <Pressable hitSlop={8} onPress={handleClearFilters} style={styles.resetPill}>
            <Text style={styles.resetText}>Reset</Text>
          </Pressable>
        ) : (
          <Text style={styles.topCount}>
            {summary.totalCount} {summary.totalCount === 1 ? 'trip' : 'trips'}
          </Text>
        )}
      </View>

      {/* Compact 2-Row Controls: Search + Date Pill, then Type Tabs */}
      <View style={styles.controlsWrap}>
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Search color={p.onSurfaceVariant} size={14} strokeWidth={2.2} />
            <TextInput
              value={searchText}
              onChangeText={setSearchText}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 120)}
              onSubmitEditing={() => {
                setDebouncedQuery(searchText.trim().toLowerCase());
                setSearchFocused(false);
              }}
              placeholder="Search route, ID, UPI..."
              placeholderTextColor="#7A8982"
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.searchInput}
            />
            {searchText.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={8}
                onPress={() => {
                  setSearchText('');
                  setDebouncedQuery('');
                }}
              >
                <X color={p.onSurfaceVariant} size={14} strokeWidth={2.4} />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Change date range"
            hitSlop={4}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              const ids: DateRange[] = ['all', 'today', '7d', '30d'];
              setDateRange(ids[(ids.indexOf(dateRange) + 1) % ids.length]);
            }}
            style={[styles.datePill, dateRange !== 'all' && styles.datePillActive]}
          >
            <Text style={[styles.datePillText, dateRange !== 'all' && styles.datePillTextActive]}>
              {DATE_RANGES.find((r) => r.id === dateRange)?.label ?? 'All'}
            </Text>
          </Pressable>
        </View>

        {searchFocused && throttledSuggestions.length > 0 ? (
          <Animated.View entering={FadeIn.duration(120)} style={styles.suggestBox}>
            {throttledSuggestions.map((s, idx) => (
              <Pressable
                key={s.id}
                accessibilityRole="button"
                onPress={() => handlePickSuggestion(s)}
                style={({ pressed }) => [
                  styles.suggestRow,
                  idx < throttledSuggestions.length - 1 && styles.suggestDivider,
                  pressed && styles.rowPressed,
                ]}
              >
                {s.kind === 'place' ? (
                  <MapPin color={p.primary} size={13} strokeWidth={2.2} />
                ) : (
                  <Tag color={p.onSurfaceVariant} size={13} strokeWidth={2.2} />
                )}
                <Text style={styles.suggestLabel} numberOfLines={1}>
                  {s.label}
                </Text>
                <Text style={styles.suggestKind}>
                  {s.kind === 'place'
                    ? 'AREA'
                    : s.kind === 'payment'
                      ? 'PAY'
                      : s.kind === 'class'
                        ? 'CLASS'
                        : 'ID'}
                </Text>
              </Pressable>
            ))}
          </Animated.View>
        ) : null}

        <View style={styles.segment} accessibilityRole="tablist">
          {FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setFilter(item.id);
                }}
                style={[styles.segItem, active && styles.segItemActive]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {query.isLoading ? (
        <HistorySkeleton />
      ) : query.isError ? (
        <View style={styles.errorState}>
          <AlertCircle color="#B91C1C" size={26} strokeWidth={2.2} />
          <Text style={styles.errorTitle}>Could not load trip history</Text>
          <Text style={styles.errorBody}>Check your connection and try again.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void query.refetch()}
            style={styles.retryBtn}
          >
            <RefreshCw color="#FFFFFF" size={14} strokeWidth={2.4} />
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlashList
          data={listData}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          getItemType={(item) => item.type}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={
            filteredItems.length > 0 ? (
              <View style={styles.summaryStrip}>
                <Text style={styles.summaryInline}>
                  <Text style={styles.summaryStrong}>{summary.totalCount}</Text> trips
                </Text>
                <Text style={styles.summaryDot}>·</Text>
                <Text style={styles.summaryInline}>
                  Net <Text style={styles.summaryAccent}>{formatInrPaise(summary.totalPaise)}</Text>
                </Text>
                <Text style={styles.summaryDot}>·</Text>
                <Text style={styles.summaryInline}>
                  Avg <Text style={styles.summaryStrong}>{formatInrPaise(summary.avgPaise)}</Text>
                </Text>
              </View>
            ) : null
          }
          ListFooterComponent={
            query.isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={p.primary} size="small" />
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <EmptyState
                Icon={History}
                title={allItems.length === 0 ? 'No trips yet' : 'No matching trips'}
                body={
                  allItems.length === 0
                    ? 'Completed passenger rides and parcel deliveries will appear here.'
                    : 'Try clearing search or changing date range.'
                }
              />
            </View>
          }
          refreshControl={
            <RefreshControl
              refreshing={query.isRefetching && !query.isFetchingNextPage}
              onRefresh={() => void query.refetch()}
              tintColor={p.primary}
              colors={[p.primary]}
            />
          }
          contentContainerStyle={styles.content}
        />
      )}

      {/* Trip Detail Sheet */}
      <Modal
        visible={Boolean(selected)}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelected(null)} />
          {selected ? (
            <View style={styles.modalSheet}>
              <View style={styles.modalGrabber} />
              <View style={styles.modalHeader}>
                <View style={styles.modalTitleCol}>
                  <Text style={styles.modalTitle} numberOfLines={2}>
                    {selected.title}
                  </Text>
                  <Text style={styles.modalSub}>
                    {selected.status.replace(/_/g, ' ').toUpperCase()} ·{' '}
                    {DAY_FMT.format(new Date(selected.tsMs || Date.now()))}{' '}
                    {formatTimeShort(selected.tsMs)}
                  </Text>
                </View>
                <Pressable hitSlop={10} onPress={() => setSelected(null)}>
                  <X color={p.onSurfaceVariant} size={18} strokeWidth={2.4} />
                </Pressable>
              </View>

              <View style={styles.detailCard}>
                {selected.kind === 'ride' && Number(selected.farePaise) > 0 ? (
                  <>
                    <DetailRow
                      label="Gross fare"
                      value={formatInrPaise(Number(selected.farePaise))}
                    />
                    {Number(selected.waitingChargePaise) > 0 ? (
                      <DetailRow
                        label="Waiting charge"
                        value={formatInrPaise(Number(selected.waitingChargePaise))}
                      />
                    ) : null}
                    <DetailRow
                      label="Platform fee"
                      value={`-${formatInrPaise(Number(selected.commissionPaise ?? 0))}`}
                      muted
                    />
                    <View style={styles.detailDivider} />
                  </>
                ) : null}
                <DetailRow
                  label="Your payout"
                  value={formatInrPaise(selected.payoutPaise)}
                  strong
                />
                {selected.distanceKm ? (
                  <DetailRow label="Distance" value={`${selected.distanceKm.toFixed(1)} km`} />
                ) : null}
                {selected.paymentMode ? (
                  <DetailRow
                    label="Payment"
                    value={
                      selected.mandatoryPlatformPay
                        ? 'Platform UPI'
                        : selected.paymentMode.replace(/_/g, ' ').toUpperCase()
                    }
                  />
                ) : null}
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Reference ID</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Copy reference ID"
                    hitSlop={6}
                    onPress={() => void handleCopyRef()}
                    style={styles.copyRow}
                  >
                    <Text style={styles.detailValueMuted}>{selected.refId}</Text>
                    {copied ? (
                      <Check color={p.primary} size={13} strokeWidth={2.6} />
                    ) : (
                      <Copy color={p.onSurfaceVariant} size={13} strokeWidth={2.2} />
                    )}
                  </Pressable>
                </View>
              </View>

              <View style={styles.modalActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleReportIssue}
                  style={styles.modalSecondaryBtn}
                >
                  <Text style={styles.modalSecondaryText}>Report issue</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelected(null)}
                  style={styles.modalCloseBtn}
                >
                  <CheckCircle2 color="#FFFFFF" size={16} strokeWidth={2.3} />
                  <Text style={styles.modalCloseText}>Done</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  strong,
  muted,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, strong && styles.detailLabelStrong]}>{label}</Text>
      <Text
        style={[
          styles.detailValue,
          strong && styles.detailValueStrong,
          muted && styles.detailValueMuted,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 4,
    paddingBottom: 6,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { flex: 1, color: p.onSurface, fontFamily: fonts.extrabold, fontSize: 16 },
  topCount: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  resetPill: {
    paddingHorizontal: 9,
    height: 26,
    borderRadius: 7,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetText: { fontFamily: fonts.bold, fontSize: 11, color: p.primary },
  controlsWrap: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 6,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchBox: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 7,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurface,
    paddingVertical: 0,
  },
  datePill: {
    height: 36,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  datePillActive: {
    backgroundColor: '#EBF5F0',
    borderColor: p.primary,
  },
  datePillText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurfaceVariant },
  datePillTextActive: { color: p.primary },
  suggestBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    borderRadius: 10,
    overflow: 'hidden',
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  suggestDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F2',
  },
  suggestLabel: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.onSurface,
  },
  suggestKind: {
    fontFamily: fonts.extrabold,
    fontSize: 9,
    color: p.onSurfaceVariant,
    letterSpacing: 0.5,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: captainTheme.segmentTrack,
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  segItem: {
    flex: 1,
    height: 28,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E9E4',
  },
  segText: { fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: p.primary },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F6F9F7',
    borderWidth: 1,
    borderColor: '#E6ECE8',
    borderRadius: 9,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginTop: 6,
    marginBottom: 2,
  },
  summaryInline: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  summaryStrong: { fontFamily: fonts.extrabold, color: p.onSurface },
  summaryAccent: { fontFamily: fonts.extrabold, color: p.primary },
  summaryDot: { color: '#CBD5D0', fontFamily: fonts.bold, fontSize: 12 },
  content: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F2',
  },
  sectionLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  sectionTotal: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  skeletonWrap: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 6,
  },
  skelSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F6F9F7',
    borderRadius: 9,
    padding: 8,
    marginBottom: 6,
  },
  skelHdrRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  skelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F2',
  },
  skelBody: { flex: 1, gap: 5 },
  emptyWrap: { alignItems: 'center', paddingTop: 24 },
  errorState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 8,
  },
  errorTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onSurface },
  errorBody: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  retryBtn: {
    marginTop: 6,
    height: 38,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  retryText: { fontFamily: fonts.bold, fontSize: 13, color: '#FFFFFF' },
  footerLoader: { paddingVertical: 12, alignItems: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F2',
  },
  rowPressed: { backgroundColor: '#F6F9F7' },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapParcel: { backgroundColor: '#FFFBEB' },
  iconWrapIssue: { backgroundColor: '#FEF2F2' },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rowMeta: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant },
  issueText: { color: '#B91C1C' },
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  badgePlatform: { backgroundColor: '#EEF2FF' },
  badgeUpi: { backgroundColor: '#EBF5F0' },
  badgeCash: { backgroundColor: '#F1F5F9' },
  badgeText: { fontFamily: fonts.extrabold, fontSize: 8.5, letterSpacing: 0.4 },
  badgeTextPlatform: { color: '#4338CA' },
  badgeTextUpi: { color: p.primary },
  badgeTextCash: { color: '#475569' },
  amtCol: { alignItems: 'flex-end', gap: 0 },
  amt: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  amtMuted: { color: p.onSurfaceVariant },
  amtSub: { fontFamily: fonts.medium, fontSize: 9, color: p.onSurfaceVariant },
  pressed: { opacity: 0.82, transform: [{ scale: 0.97 }] },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(4,20,14,0.52)',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
    gap: 12,
  },
  modalGrabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalTitleCol: { flex: 1, gap: 2 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onSurface },
  modalSub: { fontFamily: fonts.semibold, fontSize: 10.5, color: p.onSurfaceVariant },
  detailCard: {
    backgroundColor: '#F6F8F7',
    borderWidth: 1,
    borderColor: '#E2E9E4',
    borderRadius: 12,
    padding: 12,
    gap: 7,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  copyRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  detailLabel: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  detailLabelStrong: { fontFamily: fonts.extrabold, fontSize: 13, color: p.onSurface },
  detailValue: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  detailValueStrong: { fontFamily: fonts.extrabold, fontSize: 15, color: p.primary },
  detailValueMuted: { color: p.onSurfaceVariant, fontSize: 11.5, fontFamily: fonts.medium },
  detailDivider: { height: 1, backgroundColor: '#DDE5E0', marginVertical: 2 },
  modalActions: { flexDirection: 'row', gap: 8 },
  modalSecondaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSecondaryText: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  modalCloseBtn: {
    flex: 1.2,
    height: 40,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modalCloseText: { fontFamily: fonts.extrabold, fontSize: 13, color: '#FFFFFF' },
});
