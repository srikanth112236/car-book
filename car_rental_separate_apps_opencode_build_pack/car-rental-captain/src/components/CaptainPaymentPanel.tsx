import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Star,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import { playAlert } from '../lib/alertEngine';
import { playRiderPaymentChime } from '../lib/paymentChime';
import {
  type CaptainFinanceSummary,
  type CaptainPaymentMode,
  clampPollIntervalMs,
  evaluateCashBlock,
  formatCountdown,
  isQrExpired,
  shouldPlayRiderPaymentChime,
} from '../lib/rider-payment-view';
import { colors, elevation, fonts, radii } from '../theme/tokens';
import { buildDropOffBanner, type RidePaymentSplitViewInput } from '../lib/dropoff-banner-view';
import { DropOffPaymentBanner } from './DropOffPaymentBanner';
import { PaymentConfetti } from './PaymentConfetti';
import { PaymentReceivedOverlay } from './PaymentReceivedOverlay';
import { UpiQrCode } from './UpiQrCode';

type PaymentModeResponse = {
  rideId?: string;
  status?: string;
  mode?: CaptainPaymentMode;
  paymentStatus?: string;
  paymentMode?: CaptainPaymentMode;
  paidAt?: string;
  mandatoryPlatformPay?: boolean;
  amountPaise?: number;
  amountDuePaise?: number;
  lockedFarePaise?: number;
  pollIntervalMs?: number;
  pollAfterMs?: number;
  personalQrWarning?: string;
  bookingPaymentMode?: string;
  companyCollectPaise?: number;
  pilotDirectPaise?: number;
  pilotWalletCreditPaise?: number;
  companyShareStatus?: string;
  split?: Record<string, any>;
  nsfRecovery?: Record<string, any>;
  nsfCarryOver?: Record<string, any>;
  qr?: {
    qrId?: string;
    qrStatus?: string;
    status?: string;
    qrPayload?: string;
    upiUri?: string;
    expiresAt?: string;
    provider?: string;
    devMode?: boolean;
  };
};

type Props = {
  rideId: string;
  lockedFarePaise?: number;
  vehicleClass?: string;
  initialPaymentMode?: string;
  pickupLabel?: string;
  dropLabel?: string;
  distanceKm?: number;
  durationMin?: number;
  /** Booking split snapshot from the active ride view (merged under live payment state). */
  rideSplit?: RidePaymentSplitViewInput;
  onPaid?: () => void;
};

const CUSTOMER_POSITIVE_TAGS = [
  'Ready on time',
  'Polite & respectful',
  'Clear pickup pin',
  'Exact fare',
  'Smooth handover',
  'Followed route',
] as const;

const CUSTOMER_IMPROVEMENT_TAGS = [
  'Late at pickup',
  'Wrong pickup pin',
  'Unresponsive',
  'Cash change issue',
  'Rude behaviour',
] as const;

function customerSentiment(stars: number): string {
  if (stars >= 5) return 'Wonderful passenger';
  if (stars === 4) return 'Great experience';
  if (stars === 3) return 'Average trip';
  if (stars === 2) return 'Could be better';
  return 'Needs attention';
}

function normalizeMode(raw?: string | null): CaptainPaymentMode | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'cash') return 'cash';
  if (v === 'company_qr' || v === 'qr' || v === 'upi_qr' || v === 'upi') return 'company_qr';
  if (v === 'online' || v === 'platform' || v === 'razorpay' || v === 'card') return 'online';
  return null;
}

function modeLabel(mode: CaptainPaymentMode): string {
  if (mode === 'cash') return 'Cash';
  if (mode === 'company_qr') return 'UPI QR';
  return 'Platform';
}

export function CaptainPaymentPanel({
  rideId,
  lockedFarePaise,
  vehicleClass,
  initialPaymentMode,
  pickupLabel,
  dropLabel,
  distanceKm,
  durationMin,
  rideSplit,
  onPaid,
}: Props) {
  const qc = useQueryClient();
  const riderSelectedMode = normalizeMode(initialPaymentMode);
  const [explicitMode, setExplicitMode] = useState<CaptainPaymentMode | null>(riderSelectedMode);
  const [manualOverride, setManualOverride] = useState(false);
  const [paymentState, setPaymentState] = useState<PaymentModeResponse | null>(null);
  const [cashNote, setCashNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [celebrationDismissed, setCelebrationDismissed] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'cash' | 'upi' | null>(null);

  // Two-way review: Captain rates Customer after payment
  const [custRating, setCustRating] = useState(5);
  const [custTags, setCustTags] = useState<string[]>(['Ready on time']);
  const [custComment, setCustComment] = useState('');
  const [custRated, setCustRated] = useState(false);
  const [custRateErr, setCustRateErr] = useState<string | null>(null);

  const chimePlayedRef = useRef(false);
  const mandatoryAlertedRideRef = useRef<string | null>(null);
  const autoSyncedModeRef = useRef<CaptainPaymentMode | null>(null);
  const rateRedirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (rateRedirectTimerRef.current) {
        clearTimeout(rateRedirectTimerRef.current);
        rateRedirectTimerRef.current = null;
      }
    };
  }, []);

  const { data: summary } = useQuery({
    queryKey: ['captain-finance-summary'],
    queryFn: () => api<CaptainFinanceSummary>('/rider/rides/finance/summary'),
  });

  const cashBlock = evaluateCashBlock(summary, vehicleClass);
  const effectiveStatus = String(paymentState?.status ?? paymentState?.paymentStatus ?? '').toLowerCase();
  const isPaid = effectiveStatus === 'paid';
  const isMandatoryPlatform = paymentState?.mandatoryPlatformPay === true;
  // Follow the rider's server-selected mode until the captain manually overrides it.
  // Never allow cash when the server marks this ride as mandatory platform pay.
  const rawSelectedMode: CaptainPaymentMode | null =
    !manualOverride && riderSelectedMode && !isPaid ? riderSelectedMode : explicitMode;
  const selectedMode: CaptainPaymentMode | null =
    isMandatoryPlatform && rawSelectedMode === 'cash' ? 'online' : rawSelectedMode;
  const amountDue = paymentState?.amountPaise ?? paymentState?.lockedFarePaise ?? lockedFarePaise;
  const fareText = typeof amountDue === 'number' ? formatInrPaise(amountDue) : 'Locked fare';
  const qr = paymentState?.qr;
  const qrPayload = qr?.upiUri || qr?.qrPayload || '';
  const qrExpired = isQrExpired(qr?.expiresAt, nowMs);

  // Tick countdown every second while QR is displayed and unpaid.
  useEffect(() => {
    if (selectedMode !== 'company_qr' || isPaid || !qr?.expiresAt) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [selectedMode, isPaid, qr?.expiresAt]);

  // Single-shot alert when server confirms payment paid.
  useEffect(() => {
    if (
      shouldPlayRiderPaymentChime({
        status: effectiveStatus,
        paymentMode: paymentState?.paymentMode ?? selectedMode,
        alreadyPlayed: chimePlayedRef.current,
      })
    ) {
      chimePlayedRef.current = true;
      void playAlert('payment_received', {
        amountPaise: typeof amountDue === 'number' ? amountDue : undefined,
        modeLabel: modeLabel(paymentState?.paymentMode ?? selectedMode ?? 'online'),
      });
    }
  }, [effectiveStatus, paymentState?.paymentMode, selectedMode, amountDue]);

  // Single-shot warning per ride when server enforces mandatory online platform pay.
  useEffect(() => {
    if (!rideId || !isMandatoryPlatform || isPaid) return;
    if (mandatoryAlertedRideRef.current === rideId) return;
    mandatoryAlertedRideRef.current = rideId;
    void playAlert('mandatory_online_warn');
  }, [rideId, isMandatoryPlatform, isPaid]);

  useEffect(() => {
    if (isPaid) onPaid?.();
  }, [isPaid, onPaid]);

  // Always fetch GET payment status on mount (even if !paymentState or cash mode)
  // so mandatoryPlatformPay is discovered immediately, then poll while unpaid.
  const pollIntervalMs = Math.max(
    4000,
    clampPollIntervalMs(paymentState?.pollIntervalMs ?? paymentState?.pollAfterMs),
  );
  useEffect(() => {
    if (!rideId || isPaid) return;
    let cancelled = false;
    const fetchStatus = async () => {
      try {
        const res = await api<PaymentModeResponse>(`/rider/rides/${rideId}/payment`);
        if (!cancelled && res) {
          setPollError(null);
          setPaymentState((prev) => ({
            ...prev,
            ...res,
            status: res.status ?? res.paymentStatus ?? prev?.status,
            paymentStatus: res.paymentStatus ?? res.status ?? prev?.paymentStatus,
            paymentMode: res.paymentMode ?? res.mode ?? prev?.paymentMode,
            amountPaise: res.amountPaise ?? prev?.amountPaise,
            qr: res.qr ?? prev?.qr,
          }));
        }
      } catch (err: any) {
        if (!cancelled) {
          setPollError(err?.message || 'Status check delayed; retrying…');
        }
      }
    };
    void fetchStatus();
    if (selectedMode === 'company_qr' && qrExpired) {
      return () => {
        cancelled = true;
      };
    }
    const timer = setInterval(() => {
      void fetchStatus();
    }, pollIntervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [rideId, isPaid, selectedMode, qrExpired, pollIntervalMs]);

  const selectModeMutation = useMutation({
    mutationFn: async (mode: CaptainPaymentMode) => {
      const modeRes = await api<PaymentModeResponse>(`/rider/rides/${rideId}/payment-mode`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { mode },
      });
      if (mode === 'company_qr') {
        const qrRes = await api<PaymentModeResponse>(`/rider/rides/${rideId}/payment-qr`, {
          method: 'POST',
          idempotencyKey: newIdempotencyKey(),
          body: {},
        });
        return { ...modeRes, ...qrRes, qr: qrRes.qr ?? modeRes.qr };
      }
      return modeRes;
    },
    onSuccess: (res, mode) => {
      setActionError(null);
      setPollError(null);
      setManualOverride(true);
      setExplicitMode(mode);
      setPaymentState(res);
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const selectModeMutate = selectModeMutation.mutate;

  // Auto-generate QR or sync Platform strictly ONCE when rider pre-selected it.
  useEffect(() => {
    if (!rideId || isPaid || !riderSelectedMode) return;
    if (autoSyncedModeRef.current === riderSelectedMode) return;
    if (riderSelectedMode === 'company_qr' && !qr?.qrId) {
      autoSyncedModeRef.current = riderSelectedMode;
      selectModeMutate('company_qr');
    } else if (riderSelectedMode === 'online' && !paymentState) {
      autoSyncedModeRef.current = riderSelectedMode;
      selectModeMutate('online');
    } else if (riderSelectedMode === 'cash') {
      autoSyncedModeRef.current = 'cash';
    }
  }, [rideId, isPaid, riderSelectedMode, qr?.qrId, paymentState, selectModeMutate]);

  const regenerateQrMutation = useMutation({
    mutationFn: () =>
      api<PaymentModeResponse>(`/rider/rides/${rideId}/payment-qr`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: (res) => {
      setActionError(null);
      setPaymentState((prev) => ({ ...prev, ...res, qr: res.qr ?? prev?.qr }));
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const cashMutation = useMutation({
    mutationFn: async () => {
      // Ensure backend mode is synced to cash before recording cash collected.
      await api<PaymentModeResponse>(`/rider/rides/${rideId}/payment-mode`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { mode: 'cash' },
      });
      return api<PaymentModeResponse>(`/rider/rides/${rideId}/cash-collected`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: cashNote.trim() ? { note: cashNote.trim().slice(0, 300) } : {},
      });
    },
    onSuccess: (res) => {
      setConfirmKind(null);
      setActionError(null);
      setPaymentState({ ...res, paymentMode: 'cash', status: 'paid' });
    },
    onError: (err: Error) => {
      setConfirmKind(null);
      setActionError(err.message);
    },
  });

  const nsfCarryOverMutation = useMutation({
    mutationFn: () =>
      api<PaymentModeResponse>(`/rider/rides/${rideId}/nsf-carry-over`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: (res) => {
      setActionError(null);
      setPaymentState((prev) => ({ ...prev, ...res, qr: res.qr ?? prev?.qr }));
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const rateCustomerMutation = useMutation({
    mutationFn: () =>
      api(`/rider/rides/${rideId}/rate-customer`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          rating: custRating,
          tags: custTags,
          ...(custComment.trim() ? { comment: custComment.trim().slice(0, 500) } : {}),
        },
      }),
    onSuccess: () => {
      setCustRateErr(null);
      setCustRated(true);
      qc.setQueryData(['captain-active-ride'], null);
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
      void qc.invalidateQueries({ queryKey: ['captain-me'] });
      if (rateRedirectTimerRef.current) clearTimeout(rateRedirectTimerRef.current);
      rateRedirectTimerRef.current = setTimeout(() => {
        router.replace('/(tabs)/home');
      }, 650);
    },
    onError: (err: Error) => {
      if (/already been rated|CUSTOMER_ALREADY_RATED/i.test(err.message)) {
        setCustRated(true);
        setCustRateErr(null);
        qc.setQueryData(['captain-active-ride'], null);
        void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
        setTimeout(() => {
          router.replace('/(tabs)/home');
        }, 500);
        return;
      }
      setCustRateErr(err.message);
    },
  });

  const handleSelectMode = (mode: CaptainPaymentMode) => {
    setManualOverride(true);
    setActionError(null);
    if (mode === 'cash') {
      setExplicitMode('cash');
      void api<PaymentModeResponse>(`/rider/rides/${rideId}/payment-mode`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { mode: 'cash' },
      }).catch(() => {});
      return;
    }
    selectModeMutation.mutate(mode);
  };

  const toggleCustTag = (tag: string) => {
    setCustTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const dropOffBanner = isPaid
    ? null
    : buildDropOffBanner({
        bookingPaymentMode: paymentState?.bookingPaymentMode ?? rideSplit?.bookingPaymentMode,
        split: paymentState?.split ?? rideSplit?.split,
        companyCollectPaise: paymentState?.companyCollectPaise ?? rideSplit?.companyCollectPaise,
        pilotDirectPaise: paymentState?.pilotDirectPaise ?? rideSplit?.pilotDirectPaise,
        pilotWalletCreditPaise:
          paymentState?.pilotWalletCreditPaise ?? rideSplit?.pilotWalletCreditPaise,
        companyShareStatus: paymentState?.companyShareStatus ?? rideSplit?.companyShareStatus,
        status: paymentState?.status ?? paymentState?.paymentStatus ?? rideSplit?.status,
        paymentStatus: rideSplit?.paymentStatus,
        amountDuePaise: paymentState?.amountDuePaise ?? rideSplit?.amountDuePaise,
        nsfRecovery: paymentState?.nsfRecovery ?? rideSplit?.nsfRecovery,
        nsfCarryOver: paymentState?.nsfCarryOver ?? rideSplit?.nsfCarryOver,
        paymentMode: paymentState?.paymentMode ?? rideSplit?.paymentMode,
      });

  if (isPaid) {
    const paidMode = paymentState?.paymentMode ?? selectedMode ?? 'online';
    return (
      <View style={styles.paidWrap} accessibilityLiveRegion="polite">
        <PaymentReceivedOverlay
          visible={!celebrationDismissed}
          eyebrow="PAYMENT RECEIVED"
          amountText={fareText}
          subtitle={`Via ${modeLabel(paidMode)} · Credited to your Kwiqdo Wallet`}
          primaryLabel="Rate Customer & Receipt"
          autoRedirectSec={4}
          onPrimary={() => setCelebrationDismissed(true)}
        />
        <View style={styles.paidCard}>
          <PaymentConfetti />
          <View style={styles.paidRow}>
            <View style={styles.paidIconWrap}>
              <CheckCircle2 color={p.primary} size={24} strokeWidth={2.5} />
            </View>
            <View style={styles.paidCopy}>
              <Text style={styles.paidEyebrow}>RIDE SUMMARY · VERIFIED</Text>
              <Text style={styles.paidAmount}>
                {fareText} · {modeLabel(paidMode)}
              </Text>
            </View>
          </View>
          <View style={styles.summaryGrid}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Order ID</Text>
              <Text style={styles.summaryMono} numberOfLines={1} selectable>{rideId}</Text>
            </View>
            {vehicleClass ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Vehicle</Text>
                <Text style={styles.summaryVal}>{vehicleClass.replace(/_/g, ' ').toUpperCase()}</Text>
              </View>
            ) : null}
            {typeof distanceKm === 'number' || typeof durationMin === 'number' ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Trip</Text>
                <Text style={styles.summaryVal}>
                  {typeof distanceKm === 'number' ? `${distanceKm.toFixed(1)} km` : ''}
                  {typeof distanceKm === 'number' && typeof durationMin === 'number' ? ' · ' : ''}
                  {typeof durationMin === 'number' ? `${Math.round(durationMin)} min` : ''}
                </Text>
              </View>
            ) : null}
            {pickupLabel ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Pickup</Text>
                <Text style={styles.summaryVal} numberOfLines={1}>{pickupLabel}</Text>
              </View>
            ) : null}
            {dropLabel ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Drop</Text>
                <Text style={styles.summaryVal} numberOfLines={1}>{dropLabel}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.paidMeta}>Saved to your Kwiqdo ledger for future tracking.</Text>
        </View>

        {/* Two-way Review: Captain rates Customer */}
        <View style={styles.card}>
          <View style={styles.rateHead}>
            <View>
              <Text style={styles.rateTitle}>Rate your customer</Text>
              <Text style={styles.rateSubtitle}>{customerSentiment(custRating)}</Text>
            </View>
            <View style={styles.rateBadge}>
              <Text style={styles.rateScore}>{custRating}.0 ★</Text>
            </View>
          </View>
          <View style={styles.starRow}>
            {[1, 2, 3, 4, 5].map((star) => {
              const active = custRating >= star;
              return (
                <Pressable
                  key={star}
                  accessibilityRole="button"
                  accessibilityLabel={`Rate customer ${star} stars`}
                  disabled={custRated}
                  onPress={() => {
                    const prevPos = custRating >= 4;
                    const nextPos = star >= 4;
                    setCustRating(star);
                    if (prevPos !== nextPos) setCustTags([]);
                  }}
                  style={[styles.starBtn, active && styles.starBtnActive]}
                >
                  <Star
                    color={active ? '#F59E0B' : '#CBD5E1'}
                    fill={active ? '#F59E0B' : 'transparent'}
                    size={16}
                    strokeWidth={2}
                  />
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.tagPrompt}>
            {custRating >= 4 ? 'What went well?' : 'What went wrong?'}
          </Text>
          <View style={styles.chipWrap}>
            {(custRating >= 4 ? CUSTOMER_POSITIVE_TAGS : CUSTOMER_IMPROVEMENT_TAGS).map((tag) => {
              const active = custTags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  disabled={custRated}
                  onPress={() => toggleCustTag(tag)}
                  style={[
                    styles.tagChip,
                    active && (custRating >= 4 ? styles.tagChipActive : styles.tagChipWarn),
                  ]}
                >
                  <Text style={[styles.tagText, active && styles.tagTextActive]}>{tag}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.commentWrap}>
            <TextInput
              editable={!custRated}
              placeholder={
                custRating >= 4
                  ? 'Add a quick note (optional)'
                  : 'Tell us what could be improved (optional)'
              }
              placeholderTextColor={p.outline}
              maxLength={500}
              multiline
              value={custComment}
              onChangeText={setCustComment}
              style={styles.commentInput}
            />
            <Text style={styles.charCount}>{custComment.length}/500</Text>
          </View>
          {custRateErr ? <Text style={styles.error}>{custRateErr}</Text> : null}
          <Pressable
            accessibilityRole="button"
            disabled={custRated || rateCustomerMutation.isPending}
            onPress={() => rateCustomerMutation.mutate()}
            style={({ pressed }) => [
              styles.cta,
              custRated && styles.ctaSaved,
              pressed && styles.pressed,
            ]}
          >
            {rateCustomerMutation.isPending ? (
              <ActivityIndicator color={p.onPrimary} size="small" />
            ) : (
              <Text style={styles.ctaText}>
                {custRated ? 'Customer Rated ✓' : 'Submit Customer Rating'}
              </Text>
            )}
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            qc.setQueryData(['captain-active-ride'], null);
            void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
            router.replace('/(tabs)/home');
          }}
          style={({ pressed }) => [styles.secondaryBtnWide, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>Back to Dashboard</Text>
          <ArrowRight color={p.primary} size={15} strokeWidth={2.4} />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      {dropOffBanner ? (
        <DropOffPaymentBanner
          banner={dropOffBanner}
          busy={
            selectModeMutation.isPending ||
            cashMutation.isPending ||
            nsfCarryOverMutation.isPending
          }
          carryOverLogged={paymentState?.nsfCarryOver?.logged === true}
          onConfirmCashUpI={
            isMandatoryPlatform || cashBlock.disabled
              ? undefined
              : () => {
                  setActionError(null);
                  cashMutation.mutate();
                }
          }
          onRetryLink={() => {
            setActionError(null);
            handleSelectMode(selectedMode === 'company_qr' ? 'company_qr' : 'online');
          }}
          onLogNsfCarryOver={() => {
            setActionError(null);
            nsfCarryOverMutation.mutate();
          }}
        />
      ) : null}
      {/* Compact Hero Fare Header */}
      <View style={styles.heroHeader}>
        <View style={styles.heroCopy}>
          <Text style={styles.eyebrow}>COLLECT FARE</Text>
          <Text style={styles.amount}>{fareText}</Text>
        </View>
        {riderSelectedMode ? (
          <View style={styles.riderChip}>
            <Text style={styles.riderChipLabel}>RIDER CHOSE</Text>
            <Text style={styles.riderChipValue}>{modeLabel(riderSelectedMode).toUpperCase()}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.guardRow}>
        <ShieldCheck color={p.primary} size={13} strokeWidth={2.4} />
        <Text style={styles.hint} numberOfLines={1}>Server-locked fare · No personal QR</Text>
      </View>

      {cashBlock.reasons.length > 0 ? (
        <View style={styles.warnBox}>
          <AlertTriangle color="#92400E" size={14} strokeWidth={2.3} />
          <View style={styles.warnCopy}>
            {cashBlock.reasons.map((reason) => (
              <Text key={reason} style={styles.warnText}>{reason}</Text>
            ))}
          </View>
        </View>
      ) : null}

      {paymentState?.personalQrWarning ? (
        <Text style={styles.warnText}>{paymentState.personalQrWarning}</Text>
      ) : null}

      {/* Compact Inline Segmented Switcher */}
      {paymentState?.mandatoryPlatformPay === true ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>
            Mandatory Platform Payment trip — Cash is disabled. Collect via UPI QR or Platform online.
          </Text>
        </View>
      ) : null}
      <View style={styles.segmentRow}>
        {(
          (paymentState?.mandatoryPlatformPay === true
            ? [
                { key: 'company_qr', label: 'UPI QR', Icon: QrCode, disabled: false },
                { key: 'online', label: 'Platform', Icon: Smartphone, disabled: false },
              ]
            : [
                { key: 'cash', label: 'Cash', Icon: Banknote, disabled: cashBlock.disabled },
                { key: 'company_qr', label: 'UPI QR', Icon: QrCode, disabled: false },
                { key: 'online', label: 'Platform', Icon: Smartphone, disabled: false },
              ]) as readonly { key: CaptainPaymentMode; label: string; Icon: any; disabled: boolean }[]
        ).map(({ key, label, Icon, disabled }) => {
          const active = selectedMode === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled }}
              disabled={disabled || selectModeMutation.isPending}
              onPress={() => handleSelectMode(key)}
              style={({ pressed }) => [
                styles.segmentBtn,
                active && styles.segmentBtnActive,
                disabled && styles.disabled,
                pressed && !disabled && styles.pressed,
              ]}
            >
              <Icon
                color={active ? p.onPrimary : p.onSurfaceVariant}
                size={15}
                strokeWidth={2.3}
              />
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.divider} />

      {!selectedMode ? (
        <Text style={styles.meta}>Select how the rider is paying to complete this trip.</Text>
      ) : null}

      {selectedMode === 'cash' ? (
        <View style={styles.panelStack}>
          <Text style={styles.meta}>
            Collect exact <Text style={styles.boldInline}>{fareText}</Text> in cash, then confirm below.
          </Text>
          <TextInput
            accessibilityLabel="Optional cash collection note"
            placeholder="Optional note (e.g. exact change given)"
            placeholderTextColor={p.outline}
            maxLength={300}
            value={cashNote}
            onChangeText={setCashNote}
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            disabled={cashMutation.isPending || cashBlock.disabled}
            onPress={() => setConfirmKind('cash')}
            style={({ pressed }) => [
              styles.cta,
              (cashMutation.isPending || cashBlock.disabled) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <CheckCircle2 color={p.onPrimary} size={16} strokeWidth={2.4} />
            <Text style={styles.ctaText}>Confirm Cash Received</Text>
          </Pressable>
        </View>
      ) : null}

      {selectedMode === 'company_qr' ? (
        <View style={styles.panelStack}>
          <View style={styles.qrCard}>
            <View style={styles.qrTopRow}>
              <Text style={styles.qrId} numberOfLines={1}>
                {qr?.qrId || 'Generating dynamic QR…'}
              </Text>
              <View style={[styles.statusChip, qrExpired && styles.statusChipWarn]}>
                <Text style={[styles.statusChipText, qrExpired && styles.statusChipTextWarn]}>
                  {qrExpired
                    ? 'EXPIRED'
                    : qr?.expiresAt
                      ? formatCountdown(qr.expiresAt, nowMs)
                      : 'ACTIVE'}
                </Text>
              </View>
            </View>
            <View style={styles.qrCenter}>
              {qrPayload ? (
                <UpiQrCode value={qrPayload} size={168} />
              ) : (
                <View style={styles.qrPlaceholder}>
                  <ActivityIndicator color={p.primary} />
                  <Text style={styles.hint}>Loading QR…</Text>
                </View>
              )}
              <Text style={styles.qrScanHint}>Customer scans for exact {fareText}</Text>
            </View>
          </View>
          <View style={styles.qrActionsRow}>
            <View style={styles.listeningRow}>
              <ActivityIndicator size="small" color={p.primary} />
              <Text style={styles.listeningText}>Waiting for UPI confirmation…</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={regenerateQrMutation.isPending}
              onPress={() => setConfirmKind('upi')}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <RefreshCw color={p.primary} size={14} strokeWidth={2.3} />
              <Text style={styles.secondaryText}>New QR</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {selectedMode === 'online' ? (
        <View style={styles.panelStack}>
          <View style={styles.listeningBox}>
            <ActivityIndicator size="small" color={p.primary} />
            <Text style={styles.meta}>
              Platform (Razorpay / UPI) selected. Rider sees <Text style={styles.boldInline}>Scan QR</Text> and{' '}
              <Text style={styles.boldInline}>Pay Directly</Text> options now.
            </Text>
          </View>
        </View>
      ) : null}

      {pollError ? <Text style={styles.hint}>{pollError}</Text> : null}
      {actionError ? <Text style={styles.error}>{actionError}</Text> : null}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/(tabs)/earnings')}
        style={styles.ledgerLink}
      >
        <Text style={styles.link}>Dues auto-offset & ledger</Text>
        <ArrowRight color={p.primary} size={13} strokeWidth={2.4} />
      </Pressable>

      {/* Modern Confirmation Modal (Cash / UPI QR) */}
      <Modal
        visible={confirmKind !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmKind(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <View style={styles.modalIcon}>
                {confirmKind === 'cash' ? (
                  <Banknote color={p.primary} size={22} strokeWidth={2.3} />
                ) : (
                  <QrCode color={p.primary} size={22} strokeWidth={2.3} />
                )}
              </View>
              <Pressable
                accessibilityLabel="Close confirmation"
                onPress={() => setConfirmKind(null)}
                hitSlop={8}
              >
                <X color={p.onSurfaceVariant} size={20} strokeWidth={2.3} />
              </Pressable>
            </View>
            <Text style={styles.modalTitle}>
              {confirmKind === 'cash' ? 'Confirm Cash Collected?' : 'Generate Fresh UPI QR?'}
            </Text>
            <Text style={styles.modalBody}>
              {confirmKind === 'cash'
                ? `Only confirm after receiving the exact locked fare of ${fareText} in cash. This completes the ride and updates your ledger.`
                : `This invalidates the current QR code and creates a new company dynamic UPI QR for ${fareText}.`}
            </Text>
            <View style={styles.modalFareRow}>
              <Text style={styles.modalFareLabel}>Locked fare</Text>
              <Text style={styles.modalFareVal}>{fareText}</Text>
            </View>
            <View style={styles.modalBtnRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmKind(null)}
                style={[styles.modalBtn, styles.modalCancelBtn]}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={cashMutation.isPending || regenerateQrMutation.isPending}
                onPress={() => {
                  if (confirmKind === 'cash') {
                    cashMutation.mutate();
                  } else {
                    setConfirmKind(null);
                    regenerateQrMutation.mutate();
                  }
                }}
                style={[styles.modalBtn, styles.modalConfirmBtn]}
              >
                {cashMutation.isPending ? (
                  <ActivityIndicator color={p.onPrimary} size="small" />
                ) : (
                  <Text style={styles.modalConfirmText}>
                    {confirmKind === 'cash' ? 'Yes, Received' : 'Regenerate'}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
  paidWrap: { gap: 8 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E3EAE5',
    padding: 11,
    gap: 6,
    ...elevation.floating,
  },
  heroHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  heroCopy: { gap: 1 },
  eyebrow: { fontFamily: fonts.bold, fontSize: 9.5, color: p.onSurfaceVariant, letterSpacing: 0.8 },
  amount: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    lineHeight: 30,
    color: p.primary,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  riderChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 5,
    alignItems: 'flex-end',
  },
  riderChipLabel: { fontFamily: fonts.semibold, fontSize: 9, color: '#065F46', letterSpacing: 0.5 },
  riderChipValue: { fontFamily: fonts.extrabold, fontSize: 11.5, color: p.primary },
  guardRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  hint: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 15, flex: 1 },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FDE68A',
    padding: 8,
  },
  warnCopy: { flex: 1, gap: 1 },
  warnText: { fontFamily: fonts.medium, fontSize: 11.5, color: '#92400E', lineHeight: 15 },
  segmentRow: { flexDirection: 'row', gap: 6 },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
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
  divider: { height: 1, backgroundColor: '#EDF2EE' },
  panelStack: { gap: 8 },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: p.onSurfaceVariant, lineHeight: 18, flex: 1 },
  boldInline: { fontFamily: fonts.bold, color: p.onBackground },
  qrCard: {
    backgroundColor: '#F4F8F5',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE4DE',
    padding: 12,
    gap: 8,
  },
  qrTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  qrId: { fontFamily: fonts.bold, fontSize: 12, color: p.primary, flex: 1 },
  qrCenter: { alignItems: 'center', gap: 6 },
  qrPlaceholder: { width: 168, height: 168, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: 6 },
  qrScanHint: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurface },
  statusChip: { backgroundColor: '#ECFDF5', borderRadius: radii.full, paddingHorizontal: 8, paddingVertical: 2 },
  statusChipWarn: { backgroundColor: '#FEF3C7' },
  statusChipText: { fontFamily: fonts.bold, fontSize: 10, color: p.primary, fontVariant: ['tabular-nums'] },
  statusChipTextWarn: { color: '#92400E' },
  qrActionsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  listeningRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  listeningText: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  listeningBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  input: {
    fontFamily: fonts.medium,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#F4F8F5',
    borderWidth: 1,
    borderColor: '#D6E0D9',
    paddingHorizontal: 10,
    fontSize: 12.5,
    color: p.onSurface,
  },
  cta: {
    height: 42,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  ctaSaved: { backgroundColor: '#047857' },
  ctaText: { fontFamily: fonts.bold, fontSize: 13, color: p.onPrimary },
  secondaryBtn: {
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: p.primary,
    backgroundColor: p.surfaceContainerLowest,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
  },
  secondaryBtnWide: {
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: p.primary,
    backgroundColor: p.surfaceContainerLowest,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  secondaryText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  paidCard: {
    backgroundColor: '#ECFDF5',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 11,
    gap: 6,
  },
  paidRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  paidIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paidCopy: { flex: 1, gap: 1 },
  paidEyebrow: { fontFamily: fonts.bold, fontSize: 9.5, color: p.primary, letterSpacing: 0.8 },
  paidAmount: { fontFamily: fonts.extrabold, fontSize: 17.5, color: p.onBackground, fontVariant: ['tabular-nums'] },
  paidMeta: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  summaryGrid: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    padding: 8,
    gap: 4,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  summaryLabel: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  summaryVal: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onBackground, flex: 1, textAlign: 'right' },
  summaryMono: { fontFamily: fonts.bold, fontSize: 10.5, color: p.primary, flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  rateHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  rateTitle: { fontFamily: fonts.extrabold, fontSize: 14, color: p.onBackground },
  rateSubtitle: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  rateBadge: { backgroundColor: '#ECFDF5', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  rateScore: { fontFamily: fonts.extrabold, fontSize: 11.5, color: p.primary, fontVariant: ['tabular-nums'] },
  tagPrompt: { fontFamily: fonts.bold, fontSize: 11, color: p.onSurfaceVariant },
  starRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  starBtn: { flex: 1, height: 30, borderRadius: 7, backgroundColor: '#F4F8F5', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E3EAE5' },
  starBtnActive: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tagChip: { borderRadius: 7, borderWidth: 1, borderColor: '#D6E0D9', backgroundColor: '#F4F8F5', paddingHorizontal: 7, paddingVertical: 3.5 },
  tagChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  tagChipWarn: { backgroundColor: '#B45309', borderColor: '#B45309' },
  tagText: { fontFamily: fonts.semibold, fontSize: 10.5, color: p.onSurface },
  tagTextActive: { color: p.onPrimary },
  commentWrap: { gap: 2 },
  commentInput: {
    fontFamily: fonts.medium,
    minHeight: 42,
    maxHeight: 76,
    borderRadius: 8,
    backgroundColor: '#F4F8F5',
    borderWidth: 1,
    borderColor: '#D6E0D9',
    paddingHorizontal: 9,
    paddingVertical: 7,
    fontSize: 12,
    color: p.onSurface,
    textAlignVertical: 'top',
  },
  charCount: { fontFamily: fonts.medium, fontSize: 10.5, color: p.outline, alignSelf: 'flex-end' },
  error: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error },
  ledgerLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingTop: 2 },
  link: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  disabled: { opacity: 0.45 },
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
  modalIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#ECFDF5', alignItems: 'center', justifyContent: 'center' },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  modalBody: { fontFamily: fonts.regular, fontSize: 13.5, color: p.onSurfaceVariant, lineHeight: 19 },
  modalFareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F4F8F5',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modalFareLabel: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.onSurfaceVariant },
  modalFareVal: { fontFamily: fonts.extrabold, fontSize: 17, color: p.primary, fontVariant: ['tabular-nums'] },
  modalBtnRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  modalBtn: { flex: 1, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  modalCancelBtn: { backgroundColor: '#F0F5F0' },
  modalCancelText: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface },
  modalConfirmBtn: { backgroundColor: p.primary },
  modalConfirmText: { fontFamily: fonts.bold, fontSize: 14, color: p.onPrimary },
});
