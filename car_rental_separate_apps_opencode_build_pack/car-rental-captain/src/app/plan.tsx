import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ArrowLeft, Check, CheckCircle2, Sparkles } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import { StatusPill } from '../components/ui/Primitives';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ASSETS_3D } from '../constants/assets3d';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type RiderPlan = {
  code: string;
  name: string;
  description?: string;
  durationType?: string;
  durationDays?: number;
  pricePaise: number;
  zeroCommission?: boolean;
  recommended?: boolean;
  perks?: string[];
};

type CurrentSubscription = {
  planCode?: string;
  planName?: string;
  status?: string;
  expiresAt?: string;
};

type PlanInvoice = {
  invoiceId?: string;
  id?: string;
  planName?: string;
  amountPaise: number;
  status?: string;
  createdAt?: string;
};

type DurationFilter = 'all' | 'daily' | 'weekly' | 'monthly';

const DURATION_FILTERS: { id: DurationFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

export default function CaptainPlanScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<DurationFilter>('all');

  const plansQuery = useQuery({
    queryKey: ['captain-plans'],
    queryFn: () => api<RiderPlan[]>('/rider/subscription/plans').catch(() => []),
  });

  const currentQuery = useQuery({
    queryKey: ['captain-plan-current'],
    queryFn: () => api<CurrentSubscription | null>('/rider/subscription/current').catch(() => null),
  });

  const invoicesQuery = useQuery({
    queryKey: ['captain-plan-invoices'],
    queryFn: () =>
      api<PlanInvoice[]>('/rider/subscription/invoices?page=1&limit=20').catch(() => []),
  });

  const buyMutation = useMutation({
    mutationFn: (code: string) =>
      api(`/rider/subscription/plans/${code}/purchase`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { paymentMethod: 'upi' },
      }),
    onSuccess: () => {
      setError('');
      setNotice('Plan activated! Zero-commission perks updated.');
      void qc.invalidateQueries({ queryKey: ['captain-plan-current'] });
      void qc.invalidateQueries({ queryKey: ['captain-plan-invoices'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      api('/rider/subscription/cancel', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { reason: 'captain_requested' },
      }),
    onSuccess: () => {
      setError('');
      setNotice('Subscription cancelled at period end.');
      void qc.invalidateQueries({ queryKey: ['captain-plan-current'] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const plans = useMemo<RiderPlan[]>(
    () => (Array.isArray(plansQuery.data) ? plansQuery.data : []),
    [plansQuery.data],
  );
  const current = currentQuery.data;
  const invoices: PlanInvoice[] = Array.isArray(invoicesQuery.data) ? invoicesQuery.data : [];

  const hasActive = Boolean(
    current?.planCode && current.status !== 'none' && current.status !== 'expired',
  );

  const visiblePlans = useMemo(() => {
    if (filter === 'all') return plans;
    return plans.filter((pl) => String(pl.durationType ?? '').toLowerCase() === filter);
  }, [filter, plans]);

  const handleActivate = (plan: RiderPlan) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    buyMutation.mutate(plan.code);
  };

  const handleCancel = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    cancelMutation.mutate();
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{t('menuPlan')}</Text>
          <Text style={styles.topSub}>Keep up to 100% of your trip fares</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={plansQuery.isRefetching}
            onRefresh={() => {
              void plansQuery.refetch();
              void currentQuery.refetch();
              void invoicesQuery.refetch();
            }}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Obsidian-Emerald Current Pass Hero */}
        <Animated.View entering={FadeInDown.duration(260)} style={styles.heroCard}>
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="planGlow" cx="88%" cy="18%" rx="68%" ry="75%">
                  <Stop offset="0" stopColor={hasActive ? '#10B981' : '#F59E0B'} stopOpacity="0.32" />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="planSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                  <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.18" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#planGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#planSheen)" />
            </Svg>
          </View>

          <View style={styles.heroTopRow}>
            <View style={styles.heroCopy}>
              <View style={styles.badge}>
                <Sparkles color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                <Text style={styles.badgeText}>CURRENT PASS</Text>
              </View>
              <Text style={styles.heroTitle} numberOfLines={1}>
                {hasActive ? current?.planName || current?.planCode : 'Standard Commission'}
              </Text>
              <Text style={styles.heroSub} numberOfLines={2}>
                {hasActive
                  ? `Active${current?.expiresAt ? ` · Renews ${new Date(current.expiresAt).toLocaleDateString('en-IN')}` : ''}`
                  : 'Upgrade to a Pilot Pass to unlock 0% trip fees.'}
              </Text>
            </View>
            <View style={styles.artWrap}>
              <Image
                source={hasActive ? ASSETS_3D.bonus.paymentSuccess : ASSETS_3D.utility.payoutVault}
                style={styles.artImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View pointerEvents="none" style={styles.artRim} />
            </View>
          </View>

          {hasActive ? (
            <Pressable
              accessibilityRole="button"
              disabled={cancelMutation.isPending}
              onPress={handleCancel}
              style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.cancelText}>
                {cancelMutation.isPending ? 'Cancelling…' : 'Cancel Auto-Renewal'}
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>

        {notice ? (
          <View style={styles.okBox}>
            <CheckCircle2 color="#047857" size={16} strokeWidth={2.4} />
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{error}</Text>
          </View>
        ) : null}

        {/* Recessed Duration Filter Tabs */}
        <View style={styles.segment} accessibilityRole="tablist">
          {DURATION_FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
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
                </Text>
              </Pressable>
            );
          })}
        </View>

        {plansQuery.isLoading ? (
          <View style={styles.skeletonWrap}>
            {[0, 1, 2].map((idx) => (
              <SkeletonBlock key={idx} width="100%" height={148} borderRadius={radii.xl} />
            ))}
          </View>
        ) : visiblePlans.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No subscription plans in this category yet.</Text>
          </View>
        ) : (
          visiblePlans.map((plan, idx) => {
            const isCurrent = current?.planCode === plan.code && hasActive;
            const isBest = Boolean(plan.recommended);
            return (
              <Animated.View
                key={plan.code}
                entering={FadeInUp.delay(idx * 45).duration(240)}
                style={[
                  styles.planCard,
                  isBest && styles.planCardBest,
                  isCurrent && styles.planCardActive,
                ]}
              >
                <View style={styles.planTop}>
                  <View style={styles.planMetaCol}>
                    <View style={styles.planBadgeRow}>
                      <StatusPill
                        label={(plan.durationType || `${plan.durationDays || 30}d`).toUpperCase()}
                        tone={isBest ? 'amber' : 'neutral'}
                      />
                      {plan.zeroCommission ? (
                        <StatusPill label="0% FEE" tone="emerald" />
                      ) : null}
                      {isBest ? (
                        <StatusPill label="BEST VALUE" tone="dark" />
                      ) : null}
                    </View>
                    <Text style={styles.planName}>{plan.name}</Text>
                  </View>
                  <View style={styles.priceBox}>
                    <Text style={styles.planPrice}>{formatInrPaise(plan.pricePaise)}</Text>
                    <Text style={styles.priceUnit}>
                      /{plan.durationType === 'daily' ? 'day' : plan.durationType === 'weekly' ? 'wk' : 'mo'}
                    </Text>
                  </View>
                </View>

                {plan.description ? (
                  <Text style={styles.planDesc}>{plan.description}</Text>
                ) : null}

                {Array.isArray(plan.perks) && plan.perks.length > 0 ? (
                  <View style={styles.perksWrap}>
                    {plan.perks.map((perk) => (
                      <View key={perk} style={styles.perkRow}>
                        <Check color="#047857" size={14} strokeWidth={2.8} />
                        <Text style={styles.perkText}>{perk}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={isCurrent || buyMutation.isPending}
                  onPress={() => handleActivate(plan)}
                  style={({ pressed }) => [
                    styles.buyBtn,
                    isBest && styles.buyBtnBest,
                    isCurrent && styles.buyBtnActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.buyText, isCurrent && styles.buyTextActive]}>
                    {isCurrent
                      ? 'Active Plan ✓'
                      : buyMutation.isPending
                        ? 'Processing…'
                        : 'Activate Plan'}
                  </Text>
                </Pressable>
              </Animated.View>
            );
          })
        )}

        {/* Grouped Invoices Table */}
        {invoices.length > 0 ? (
          <View style={styles.invCard}>
            <View style={styles.invHead}>
              <Text style={styles.invHeadText}>RECENT INVOICES</Text>
              <Text style={styles.invCount}>{invoices.length}</Text>
            </View>
            {invoices.map((inv, idx) => (
              <View
                key={inv.invoiceId || inv.id || idx}
                style={[styles.invRow, idx < invoices.length - 1 && styles.invBorder]}
              >
                <View style={styles.invCopy}>
                  <Text style={styles.invTitle}>{inv.planName || 'Subscription Invoice'}</Text>
                  <Text style={styles.invSub}>
                    {(inv.status || 'paid').toUpperCase()}
                    {inv.createdAt ? ` · ${new Date(inv.createdAt).toLocaleDateString('en-IN')}` : ''}
                  </Text>
                </View>
                <Text style={styles.invAmt}>{formatInrPaise(inv.amountPaise)}</Text>
              </View>
            ))}
          </View>
        ) : null}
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
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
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
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 48,
    gap: 13,
  },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 10,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroCopy: { flex: 1, gap: 4 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  badgeText: {
    color: captainTheme.goldAccent,
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  heroTitle: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 21 },
  heroSub: { color: captainTheme.emeraldMist, fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 17 },
  artWrap: {
    width: 58,
    height: 58,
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
  cancelBtn: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.35)',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radii.full,
  },
  cancelText: { color: '#FCA5A5', fontFamily: fonts.bold, fontSize: 12 },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.lg,
    padding: 12,
  },
  okText: { flex: 1, color: '#065F46', fontFamily: fonts.bold, fontSize: 12.5 },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.lg,
    padding: 12,
  },
  errText: { color: '#B91C1C', fontFamily: fonts.semibold, fontSize: 12.5 },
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
  skeletonWrap: { gap: 12 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  emptyText: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 13 },
  planCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    gap: 11,
  },
  planCardBest: {
    borderColor: '#F59E0B',
    backgroundColor: '#FFFEF7',
  },
  planCardActive: {
    borderColor: '#6EE7B7',
    backgroundColor: '#F3FCF7',
  },
  planTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  planMetaCol: { flex: 1, gap: 6 },
  planBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  planName: { color: p.onBackground, fontFamily: fonts.extrabold, fontSize: 16.5 },
  priceBox: { flexDirection: 'row', alignItems: 'baseline', gap: 1 },
  planPrice: {
    color: p.primary,
    fontFamily: fonts.extrabold,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  priceUnit: { color: p.onSurfaceVariant, fontFamily: fonts.bold, fontSize: 11.5 },
  planDesc: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 17.5 },
  perksWrap: {
    backgroundColor: captainTheme.surfaceMuted,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  perkRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  perkText: { color: p.onSurface, fontFamily: fonts.semibold, fontSize: 12.5 },
  buyBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: captainTheme.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buyBtnBest: { backgroundColor: p.primary },
  buyBtnActive: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
  },
  buyText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 14.5 },
  buyTextActive: { color: '#065F46' },
  invCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  invHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: '#E1EAE3',
  },
  invHeadText: {
    color: p.primary,
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  invCount: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  invRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  invBorder: { borderBottomWidth: 1, borderBottomColor: captainTheme.dividerLight },
  invCopy: { flex: 1, gap: 1 },
  invTitle: { color: p.onBackground, fontFamily: fonts.bold, fontSize: 13.5 },
  invSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11.5 },
  invAmt: {
    color: p.onBackground,
    fontFamily: fonts.extrabold,
    fontSize: 14.5,
    fontVariant: ['tabular-nums'],
  },
  pressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
});
