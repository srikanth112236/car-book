import { FlashList } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Notifications from 'expo-notifications';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Eye,
  Gift,
  MessageSquare,
  Package,
  Search,
  Settings2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInUp, FadeOutUp, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ASSETS_3D } from '../../constants/assets3d';
import { elevation, fonts, radii } from '../../theme/tokens';
import { showToast } from '../ui/FloatingToast';
import {
  NOTIF_CATEGORIES,
  NOTIFICATION_CATALOG_84,
  type NotifCatalogItem,
  type NotifCategory,
  type NotifVisual,
} from './notificationCatalog84';

function get3dSource(key?: NotifCatalogItem['has3d']) {
  switch (key) {
    case 'bike':
      return ASSETS_3D.vehicles.BIKE;
    case 'auto':
      return ASSETS_3D.vehicles.AUTO;
    case 'cab':
      return ASSETS_3D.vehicles.CAB_PRIME;
    case 'parcel':
      return ASSETS_3D.services.parcel;
    case 'gift':
      return ASSETS_3D.utility.gift;
    case 'pass':
      return ASSETS_3D.utility.ridePass ?? ASSETS_3D.services.pass;
    case 'referral':
      return ASSETS_3D.mascot.referral;
    case 'location':
      return ASSETS_3D.mascot.location;
    default:
      return null;
  }
}

function getCategoryIcon(cat: NotifCatalogItem['category']) {
  switch (cat) {
    case 'ride':
      return Sparkles;
    case 'savings':
      return Gift;
    case 'parcel':
      return Package;
    case 'payments':
      return CreditCard;
    case 'safety':
      return ShieldAlert;
    case 'chat':
      return MessageSquare;
    case 'schedule':
      return CalendarClock;
    default:
      return Settings2;
  }
}

function visualPalette(visual: NotifVisual) {
  switch (visual) {
    case 'emerald':
      return {
        bg: '#9FFDD3',
        border: '#34D399',
        title: '#051610',
        sub: '#065F46',
        eyebrow: '#065F46',
        iconBg: 'rgba(5,22,16,0.1)',
        iconColor: '#051610',
        badgeBg: '#051610',
        badgeText: '#9FFDD3',
      };
    case 'crimson':
      return {
        bg: '#1F090A',
        border: '#EF4444',
        title: '#FFFFFF',
        sub: '#FECACA',
        eyebrow: '#FCA5A5',
        iconBg: 'rgba(239,68,68,0.22)',
        iconColor: '#FCA5A5',
        badgeBg: '#DC2626',
        badgeText: '#FFFFFF',
      };
    case 'amber':
      return {
        bg: '#1A1407',
        border: 'rgba(251,191,36,0.5)',
        title: '#FFFFFF',
        sub: '#FDE68A',
        eyebrow: '#FCD34D',
        iconBg: 'rgba(251,191,36,0.16)',
        iconColor: '#FCD34D',
        badgeBg: '#F59E0B',
        badgeText: '#1A1407',
      };
    case 'goldTicket':
      return {
        bg: '#FFFBEB',
        border: '#F59E0B',
        title: '#0F172A',
        sub: '#78350F',
        eyebrow: '#B45309',
        iconBg: '#FEF3C7',
        iconColor: '#B45309',
        badgeBg: '#D97706',
        badgeText: '#FFFFFF',
      };
    case 'whiteStripe':
      return {
        bg: '#FFFFFF',
        border: '#CBD5E1',
        title: '#0F172A',
        sub: '#475569',
        eyebrow: '#059669',
        iconBg: '#ECFDF5',
        iconColor: '#059669',
        badgeBg: '#ECFDF5',
        badgeText: '#065F46',
      };
    case 'midnight':
      return {
        bg: '#0F172A',
        border: 'rgba(147,197,253,0.4)',
        title: '#FFFFFF',
        sub: '#BFDBFE',
        eyebrow: '#93C5FD',
        iconBg: 'rgba(147,197,253,0.16)',
        iconColor: '#93C5FD',
        badgeBg: '#1D4ED8',
        badgeText: '#FFFFFF',
      };
    case 'pastel':
      return {
        bg: '#ECFDF5',
        border: '#A7F3D0',
        title: '#051610',
        sub: '#047857',
        eyebrow: '#047857',
        iconBg: '#D1FAE5',
        iconColor: '#059669',
        badgeBg: '#059669',
        badgeText: '#FFFFFF',
      };
    case 'island':
      return {
        bg: '#000000',
        border: 'rgba(255,255,255,0.22)',
        title: '#FFFFFF',
        sub: '#CBD5E1',
        eyebrow: '#34D399',
        iconBg: 'rgba(52,211,153,0.18)',
        iconColor: '#34D399',
        badgeBg: 'rgba(52,211,153,0.22)',
        badgeText: '#9FFDD3',
      };
    case 'split':
      return {
        bg: '#F8FAFC',
        border: '#051610',
        title: '#0F172A',
        sub: '#475569',
        eyebrow: '#051610',
        iconBg: '#051610',
        iconColor: '#9FFDD3',
        badgeBg: '#051610',
        badgeText: '#9FFDD3',
      };
    default:
      return {
        bg: '#051610',
        border: 'rgba(159,253,211,0.32)',
        title: '#FFFFFF',
        sub: '#A7F3D0',
        eyebrow: '#9FFDD3',
        iconBg: 'rgba(159,253,211,0.14)',
        iconColor: '#9FFDD3',
        badgeBg: '#9FFDD3',
        badgeText: '#051610',
      };
  }
}

const catalogPreviewListeners = new Set<(item: NotifCatalogItem | null) => void>();

export function showCatalogPreviewBanner(item: NotifCatalogItem | null) {
  catalogPreviewListeners.forEach((fn) => fn(item));
}

async function sendLocalOsPush(item: NotifCatalogItem) {
  let perm = (await Notifications.getPermissionsAsync()).status;
  if (perm !== 'granted') {
    perm = (await Notifications.requestPermissionsAsync()).status;
  }
  if (perm !== 'granted') {
    showToast('Enable notification permission in Settings', 'error');
    return;
  }
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: item.pushTitle,
        body: item.pushBody,
        sound: true,
        data: { catalogId: item.id, category: item.category },
      },
      trigger: null,
    });
    showToast(`OS Push sent: #${item.num} ${item.title}`, 'success');
  } catch (err: any) {
    showToast(err?.message || 'Push failed', 'error');
  }
}

function CollapsibleNotifCard({
  item,
  expanded,
  onToggle,
  isOverlay,
  onDismiss,
}: {
  item: NotifCatalogItem;
  expanded: boolean;
  onToggle?: () => void;
  isOverlay?: boolean;
  onDismiss?: () => void;
}) {
  const pal = visualPalette(item.visual);
  const img3d = get3dSource(item.has3d);
  const Icon = getCategoryIcon(item.category);

  return (
    <View
      style={[
        styles.cardShell,
        {
          backgroundColor: pal.bg,
          borderColor: pal.border,
          borderStyle: item.visual === 'goldTicket' ? 'dashed' : 'solid',
          borderLeftWidth: item.visual === 'whiteStripe' ? 4 : 1,
          borderLeftColor: item.visual === 'whiteStripe' ? '#059669' : pal.border,
          borderRadius: item.visual === 'island' ? 24 : 18,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={styles.cardHeader}
      >
        <View style={[styles.iconWrap, { backgroundColor: pal.iconBg }]}>
          {img3d ? (
            <Image source={img3d} style={styles.img30} contentFit="contain" />
          ) : (
            <Icon color={pal.iconColor} size={17} strokeWidth={2.4} />
          )}
        </View>

        <View style={styles.copy}>
          <View style={styles.eyebrowRow}>
            <Text style={[styles.numTag, { color: pal.eyebrow }]}>#{item.num}</Text>
            <Text style={[styles.eyebrow, { color: pal.eyebrow }]}>{item.eyebrow}</Text>
          </View>
          <Text style={[styles.title, { color: pal.title }]} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={[styles.compactBody, { color: pal.sub }]} numberOfLines={1}>
            {item.compactBody}
          </Text>
        </View>

        {item.badge ? (
          <View style={[styles.badgePill, { backgroundColor: pal.badgeBg }]}>
            <Text style={[styles.badgeText, { color: pal.badgeText }]}>{item.badge}</Text>
          </View>
        ) : null}

        {isOverlay && onDismiss ? (
          <Pressable hitSlop={8} onPress={onDismiss} style={styles.closeBtn}>
            <X color={pal.title} size={14} strokeWidth={2.5} />
          </Pressable>
        ) : expanded ? (
          <ChevronUp color={pal.sub} size={16} />
        ) : (
          <ChevronDown color={pal.sub} size={16} />
        )}
      </Pressable>

      {expanded ? (
        <View style={[styles.expandedArea, { borderTopColor: `${pal.sub}28` }]}>
          <Text style={[styles.expandedBody, { color: pal.sub }]}>{item.expandedBody}</Text>
          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                showCatalogPreviewBanner(item);
              }}
              style={[styles.actionBtn, { backgroundColor: pal.badgeBg }]}
            >
              <Eye color={pal.badgeText} size={13} strokeWidth={2.4} />
              <Text style={[styles.actionBtnText, { color: pal.badgeText }]}>
                In-App
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                void sendLocalOsPush(item);
              }}
              style={[
                styles.actionBtn,
                styles.actionGhost,
                { borderColor: `${pal.title}35` },
              ]}
            >
              <BellRing color={pal.title} size={13} strokeWidth={2.3} />
              <Text style={[styles.actionBtnText, { color: pal.title }]}>OS Push</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                  () => undefined,
                );
                showCatalogPreviewBanner(item);
                void sendLocalOsPush(item);
              }}
              style={[
                styles.actionBtn,
                styles.actionGhost,
                { borderColor: `${pal.title}35` },
              ]}
            >
              <Sparkles color={pal.title} size={13} strokeWidth={2.3} />
              <Text style={[styles.actionBtnText, { color: pal.title }]}>Both</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Mounted once at root (_layout.tsx) so expanded/collapsed catalog previews
 * always drop smoothly at the very top of the device screen over ANY route.
 */
export function GlobalCatalogPreviewHost() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [active, setActive] = useState<NotifCatalogItem | null>(null);
  const [overlayExpanded, setOverlayExpanded] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const listener = (item: NotifCatalogItem | null) => {
      setActive(item);
      setOverlayExpanded(false);
      if (timer) clearTimeout(timer);
      if (item) {
        timer = setTimeout(() => setActive(null), 5000);
      }
    };
    catalogPreviewListeners.add(listener);
    return () => {
      catalogPreviewListeners.delete(listener);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!active) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.globalWrap, { top: Math.max(insets.top, 10) + 6 }]}
    >
      <Animated.View
        key={active.id}
        entering={reduceMotion ? undefined : FadeInUp.springify().damping(18).stiffness(210)}
        exiting={reduceMotion ? undefined : FadeOutUp.duration(180)}
      >
        <CollapsibleNotifCard
          item={active}
          expanded={overlayExpanded}
          onToggle={() => setOverlayExpanded((prev) => !prev)}
          isOverlay
          onDismiss={() => setActive(null)}
        />
      </Animated.View>
    </View>
  );
}

export function NotificationCatalogExplorer() {
  const [category, setCategory] = useState<NotifCategory>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>('nc_01');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NOTIFICATION_CATALOG_84.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.eyebrow.toLowerCase().includes(q) ||
        item.compactBody.toLowerCase().includes(q) ||
        item.num.includes(q)
      );
    });
  }, [category, query]);

  return (
    <View style={styles.root}>
      <View style={styles.searchBar}>
        <Search color="#64748B" size={16} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search 84 designs (#05, OTP, SOS, Pass…)"
          placeholderTextColor="#94A3B8"
          style={styles.searchInput}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')}>
            <X color="#64748B" size={15} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.chipScrollWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {NOTIF_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setCategory(cat.id);
                }}
                style={[styles.catChip, active && styles.catChipActive]}
              >
                <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                  {cat.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <Text style={styles.metaCount}>
        {items.length} collapsible design{items.length === 1 ? '' : 's'} · tap to expand &amp; test push
      </Text>

      <View style={styles.listWrap}>
        <FlashList
          data={items}
          keyExtractor={(item) => item.id}
          extraData={expandedId}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={() => <View style={{ height: 9 }} />}
          renderItem={({ item }) => (
            <CollapsibleNotifCard
              item={item}
              expanded={expandedId === item.id}
              onToggle={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setExpandedId((prev) => (prev === item.id ? null : item.id));
              }}
            />
          )}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: 8 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 6,
  },
  chipScrollWrap: { height: 38, flexGrow: 0, flexShrink: 0 },
  chipRow: { gap: 6, alignItems: 'center', paddingVertical: 2 },
  catChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  catChipActive: { backgroundColor: '#051610', borderColor: '#051610' },
  catChipText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#475569' },
  catChipTextActive: { color: '#9FFDD3' },
  metaCount: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: '#64748B',
    paddingHorizontal: 2,
  },
  listWrap: { flex: 1, minHeight: 0 },
  listContent: { paddingBottom: 36 },
  cardShell: {
    borderWidth: 1,
    overflow: 'hidden',
    ...elevation.floating,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  img30: { width: 30, height: 30, borderRadius: 7 },
  copy: { flex: 1, gap: 1 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  numTag: { fontFamily: fonts.extrabold, fontSize: 9.5, fontVariant: ['tabular-nums'] },
  eyebrow: { fontFamily: fonts.extrabold, fontSize: 9, letterSpacing: 0.7 },
  title: { fontFamily: fonts.extrabold, fontSize: 13.5 },
  compactBody: { fontFamily: fonts.medium, fontSize: 11.5 },
  badgePill: {
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: { padding: 4 },
  expandedArea: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 9,
  },
  expandedBody: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  actionGhost: { borderWidth: 1, backgroundColor: 'transparent' },
  actionBtnText: { fontFamily: fonts.extrabold, fontSize: 11.5 },
  globalWrap: { position: 'absolute', left: 16, right: 16, zIndex: 1200 },
});
