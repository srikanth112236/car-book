import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Receipt,
  RotateCcw,
  Share2,
  Sparkles,
  Star,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../../api/client';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { FareBreakdownLink } from '../../../components/fare/FareSlabBreakdown';
import { RidePaymentSplitSummary } from '../../../components/fare/RidePaymentSplitSummary';
import { ASSETS_3D } from '../../../constants/assets3d';
import { useRewardsSnapshotQuery } from '../../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../../hooks/useRewardsSync';
import { fareDiscountLabel, fareTotals } from '../../../lib/ride-payment-view';
import { useI18n } from '../../../lib/i18n';
import {
  discountProgress,
  formatSavingsAmount,
  monthlySavedTotalPaise,
  walletSummary,
  type CustomerRewardsView,
} from '../../../lib/savings-view';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../../theme/tokens';

const p = colors.light;

type ReceiptLineItem = {
  code?: string;
  label: string;
  amountPaise: number;
};

type RideReceipt = {
  receiptId?: string;
  rideId: string;
  invoiceNumber?: string;
  issuedAt?: string;
  paidAt?: string;
  mode?: string;
  paymentMode?: string;
  paymentStatus?: string;
  rideStatus?: string;
  totalPaise?: number;
  totalChargePaise?: number;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  amountPaidPaise?: number;
  amountDuePaise?: number;
  taxPaise?: number;
  platformFeePaise?: number;
  gstNumber?: string;
  paymentReference?: string;
  paymentId?: string;
  provider?: string;
  lineItems?: ReceiptLineItem[];
  fareBreakdown?: Record<string, any>;
  bookingPaymentMode?: string;
  split?: Record<string, any> | null;
  companyCollectPaise?: number;
  pilotDirectPaise?: number;
  pilotWalletCreditPaise?: number;
  companyShareStatus?: string;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  savingsLines?: ReceiptLineItem[];
  disclosure?: string;
};

const DISPUTE_REASONS = [
  'overcharged',
  'wrong_route',
  'payment_issue',
  'driver_conduct',
  'other',
] as const;

const POSITIVE_TAGS = [
  'Smooth driving',
  'Polite pilot',
  'Clean vehicle',
  'On time',
  'Best route',
  'Great AC / comfort',
] as const;

const IMPROVEMENT_TAGS = [
  'Late pickup',
  'Rash driving',
  'Unclean vehicle',
  'Wrong route',
  'Rude behaviour',
  'Payment hassle',
] as const;

function rideSentiment(stars: number): string {
  if (stars >= 5) return 'Exceptional ride';
  if (stars === 4) return 'Great experience';
  if (stars === 3) return 'Okay — can improve';
  if (stars === 2) return 'Below expectations';
  return 'Poor experience';
}

export default function CustomerReceiptScreen() {
  const { t } = useI18n();
  const { rideId, from } = useLocalSearchParams<{ rideId: string; from?: string }>();
  const qc = useQueryClient();
  const handleGoBack = () => {
    if (from === 'bookings') {
      router.replace('/(tabs)/bookings');
      return;
    }
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/(tabs)/bookings');
  };
  const [rating, setRating] = useState(5);
  const [selectedTags, setSelectedTags] = useState<string[]>(['Smooth driving']);
  const [feedback, setFeedback] = useState('');
  const [ratingSaved, setRatingSaved] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);

  const [showDispute, setShowDispute] = useState(false);
  const [reason, setReason] = useState<(typeof DISPUTE_REASONS)[number]>('payment_issue');
  const [description, setDescription] = useState('');
  const [disputeMsg, setDisputeMsg] = useState<string | null>(null);
  const [disputeErr, setDisputeErr] = useState<string | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const { data: receipt, isLoading, error } = useQuery({
    queryKey: ['ride-receipt', rideId],
    enabled: Boolean(rideId),
    queryFn: () => api<RideReceipt>(`/portal/rides/${rideId}/receipt`),
  });

  useRewardsSync('customer');
  const rewardsQuery = useRewardsSnapshotQuery<CustomerRewardsView>(
    ['customer-rewards'],
    () => api<CustomerRewardsView>('/portal/rewards'),
  );
  const rewards = rewardsQuery.data;
  const savedThisMonth = rewards?.discount
    ? discountProgress(rewards.discount).appliedThisMonthPaise
    : monthlySavedTotalPaise(rewards);
  const walletView = walletSummary(rewards?.wallet);
  const receiptSummary = fareTotals(receipt);
  const displayTotalPaise = receipt ? receiptSummary.totalPayablePaise : 0;
  const discountOnRide = receiptSummary.discountPaise;
  const discountLabel = fareDiscountLabel(receipt);

  const shareReceipt = async () => {
    if (!receipt) return;
    const raw = receipt as Record<string, any>;
    const pickupText = String(raw.pickupLabel || raw.pickup?.label || raw.pickup?.address || '').trim();
    const dropText = String(raw.dropLabel || raw.drop?.label || raw.drop?.address || '').trim();
    const ts = receipt.paidAt || receipt.issuedAt;
    const formattedDate =
      ts && Number.isFinite(new Date(ts).getTime())
        ? new Date(ts).toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short',
          })
        : '';
    const lines = [
      `Kwiqdo receipt ${receipt.invoiceNumber || receipt.receiptId || receipt.rideId}`,
      ...(formattedDate ? [`Date: ${formattedDate}`] : []),
      ...(pickupText ? [`Pickup: ${pickupText}`] : []),
      ...(dropText ? [`Drop: ${dropText}`] : []),
      `Total after discount: ${formatInrPaise(displayTotalPaise)}`,
      ...(discountOnRide > 0
        ? [`Discount: -${formatInrPaise(discountOnRide)} (${discountLabel})`]
        : []),
      ...(typeof receipt.taxPaise === 'number'
        ? [`GST / Tax: ${formatInrPaise(receipt.taxPaise)}`]
        : []),
      ...(receipt.paymentReference ? [`Payment ref: ${receipt.paymentReference}`] : []),
    ];
    await Share.share({
      title: 'Kwiqdo receipt',
      message: lines.join('\n'),
    }).catch(() => undefined);
  };

  const rateMutation = useMutation({
    mutationFn: () =>
      api(`/portal/rides/${rideId}/rate`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          rating,
          tags: selectedTags,
          ...(feedback.trim() ? { comment: feedback.trim().slice(0, 500) } : {}),
        },
      }),
    onSuccess: () => {
      setRatingError(null);
      setRatingSaved(true);
      qc.setQueryData(['customer-active-ride'], null);
      void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = setTimeout(() => {
        redirectTimerRef.current = null;
        handleGoBack();
      }, 650);
    },
    onError: (err: Error) => {
      if (/already been rated|RIDE_ALREADY_RATED/i.test(err.message)) {
        setRatingSaved(true);
        setRatingError(null);
        qc.setQueryData(['customer-active-ride'], null);
        void qc.invalidateQueries({ queryKey: ['customer-active-ride'] });
        if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = setTimeout(() => {
          redirectTimerRef.current = null;
          handleGoBack();
        }, 500);
        return;
      }
      setRatingError(err.message);
    },
  });

  const disputeMutation = useMutation({
    mutationFn: () =>
      api(`/portal/rides/${rideId}/dispute`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { reason, description: description.trim() },
      }),
    onSuccess: () => {
      setDisputeErr(null);
      setDisputeMsg('Dispute submitted. Support will review your server-verified receipt.');
      setShowDispute(false);
      setDescription('');
    },
    onError: (err: Error) => setDisputeErr(err.message),
  });

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('tripSummary')}
        subtitle={t('gstInvoice')}
        onBack={handleGoBack}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share receipt"
            onPress={() => void shareReceipt()}
            style={({ pressed }) => [styles.headerShareBtn, pressed && { opacity: 0.78 }]}
          >
            <Share2 color={p.primary} size={17} strokeWidth={2.3} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <View style={styles.card}>
            <ActivityIndicator color={p.primary} />
            <Text style={styles.meta}>Loading receipt…</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{(error as Error).message}</Text>
          </View>
        ) : null}

        {receipt ? (
          <Animated.View entering={FadeInDown.duration(340)} style={styles.heroCard}>
            {(() => {
              const rawMode = String(receipt.mode || receipt.paymentMode || 'online').toLowerCase();
              const modeText =
                rawMode === 'cash'
                  ? 'Cash'
                  : rawMode === 'company_qr'
                    ? 'UPI QR'
                    : rawMode === 'online'
                      ? 'Platform Pay'
                      : rawMode.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
              const fb = receipt.fareBreakdown || {};
              const fbItems: ReceiptLineItem[] = (receipt.lineItems && receipt.lineItems.length > 0)
                ? receipt.lineItems
                : [
                    ...(typeof fb.basePaise === 'number' ? [{ code: 'base', label: 'Base fare', amountPaise: fb.basePaise }] : []),
                    ...(typeof fb.distancePaise === 'number' ? [{ code: 'dist', label: 'Distance fare', amountPaise: fb.distancePaise }] : []),
                    ...(typeof fb.timePaise === 'number' ? [{ code: 'time', label: 'Time fare', amountPaise: fb.timePaise }] : []),
                    ...(typeof fb.waitingPaise === 'number' && fb.waitingPaise > 0 ? [{ code: 'wait', label: 'Waiting fee', amountPaise: fb.waitingPaise }] : []),
                    ...(typeof fb.taxPaise === 'number' && fb.taxPaise > 0 ? [{ code: 'tax', label: 'GST (included)', amountPaise: fb.taxPaise }] : []),
                    ...(typeof fb.platformFeePaise === 'number' && fb.platformFeePaise > 0 ? [{ code: 'fee', label: 'Platform fee', amountPaise: fb.platformFeePaise }] : []),
                  ];
              return (
                <>
                  <View style={styles.heroTop}>
                    <Image
                      source={ASSETS_3D.bonus.receiptInvoice}
                      style={{ width: 44, height: 44, borderRadius: 12 }}
                      contentFit="contain"
                    />
                    <View style={styles.invoicePill}>
                      <Receipt color="#A7F3D0" size={13} strokeWidth={2.3} />
                      <Text style={styles.invoicePillText} numberOfLines={1}>
                        {receipt.invoiceNumber || receipt.receiptId || receipt.rideId}
                      </Text>
                    </View>
                    <View style={styles.paidPill}>
                      <CheckCircle2 color="#047857" size={13} strokeWidth={2.5} />
                      <Text style={styles.paidPillText}>
                        {(receipt.paymentStatus || 'PAID').toUpperCase()}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.total}>{formatInrPaise(displayTotalPaise)}</Text>
                  <Text style={styles.heroMeta}>
                    Paid via {modeText}
                    {receipt.provider ? ` · ${receipt.provider.toUpperCase()}` : ''}
                    {receipt.gstNumber ? ` · GSTIN ${receipt.gstNumber}` : ''}
                  </Text>

                  <View style={styles.heroDivider} />

                  <View style={styles.linesBox}>
                    <View style={styles.lineRow}>
                      <Text style={styles.lineLabel}>Order ID</Text>
                      <Text style={styles.lineVal} selectable>{receipt.rideId || rideId}</Text>
                    </View>
                    {receipt.receiptId ? (
                      <View style={styles.lineRow}>
                        <Text style={styles.lineLabel}>Receipt ID</Text>
                        <Text style={styles.lineVal} selectable>{receipt.receiptId}</Text>
                      </View>
                    ) : null}
                    {receipt.paymentReference ? (
                      <View style={styles.lineRow}>
                        <Text style={styles.lineLabel}>Payment Ref</Text>
                        <Text style={styles.lineVal} selectable>{receipt.paymentReference}</Text>
                      </View>
                    ) : null}
                    {receipt.paidAt || receipt.issuedAt ? (
                      <View style={styles.lineRow}>
                        <Text style={styles.lineLabel}>Date & Time</Text>
                        <Text style={styles.lineVal}>
                          {new Date(receipt.paidAt || receipt.issuedAt || '').toLocaleString()}
                        </Text>
                      </View>
                    ) : null}
                    {fbItems.map((item, idx) => (
                      <View key={item.code || `${item.label}-${idx}`} style={styles.lineRow}>
                        <Text style={styles.lineLabel}>{item.label}</Text>
                        <Text style={styles.lineVal}>{formatInrPaise(item.amountPaise)}</Text>
                      </View>
                    ))}
                    {discountOnRide > 0 ? (
                      <>
                        <View style={styles.lineRow}>
                          <Text style={styles.lineLabel}>Fare before discount</Text>
                          <Text style={styles.lineVal}>
                            {formatInrPaise(
                              receipt.fareBeforeDiscountPaise ??
                                receipt.totalChargePaise ??
                                receiptSummary.fareBeforeDiscountPaise,
                            )}
                          </Text>
                        </View>
                        {(Array.isArray(receipt.savingsLines) && receipt.savingsLines.length > 0
                          ? receipt.savingsLines
                          : [
                              {
                                code: 'RIDE_DISCOUNT',
                                label: receipt.discountRuleLabel || 'Ride discount applied',
                                amountPaise: discountOnRide,
                              },
                            ]
                        ).map((line, idx) => (
                          <View key={`discount-${line.code || idx}`} style={styles.lineRow}>
                            <Text style={styles.lineLabel}>
                              {line.label || 'Ride discount applied'}
                            </Text>
                            <Text style={styles.lineValCashback}>
                              -{formatInrPaise(line.amountPaise ?? 0)}
                            </Text>
                          </View>
                        ))}
                        <View style={styles.lineRow}>
                          <Text style={styles.lineLabel}>Total after discount</Text>
                          <Text style={styles.lineVal}>{formatInrPaise(displayTotalPaise)}</Text>
                        </View>
                      </>
                    ) : null}
                    {typeof receipt.taxPaise === 'number' && !fbItems.some((i) => i.code === 'tax') ? (
                      <View style={styles.lineRow}>
                        <Text style={styles.lineLabel}>GST (included)</Text>
                        <Text style={styles.lineVal}>{formatInrPaise(receipt.taxPaise)}</Text>
                      </View>
                    ) : null}
                  </View>

                  {receipt.disclosure ? (
                    <Text style={styles.disclosure}>{receipt.disclosure}</Text>
                  ) : null}
                </>
              );
            })()}
          </Animated.View>
        ) : null}

        {receipt ? (
          <RidePaymentSplitSummary
            source={{
              bookingPaymentMode: receipt.bookingPaymentMode,
              split: receipt.split ?? null,
              fareBreakdown: receipt.fareBreakdown,
              companyCollectPaise: receipt.companyCollectPaise,
              pilotDirectPaise: receipt.pilotDirectPaise,
              pilotWalletCreditPaise: receipt.pilotWalletCreditPaise,
              companyShareStatus: receipt.companyShareStatus,
              totalChargePaise: receipt.totalChargePaise ?? receipt.totalPaise,
              totalPayablePaise: displayTotalPaise,
              discountAppliedPaise: discountOnRide,
              amountPaidPaise: receipt.amountPaidPaise,
              paymentStatus: receipt.paymentStatus,
              status: receipt.paymentStatus,
            }}
            style={styles.splitSummary}
          />
        ) : null}

        {/* Compact single row: Fare & Slab · Rebook · Dispute */}
        {receipt ? (
          <View style={styles.quickActionRow}>
            <View style={styles.quickActionFlex}>
              <FareBreakdownLink
                compact
                label="Fare"
                fareBreakdown={receipt.fareBreakdown}
                totalPaise={displayTotalPaise}
                discountPaise={discountOnRide}
                discountLabel={discountOnRide > 0 ? discountLabel : undefined}
                fallbackRows={(receipt.lineItems ?? []).map((item) => ({
                  label: item.label || item.code || 'Charge',
                  amountPaise: item.amountPaise ?? 0,
                }))}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Rebook this route"
              onPress={() => router.push({ pathname: '/book', params: { repeat: 'last' } })}
              style={({ pressed }) => [styles.miniActionBtn, pressed && { opacity: 0.8 }]}
            >
              <RotateCcw color={p.primary} size={13} strokeWidth={2.3} />
              <Text style={styles.miniActionText}>Rebook</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dispute ride or fare"
              onPress={() => setShowDispute((v) => !v)}
              style={({ pressed }) => [styles.miniActionBtnWarn, pressed && { opacity: 0.8 }]}
            >
              <AlertTriangle color="#B45309" size={13} strokeWidth={2.3} />
              <Text style={styles.miniActionTextWarn}>Dispute</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Savings & cashback summary */}
        {rewards ? (
          <Animated.View entering={FadeInUp.delay(50).duration(280)} style={styles.savingsCard}>
            <View style={styles.savingsIconBox}>
              <Sparkles color="#047857" size={18} strokeWidth={2.3} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.savingsTitle}>Discounts &amp; savings</Text>
              <Text style={styles.savingsSub}>
                {discountOnRide > 0
                  ? `${formatSavingsAmount(discountOnRide)} discount used on this ride · `
                  : ''}
                {formatSavingsAmount(savedThisMonth)} saved this month
              </Text>
              {rewards.wallet ? (
                <Text style={styles.savingsMeta}>
                  Legacy cashback (read-only): {walletView.remainingLabel} · {walletView.nextRideLabel}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open savings and cashback"
              onPress={() => router.push('/rewards')}
              style={({ pressed }) => [styles.savingsLinkBtn, pressed && { opacity: 0.78 }]}
            >
              <ChevronRight color="#047857" size={18} strokeWidth={2.4} />
            </Pressable>
          </Animated.View>
        ) : null}

        {/* Interactive Captain Rating */}
        <Animated.View entering={FadeInUp.delay(80).duration(340)} style={styles.card}>
          <View style={styles.rateHead}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <Image
                source={ASSETS_3D.mascot.rating}
                style={{ width: 48, height: 48, borderRadius: 14 }}
                contentFit="contain"
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>Rate your pilot</Text>
                <Text style={styles.rateSubtitle}>{rideSentiment(rating)}</Text>
              </View>
            </View>
            <View style={styles.rateBadge}>
              <Text style={styles.rateScore}>{rating}.0 ★</Text>
            </View>
          </View>

          <View style={{ alignItems: 'center', marginBottom: 4 }}>
            <Image
              source={ASSETS_3D.bonus.starRatingGroup}
              style={{ width: 120, height: 42, borderRadius: 10 }}
              contentFit="contain"
            />
          </View>
          <View style={styles.starRow}>
            {[1, 2, 3, 4, 5].map((star) => {
              const active = rating >= star;
              return (
                <Pressable
                  key={star}
                  accessibilityRole="button"
                  accessibilityLabel={`Rate ${star} stars`}
                  disabled={ratingSaved}
                  onPress={() => {
                    const prevPos = rating >= 4;
                    const nextPos = star >= 4;
                    setRating(star);
                    setRatingSaved(false);
                    if (prevPos !== nextPos) setSelectedTags([]);
                  }}
                  style={[styles.starBtn, active && styles.starActive]}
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
            {rating >= 4 ? 'What stood out?' : 'What went wrong?'}
          </Text>
          <View style={styles.chipRow}>
            {(rating >= 4 ? POSITIVE_TAGS : IMPROVEMENT_TAGS).map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  disabled={ratingSaved}
                  onPress={() => toggleTag(tag)}
                  style={[
                    styles.tagChip,
                    active && (rating >= 4 ? styles.tagChipActive : styles.tagChipWarn),
                  ]}
                >
                  <Text style={[styles.tagText, active && styles.tagTextActive]}>{tag}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.commentWrap}>
            <TextInput
              accessibilityLabel="Feedback note"
              editable={!ratingSaved}
              placeholder={
                rating >= 4
                  ? 'Optional compliment for your pilot'
                  : 'Tell us what could be improved (optional)'
              }
              placeholderTextColor={p.outline}
              maxLength={500}
              value={feedback}
              onChangeText={setFeedback}
              multiline
              style={styles.input}
            />
            <Text style={styles.charCount}>{feedback.length}/500</Text>
          </View>

          {ratingError ? <Text style={styles.errorText}>{ratingError}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={ratingSaved || rateMutation.isPending}
            onPress={() => rateMutation.mutate()}
            style={[styles.cta, ratingSaved && styles.ctaSaved]}
          >
            {rateMutation.isPending ? (
              <ActivityIndicator color={p.onPrimary} size="small" />
            ) : (
              <Text style={styles.ctaText}>
                {ratingSaved ? 'Thanks for rating your ride ✓' : 'Submit Rating'}
              </Text>
            )}
          </Pressable>
        </Animated.View>

        {/* Expandable Dispute Form (toggled from Dispute / Report buttons) */}
        {showDispute || disputeMsg || disputeErr ? (
          <View style={styles.card}>
            {disputeMsg ? <Text style={styles.okText}>{disputeMsg}</Text> : null}
            {disputeErr ? <Text style={styles.errorText}>{disputeErr}</Text> : null}
            {showDispute ? (
              <View style={styles.disputeBox}>
                <Text style={styles.label}>Select Reason</Text>
                <View style={styles.chipRow}>
                  {DISPUTE_REASONS.map((r) => (
                    <Pressable
                      key={r}
                      accessibilityRole="button"
                      onPress={() => setReason(r)}
                      style={[styles.chip, reason === r && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, reason === r && styles.chipTextActive]}>
                        {r.replace(/_/g, ' ')}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  accessibilityLabel="Dispute description"
                  placeholder="Describe what happened (min 10 chars)"
                  placeholderTextColor={p.outline}
                  value={description}
                  onChangeText={setDescription}
                  multiline
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={disputeMutation.isPending || description.trim().length < 10}
                  onPress={() => disputeMutation.mutate()}
                  style={[
                    styles.cta,
                    (disputeMutation.isPending || description.trim().length < 10) && styles.disabled,
                  ]}
                >
                  <Text style={styles.ctaText}>
                    {disputeMutation.isPending ? 'Submitting…' : 'Submit Dispute'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Single compact bottom row: Report · Share · Done */}
        <View style={styles.bottomActionRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setShowDispute((v) => !v)}
            style={({ pressed }) => [styles.bottomBtnWarn, pressed && { opacity: 0.82 }]}
          >
            <AlertTriangle color="#B45309" size={14} strokeWidth={2.2} />
            <Text style={styles.bottomBtnWarnText}>Report</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share receipt summary"
            onPress={() => void shareReceipt()}
            style={({ pressed }) => [styles.bottomBtnOutline, pressed && { opacity: 0.82 }]}
          >
            <Share2 color={p.primary} size={14} strokeWidth={2.2} />
            <Text style={styles.bottomBtnOutlineText}>Share</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={handleGoBack}
            style={({ pressed }) => [styles.bottomBtnDone, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.bottomBtnDoneText}>
              {from === 'bookings' ? t('backToMyRides') : t('done')}
            </Text>
            <ArrowRight color="#FFFFFF" size={14} strokeWidth={2.4} />
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  splitSummary: { marginTop: 6, marginBottom: 4 },
  quickActionRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quickActionFlex: { flex: 1 },
  miniActionBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  miniActionText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  miniActionBtnWarn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  miniActionTextWarn: { fontFamily: fonts.bold, fontSize: 11.5, color: '#92400E' },
  bottomActionRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  bottomBtnWarn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  bottomBtnWarnText: { fontFamily: fonts.bold, fontSize: 12, color: '#92400E' },
  bottomBtnOutline: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  bottomBtnOutlineText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  bottomBtnDone: {
    flex: 1.25,
    minHeight: 38,
    borderRadius: 10,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  bottomBtnDoneText: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#FFFFFF' },
  rebookBtn: {
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 2,
  },
  rebookBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  container: { flex: 1, backgroundColor: '#F6FBF5' },
  headerShareBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { padding: 12, gap: 9, paddingBottom: 24 },
  heroCard: {
    backgroundColor: semantic.darkSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.24)',
    padding: 13,
    gap: 6,
    ...elevation.floating,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  invoicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(159, 253, 211, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.24)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  invoicePillText: { fontFamily: fonts.bold, color: p.onPrimaryContainer, fontSize: 11 },
  paidPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: p.onPrimaryContainer,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  paidPillText: { fontFamily: fonts.extrabold, color: semantic.darkSurface, fontSize: 10.5 },
  total: {
    fontFamily: fonts.extrabold,
    fontSize: 30,
    lineHeight: 34,
    letterSpacing: -0.6,
    color: p.onPrimary,
    fontVariant: ['tabular-nums'],
    marginTop: 1,
  },
  heroMeta: { fontFamily: fonts.medium, color: 'rgba(209, 250, 229, 0.85)', fontSize: 11.5 },
  heroDivider: { height: 1, backgroundColor: 'rgba(159, 253, 211, 0.18)', marginVertical: 2 },
  linesBox: { gap: 4 },
  lineRow: { flexDirection: 'row', justifyContent: 'space-between' },
  lineLabel: { fontFamily: fonts.medium, fontSize: 12, color: 'rgba(209, 250, 229, 0.86)' },
  lineVal: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onPrimary,
    fontVariant: ['tabular-nums'],
  },
  lineValCashback: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#A7F3D0',
    fontVariant: ['tabular-nums'],
  },
  savingsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 10,
  },
  savingsIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  savingsTitle: { fontFamily: fonts.extrabold, fontSize: 13, color: '#065F46' },
  savingsSub: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#047857', lineHeight: 15 },
  savingsMeta: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, marginTop: 1 },
  savingsLinkBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disclosure: { fontSize: 11, color: '#A7F3D0', marginTop: 2, lineHeight: 15 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8E3',
    ...elevation.floating,
  },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: radii.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  label: { fontSize: 12.5, fontWeight: '800', color: p.onSurface },
  meta: { fontSize: 13, color: p.onSurfaceVariant, fontWeight: '600' },
  rateHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: p.onSurface },
  rateSubtitle: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  rateBadge: { backgroundColor: '#ECFDF5', borderRadius: radii.full, paddingHorizontal: 10, paddingVertical: 4 },
  rateScore: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.primary, fontVariant: ['tabular-nums'] },
  tagPrompt: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurfaceVariant },
  tagChipWarn: { backgroundColor: '#FEF3C7', borderColor: '#D97706' },
  commentWrap: { gap: 3 },
  charCount: { fontFamily: fonts.medium, fontSize: 10.5, color: p.outline, alignSelf: 'flex-end' },
  starRow: { flexDirection: 'row', gap: 4 },
  starBtn: {
    flex: 1,
    height: 30,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#E2E8E3',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8FAF8',
  },
  starActive: { borderColor: '#F59E0B', backgroundColor: '#FFFBEB' },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: '#F1F6F3',
    borderWidth: 1,
    borderColor: '#DCE5DF',
  },
  tagChipActive: { backgroundColor: '#ECFDF5', borderColor: p.primary },
  tagText: { fontSize: 10.5, fontWeight: '700', color: p.onSurfaceVariant },
  tagTextActive: { color: p.primary, fontWeight: '800' },
  input: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: '#DCE5DF',
    borderRadius: 8,
    padding: 8,
    fontSize: 12,
    color: p.onSurface,
    backgroundColor: '#F8FAF8',
    textAlignVertical: 'top',
  },
  cta: {
    backgroundColor: p.primary,
    borderRadius: 9,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaSaved: { backgroundColor: '#047857' },
  disabled: { opacity: 0.45 },
  ctaText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  secondaryBtn: {
    borderWidth: 1.25,
    borderColor: '#FDE68A',
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryText: { color: '#92400E', fontSize: 13, fontWeight: '800' },
  disputeBox: { gap: 10, marginTop: 4 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#DCE5DF',
    backgroundColor: '#F8FAF8',
  },
  chipActive: { backgroundColor: p.primary, borderColor: p.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: p.onSurface, textTransform: 'capitalize' },
  chipTextActive: { color: '#FFFFFF' },
  okText: { fontSize: 13, fontWeight: '700', color: '#047857' },
  errorText: { fontSize: 13, fontWeight: '600', color: '#B91C1C' },
  shareBtn: {
    minHeight: 48,
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  shareBtnText: { color: p.primary, fontSize: 14, fontWeight: '800' },
  doneBtn: {
    backgroundColor: '#0B1F17',
    borderRadius: radii.lg,
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  doneBtnText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '800' },
});
