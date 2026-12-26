import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  ChevronRight,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import { ScreenHeader } from '../components/ScreenHeader';
import { CardSkeleton, ShimmerProvider } from '../components/Skeleton';
import { Interactive3DIcon } from '../components/ui/Interactive3DIcon';
import { PrimaryButton, StatusPill } from '../components/ui/Primitives';
import { ASSETS_3D } from '../constants/assets3d';
import { useRewardsSnapshotQuery } from '../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../hooks/useRewardsSync';
import { useI18n } from '../lib/i18n';
import {
  CUSTOMER_DISCOUNT_HEADLINE,
  discountProgress,
  formatSavingsAmount,
  type CustomerRewardsView,
} from '../lib/savings-view';
import { formatRewardsAsOf } from '../lib/rewardsSync';
import { colors, elevation, fonts, radii, semantic, spacing } from '../theme/tokens';

const p = colors.light;

type PassStatus = {
  active?: boolean;
  status?: string;
  pricePaise?: number;
  monthlyCapRides?: number;
  usedRidesThisMonth?: number;
  remainingRides?: number;
  feeWaivedRidesUsed?: number;
  feeWaivedRidesLimit?: number;
  autoRenew?: boolean;
  currentPeriodEnd?: string;
  periodEnd?: string;
  disclosure?: string;
  pendingPayment?: { amountPaise?: number; status?: string };
  plan?: {
    pricePaise?: number;
    feeWaivedRidesPerMonth?: number;
    planName?: string;
  };
  trial?: {
    eligible?: boolean;
    claimed?: boolean;
    active?: boolean;
    status?: string;
    trialDays?: number;
    pricePaise?: number;
    autoConvert?: boolean;
    periodEnd?: string;
    disclosure?: string;
    reasonCode?: string;
  };
  autopay?: {
    status?: string;
    active?: boolean;
    live?: boolean;
    cancelAtPeriodEnd?: boolean;
    autopayId?: string;
    provider?: string;
    providerSubscriptionId?: string;
    amountPaise?: number;
    retryCount?: number;
    retryLimit?: number;
    nextRetryAt?: string;
    graceUntil?: string;
    lastFailureReason?: string;
    nextChargeAt?: string;
    lastChargeAt?: string;
    authorization?: { subscriptionId?: string; shortUrl?: string; authorizationUrl?: string };
    charges?: { chargeId: string; amountPaise: number; chargedAt: string; receiptId?: string }[];
    disclosure?: string;
  };
  discountMath?: {
    pass?: { rateBps?: number; perRideCapPaise?: number; monthlyCapPaise?: number };
    noPass?: {
      rateBps?: number;
      rideOrdinals?: number[];
      perRideCapPaise?: number;
      monthlyCapPaise?: number;
    };
  };
  disclosures?: { trial?: string; autopay?: string };
  entitlements?: {
    disclosure?: string;
    benefits?: {
      feeWaivedRides?: { limit?: number; used?: number; remaining?: number };
      freeCancellations?: { limit?: number; used?: number; remaining?: number };
    };
  };
};

type DiscountHistorySummary = {
  appliedTotalPaise?: number;
  reversedTotalPaise?: number;
};

type PassReceipt = {
  receiptId: string;
  amountPaise: number;
  status?: string;
  paidAt?: string;
};

export default function KwiqdoPassScreen() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { status: rewardsSyncStatus } = useRewardsSync('customer');
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'benefits' | 'autopay' | 'receipts'>('benefits');
  const [infoModal, setInfoModal] = useState<'savings' | 'benefits' | 'autopay' | null>(null);

  const passQuery = useQuery({
    queryKey: ['portal-pass'],
    queryFn: () => api<PassStatus>('/portal/pass'),
  });
  const pass = passQuery.data;
  const isLoading = passQuery.isLoading;
  const error = passQuery.error;

  const { data: receipts } = useQuery({
    queryKey: ['portal-pass-receipts'],
    queryFn: () => api<PassReceipt[]>('/portal/pass/receipts').catch(() => []),
  });

  // Lifetime instant-discount savings since joining (server totals; no client math).
  const savingsHistoryQuery = useQuery({
    queryKey: ['customer-discount-history', 'lifetime'],
    queryFn: () =>
      api<DiscountHistorySummary>('/portal/rewards/discounts/history?limit=1').catch(() => null),
    staleTime: 60_000,
  });
  const savedSinceJoiningPaise = Number(savingsHistoryQuery.data?.appliedTotalPaise ?? 0) || 0;

  // Authoritative discount snapshot (`GET /portal/rewards`): socket hints
  // invalidate this key; stale `asOf` responses are ignored.
  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );
  const rewards = rewardsQuery.data;
  const discount = rewards?.discount;
  const progress = useMemo(() => discountProgress(discount), [discount]);
  const savedThisMonth = discount ? progress.appliedThisMonthPaise : 0;
  const remainingDiscountCapPaise = discount
    ? Math.max(
        0,
        Number(discount.monthlyCapPaise ?? 0) -
          Number(discount.monthlyUsedPaise ?? 0) -
          Number(discount.monthlyReservedPaise ?? 0),
      )
    : null;

  const subscribeMutation = useMutation({
    mutationFn: () =>
      api('/portal/pass/subscribe', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { plan: 'monthly' },
      }),
    onSuccess: () => {
      setActionError(null);
      setMessage('Pass order created. Membership activates after verified payment.');
      void qc.invalidateQueries({ queryKey: ['portal-pass'] });
      void qc.invalidateQueries({ queryKey: ['portal-pass-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-rewards'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const trialMutation = useMutation({
    mutationFn: () =>
      api('/portal/pass/subscribe', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { plan: 'trial' },
      }),
    onSuccess: (data: any) => {
      setActionError(null);
      setMessage(
        data?.active
          ? 'Your Kwiqdo Pass trial is active.'
          : 'Trial order created at the trial price. It activates after verified payment.',
      );
      void qc.invalidateQueries({ queryKey: ['portal-pass'] });
      void qc.invalidateQueries({ queryKey: ['portal-pass-receipts'] });
      void qc.invalidateQueries({ queryKey: ['customer-rewards'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const startAutopayMutation = useMutation({
    mutationFn: () =>
      api('/portal/pass/autopay/start', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () => {
      setActionError(null);
      setMessage(
        'UPI autopay created. Authorize the mandate in your UPI app; it activates only after confirmation.',
      );
      void qc.invalidateQueries({ queryKey: ['portal-pass'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const cancelAutopayMutation = useMutation({
    mutationFn: () =>
      api('/portal/pass/autopay/cancel', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () => {
      setActionError(null);
      setMessage('Autopay cancelled. Benefits continue until your period end; no further charges.');
      void qc.invalidateQueries({ queryKey: ['portal-pass'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      api('/portal/pass/cancel', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: () => {
      setActionError(null);
      setMessage('Auto-renew cancelled. Existing benefits continue until period end.');
      void qc.invalidateQueries({ queryKey: ['portal-pass'] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const planPriceRaw = Number(pass?.plan?.pricePaise);
  const pricePaise =
    Number.isFinite(planPriceRaw) && planPriceRaw > 0
      ? planPriceRaw
      : (pass?.pricePaise ?? 9900);
  const cap = pass?.monthlyCapRides ?? pass?.feeWaivedRidesLimit ?? 40;
  const used = pass?.usedRidesThisMonth ?? pass?.feeWaivedRidesUsed ?? 0;
  const trial = pass?.trial;
  const autopay = pass?.autopay;
  const trialActive = Boolean(trial?.active);
  const autopayPending = autopay?.status === 'pending_authorization';
  const autopayActive = autopay?.status === 'active';
  const autopayCancelAtEnd = autopay?.status === 'cancel_at_period_end';
  const autopayHasLive = Boolean(autopayActive && autopay?.live !== false);
  const discountMath = pass?.discountMath;
  const passMath = discountMath?.pass ?? {
    rateBps: 1000,
    perRideCapPaise: 5000,
    monthlyCapPaise: 34900,
  };
  const noPassMath = discountMath?.noPass ?? {
    rateBps: 500,
    rideOrdinals: [1, 3, 5],
    perRideCapPaise: 3000,
    monthlyCapPaise: 14900,
  };
  const pct = (bps?: number) => `${Math.round((Number(bps) || 0) / 100)}%`;
  const autopayStatusLabel =
    autopay?.status === 'active'
      ? 'Active — renews monthly via UPI autopay'
      : autopay?.status === 'pending_authorization'
        ? 'Waiting for UPI authorization'
        : autopay?.status === 'cancel_at_period_end'
          ? 'Cancelled at period end'
          : autopay?.status === 'cancelled'
            ? 'Cancelled'
            : autopay?.status === 'revoked'
              ? 'Revoked in UPI app'
              : autopay?.status === 'failed'
                ? 'Stopped after failed charges'
                : 'Not set up';

  const refreshAll = () => {
    void rewardsQuery.refetch();
    void savingsHistoryQuery.refetch();
    void qc.invalidateQueries({ queryKey: ['portal-pass'] });
    void qc.invalidateQueries({ queryKey: ['portal-pass-receipts'] });
  };

  const syncLabel =
    rewardsSyncStatus === 'live'
      ? 'Live'
      : rewardsSyncStatus === 'reconnecting'
        ? 'Reconnecting…'
        : 'Offline — pull to refresh';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('kwiqdoPass')}
        subtitle="₹0 platform fee + 10% instant discount every ride"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh pass and savings"
            onPress={refreshAll}
            style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
          >
            <RefreshCw
              color={p.primary}
              size={18}
              strokeWidth={2.2}
              opacity={rewardsQuery.isRefetching || passQuery.isRefetching ? 0.5 : 1}
            />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={
              (rewardsQuery.isRefetching && !rewardsQuery.isLoading) || passQuery.isRefetching
            }
            onRefresh={refreshAll}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
      >
        {isLoading ? (
          <ShimmerProvider>
            <CardSkeleton lines={3} />
          </ShimmerProvider>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{(error as Error).message}</Text>
          </View>
        ) : null}

        {trial?.eligible ? (
          <View style={styles.trialStrip}>
            <Sparkles color="#047857" size={14} strokeWidth={2.5} />
            <View style={{ flex: 1 }}>
              <Text style={styles.trialStripTitle} numberOfLines={1}>
                {trial.trialDays ?? 7}-day trial · {formatInrPaise(trial.pricePaise ?? 100)}
              </Text>
              <Text style={styles.trialStripSub} numberOfLines={1}>
                10% off + {cap} ₹0-fee rides · once per account
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start Kwiqdo Pass trial"
              disabled={trialMutation.isPending}
              onPress={() => trialMutation.mutate()}
              style={({ pressed }) => [
                styles.trialStripBtn,
                trialMutation.isPending && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.trialStripBtnText}>
                {trialMutation.isPending ? '…' : `Try ${formatInrPaise(trial.pricePaise ?? 100)}`}
              </Text>
            </Pressable>
          </View>
        ) : trial?.claimed ? (
          <View style={styles.trialStrip}>
            <Sparkles color="#047857" size={14} strokeWidth={2.5} />
            <Text style={styles.trialStripTitle} numberOfLines={1}>
              {trialActive
                ? `Trial active${trial.periodEnd ? ` · till ${new Date(trial.periodEnd).toLocaleDateString('en-IN')}` : ''}`
                : trial.status === 'converted'
                  ? 'Trial converted to monthly Pass'
                  : trial.status === 'pending_payment'
                    ? 'Trial awaiting payment'
                    : trial.status === 'refunded'
                      ? 'Trial refunded'
                      : 'One-time trial used'}
            </Text>
          </View>
        ) : null}

        <View style={styles.heroCard}>
          <View style={styles.heroCompactRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.heroPriceInline}>
                <Text style={styles.price}>
                  {formatInrPaise(pricePaise)}
                  <Text style={styles.priceUnit}>/mo</Text>
                </Text>
                <View
                  style={[
                    styles.statusPill,
                    pass?.active ? styles.statusPillActive : styles.statusPillOff,
                  ]}
                >
                  <Text style={styles.statusPillText}>
                    {(pass?.status || (pass?.active ? 'active' : 'inactive')).toUpperCase()}
                    {trialActive ? ' · TRIAL' : ''}
                  </Text>
                </View>
              </View>
              <Text style={styles.heroMeta} numberOfLines={1}>
                ₹0 platform fee with Pass · 10% off every ride
              </Text>
            </View>
            <Interactive3DIcon
              source={ASSETS_3D.utility.ridePass ?? ASSETS_3D.services.pass}
              size={38}
              showGlow
              glowColor="#FCD34D"
              onPress={() => setMessage('Waives the ₹3 platform fee on every ride while Pass is active.')}
              accessibilityLabel="Kwiqdo Pass 3D icon"
              testID="pass-hero-3d-icon"
            />
          </View>

          <View style={styles.heroKpiStrip}>
            <View style={styles.heroKpiCell}>
              <Text style={styles.heroKpiValue}>
                {used}/{cap}
              </Text>
              <Text style={styles.heroKpiLabel}>FEE-FREE</Text>
            </View>
            <View style={styles.heroKpiSep} />
            <View style={styles.heroKpiCell}>
              <Text style={styles.heroKpiValue}>{formatSavingsAmount(savedThisMonth)}</Text>
              <Text style={styles.heroKpiLabel}>SAVED</Text>
            </View>
            <View style={styles.heroKpiSep} />
            <View style={styles.heroKpiCell}>
              <Text style={styles.heroKpiValue}>
                {pass?.active ? (pass.autoRenew === false ? 'OFF' : 'ON') : '—'}
              </Text>
              <Text style={styles.heroKpiLabel}>AUTO-RENEW</Text>
            </View>
          </View>

          {pass?.pendingPayment ? (
            <Text style={styles.heroHint} numberOfLines={1}>
              Pending {formatInrPaise(pass.pendingPayment.amountPaise ?? 0)} — complete checkout.
            </Text>
          ) : null}

          <View style={styles.heroFooterRow}>
            <Text style={styles.heroHint} numberOfLines={1}>
              {syncLabel}
              {pass?.currentPeriodEnd
                ? ` · Ends ${new Date(pass.currentPeriodEnd).toLocaleDateString('en-IN')}`
                : ''}
            </Text>
            {!pass?.active ? (
              <Pressable
                accessibilityRole="button"
                disabled={subscribeMutation.isPending}
                onPress={() => subscribeMutation.mutate()}
                style={({ pressed }) => [
                  styles.heroCtaPill,
                  subscribeMutation.isPending && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.heroCtaPillText}>
                  {subscribeMutation.isPending ? 'Starting…' : `Subscribe ${formatInrPaise(pricePaise)}`}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={cancelMutation.isPending || pass.autoRenew === false}
                onPress={() => cancelMutation.mutate()}
                style={({ pressed }) => [
                  styles.heroCancelPill,
                  (cancelMutation.isPending || pass.autoRenew === false) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.heroCancelPillText}>
                  {pass.autoRenew === false ? 'Cancelled' : 'Cancel renew'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>

        {message ? <Text style={styles.okText}>{message}</Text> : null}
        {actionError ? <Text style={styles.errorText}>{actionError}</Text> : null}

        {/* Compact 3-Tab Organizer (Zero Endless Scrolling) */}
        <View style={styles.tabBar} accessibilityRole="tablist">
          {(
            [
              { key: 'benefits', label: t('benefits') },
              { key: 'autopay', label: t('autopay') },
              {
                key: 'receipts',
                label: `${t('receipts')}${(receipts ?? []).length > 0 ? ` (${(receipts ?? []).length})` : ''}`,
              },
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

        {/* UPI Autopay mandate (P1.5) */}
        {activeTab === 'autopay' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <ShieldCheck color={p.primary} size={18} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>UPI Autopay</Text>
              <Text style={styles.meta}>{autopayStatusLabel}</Text>
            </View>
            <StatusPill
              label={(autopay?.status ?? 'none').replace(/_/g, ' ')}
              tone={autopayActive ? 'emerald' : 'neutral'}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Autopay details"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('autopay');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={15} strokeWidth={2.2} />
            </Pressable>
          </View>
          {autopay && Number(autopay.retryCount ?? 0) > 0 ? (
            <Text style={styles.errorText}>
              Renewal charge failed
              {autopay.lastFailureReason ? ` (${autopay.lastFailureReason})` : ''} — retry{' '}
              {autopay.retryCount}/{autopay.retryLimit ?? 3}.
              {autopay.graceUntil
                ? ` Benefits continue until ${new Date(autopay.graceUntil).toLocaleString('en-IN')}.`
                : ''}
            </Text>
          ) : null}
          {autopay?.nextChargeAt && autopayActive ? (
            <Text style={styles.hint}>
              Next autopay charge{' '}
              {formatInrPaise(autopay.amountPaise ?? pricePaise)} on{' '}
              {new Date(autopay.nextChargeAt).toLocaleDateString('en-IN')}.
            </Text>
          ) : null}
          {autopayPending ? (
            <Text style={styles.hint}>
              Mandate {autopay?.authorization?.subscriptionId ?? autopay?.providerSubscriptionId}{' '}
              is waiting for you to authorize it in your UPI app. No charge happens until then.
              {autopay?.authorization?.shortUrl
                ? ` Complete authorization: ${autopay.authorization.shortUrl}`
                : ''}
            </Text>
          ) : null}
          {autopayCancelAtEnd ? (
            <Text style={styles.hint}>
              Autopay is cancelled; Pass benefits remain until your period end and no further
              charges are made. You can enable a new mandate any time.
            </Text>
          ) : null}
          {autopayPending ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel pending UPI autopay"
              disabled={cancelAutopayMutation.isPending}
              onPress={() => cancelAutopayMutation.mutate()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                cancelAutopayMutation.isPending && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.secondaryText}>
                {cancelAutopayMutation.isPending ? 'Cancelling…' : 'Cancel pending autopay'}
              </Text>
            </Pressable>
          ) : autopayHasLive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel UPI autopay"
              disabled={cancelAutopayMutation.isPending}
              onPress={() => cancelAutopayMutation.mutate()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                cancelAutopayMutation.isPending && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.secondaryText}>
                {cancelAutopayMutation.isPending ? 'Cancelling…' : 'Cancel UPI autopay'}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enable UPI autopay"
              disabled={startAutopayMutation.isPending}
              onPress={() => startAutopayMutation.mutate()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                startAutopayMutation.isPending && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.secondaryText}>
                {startAutopayMutation.isPending
                  ? 'Creating mandate…'
                  : `Enable UPI autopay (${formatInrPaise(pricePaise)}/month)`}
              </Text>
            </Pressable>
          )}
        </View>
        ) : null}

        {/* Your savings this month (compact + info modal) */}
        {activeTab === 'benefits' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <Sparkles color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>{t('savingsThisMonthTitle')}</Text>
              <Text style={styles.meta} numberOfLines={1}>
                {rewards?.monthKey || 'Current month'} ·{' '}
                {rewards?.passActive || pass?.active ? 'Pass active' : 'No Pass'}
              </Text>
            </View>
            <StatusPill
              label={formatSavingsAmount(savedThisMonth)}
              tone={savedThisMonth > 0 ? 'emerald' : 'neutral'}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Savings details"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('savings');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={15} strokeWidth={2.2} />
            </Pressable>
          </View>

          {rewardsQuery.isLoading ? <ActivityIndicator color={p.primary} /> : null}
          {rewardsQuery.error && !rewards ? (
            <Text style={styles.errorText}>{(rewardsQuery.error as Error).message}</Text>
          ) : null}

          {rewards && discount ? (
            <>
              <View
                style={styles.progressTrack}
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: progress.pct }}
              >
                <View
                  style={[
                    styles.progressFill,
                    { width: `${progress.pct}%` },
                    progress.pct >= 100 && { backgroundColor: '#047857' },
                  ]}
                />
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.meta}>
                  Cap left:{' '}
                  {remainingDiscountCapPaise === null ? '—' : formatInrPaise(remainingDiscountCapPaise)}
                </Text>
                <Text style={styles.meta}>
                  Lifetime: {formatInrPaise(savedSinceJoiningPaise)}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open savings and ride discounts"
                onPress={() => router.push('/rewards')}
                style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
              >
                <Sparkles color={p.primary} size={15} strokeWidth={2.2} />
                <Text style={styles.linkText}>{t('openSavings')}</Text>
                <ChevronRight color={p.primary} size={15} strokeWidth={2.4} />
              </Pressable>
            </>
          ) : null}
        </View>
        ) : null}

        {/* Pass benefits (compact 2-tile compare + info modal) */}
        {activeTab === 'benefits' ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <View style={styles.iconBox}>
              <ShieldCheck color={p.primary} size={16} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>{t('passBenefits')}</Text>
              <Text style={styles.meta} numberOfLines={1}>
                ₹0 platform fee + {pct(passMath.rateBps)} instant discount every ride
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Full pass benefits and terms"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setInfoModal('benefits');
              }}
              style={({ pressed }) => [styles.infoIconBtn, pressed && styles.pressed]}
            >
              <Info color={p.primary} size={15} strokeWidth={2.2} />
            </Pressable>
          </View>

          <View style={styles.tierBentoRow}>
            <View style={[styles.tierTile, pass?.active && styles.tierTileActive]}>
              <Text style={[styles.tierTileTag, pass?.active && styles.tierTileTagActive]}>
                WITH PASS
              </Text>
              <Text style={[styles.tierTileRate, pass?.active && styles.tierTileTagActive]}>
                {pct(passMath.rateBps)} off
              </Text>
              <Text style={styles.tierTileSub}>
                Every ride · {formatInrPaise(passMath.monthlyCapPaise ?? 34900)}/mo
              </Text>
            </View>
            <View style={[styles.tierTile, !pass?.active && styles.tierTileActive]}>
              <Text style={[styles.tierTileTag, !pass?.active && styles.tierTileTagActive]}>
                NO PASS
              </Text>
              <Text style={styles.tierTileRate}>
                {pct(noPassMath.rateBps)} off
              </Text>
              <Text style={styles.tierTileSub}>
                Rides {(noPassMath.rideOrdinals ?? [1, 3, 5]).join(',')} ·{' '}
                {formatInrPaise(noPassMath.monthlyCapPaise ?? 14900)}/mo
              </Text>
            </View>
          </View>
          {pass?.disclosure && !/cashback/i.test(pass.disclosure) ? (
            <Text style={styles.hint}>{pass.disclosure}</Text>
          ) : null}
        </View>
        ) : null}

        {activeTab === 'receipts' ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Pass Receipts</Text>
          {(receipts ?? []).length === 0 ? (
            <Text style={styles.meta}>No verified pass receipts yet.</Text>
          ) : (
            (receipts ?? []).map((r) => (
              <View key={r.receiptId} style={styles.receiptRow}>
                <View>
                  <Text style={styles.receiptId}>{r.receiptId}</Text>
                  <Text style={styles.hint}>
                    {r.paidAt ? new Date(r.paidAt).toLocaleDateString('en-IN') : 'Verified'}
                  </Text>
                </View>
                <Text style={styles.receiptAmt}>{formatInrPaise(r.amountPaise)}</Text>
              </View>
            ))
          )}
        </View>
        ) : null}
      </ScrollView>

      {/* Shared Detail Info Modal (Savings / Benefits / Autopay) */}
      <Modal
        visible={infoModal !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setInfoModal(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setInfoModal(null)}>
          <Pressable style={styles.modalSheet} onPress={() => undefined}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>
                {infoModal === 'savings'
                  ? 'Monthly Savings Breakdown'
                  : infoModal === 'autopay'
                    ? 'UPI Autopay Terms'
                    : 'Pass Benefits & Rules'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close details"
                onPress={() => setInfoModal(null)}
                style={styles.modalCloseBtn}
              >
                <X color={p.onBackground} size={16} strokeWidth={2.4} />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
              {infoModal === 'savings' ? (
                <View style={{ gap: 10 }}>
                  <Text style={styles.benefitText}>{progress.headline}</Text>
                  <Text style={styles.meta}>
                    {progress.subline} · {progress.completedRides} completed rides
                  </Text>
                  <Text style={styles.meta}>
                    Remaining monthly cap:{' '}
                    {remainingDiscountCapPaise === null ? '—' : formatInrPaise(remainingDiscountCapPaise)}
                  </Text>
                  <Text style={styles.meta}>
                    Saved since joining: {formatInrPaise(savedSinceJoiningPaise)}
                  </Text>
                  <Text style={styles.hint}>{CUSTOMER_DISCOUNT_HEADLINE}</Text>
                </View>
              ) : infoModal === 'autopay' ? (
                <View style={{ gap: 10 }}>
                  <Text style={styles.benefitText}>{autopayStatusLabel}</Text>
                  <Text style={styles.hint}>
                    {autopay?.disclosure ??
                      pass?.disclosures?.autopay ??
                      'You can cancel UPI autopay anytime. Existing benefits stay active until the end of the current billing period.'}
                  </Text>
                </View>
              ) : (
                <View style={{ gap: 10 }}>
                  <View style={styles.benefitRow}>
                    <CheckCircle2 color="#047857" size={15} strokeWidth={2.4} />
                    <Text style={styles.benefitText}>
                      ₹0 platform fee on every ride with an active Pass
                    </Text>
                  </View>
                  <View style={styles.benefitRow}>
                    <CheckCircle2 color="#047857" size={15} strokeWidth={2.4} />
                    <Text style={styles.benefitText}>
                      {pct(passMath.rateBps)} instant discount on every ride (up to{' '}
                      {formatInrPaise(passMath.perRideCapPaise ?? 5000)}/ride,{' '}
                      {formatInrPaise(passMath.monthlyCapPaise ?? 34900)}/mo cap)
                    </Text>
                  </View>
                  <View style={styles.benefitRow}>
                    <CheckCircle2 color="#047857" size={15} strokeWidth={2.4} />
                    <Text style={styles.benefitText}>
                      Free cancellations, rental coupon and surge-cap hooks as configured by Kwiqdo
                    </Text>
                  </View>
                  <Text style={styles.hint}>
                    ₹0 platform fee on every ride with an active Pass. Instant discounts are platform-funded
                    and applied before tax/fees. Reserved at booking, committed on completion, and
                    reversed on cancel/refund. Unused monthly cap expires at month end.
                  </Text>
                  {pass?.disclosures?.trial ? (
                    <Text style={styles.hint}>{pass.disclosures.trial}</Text>
                  ) : null}
                </View>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  infoIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 22, 16, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
    gap: 14,
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    color: p.onBackground,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { paddingHorizontal: spacing.pageMargin, paddingTop: 4, gap: 10, paddingBottom: 32 },
  heroCard: {
    backgroundColor: semantic.darkSurface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.24)',
    padding: 13,
    gap: 9,
    ...elevation.floating,
  },
  trialStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  trialStripTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#065F46',
  },
  trialStripSub: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#047857',
  },
  trialStripBtn: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 32,
    justifyContent: 'center',
  },
  trialStripBtnText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroPriceInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroCtaPill: {
    backgroundColor: '#9FFDD3',
    borderRadius: radii.full,
    paddingHorizontal: 13,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
  },
  heroCtaPillText: {
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    color: '#051610',
    fontVariant: ['tabular-nums'],
  },
  heroCancelPill: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  heroCancelPillText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#E2E8F0',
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
    minHeight: 38,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  tabPillActive: {
    backgroundColor: p.primary,
    ...elevation.floating,
  },
  tabPillText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  tabPillTextActive: {
    color: p.onPrimary,
  },
  trialBanner: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  trialHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trialTitle: { flex: 1, fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onSurface },
  trialMeta: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  trialBtn: {
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  trialBtnText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onPrimary },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    color: p.primary,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  heroPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: spacing.xs,
  },
  price: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: p.onPrimary,
    fontVariant: ['tabular-nums'],
  },
  priceUnit: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: '#A7F3D0',
  },
  statusPill: {
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
  },
  statusPillActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.22)',
    borderColor: 'rgba(159, 253, 211, 0.4)',
  },
  statusPillOff: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  statusPillText: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: '#FFFFFF',
  },
  heroKpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.18)',
    borderRadius: radii.md,
    paddingVertical: 7,
  },
  heroKpiCell: { flex: 1, alignItems: 'center', gap: 2 },
  heroKpiValue: {
    fontFamily: fonts.extrabold,
    color: '#FFFFFF',
    fontSize: 14.5,
    fontVariant: ['tabular-nums'],
  },
  heroKpiLabel: {
    fontFamily: fonts.bold,
    color: '#A7F3D0',
    fontSize: 9.5,
    letterSpacing: 0.6,
  },
  heroKpiSep: { width: 1, height: 22, backgroundColor: 'rgba(159, 253, 211, 0.2)' },
  heroMeta: { fontFamily: fonts.medium, fontSize: 12.5, color: '#D1FAE5', lineHeight: 18 },
  statusText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#FFFFFF', marginTop: 2 },
  usageText: { fontFamily: fonts.semibold, fontSize: 13.5, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  heroHint: { fontFamily: fonts.medium, fontSize: 11, color: '#A7F3D0', marginTop: 2 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    ...elevation.floating,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorCard: { backgroundColor: p.errorContainer, borderRadius: radii.md, padding: spacing.md },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error },
  okText: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: p.onBackground },
  meta: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  savingsHeadline: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onSurface,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: { height: 7, borderRadius: 99, backgroundColor: '#E5EAE6', overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: p.primary, borderRadius: 99 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  unlockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#F0FDF4',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  unlockedText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#047857' },
  linkRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    paddingHorizontal: 12,
  },
  linkText: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  benefitRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  benefitText: { flex: 1, fontFamily: fonts.semibold, fontSize: 12.5, color: p.onSurface, lineHeight: 17 },
  subSectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.7,
    marginTop: 2,
  },
  tierBentoRow: { flexDirection: 'row', gap: 8 },
  tierTile: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    backgroundColor: '#FAFCFA',
    padding: 11,
    gap: 3,
  },
  tierTileActive: { borderColor: '#6EE7B7', backgroundColor: '#ECFDF5' },
  tierTileTag: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
    color: p.onSurfaceVariant,
  },
  tierTileTagActive: { color: '#065F46' },
  tierTileRate: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  tierTileSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, lineHeight: 15 },
  tierTileCap: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.primary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FAFCFA',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E1E8E2',
    padding: 10,
  },
  tierTitle: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  tierMeta: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, marginTop: 1 },
  tierReward: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  cta: {
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 15, color: p.onPrimary },
  secondaryBtn: {
    minHeight: 50,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontFamily: fonts.semibold, fontSize: 15, color: p.onSurface },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: p.outlineVariant,
  },
  receiptId: {
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: p.onSurface,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  receiptAmt: {
    fontFamily: fonts.bold,
    fontSize: 14.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  disabled: { opacity: 0.5 },
});
