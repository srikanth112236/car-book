import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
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
import {
  AppCard,
  PrimaryButton,
  SectionLabel,
  StatusPill,
} from '../components/ui/Primitives';
import { SkeletonBlock } from '../components/ui/Skeleton';
import {
  advanceBlockerLabel,
  advanceOfferSchedulePreview,
  advanceStatusLabel,
  advanceStatusTone,
  feePercentLabel,
  formatAdvanceDate,
  formatAdvanceDateTime,
  installmentStatusLabel,
  installmentStatusTone,
  ledgerReconcileLabel,
  repaidProgressLabel,
  repaymentRailLabel,
  type CaptainAdvance,
  type CaptainAdvanceDisclosure,
  type CaptainAdvanceOverview,
} from '../lib/advances-view';
import { captainTheme, colors, fonts, radii, spacing } from '../theme/tokens';
import { useCaptainI18n } from '../lib/language';

const p = colors.light;

type RepaymentRail = 'payout_deduction' | 'upi_mandate';

const RAIL_OPTIONS: { id: RepaymentRail; label: string; sub: string }[] = [
  {
    id: 'payout_deduction',
    label: 'Payout deduction',
    sub: 'Deduct each installment from your settled ride earnings when due',
  },
  {
    id: 'upi_mandate',
    label: 'UPI mandate',
    sub: 'Collect each installment from your UPI/bank via the lender mandate',
  },
];

function Divider() {
  return <View style={styles.divider} />;
}

export default function CaptainAdvancesScreen() {
  const qc = useQueryClient();
  const { t } = useCaptainI18n();
  const [consentAdvanceId, setConsentAdvanceId] = useState<string | null>(null);
  const [offerRailChoice, setOfferRailChoice] = useState<{
    advanceId: string;
    rail: RepaymentRail;
  } | null>(null);
  const [repayRailChoice, setRepayRailChoice] = useState<{
    advanceId: string;
    rail: RepaymentRail;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['captain-advances'],
    queryFn: () => api<CaptainAdvanceOverview>('/rider/rides/advances'),
  });
  const data = overviewQuery.data;
  const active = data?.activeAdvance;
  const effectiveRepayRail: RepaymentRail =
    repayRailChoice && active && repayRailChoice.advanceId === active.advanceId
      ? repayRailChoice.rail
      : active?.repaymentMethod === 'upi_mandate'
        ? 'upi_mandate'
        : 'payout_deduction';
  const offerRail: RepaymentRail =
    offerRailChoice && active && offerRailChoice.advanceId === active.advanceId
      ? offerRailChoice.rail
      : 'payout_deduction';
  const consent = Boolean(active && consentAdvanceId === active.advanceId);
  const offerLive = active?.status === 'offered';
  const activeOpen = active?.status === 'active' || active?.status === 'overdue';
  const offerSchedule = active ? advanceOfferSchedulePreview(active) : [];
  const disclosures: CaptainAdvanceDisclosure[] = active?.disclosures?.length
    ? active.disclosures
    : data?.disclosures ?? [];
  const history = (data?.advances ?? []).filter((row) => row.advanceId !== active?.advanceId);

  const refreshFinance = () => {
    void qc.invalidateQueries({ queryKey: ['captain-advances'] });
    void qc.invalidateQueries({ queryKey: ['captain-finance-summary'] });
    void qc.invalidateQueries({ queryKey: ['captain-ledger'] });
  };

  const offerMutation = useMutation({
    mutationFn: () =>
      api<CaptainAdvance>('/rider/rides/advances/offer', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: (res) => {
      setError(null);
      setMessage(
        res.replayed
          ? 'Your existing advance offer is ready to review.'
          : `Offer ready for ${formatInrPaise(res.principalPaise)}. Review the fee, schedule and disclosures before accepting.`,
      );
      refreshFinance();
    },
    onError: (err: Error) => {
      setMessage(null);
      setError(err.message);
    },
  });

  const acceptMutation = useMutation({
    mutationFn: (input: { advanceId: string; repaymentMethod: RepaymentRail; disclosureVersion: string }) =>
      api<CaptainAdvance>(`/rider/rides/advances/${input.advanceId}/accept`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          consentGranted: true,
          disclosureVersion: input.disclosureVersion,
          repaymentMethod: input.repaymentMethod,
        },
      }),
    onSuccess: (res) => {
      setError(null);
      setMessage(
        `Advance of ${formatInrPaise(res.principalPaise)} is active. Repay ${formatInrPaise(
          res.totalRepayablePaise,
        )} across ${res.installmentCount} installments.`,
      );
      refreshFinance();
    },
    onError: (err: Error) => {
      setMessage(null);
      setError(err.message);
    },
  });

  const repayMutation = useMutation({
    mutationFn: (input: { advanceId: string; installmentId: string; rail: RepaymentRail }) =>
      api<CaptainAdvance>(`/rider/rides/advances/${input.advanceId}/repay`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { installmentId: input.installmentId, rail: input.rail },
      }),
    onSuccess: (res, vars) => {
      setError(null);
      setMessage(
        res.status === 'repaid'
          ? 'Advance fully repaid. Your ledger is reconciled.'
          : `Installment paid via ${repaymentRailLabel(vars.rail)}. Outstanding ${formatInrPaise(
              res.outstandingPaise,
            )}.`,
      );
      refreshFinance();
    },
    onError: (err: Error) => {
      setMessage(null);
      setError(err.message);
    },
  });

  const canAccept = Boolean(offerLive && consent && active && data && !acceptMutation.isPending);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.75 }]}
        >
          <ArrowLeft color={p.primary} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topTitleWrap}>
          <Text style={styles.title}>{t('menuAdvances')}</Text>
          <Text style={styles.topSub}>{t('menuAdvancesSub')}</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={overviewQuery.isRefetching}
            onRefresh={() => void overviewQuery.refetch()}
            tintColor={p.primary}
          />
        }
      >
        {overviewQuery.isLoading ? (
          <View style={styles.skeletonWrap}>
            <SkeletonBlock width="100%" height={148} borderRadius={radii.xl} tone="dark" />
            <SkeletonBlock width="100%" height={116} borderRadius={radii.xl} />
            <SkeletonBlock width="100%" height={84} borderRadius={radii.xl} />
          </View>
        ) : null}

        {overviewQuery.error ? (
          <AppCard style={styles.errorCard}>
            <Text style={styles.errorText}>{(overviewQuery.error as Error).message}</Text>
            <PrimaryButton label="Retry" onPress={() => void overviewQuery.refetch()} />
          </AppCard>
        ) : null}

        {message ? (
          <AppCard style={styles.successCard}>
            <View style={styles.bannerRow}>
              <Text style={[styles.successText, styles.flexOne]}>{message}</Text>
              <Pressable hitSlop={8} onPress={() => setMessage(null)}>
                <X color="#065F46" size={14} strokeWidth={2.4} />
              </Pressable>
            </View>
          </AppCard>
        ) : null}
        {error ? (
          <AppCard style={styles.errorCard}>
            <View style={styles.bannerRow}>
              <Text style={[styles.errorText, styles.flexOne]}>{error}</Text>
              <Pressable hitSlop={8} onPress={() => setError(null)}>
                <X color="#B91C1C" size={14} strokeWidth={2.4} />
              </Pressable>
            </View>
          </AppCard>
        ) : null}

        {data && data.provider?.devMode ? (
          <AppCard style={styles.sandboxCard}>
            <View style={styles.rowBetween}>
              <StatusPill label="Sandbox lender adapter" tone="amber" />
              <Text style={styles.sandboxText}>
                No real loan or money movement in this environment
              </Text>
            </View>
          </AppCard>
        ) : null}

        {data ? (
          <>
            <AppCard style={styles.heroCard}>
              {activeOpen && active ? (
                <>
                  <View style={styles.rowBetween}>
                    <Text style={styles.heroLabel}>OUTSTANDING ADVANCE</Text>
                    <StatusPill
                      label={advanceStatusLabel(active.status)}
                      tone={advanceStatusTone(active.status)}
                    />
                  </View>
                  <Text style={styles.heroAmount}>{formatInrPaise(active.outstandingPaise)}</Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${Math.max(
                            0,
                            Math.min(
                              100,
                              active.totalRepayablePaise > 0
                                ? Math.round(
                                    ((active.totalRepayablePaise - active.outstandingPaise) /
                                      active.totalRepayablePaise) *
                                      100,
                                  )
                                : 0,
                            ),
                          )}%`,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.heroMeta}>
                    Repay {formatInrPaise(active.totalRepayablePaise)} total ·{' '}
                    {repaidProgressLabel(active)}
                  </Text>
                  {active.nextInstallmentDueAt ? (
                    <Text style={styles.heroMeta}>
                      Next installment due {formatAdvanceDate(active.nextInstallmentDueAt)} ·{' '}
                      {repaymentRailLabel(active.repaymentMethod)}
                    </Text>
                  ) : null}
                </>
              ) : active?.status === 'offered' ? (
                <>
                  <View style={styles.rowBetween}>
                    <Text style={styles.heroLabel}>ADVANCE OFFER READY</Text>
                    <StatusPill label={advanceStatusLabel(active.status)} tone="amber" />
                  </View>
                  <Text style={styles.heroAmount}>{formatInrPaise(active.principalPaise)}</Text>
                  <Text style={styles.heroMeta}>
                    Total repayable {formatInrPaise(active.totalRepayablePaise)} · flat fee{' '}
                    {feePercentLabel(active.feeBps)} ({formatInrPaise(active.feePaise)})
                  </Text>
                  <Text style={styles.heroMeta}>
                    {advanceStatusLabel(active.status)} · review terms and consent below
                  </Text>
                </>
              ) : data.eligible ? (
                <>
                  <View style={styles.rowBetween}>
                    <Text style={styles.heroLabel}>ELIGIBLE ADVANCE</Text>
                    <StatusPill label="Eligible" tone="emerald" />
                  </View>
                  <Text style={styles.heroAmount}>{formatInrPaise(data.maxEligiblePaise)}</Text>
                  <Text style={styles.heroMeta}>
                    Based on {formatInrPaise(data.lookbackEarningsPaise)} settled earnings over the
                    last {data.lookbackDays} days
                  </Text>
                  <Text style={styles.heroMeta}>
                    Flat fee {feePercentLabel(data.feeBps)} · {data.installmentCount} installments
                    every {data.intervalDays} days
                  </Text>
                  {data.previewQuote ? (
                    <Text style={styles.heroMeta}>
                      For {formatInrPaise(data.previewQuote.principalPaise)}: fee{' '}
                      {formatInrPaise(data.previewQuote.feePaise)}, total repayable{' '}
                      {formatInrPaise(data.previewQuote.totalRepayablePaise)}
                    </Text>
                  ) : null}
                  <PrimaryButton
                    label="Prepare advance offer"
                    loading={offerMutation.isPending}
                    disabled={offerMutation.isPending}
                    onPress={() => offerMutation.mutate()}
                    style={styles.heroButton}
                  />
                </>
              ) : (
                <>
                  <View style={styles.rowBetween}>
                    <Text style={styles.heroLabel}>ADVANCE ELIGIBILITY</Text>
                    <StatusPill label="Not eligible yet" tone="amber" />
                  </View>
                  <Text style={styles.heroAmount}>Locked</Text>
                  <Text style={styles.heroMeta}>
                    Settled earnings in the last {data.lookbackDays} days:{' '}
                    {formatInrPaise(data.lookbackEarningsPaise)}
                  </Text>
                  <Text style={styles.heroMeta}>
                    Limit is {Number((data.earningsBps / 100).toFixed(1))}% of settled earnings, capped at{' '}
                    {formatInrPaise(data.maxAmountPaise)} with a minimum of{' '}
                    {formatInrPaise(data.minAmountPaise)}.
                  </Text>
                </>
              )}
            </AppCard>

            {!data.eligible && data.blockers.length > 0 ? (
              <AppCard style={styles.blockerCard}>
                <Text style={styles.cardTitle}>What is needed</Text>
                {data.blockers.map((code) => (
                  <View key={code} style={styles.blockerRow}>
                    <Clock color="#92400E" size={15} strokeWidth={2.2} />
                    <Text style={styles.blockerText}>{advanceBlockerLabel(code)}</Text>
                  </View>
                ))}
              </AppCard>
            ) : null}

            {active?.status === 'offered' ? (
              <>
                <SectionLabel title="Review offer" />
                <AppCard style={styles.stackCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>Transparent terms</Text>
                    <StatusPill
                      label={offerLive ? 'Offer live' : 'Offer expired'}
                      tone={offerLive ? 'amber' : 'danger'}
                    />
                  </View>
                  <Text style={styles.hint}>
                    Valid until {formatAdvanceDateTime(active.expiresAt)}. No amount is disbursed
                    until you give explicit consent and the lending partner confirms.
                  </Text>

                  <View style={styles.termsGrid}>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>PRINCIPAL</Text>
                      <Text style={styles.termValue}>{formatInrPaise(active.principalPaise)}</Text>
                    </View>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>FLAT FEE</Text>
                      <Text style={styles.termValue}>{formatInrPaise(active.feePaise)}</Text>
                      <Text style={styles.termSub}>{feePercentLabel(active.feeBps)}</Text>
                    </View>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>TOTAL REPAYABLE</Text>
                      <Text style={styles.termValue}>
                        {formatInrPaise(active.totalRepayablePaise)}
                      </Text>
                    </View>
                  </View>

                  <Divider />
                  <Text style={styles.subTitle}>Repayment schedule</Text>
                  <Text style={styles.hint}>
                    {active.installmentCount} installments due every {active.intervalDays} days,
                    starting {active.intervalDays} days after acceptance.
                  </Text>
                  {offerSchedule.length > 0 ? (
                    offerSchedule.map((amountPaise, index) => (
                      <View key={`${active.advanceId}-preview-${index + 1}`} style={styles.termRow}>
                        <View style={styles.termRowLeft}>
                          <Text style={styles.termRowTitle}>Installment {index + 1}</Text>
                          <Text style={styles.hint}>
                            Due every {active.intervalDays} days after acceptance
                          </Text>
                        </View>
                        <Text style={styles.termRowAmount}>{formatInrPaise(amountPaise)}</Text>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.hint}>Schedule is generated when the offer is accepted.</Text>
                  )}

                  <Divider />
                  <Text style={styles.subTitle}>Choose repayment rail</Text>
                  {RAIL_OPTIONS.map((option) => {
                    const selected = offerRail === option.id;
                    return (
                      <Pressable
                        key={option.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected, disabled: !offerLive }}
                        accessibilityLabel={`${option.label}: ${option.sub}`}
                        testID={`advance-offer-rail-${option.id}`}
                        disabled={!offerLive}
                        onPress={() =>
                          active && setOfferRailChoice({ advanceId: active.advanceId, rail: option.id })
                        }
                        style={[styles.railOption, selected && styles.railOptionSelected]}
                      >
                        <View style={[styles.radioDot, selected && styles.radioDotSelected]}>
                          {selected ? <View style={styles.radioDotInner} /> : null}
                        </View>
                        <View style={styles.railCopy}>
                          <Text style={styles.railTitle}>{option.label}</Text>
                          <Text style={styles.hint}>{option.sub}</Text>
                        </View>
                      </Pressable>
                    );
                  })}

                  <Divider />
                  <View style={styles.disclosureHeader}>
                    <ShieldCheck color={p.primary} size={16} strokeWidth={2.2} />
                    <Text style={styles.subTitle}>Disclosures</Text>
                  </View>
                  {disclosures.map((item) => (
                    <View key={item.code} style={styles.disclosureBlock}>
                      <Text style={styles.disclosureTitle}>{item.title}</Text>
                      <Text style={styles.hint}>{item.text}</Text>
                    </View>
                  ))}

                  <Divider />
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: consent, disabled: !offerLive }}
                    accessibilityLabel="I consent to the fee, repayment schedule, lender KYC and disclosures"
                    testID="advance-consent-checkbox"
                    disabled={!offerLive}
                    onPress={() =>
                      active && setConsentAdvanceId(consent ? null : active.advanceId)
                    }
                    style={styles.consentRow}
                  >
                    <View style={[styles.checkbox, consent && styles.checkboxChecked]}>
                      {consent ? <CheckCircle2 color="#FFFFFF" size={16} strokeWidth={2.6} /> : null}
                    </View>
                    <Text style={styles.consentText}>
                      I have read and agree to the fee, repayment schedule, lender/KYC sharing and
                      grievance disclosures above. I authorize repayment via the selected rail.
                    </Text>
                  </Pressable>
                  <Text style={styles.consentHint}>
                    Explicit consent is required. No advance is created without your consent.
                  </Text>
                  <PrimaryButton
                    label={`Accept & get ${formatInrPaise(active.principalPaise)}`}
                    loading={acceptMutation.isPending}
                    disabled={!canAccept}
                    onPress={() => {
                      if (!data || !active || !consent) return;
                      acceptMutation.mutate({
                        advanceId: active.advanceId,
                        repaymentMethod: offerRail,
                        disclosureVersion: data.disclosureVersion,
                      });
                    }}
                    style={styles.acceptButton}
                  />
                </AppCard>
              </>
            ) : null}

            {activeOpen && active ? (
              <>
                <SectionLabel title="Active advance" />
                <AppCard style={styles.stackCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>Advance {active.advanceId.slice(0, 10)}</Text>
                    <StatusPill
                      label={advanceStatusLabel(active.status)}
                      tone={advanceStatusTone(active.status)}
                    />
                  </View>
                  <View style={styles.termsGrid}>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>OUTSTANDING</Text>
                      <Text style={styles.termValue}>
                        {formatInrPaise(active.outstandingPaise)}
                      </Text>
                    </View>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>REPAID</Text>
                      <Text style={styles.termValue}>{formatInrPaise(active.repaidPaise)}</Text>
                    </View>
                    <View style={styles.termTile}>
                      <Text style={styles.termLabel}>TOTAL</Text>
                      <Text style={styles.termValue}>
                        {formatInrPaise(active.totalRepayablePaise)}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.hint}>
                    Principal {formatInrPaise(active.principalPaise)} · flat fee{' '}
                    {feePercentLabel(active.feeBps)} ({formatInrPaise(active.feePaise)}) · accepted{' '}
                    {formatAdvanceDate(active.acceptedAt)}
                  </Text>
                  <View style={styles.pillRow}>
                    <StatusPill
                      label={ledgerReconcileLabel(active)}
                      tone={active.ledgerReconciled ? 'emerald' : 'amber'}
                    />
                    <StatusPill
                      label={repaymentRailLabel(active.repaymentMethod)}
                      tone="neutral"
                    />
                    {active.mandate ? <StatusPill label="Mandate active" tone="emerald" /> : null}
                  </View>
                  {active.disclosure ? <Text style={styles.hint}>{active.disclosure}</Text> : null}

                  <Divider />
                  <Text style={styles.subTitle}>Repay an installment</Text>
                  <Text style={styles.hint}>
                    Pick the rail to use for your next repayment. Payout deduction uses your settled
                    earnings balance; UPI mandate collects from your bank/UPI.
                  </Text>
                  <View style={styles.railChipRow}>
                    {RAIL_OPTIONS.map((option) => {
                      const selected = effectiveRepayRail === option.id;
                      return (
                        <Pressable
                          key={option.id}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          accessibilityLabel={`Repay via ${option.label}`}
                          testID={`advance-repay-rail-${option.id}`}
                          onPress={() =>
                            active &&
                            setRepayRailChoice({ advanceId: active.advanceId, rail: option.id })
                          }
                          style={[styles.railChip, selected && styles.railChipSelected]}
                        >
                          <Text
                            style={[styles.railChipText, selected && styles.railChipTextSelected]}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {active.installments.map((installment) => {
                    const paid = installment.status === 'paid';
                    const payingThis =
                      repayMutation.isPending &&
                      repayMutation.variables?.installmentId === installment.installmentId;
                    return (
                      <View key={installment.installmentId} style={styles.installmentRow}>
                        <View style={styles.installmentLeft}>
                          <View style={styles.installmentTitleRow}>
                            <Text style={styles.termRowTitle}>
                              Installment {installment.sequence}/{active.installmentCount}
                            </Text>
                            <StatusPill
                              label={installmentStatusLabel(installment.status)}
                              tone={installmentStatusTone(installment.status)}
                            />
                          </View>
                          <Text style={styles.hint}>
                            {paid && installment.paidAt
                              ? `Paid ${formatAdvanceDate(installment.paidAt)} via ${repaymentRailLabel(
                                  installment.rail ?? active.repaymentMethod,
                                )}`
                              : `Due ${formatAdvanceDate(installment.dueAt)}${
                                  installment.attempts > 0
                                    ? ` · ${installment.attempts} attempt${
                                        installment.attempts === 1 ? '' : 's'
                                      }`
                                    : ''
                                }`}
                          </Text>
                          {installment.failureReason ? (
                            <Text style={styles.failText}>
                              Last attempt: {installment.failureReason.replace(/_/g, ' ')}
                            </Text>
                          ) : null}
                        </View>
                        <View style={styles.installmentRight}>
                          <Text style={styles.termRowAmount}>
                            {formatInrPaise(installment.amountPaise)}
                          </Text>
                          {!paid ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Repay installment ${installment.sequence} via ${repaymentRailLabel(
                                effectiveRepayRail,
                              )}`}
                              testID={`advance-repay-${installment.sequence}`}
                              disabled={repayMutation.isPending}
                              onPress={() =>
                                repayMutation.mutate({
                                  advanceId: active.advanceId,
                                  installmentId: installment.installmentId,
                                  rail: effectiveRepayRail,
                                })
                              }
                              style={({ pressed }) => [
                                styles.repayButton,
                                (pressed || payingThis) && { opacity: 0.8 },
                              ]}
                            >
                              {payingThis ? (
                                <ActivityIndicator color="#FFFFFF" size="small" />
                              ) : (
                                <Text style={styles.repayButtonText}>Repay now</Text>
                              )}
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}

                  {active.repayments.length > 0 ? (
                    <>
                      <Divider />
                      <Text style={styles.subTitle}>Repayment history</Text>
                      {active.repayments.map((repayment) => (
                        <View key={repayment.repaymentId} style={styles.repaymentRow}>
                          <View style={styles.repaymentIcon}>
                            <CheckCircle2 color={p.primary} size={16} strokeWidth={2.3} />
                          </View>
                          <View style={styles.repaymentCopy}>
                            <Text style={styles.termRowTitle}>
                              {formatInrPaise(repayment.amountPaise)} ·{' '}
                              {repaymentRailLabel(repayment.rail)}
                            </Text>
                            <Text style={styles.hint}>
                              Paid {formatAdvanceDate(repayment.paidAt)}
                              {repayment.providerReference
                                ? ` · ref ${repayment.providerReference.slice(0, 16)}`
                                : ''}
                            </Text>
                          </View>
                          <Text style={styles.ledgerTag}>Ledger posted</Text>
                        </View>
                      ))}
                    </>
                  ) : null}
                </AppCard>
              </>
            ) : null}

            {disclosures.length > 0 && active?.status !== 'offered' ? (
              <>
                <SectionLabel title="Advance disclosures" />
                <AppCard style={styles.stackCard}>
                  {disclosures.map((item) => (
                    <View key={item.code} style={styles.disclosureBlock}>
                      <Text style={styles.disclosureTitle}>{item.title}</Text>
                      <Text style={styles.hint}>{item.text}</Text>
                    </View>
                  ))}
                </AppCard>
              </>
            ) : null}

            <SectionLabel title="Advance history" />
            {history.length === 0 ? (
              <AppCard>
                <View style={styles.emptyRow}>
                  <Wallet color={p.onSurfaceVariant} size={20} strokeWidth={2.1} />
                  <Text style={styles.hint}>
                    Accepted and repaid advances appear here with fee, status and ledger
                    reconciliation.
                  </Text>
                </View>
              </AppCard>
            ) : (
              history.map((row) => (
                <AppCard key={row.advanceId} style={styles.historyCard}>
                  <View style={styles.rowBetween}>
                    <View style={styles.historyTitleRow}>
                      <CreditCard color={p.primary} size={17} strokeWidth={2.2} />
                      <Text style={styles.cardTitle}>{formatInrPaise(row.principalPaise)}</Text>
                    </View>
                    <StatusPill
                      label={advanceStatusLabel(row.status)}
                      tone={advanceStatusTone(row.status)}
                    />
                  </View>
                  <Text style={styles.hint}>
                    {repaidProgressLabel(row)} · outstanding {formatInrPaise(row.outstandingPaise)}
                  </Text>
                  <Text style={styles.hint}>
                    Flat fee {feePercentLabel(row.feeBps)} ({formatInrPaise(row.feePaise)}) · total{' '}
                    {formatInrPaise(row.totalRepayablePaise)} ·{' '}
                    {repaymentRailLabel(row.repaymentMethod)}
                  </Text>
                  <View style={styles.pillRow}>
                    <StatusPill
                      label={ledgerReconcileLabel(row)}
                      tone={row.ledgerReconciled ? 'emerald' : 'amber'}
                    />
                    {row.acceptedAt ? (
                      <StatusPill
                        label={`Accepted ${formatAdvanceDate(row.acceptedAt)}`}
                        tone="neutral"
                      />
                    ) : null}
                    {row.repaidAt ? (
                      <StatusPill
                        label={`Repaid ${formatAdvanceDate(row.repaidAt)}`}
                        tone="emerald"
                      />
                    ) : null}
                  </View>
                </AppCard>
              ))
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#E2E9E4',
  },
  flexOne: { flex: 1 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.16)',
    overflow: 'hidden',
    marginVertical: 2,
  },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: '#34D399' },
  topTitleWrap: { flex: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 16, color: p.onBackground },
  topSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    paddingBottom: 32,
    gap: 11,
  },
  skeletonWrap: { gap: 10 },
  centerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  heroCard: {
    backgroundColor: '#04281D',
    borderRadius: 16,
    padding: 16,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.18)',
  },
  heroLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: '#A7F3D0',
    letterSpacing: 0.8,
  },
  heroAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 30,
    lineHeight: 34,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  heroMeta: { fontFamily: fonts.medium, fontSize: 12, color: '#D1FAE5', lineHeight: 17 },
  heroButton: { marginTop: 12 },
  successCard: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0' },
  successText: { fontFamily: fonts.bold, fontSize: 13, color: '#065F46', lineHeight: 19 },
  errorCard: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', gap: 10 },
  errorText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#B91C1C', lineHeight: 18 },
  sandboxCard: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A' },
  sandboxText: { flex: 1, fontFamily: fonts.bold, fontSize: 11.5, color: '#92400E', textAlign: 'right' },
  blockerCard: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', gap: 8 },
  blockerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  blockerText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#92400E', lineHeight: 18 },
  stackCard: { gap: 9 },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 14, color: p.onBackground },
  subTitle: { fontFamily: fonts.bold, fontSize: 13, color: p.onBackground },
  hint: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 16 },
  divider: { height: 1, backgroundColor: '#EDF2EE', marginVertical: 4 },
  termsGrid: { flexDirection: 'row', gap: 7 },
  termTile: {
    flex: 1,
    backgroundColor: '#F6F9F7',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 9,
    gap: 2,
  },
  termLabel: { fontFamily: fonts.bold, fontSize: 9, color: p.onSurfaceVariant, letterSpacing: 0.4 },
  termValue: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  termSub: { fontFamily: fonts.semibold, fontSize: 10, color: p.onSurfaceVariant },
  termRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF2EE',
    gap: 8,
  },
  termRowLeft: { flex: 1, gap: 1 },
  termRowTitle: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  termRowAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  railOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#DCE4DE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#F8FAF8',
  },
  railOptionSelected: { borderColor: p.primary, backgroundColor: '#EBF5F0' },
  radioDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#9AA8A0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDotSelected: { borderColor: p.primary },
  radioDotInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: p.primary },
  railCopy: { flex: 1, gap: 1 },
  railTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.onSurface },
  disclosureHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  disclosureBlock: { gap: 2 },
  disclosureTitle: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurface },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    minHeight: 42,
    paddingVertical: 3,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#9AA8A0',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxChecked: { backgroundColor: p.primary, borderColor: p.primary },
  consentText: { flex: 1, fontFamily: fonts.semibold, fontSize: 11.5, color: p.onSurface, lineHeight: 16 },
  consentHint: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  acceptButton: { marginTop: 2 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  railChipRow: { flexDirection: 'row', gap: 7 },
  railChip: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#DCE4DE',
    backgroundColor: '#F6F9F7',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  railChipSelected: { backgroundColor: '#EBF5F0', borderColor: p.primary },
  railChipText: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurfaceVariant },
  railChipTextSelected: { color: p.primary },
  installmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
  },
  installmentLeft: { flex: 1, gap: 2 },
  installmentTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  installmentRight: { alignItems: 'flex-end', gap: 4 },
  failText: { fontFamily: fonts.bold, fontSize: 11, color: '#B91C1C' },
  repayButton: {
    height: 32,
    minWidth: 78,
    borderRadius: 8,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  repayButtonText: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 12 },
  repaymentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 7,
  },
  repaymentIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  repaymentCopy: { flex: 1, gap: 1 },
  ledgerTag: { fontFamily: fonts.extrabold, fontSize: 10, color: p.primary },
  historyCard: { gap: 5 },
  historyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
