import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  QrCode,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../../wheelhouse-shared';
import { API_BASE, api, getAccessToken, newIdempotencyKey } from '../../../api/client';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { SkeletonBlock } from '../../../components/Skeleton';
import { UpiQrCode } from '../../../components/UpiQrCode';
import { FareBreakdownLink } from '../../../components/fare/FareSlabBreakdown';
import { PaymentConfetti } from '../../../components/PaymentConfetti';
import { PaymentReceivedOverlay } from '../../../components/PaymentReceivedOverlay';
import { RidePaymentSplitSummary } from '../../../components/fare/RidePaymentSplitSummary';
import { ASSETS_3D } from '../../../constants/assets3d';
import { useRewardsSnapshotQuery } from '../../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../../hooks/useRewardsSync';
import { RidesRealtimeClient } from '../../../realtime/ridesRealtimeClient';
import { playAlert } from '../../../lib/alertEngine';
import {
  fareDiscountLabel,
  fareTotals,
} from '../../../lib/ride-payment-view';
import { normalizeFareBreakdown } from '../../../lib/fare-breakdown-view';
import {
  formatSavingsAmount,
  walletSummary,
  type CustomerRewardsView,
} from '../../../lib/savings-view';
import { UPI_FIRST_RAZORPAY_CONFIG } from '../../../lib/splitCheckout';
import { colors, elevation, fonts, radii } from '../../../theme/tokens';
import { useI18n } from '../../../lib/i18n';

type PaymentMode = 'online' | 'company_qr' | 'cash';
type PlatformChoice = 'scan' | 'direct';

type CustomerPaymentStatus = {
  rideId: string;
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'partially_refunded';
  mandatoryPlatformPay?: boolean;
  paymentMode?: PaymentMode;
  amountPaise?: number;
  amountDuePaise?: number;
  amountPaidPaise?: number;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  taxPaise?: number;
  platformFeePaise?: number;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  bookingPaymentMode?: string;
  split?: Record<string, any> | null;
  companyCollectPaise?: number;
  pilotDirectPaise?: number;
  pilotWalletCreditPaise?: number;
  companyShareStatus?: string;
  fareBreakdown?: Record<string, any> | null;
  savingsLines?: { code?: string; label?: string; amountPaise?: number }[];
  paymentModeAvailability?: {
    mode: string;
    available: boolean;
    reasonCode?: string;
    label?: string;
  }[];
  qr?: {
    qrId?: string;
    status?: string;
    upiUri?: string;
    qrPayload?: string;
    expiresAt?: string;
    devMode?: boolean;
  };
  guardrails?: {
    policyCopy?: string;
    personalQrWarning?: string;
  };
  failureGuidance?: {
    failed?: boolean;
    message?: string;
    lastFailureReason?: string;
  };
  paymentReference?: string;
  paidAt?: string;
};

type PaymentOrderResponse = {
  orderId?: string;
  providerOrderId?: string;
  amountPaise: number;
  currency?: string;
  keyId?: string;
  provider?: string;
  status?: string;
  upiIntentUrl?: string;
  gatewayMode?: 'dev' | 'test' | 'live';
  devMode?: boolean;
  checkout?: {
    provider?: string;
    keyId?: string;
    orderId?: string;
    amountPaise?: number;
    currency?: string;
    paymentLinkUrl?: string;
  };
};

function normalizeMode(raw?: string | null): PaymentMode {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'cash') return 'cash';
  if (v === 'company_qr' || v === 'qr' || v === 'upi_qr' || v === 'upi') return 'company_qr';
  return 'online';
}

function modeLabel(mode: PaymentMode): string {
  if (mode === 'cash') return 'Cash';
  if (mode === 'company_qr') return 'UPI QR';
  return 'Platform';
}

async function openRazorpayIfAvailable(order: PaymentOrderResponse): Promise<boolean> {
  const keyId = order.keyId || order.checkout?.keyId;
  const orderId = order.providerOrderId || order.checkout?.orderId || order.orderId;
  if (!keyId || !orderId) return false;
  try {
    // Dynamic require avoids crashing Expo Go when native module isn't linked.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-razorpay');
    const RazorpayCheckout = mod?.default ?? mod;
    if (!RazorpayCheckout?.open) return false;
    await RazorpayCheckout.open({
      key: keyId,
      amount: order.amountPaise || order.checkout?.amountPaise,
      currency: order.currency || order.checkout?.currency || 'INR',
      name: 'Kwiqdo',
      description: 'Ride fare payment',
      order_id: orderId,
      config: UPI_FIRST_RAZORPAY_CONFIG,
      theme: { color: colors.light.primary },
    });
    return true;
  } catch (err: any) {
    const msg = String(err?.description || err?.message || '').trim();
    if (/not registered|could not be found|native module|TurboModule/i.test(msg)) {
      return false;
    }
    if (msg && !/cancelled/i.test(msg)) {
      throw new Error(msg);
    }
    return false;
  }
}

export default function CustomerPaymentScreen() {
  const { t } = useI18n();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const qc = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<PaymentMode | null>(null);
  const [platformChoice, setPlatformChoice] = useState<PlatformChoice>('direct');
  const [conn, setConn] = useState<'live' | 'reconnecting' | 'offline'>('reconnecting');
  const [demoOrder, setDemoOrder] = useState<PaymentOrderResponse | null>(null);
  const [testUpiId, setTestUpiId] = useState('success@razorpay');
  const rtRef = useRef<RidesRealtimeClient | null>(null);
  const orderIdempRef = useRef<{ rideId: string; key: string } | null>(null);
  const paidAlertedRideRef = useRef<string | null>(null);
  const mandatoryAlertedRideRef = useRef<string | null>(null);
  useRewardsSync('customer');
  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );
  const walletView = walletSummary(rewardsQuery.data?.wallet);
  const hasWallet = Boolean(rewardsQuery.data?.wallet);

  const { data: payment, isLoading, error } = useQuery({
    queryKey: ['ride-payment', rideId],
    enabled: Boolean(rideId),
    queryFn: () => api<CustomerPaymentStatus>(`/portal/rides/${rideId}/payment`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'paid' || status === 'refunded' ? false : 3000;
    },
  });

  // Live Socket.IO updates so captain mode changes & payment confirmation sync instantly.
  useEffect(() => {
    if (!rideId) return;
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    const client = new RidesRealtimeClient(
      origin,
      getAccessToken,
      {
        onLifecycleEvent: () => {
          void qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
        },
        onDriverLocation: () => {},
        onGapDetected: () => {
          void qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
        },
        onConnectionChange: setConn,
      },
      async () => {
        await qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
      },
    );
    rtRef.current = client;
    client.connectAndSubscribe(rideId, 0);
    return () => {
      client.disconnect();
      rtRef.current = null;
    };
  }, [rideId, qc]);

  const orderMutation = useMutation({
    mutationFn: () => {
      const id = String(rideId ?? '');
      if (!orderIdempRef.current || orderIdempRef.current.rideId !== id) {
        orderIdempRef.current = { rideId: id, key: newIdempotencyKey() };
      }
      return api<PaymentOrderResponse>(`/portal/rides/${rideId}/payment/order`, {
        method: 'POST',
        idempotencyKey: orderIdempRef.current.key,
        body: {},
      });
    },
    onSuccess: async (order) => {
      orderIdempRef.current = null;
      setActionError(null);
      if (order.upiIntentUrl) {
        const supported = await Linking.canOpenURL(order.upiIntentUrl).catch(() => false);
        if (supported) {
          await Linking.openURL(order.upiIntentUrl);
          setInfoMessage('Complete payment in your UPI app. Status updates live.');
          return;
        }
      }
      const rzpKey = order.keyId || order.checkout?.keyId;
      const rzpOrderId = order.providerOrderId || order.checkout?.orderId;
      const hostedUrl = order.checkout?.paymentLinkUrl;
      if (rzpKey && rzpOrderId && !order.devMode) {
        try {
          const launched = await openRazorpayIfAvailable(order);
          if (launched) {
            setInfoMessage(
              order.gatewayMode === 'test'
                ? 'Razorpay test payment submitted. Confirming with server…'
                : 'Waiting for Razorpay server confirmation…',
            );
          } else if (hostedUrl) {
            const canOpen = await Linking.canOpenURL(hostedUrl).catch(() => false);
            if (canOpen) {
              await Linking.openURL(hostedUrl);
              setInfoMessage('Complete Razorpay test payment in browser. Status updates live.');
            } else if (__DEV__) {
              setDemoOrder(order);
            } else {
              setActionError('Unable to open payment page. Please try another UPI option.');
            }
          } else if (__DEV__) {
            setDemoOrder(order);
          } else {
            setActionError(
          payment?.mandatoryPlatformPay === true
            ? 'Checkout is unavailable in this build. Please update the app or pay via UPI QR.'
            : 'Checkout is unavailable in this build. Please update the app or pay by cash.',
        );
          }
        } catch (err: any) {
          setActionError(err?.message || 'Unable to launch Razorpay checkout.');
        }
      } else if (hostedUrl) {
        const canOpen = await Linking.canOpenURL(hostedUrl).catch(() => false);
        if (canOpen) {
          await Linking.openURL(hostedUrl);
          setInfoMessage('Complete Razorpay test payment in browser. Status updates live.');
        } else if (__DEV__) {
          setDemoOrder(order);
        } else {
          setActionError('Unable to open payment page. Please try another UPI option.');
        }
      } else if (__DEV__) {
        // Show clean Razorpay demo modal in dev/Expo Go when native checkout isn't linked.
        setDemoOrder(order);
      } else {
        setActionError(
          payment?.mandatoryPlatformPay === true
            ? 'Checkout is unavailable in this build. Please update the app or pay via UPI QR.'
            : 'Checkout is unavailable in this build. Please update the app or pay by cash.',
        );
      }
      void qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const testUpiMutation = useMutation({
    mutationFn: () => {
      if (!__DEV__) {
        throw new Error('Test UPI is disabled in production.');
      }
      return api<{ ok: boolean; eventType: string; upiId: string }>(
        `/portal/rides/${rideId}/payment/test-upi`,
        {
          method: 'POST',
          body: { upiId: testUpiId.trim() || 'success@razorpay' },
        },
      );
    },
    onSuccess: (res) => {
      setActionError(null);
      setInfoMessage(
        res.eventType === 'payment.captured'
          ? 'Test UPI verified! Completing ride for Customer & Pilot…'
          : 'Simulated test UPI failure sent. Try success@razorpay to complete.',
      );
      void qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
      void qc.invalidateQueries({ queryKey: ['ride-snapshot', rideId] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const totals = fareTotals(payment);
  const fareBeforeDiscountPaise = totals.fareBeforeDiscountPaise;
  const discountAppliedPaise = totals.discountPaise;
  const totalPayablePaise = totals.totalPayablePaise;
  const isPaid = payment?.status === 'paid';
  const serverMode = normalizeMode(payment?.paymentMode);
  const isMandatoryOnline = payment?.mandatoryPlatformPay === true;

  useEffect(() => {
    const id = String(rideId ?? '');
    if (!id || !payment) return;
    if (isPaid && paidAlertedRideRef.current !== id) {
      paidAlertedRideRef.current = id;
      void playAlert('payment_received', { amountPaise: totalPayablePaise });
    }
  }, [isPaid, rideId, payment, totalPayablePaise]);

  useEffect(() => {
    const id = String(rideId ?? '');
    if (!id || !payment) return;
    if (isMandatoryOnline && !isPaid && mandatoryAlertedRideRef.current !== id) {
      mandatoryAlertedRideRef.current = id;
      void playAlert('mandatory_online', { amountPaise: totalPayablePaise });
    }
  }, [isMandatoryOnline, isPaid, rideId, payment, totalPayablePaise]);
  const modeAvailable = (mode: PaymentMode): boolean => {
    if (mode === 'cash' && isMandatoryOnline) return false;
    const rows = payment?.paymentModeAvailability;
    if (!rows || rows.length === 0) return true;
    const row = rows.find((entry) => normalizeMode(entry.mode) === mode);
    return row ? row.available !== false : true;
  };
  const rawActiveMode = viewMode ?? serverMode;
  const activeMode: PaymentMode =
    isMandatoryOnline && rawActiveMode === 'cash'
      ? modeAvailable('online')
        ? 'online'
        : 'company_qr'
      : rawActiveMode;
  const fareText = payment ? formatInrPaise(totalPayablePaise) : 'Pending';
  const discountLabel = fareDiscountLabel(payment);
  const paymentBreakdown = normalizeFareBreakdown(payment?.fareBreakdown);
  const extraFeesPaise = paymentBreakdown
    ? paymentBreakdown.nightFarePaise +
      paymentBreakdown.waitingFarePaise +
      paymentBreakdown.pickupCompensationPaise +
      paymentBreakdown.extraStopFarePaise
    : 0;
  const qrPayload = payment?.qr?.upiUri || payment?.qr?.qrPayload || '';

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader title={t('ridePayment')} subtitle="Exact server-locked fare" />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <View style={styles.heroCard}>
            <SkeletonBlock width="42%" height={14} radius={6} />
            <SkeletonBlock width="58%" height={30} radius={8} />
            <SkeletonBlock width="100%" height={1} radius={1} />
            <SkeletonBlock width="100%" height={16} radius={6} />
            <SkeletonBlock width="84%" height={16} radius={6} />
            <SkeletonBlock width="100%" height={44} radius={10} />
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <AlertTriangle color={p.error} size={18} strokeWidth={2.2} />
            <Text style={styles.errorText}>{(error as Error).message}</Text>
          </View>
        ) : null}

        {payment ? (
          <>
            {/* Compact Hero Fare Summary */}
            <View style={styles.heroCard}>
              <View style={styles.heroTop}>
                <View style={styles.heroLeft}>
                  <Text style={styles.label}>
                    {discountAppliedPaise > 0 ? 'TOTAL TO PAY' : 'TOTAL FARE'}
                  </Text>
                  <Text style={styles.amount}>{fareText}</Text>
                </View>
                <View style={[styles.statusPill, isPaid && styles.statusPillPaid]}>
                  <Text style={[styles.statusPillText, isPaid && styles.statusPillTextPaid]}>
                    {isPaid ? 'PAID' : modeLabel(serverMode).toUpperCase()}
                  </Text>
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.breakdownRow}>
                <Text style={styles.breakdownLabel}>Trip fare before discount</Text>
                <Text style={styles.breakdownValue}>
                  {formatInrPaise(fareBeforeDiscountPaise)}
                </Text>
              </View>
              {discountAppliedPaise > 0 ? (
                <View style={styles.breakdownRow}>
                  <Text style={styles.breakdownLabel} numberOfLines={2}>
                    Ride discount ({discountLabel})
                  </Text>
                  <Text style={styles.breakdownCashback}>
                    -{formatInrPaise(discountAppliedPaise)}
                  </Text>
                </View>
              ) : null}
              {typeof payment.taxPaise === 'number' ? (
                <View style={styles.breakdownRow}>
                  <Text style={styles.breakdownLabel}>Taxes / GST</Text>
                  <Text style={styles.breakdownValue}>{formatInrPaise(payment.taxPaise)}</Text>
                </View>
              ) : null}
              {typeof payment.platformFeePaise === 'number' ? (
                <View style={styles.breakdownRow}>
                  <Text style={styles.breakdownLabel}>
                    {paymentBreakdown?.platformFee.waived
                      ? 'Platform fee (Waived · Pass)'
                      : 'Platform fee'}
                  </Text>
                  <Text
                    style={
                      paymentBreakdown?.platformFee.waived
                        ? styles.breakdownZero
                        : styles.breakdownValue
                    }
                  >
                    {formatInrPaise(payment.platformFeePaise)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.breakdownRow}>
                <Text style={styles.breakdownLabel}>Night / waiting / extra fees</Text>
                <Text
                  style={extraFeesPaise > 0 ? styles.breakdownValue : styles.breakdownZero}
                >
                  {formatInrPaise(extraFeesPaise)}
                </Text>
              </View>
              <View style={styles.breakdownRow}>
                <Text style={styles.breakdownTotalLabel}>Total</Text>
                <Text style={styles.breakdownTotalValue}>{fareText}</Text>
              </View>
              <View style={styles.platformOnlyNote}>
                <ShieldCheck color={p.primary} size={14} strokeWidth={2.3} />
                <Text style={styles.platformOnlyNoteText}>
                  Pay 100% to Kwiqdo. Pilot earnings are credited directly to their wallet.
                </Text>
              </View>
              <FareBreakdownLink
                fareBreakdown={payment.fareBreakdown}
                totalPaise={totalPayablePaise}
                discountPaise={discountAppliedPaise}
                discountLabel={discountAppliedPaise > 0 ? discountLabel : undefined}
                fallbackRows={[
                  { label: 'Fare before discount', amountPaise: fareBeforeDiscountPaise },
                  ...(typeof payment.platformFeePaise === 'number'
                    ? [{ label: 'Platform fee', amountPaise: payment.platformFeePaise }]
                    : []),
                  ...(typeof payment.taxPaise === 'number'
                    ? [{ label: 'Taxes / GST', amountPaise: payment.taxPaise }]
                    : []),
                ]}
              />
              <View style={styles.guardRow}>
                <ShieldCheck color={p.primary} size={13} strokeWidth={2.4} />
                <Text style={styles.hint} numberOfLines={2}>
                  {payment.guardrails?.policyCopy || 'Price locked at booking. Zero hidden charges.'}
                </Text>
              </View>
            </View>

            {isPaid ? (
              <View style={styles.paidCard} accessibilityLiveRegion="polite">
                <PaymentConfetti />
                <View style={styles.paidRow}>
                  <View style={styles.paidIconWrap}>
                    <Image
                      source={ASSETS_3D.bonus.paymentSuccess}
                      style={{ width: 42, height: 42, borderRadius: 12 }}
                      contentFit="contain"
                    />
                  </View>
                  <View style={styles.paidCopy}>
                    <Text style={styles.paidEyebrow}>PAYMENT RECEIVED</Text>
                    <Text style={styles.paidTitle}>{fareText} via {modeLabel(serverMode)}</Text>
                  </View>
                </View>
                <Text style={styles.paidMeta}>
                  Verified by server
                  {payment.paymentReference ? ` · Ref ${payment.paymentReference}` : ''}. Rate
                  your pilot and view your GST invoice next.
                </Text>
                {discountAppliedPaise > 0 ? (
                  <Text style={styles.paidCashback}>
                    Ride discount applied: -{formatSavingsAmount(discountAppliedPaise)} ({discountLabel}).
                    Total paid {fareText}.
                  </Text>
                ) : null}
                {hasWallet ? (
                  <View style={styles.walletStrip}>
                    <Text style={styles.walletStripTitle}>
                      Legacy cashback wallet (read-only) · {walletView.remainingLabel}
                    </Text>
                    <Text style={styles.walletStripSub}>{walletView.nextRideLabel}</Text>
                  </View>
                ) : null}
                <View style={styles.paidActionRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.replace(`/ride/receipt/${rideId}` as const)}
                    style={({ pressed }) => [styles.paidPrimaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.paidPrimaryBtnText}>Rate Pilot & Receipt</Text>
                    <ArrowRight color={p.onPrimary} size={14} strokeWidth={2.4} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.replace({ pathname: '/(tabs)/home', params: { allowHome: '1' } })}
                    style={({ pressed }) => [styles.paidSecondaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.paidSecondaryBtnText}>Done</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                {payment.failureGuidance?.failed ? (
                  <View style={styles.warnCard}>
                    <AlertTriangle color="#92400E" size={16} strokeWidth={2.3} />
                    <View style={styles.warnCopy}>
                      <Text style={styles.warnTitle}>Payment failed</Text>
                      <Text style={styles.warnText}>
                        {payment.failureGuidance.message ||
                          (isMandatoryOnline
                            ? 'Retry online payment or scan the UPI QR code.'
                            : 'Retry online or pay cash / UPI QR to your captain.')}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {/* P2.1 split fare entry */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Split fare with friends"
                  onPress={() => router.push(`/ride/split/${rideId}` as const)}
                  style={({ pressed }) => [styles.splitEntry, pressed && styles.pressed]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.splitEntryTitle}>Split fare with friends</Text>
                    <Text style={styles.splitEntrySub}>
                      Invite friends to pay their share. The ride is paid only when the full fare is
                      collected.
                    </Text>
                  </View>
                  <ArrowRight color={p.primary} size={16} strokeWidth={2.4} />
                </Pressable>

                {/* Interactive Mode Selector */}
                <View style={styles.card}>
                  <View style={styles.cardHeaderRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Image
                        source={ASSETS_3D.utility.wallet}
                        style={{ width: 24, height: 24, borderRadius: 7 }}
                        contentFit="cover"
                      />
                      <Text style={styles.sectionEyebrow}>PAYMENT METHOD</Text>
                    </View>
                    <View style={styles.liveDotRow}>
                      <View style={[styles.liveDot, conn !== 'live' && styles.liveDotWarn]} />
                      <Text style={styles.liveDotText}>
                        {conn === 'live' ? 'LIVE SYNC' : 'POLLING'}
                      </Text>
                    </View>
                  </View>

                  {isMandatoryOnline ? (
                    <View style={styles.warnCard} accessibilityRole="text">
                      <AlertTriangle color="#92400E" size={16} strokeWidth={2.3} />
                      <View style={styles.warnCopy}>
                        <Text style={styles.warnTitle}>Online payment required</Text>
                        <Text style={styles.warnText}>
                          Online payment is required for this ride. Please complete payment using
                          UPI or card.
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  <View style={styles.segmentRow}>
                    {(
                      [
                        { key: 'cash', label: 'Cash', Icon: Banknote },
                        { key: 'company_qr', label: 'UPI QR', Icon: QrCode },
                        { key: 'online', label: 'Platform', Icon: Smartphone },
                      ] as const
                    ).map(({ key, label, Icon }) => {
                      const selected = activeMode === key;
                      const allowed = modeAvailable(key);
                      return (
                        <Pressable
                          key={key}
                          accessibilityRole="button"
                          accessibilityState={{ selected, disabled: !allowed }}
                          disabled={!allowed}
                          onPress={() => setViewMode(key)}
                          style={({ pressed }) => [
                            styles.segmentBtn,
                            selected && styles.segmentBtnActive,
                            !allowed && styles.disabled,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Icon
                            color={selected ? p.onPrimary : p.onSurfaceVariant}
                            size={15}
                            strokeWidth={2.3}
                          />
                          <Text style={[styles.segmentText, selected && styles.segmentTextActive]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <View style={styles.divider} />

                  {activeMode === 'cash' ? (
                    <View style={styles.detailStack}>
                      <Text style={styles.sectionTitle}>Pay cash to pilot</Text>
                      <Text style={styles.meta}>
                        Hand over <Text style={styles.boldInline}>{fareText}</Text>. Auto-completes
                        once pilot confirms receipt.
                      </Text>
                    </View>
                  ) : null}

                  {activeMode === 'company_qr' ? (
                    <View style={styles.detailStack}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Image
                          source={ASSETS_3D.utility.upi}
                          style={{ width: 28, height: 28, borderRadius: 8 }}
                          contentFit="contain"
                        />
                        <Text style={styles.sectionTitle}>Scan company UPI QR</Text>
                      </View>
                      {qrPayload ? (
                        <View style={styles.qrCenter}>
                          <UpiQrCode value={qrPayload} size={172} />
                          <Text style={styles.qrHint}>Exact locked amount: {fareText}</Text>
                        </View>
                      ) : (
                        <Text style={styles.meta}>
                          Scan the trip-bound Kwiqdo QR shown on your pilot’s screen.
                        </Text>
                      )}
                      {payment.guardrails?.personalQrWarning ? (
                        <Text style={styles.warnText}>{payment.guardrails.personalQrWarning}</Text>
                      ) : null}
                    </View>
                  ) : null}

                  {activeMode === 'online' ? (
                    <View style={styles.detailStack}>
                      <Text style={styles.sectionTitle}>Platform Payment</Text>
                      {/* Two dynamic options: Scan QR vs Pay Directly */}
                      <View style={styles.subSegmentRow}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setPlatformChoice('scan')}
                          style={[
                            styles.subSegmentBtn,
                            platformChoice === 'scan' && styles.subSegmentActive,
                          ]}
                        >
                          <QrCode
                            color={platformChoice === 'scan' ? p.primary : p.onSurfaceVariant}
                            size={16}
                            strokeWidth={2.2}
                          />
                          <Text
                            style={[
                              styles.subSegmentText,
                              platformChoice === 'scan' && styles.subSegmentTextActive,
                            ]}
                          >
                            Scan QR
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setPlatformChoice('direct')}
                          style={[
                            styles.subSegmentBtn,
                            platformChoice === 'direct' && styles.subSegmentActive,
                          ]}
                        >
                          <Smartphone
                            color={platformChoice === 'direct' ? p.primary : p.onSurfaceVariant}
                            size={16}
                            strokeWidth={2.2}
                          />
                          <Text
                            style={[
                              styles.subSegmentText,
                              platformChoice === 'direct' && styles.subSegmentTextActive,
                            ]}
                          >
                            Pay Directly
                          </Text>
                        </Pressable>
                      </View>

                      {platformChoice === 'scan' ? (
                        <View style={styles.qrCenter}>
                          {qrPayload ? (
                            <UpiQrCode value={qrPayload} size={172} />
                          ) : (
                            <View style={styles.qrFallbackBox}>
                              <QrCode color={p.primary} size={28} strokeWidth={2} />
                              <Text style={styles.meta}>
                                Scan the Kwiqdo QR on your captain’s screen to pay {fareText}.
                              </Text>
                            </View>
                          )}
                        </View>
                      ) : (
                        <>
                          <Text style={styles.meta}>
                            Opens Razorpay checkout for the exact bill of{' '}
                            <Text style={styles.boldInline}>{fareText}</Text>.
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Pay ride fare now"
                            disabled={orderMutation.isPending}
                            onPress={() => orderMutation.mutate()}
                            style={({ pressed }) => [
                              styles.cta,
                              orderMutation.isPending && styles.disabled,
                              pressed && styles.pressed,
                            ]}
                          >
                            {orderMutation.isPending ? (
                              <ActivityIndicator color={p.onPrimary} size="small" />
                            ) : (
                              <>
                                <Text style={styles.ctaText}>Pay {fareText} with Razorpay</Text>
                                <ArrowRight color={p.onPrimary} size={16} strokeWidth={2.4} />
                              </>
                            )}
                          </Pressable>
                          {__DEV__ ? (
                            <View style={styles.testUpiBox}>
                              <Text style={styles.testUpiLabel}>
                                SANDBOX TEST UPI (no UPI app needed)
                              </Text>
                              <View style={styles.testUpiRow}>
                                <TextInput
                                  accessibilityLabel="Razorpay test UPI ID"
                                  autoCapitalize="none"
                                  autoCorrect={false}
                                  value={testUpiId}
                                  onChangeText={setTestUpiId}
                                  placeholder="success@razorpay"
                                  placeholderTextColor="#6E7A73"
                                  style={styles.testUpiInput}
                                />
                                <Pressable
                                  accessibilityRole="button"
                                  disabled={testUpiMutation.isPending}
                                  onPress={() => testUpiMutation.mutate()}
                                  style={({ pressed }) => [
                                    styles.testUpiBtn,
                                    testUpiMutation.isPending && styles.disabled,
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  {testUpiMutation.isPending ? (
                                    <ActivityIndicator color="#FFFFFF" size="small" />
                                  ) : (
                                    <Text style={styles.testUpiBtnText}>Pay Test UPI</Text>
                                  )}
                                </Pressable>
                              </View>
                              <Text style={styles.testUpiHint}>
                                Use success@razorpay (paid) or failure@razorpay (failed)
                              </Text>
                            </View>
                          ) : null}
                        </>
                      )}
                    </View>
                  ) : null}
                </View>

                <View style={styles.pendingBar}>
                  <ActivityIndicator size="small" color={p.primary} />
                  <Text style={styles.pendingText} numberOfLines={2}>
                    {activeMode !== serverMode
                      ? `Pilot sees ${modeLabel(serverMode)}. Ask to switch to ${modeLabel(activeMode)}.`
                      : 'Waiting for payment confirmation…'}
                  </Text>
                </View>
              </>
            )}

            {infoMessage ? <Text style={styles.infoText}>{infoMessage}</Text> : null}
            {actionError ? <Text style={styles.errorText}>{actionError}</Text> : null}
          </>
        ) : null}
      </ScrollView>

      {/* Razorpay Demo / Checkout Fallback Modal (Expo Go / Dev Mode) */}
      <Modal
        visible={__DEV__ && demoOrder !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDemoOrder(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <View style={styles.rzpBadge}>
                <Text style={styles.rzpBadgeText}>RAZORPAY</Text>
              </View>
              <Pressable accessibilityLabel="Close checkout" onPress={() => setDemoOrder(null)} hitSlop={8}>
                <X color={p.onSurfaceVariant} size={20} strokeWidth={2.3} />
              </Pressable>
            </View>
            <Text style={styles.modalTitle}>Checkout Order Created</Text>
            <Text style={styles.modalBody}>
              Order {demoOrder?.providerOrderId || demoOrder?.orderId} for{' '}
              {typeof demoOrder?.amountPaise === 'number'
                ? formatInrPaise(demoOrder.amountPaise)
                : fareText}
              .{' '}
              {demoOrder?.devMode
                ? 'Running in dev/test mode — native Razorpay checkout runs in a production build. Status updates once server webhook confirms.'
                : 'Native Razorpay SDK is unavailable in Expo Go. Use a dev/prod build for live card/UPI sheet.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDemoOrder(null);
                void qc.invalidateQueries({ queryKey: ['ride-payment', rideId] });
              }}
              style={styles.cta}
            >
              <Text style={styles.ctaText}>Check Payment Status</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <PaymentReceivedOverlay
        visible={isPaid}
        eyebrow="PAYMENT RECEIVED"
        amountText={fareText}
        subtitle={`Paid via ${modeLabel(serverMode)} · Trip completed`}
        primaryLabel="Receipt & Rate Pilot"
        autoRedirectSec={4}
        onPrimary={() => router.replace(`/ride/receipt/${rideId}` as const)}
      />
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  splitSummary: { marginTop: 8, marginBottom: 4 },
  paidActionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  paidPrimaryBtn: {
    flex: 1.4,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  paidPrimaryBtnText: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.onPrimary },
  paidSecondaryBtn: {
    flex: 0.7,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paidSecondaryBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#005D42' },
  testUpiBox: {
    marginTop: 8,
    backgroundColor: '#F2F8F5',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 12,
    padding: 10,
    gap: 6,
  },
  testUpiLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: '#005D42',
    letterSpacing: 0.5,
  },
  testUpiRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  testUpiInput: {
    flex: 1,
    height: 40,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: '#0B1712',
  },
  testUpiBtn: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#005D42',
    alignItems: 'center',
    justifyContent: 'center',
  },
  testUpiBtnText: { fontFamily: fonts.extrabold, fontSize: 12, color: '#FFFFFF' },
  testUpiHint: { fontFamily: fonts.medium, fontSize: 10.5, color: '#4F5E57' },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
  container: { flex: 1, backgroundColor: p.background },
  scroll: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 20, gap: 10 },
  heroCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E3EAE5',
    padding: 14,
    gap: 8,
    ...elevation.floating,
  },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  heroLeft: { gap: 1 },
  label: { fontFamily: fonts.bold, fontSize: 10, color: p.onSurfaceVariant, letterSpacing: 0.9 },
  statusPill: { backgroundColor: '#FEF3C7', borderRadius: radii.full, paddingHorizontal: 9, paddingVertical: 3, marginTop: 2 },
  statusPillPaid: { backgroundColor: '#ECFDF5' },
  statusPillText: { fontFamily: fonts.bold, fontSize: 10, color: '#92400E', letterSpacing: 0.5 },
  statusPillTextPaid: { color: p.primary },
  amount: {
    fontFamily: fonts.extrabold,
    fontSize: 34,
    lineHeight: 38,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.8,
  },
  divider: { height: 1, backgroundColor: '#EDF2EE' },
  breakdownRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  breakdownLabel: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  breakdownValue: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onBackground, fontVariant: ['tabular-nums'] },
  breakdownTotalLabel: { fontFamily: fonts.extrabold, fontSize: 13, color: p.onBackground },
  breakdownTotalValue: { fontFamily: fonts.extrabold, fontSize: 14, color: p.primary, fontVariant: ['tabular-nums'] },
  platformOnlyNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 6,
  },
  platformOnlyNoteText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: '#005D42',
    lineHeight: 15,
  },
  breakdownZero: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary, fontVariant: ['tabular-nums'] },
  breakdownCashback: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#047857',
    fontVariant: ['tabular-nums'],
  },
  guardRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 2 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E3EAE5',
    padding: 14,
    gap: 10,
    ...elevation.floating,
  },
  centerCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E3EAE5',
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionEyebrow: { fontFamily: fonts.bold, fontSize: 10, color: p.onSurfaceVariant, letterSpacing: 0.9 },
  liveDotRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' },
  liveDotWarn: { backgroundColor: '#F59E0B' },
  liveDotText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#047857', letterSpacing: 0.5 },
  segmentRow: { flexDirection: 'row', gap: 6 },
  segmentBtn: {
    flex: 1,
    height: 44,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#D6E0D9',
    backgroundColor: '#F4F8F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 4,
  },
  segmentBtnActive: { backgroundColor: p.primary, borderColor: p.primary },
  segmentText: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurface },
  segmentTextActive: { color: p.onPrimary },
  subSegmentRow: { flexDirection: 'row', gap: 8 },
  subSegmentBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D6E0D9',
    backgroundColor: '#F4F8F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  subSegmentActive: { backgroundColor: '#ECFDF5', borderColor: p.primary },
  subSegmentText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurfaceVariant },
  subSegmentTextActive: { color: p.primary },
  detailStack: { gap: 8 },
  sectionTitle: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onBackground },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: p.onSurfaceVariant, lineHeight: 18 },
  boldInline: { fontFamily: fonts.bold, color: p.onBackground },
  hint: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 15, flex: 1 },
  qrCenter: { alignItems: 'center', gap: 6, paddingVertical: 4 },
  qrHint: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurface },
  qrFallbackBox: {
    width: '100%',
    backgroundColor: '#F4F8F5',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE4DE',
    padding: 14,
    alignItems: 'center',
    gap: 6,
  },
  paidCard: {
    backgroundColor: '#ECFDF5',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 16,
    gap: 10,
  },
  paidRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  paidIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paidCopy: { flex: 1, gap: 1 },
  paidEyebrow: { fontFamily: fonts.bold, fontSize: 10, color: p.primary, letterSpacing: 1 },
  paidTitle: { fontFamily: fonts.extrabold, fontSize: 20, color: p.onBackground, fontVariant: ['tabular-nums'] },
  paidMeta: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 18 },
  paidCashback: { fontFamily: fonts.bold, fontSize: 12.5, color: '#047857' },
  walletStrip: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 1,
  },
  walletStripTitle: { fontFamily: fonts.bold, fontSize: 12, color: '#065F46' },
  walletStripSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#047857' },
  warnCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 10,
  },
  warnCopy: { flex: 1, gap: 1 },
  warnTitle: { fontFamily: fonts.bold, fontSize: 13, color: '#92400E' },
  warnText: { fontFamily: fonts.medium, fontSize: 12, color: '#92400E', lineHeight: 16 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: p.errorContainer,
    borderRadius: 12,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error, flex: 1 },
  infoText: { fontFamily: fonts.medium, fontSize: 12, color: p.primary, lineHeight: 16, paddingHorizontal: 2 },
  splitEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    backgroundColor: '#ECFDF5',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  splitEntryTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  splitEntrySub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 16 },
  cta: {
    height: 48,
    borderRadius: 12,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    width: '100%',
    marginTop: 2,
    paddingHorizontal: 14,
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 14, color: p.onPrimary },
  pendingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#EEF4F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  pendingText: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, flex: 1, lineHeight: 16 },
  disabled: { opacity: 0.5 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 24, 20, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    gap: 10,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rzpBadge: { backgroundColor: '#072654', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  rzpBadgeText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#FFFFFF', letterSpacing: 0.8 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  modalBody: { fontFamily: fonts.regular, fontSize: 13.5, color: p.onSurfaceVariant, lineHeight: 19 },
});
