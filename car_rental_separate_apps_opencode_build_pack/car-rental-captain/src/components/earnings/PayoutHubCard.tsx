import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { BookOpen, ChevronDown, ChevronRight, ChevronUp, Clock } from 'lucide-react-native';
import { memo, useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  buildPayoutSlabCards,
  formatPayoutFeeLabel,
  PAYOUT_SLAB_META,
  payoutBlockerLabel,
  payoutItemTimingLabel,
  payoutQuotaResetCopy,
  payoutStatusLabel,
  payoutStatusTone,
  resolvePayoutQuota,
  WEEKDAY_LABELS,
  type CaptainPayoutsSnapshot,
  type PayoutSpeedSlab,
} from '../../lib/payout-view';
import { colors, fonts, radii } from '../../theme/tokens';
import { PrimaryButton, StatusPill } from '../ui/Primitives';

const p = colors.light;

type PayoutHubCardProps = {
  payoutsData: CaptainPayoutsSnapshot | undefined;
  payoutsLoading: boolean;
  payoutsError: Error | null;
  withdrawAmount: string;
  onChangeWithdrawAmount: (value: string) => void;
  selectedSlab: PayoutSpeedSlab;
  onSelectSlab: (slab: PayoutSpeedSlab) => void;
  instantPending: boolean;
  instantDisabled: boolean;
  instantMsg: string | null;
  instantErr: string | null;
  onWithdraw: () => void;
  onOpenPaymentsGuide: () => void;
  scheduleType: 'manual' | 'daily' | 'weekly';
  weeklyDay: number;
  schedulePending: boolean;
  scheduleMsg: string | null;
  onChangeScheduleType: (value: 'manual' | 'daily' | 'weekly') => void;
  onChangeWeeklyDay: (day: number) => void;
  onSaveSchedule: () => void;
  linkedStatus?: string;
  payoutsEnabled?: boolean;
  accountHolder: string;
  upiId: string;
  onboardPending: boolean;
  payoutMsg: string | null;
  payoutErr: string | null;
  onChangeAccountHolder: (value: string) => void;
  onChangeUpiId: (value: string) => void;
  onSaveAccount: () => void;
};

export const PayoutHubCard = memo(function PayoutHubCard({
  payoutsData,
  payoutsLoading,
  payoutsError,
  withdrawAmount,
  onChangeWithdrawAmount,
  selectedSlab,
  onSelectSlab,
  instantPending,
  instantDisabled,
  instantMsg,
  instantErr,
  onWithdraw,
  onOpenPaymentsGuide,
  scheduleType,
  weeklyDay,
  schedulePending,
  scheduleMsg,
  onChangeScheduleType,
  onChangeWeeklyDay,
  onSaveSchedule,
  linkedStatus,
  payoutsEnabled,
  accountHolder,
  upiId,
  onboardPending,
  payoutMsg,
  payoutErr,
  onChangeAccountHolder,
  onChangeUpiId,
  onSaveAccount,
}: PayoutHubCardProps) {
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(!payoutsEnabled);

  const blockers = (payoutsData?.blockers ?? []).filter(
    (code) => code !== 'PAYOUT_DAILY_LIMIT_REACHED',
  );
  const quota = resolvePayoutQuota(payoutsData);
  const slabCards = buildPayoutSlabCards(payoutsData, selectedSlab);
  const selectedCard =
    slabCards.find((card) => card.selected) ?? slabCards[0];
  const scheduleSummary =
    scheduleType === 'manual'
      ? 'Manual'
      : scheduleType === 'daily'
        ? 'Daily auto'
        : `Weekly (${WEEKDAY_LABELS[weeklyDay] ?? 'Mon'})`;
  const quotaTone = quota.limitReached ? 'amber' : 'emerald';
  const ctaLabel = instantPending
    ? 'Requesting payout…'
    : selectedSlab === 'instant_15m' && (selectedCard?.feePaise ?? 0) > 0
      ? `Withdraw now · ${formatPayoutFeeLabel(selectedCard?.feePaise ?? 0)}`
      : selectedSlab === 'instant_15m'
        ? 'Withdraw now · Priority payout'
        : `Schedule ${PAYOUT_SLAB_META[selectedSlab].label}`;

  const toggleSchedule = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    setScheduleOpen((prev) => !prev);
  }, []);

  const toggleAccount = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    setAccountOpen((prev) => !prev);
  }, []);

  const handleSelectSlab = useCallback(
    (slab: PayoutSpeedSlab) => {
      void Haptics.selectionAsync().catch(() => {});
      onSelectSlab(slab);
    },
    [onSelectSlab],
  );

  return (
    <View style={styles.wrap}>
      {/* Payouts & Wallet Card */}
      <View style={styles.card}>
        <View style={styles.header}>
          <View style={styles.artWrap}>
            <Image
              source={ASSETS_3D.bonus.payoutSuccess}
              style={styles.artImg}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
            <View pointerEvents="none" style={styles.artVignette} />
          </View>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>Payouts &amp; Wallet</Text>
            <Text style={styles.sub}>Withdraw to bank / UPI · 1 request per IST day</Text>
          </View>
          <StatusPill
            label={
              quota.limitReached
                ? 'Quota used'
                : payoutsData?.instantPayoutEnabled !== true
                  ? 'Not enabled'
                  : blockers.length > 0
                    ? 'Blocked'
                    : 'Available'
            }
            tone={
              quota.limitReached
                ? 'amber'
                : payoutsData?.instantPayoutEnabled === true && blockers.length === 0
                  ? 'emerald'
                  : blockers.length > 0
                    ? 'amber'
                    : 'neutral'
            }
          />
        </View>

        {payoutsLoading ? (
          <ActivityIndicator color={p.primary} />
        ) : payoutsError ? (
          <Text style={styles.errorText}>{payoutsError.message}</Text>
        ) : payoutsData ? (
          <>
            <View style={styles.statsStrip}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>WITHDRAWABLE</Text>
                <Text style={[styles.statValue, styles.statAccent]}>
                  {formatInrPaise(payoutsData.availablePaise)}
                </Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>PENDING / CLEARING</Text>
                <Text style={styles.statValue}>
                  {formatInrPaise(payoutsData.pendingPaise)}
                </Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>TODAY&apos;S QUOTA</Text>
                <Text
                  style={[
                    styles.statValue,
                    quota.limitReached && styles.statWarn,
                  ]}
                >
                  {quota.label}
                </Text>
              </View>
            </View>

            <View style={styles.quotaRow}>
              <Clock color={quota.limitReached ? '#B45309' : p.primary} size={13} strokeWidth={2.4} />
              <Text
                style={[styles.quotaText, quota.limitReached && styles.quotaWarn]}
                accessibilityLabel={`Today's request quota ${quota.label}. ${payoutQuotaResetCopy(quota)}`}
              >
                Today&apos;s Request Quota {quota.label} · {payoutQuotaResetCopy(quota)}
              </Text>
            </View>

            <Text style={styles.hint}>
              Min {formatInrPaise(payoutsData.minAmountPaise)} · Pending / Clearing reserve is held
              until the payout settles
            </Text>

            {/* Speed slab selection */}
            <View style={styles.slabList} accessibilityRole="radiogroup">
              {slabCards.map((card) => {
                const disabled = quota.limitReached || !card.available;
                const isSelected = card.selected && !disabled;
                return (
                  <Pressable
                    key={card.key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected, disabled }}
                    accessibilityLabel={`${card.title}. ${card.arrival}. ${card.feeLabel}`}
                    disabled={disabled}
                    onPress={() => handleSelectSlab(card.key)}
                    style={({ pressed }) => [
                      styles.slabCard,
                      isSelected && styles.slabCardActive,
                      disabled && styles.slabCardDisabled,
                      pressed && !disabled && styles.pressed,
                    ]}
                  >
                    <View style={styles.slabCopy}>
                      <Text
                        style={[styles.slabTitle, isSelected && styles.slabTitleActive]}
                        numberOfLines={2}
                      >
                        {card.title}
                      </Text>
                      <Text style={styles.slabArrival}>{card.arrival}</Text>
                    </View>
                    <View
                      style={[styles.radioOuter, isSelected && styles.radioOuterActive]}
                    >
                      {isSelected ? <View style={styles.radioInner} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {quota.limitReached ? (
              <Text style={styles.warnText}>
                Daily limit reached: 1 payout request per IST day. Next request is allowed after{' '}
                {payoutQuotaResetCopy(quota).replace('Quota used · next request allowed after ', '')}.
              </Text>
            ) : null}

            {blockers.slice(0, 3).map((code) => (
              <Text key={code} style={styles.warnText}>
                • {payoutBlockerLabel(code)}
              </Text>
            ))}

            <TextInput
              accessibilityLabel="Payout amount in rupees"
              placeholder="Amount ₹ (blank = all withdrawable)"
              placeholderTextColor={p.outline}
              value={withdrawAmount}
              onChangeText={onChangeWithdrawAmount}
              keyboardType="decimal-pad"
              style={styles.input}
            />
            <PrimaryButton
              label={ctaLabel}
              loading={instantPending}
              disabled={instantDisabled}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                onWithdraw();
              }}
              style={styles.cta}
            />
            {instantMsg ? <Text style={styles.okText}>{instantMsg}</Text> : null}
            {instantErr ? (
              <Text style={styles.errorText} accessibilityLiveRegion="polite">
                {instantErr}
              </Text>
            ) : null}

            {instantDisabled && !instantPending && !quota.limitReached && payoutsData ? (
              <Text style={styles.hint}>
                {payoutsData.availablePaise < payoutsData.minAmountPaise
                  ? `Withdrawable balance is below the minimum payout of ${formatInrPaise(payoutsData.minAmountPaise)}.`
                  : payoutsData.instantPayoutEnabled !== true
                    ? 'Payouts are not enabled yet. Next-Day (T+1) and Standard (T+2) are ₹0 fee when live.'
                    : 'Complete the checks above to withdraw.'}
              </Text>
            ) : null}

            {/* In-App Pilot Payments Guide link */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Pilot Payments Guide"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                onOpenPaymentsGuide();
              }}
              style={({ pressed }) => [styles.guideLink, pressed && styles.pressed]}
            >
              <View style={styles.guideIcon}>
                <BookOpen color={p.primary} size={16} strokeWidth={2.3} />
              </View>
              <View style={styles.guideCopy}>
                <Text style={styles.guideTitle}>Pilot Payments Guide</Text>
                <Text style={styles.guideSub} numberOfLines={2}>
                  70/30 split, 100% online, ₹3 fee, payout slabs &amp; NSF at drop-off
                </Text>
              </View>
              <ChevronRight color={p.onSurfaceVariant} size={17} />
            </Pressable>

            {/* Collapsible Auto-Payout Schedule */}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: scheduleOpen }}
              onPress={toggleSchedule}
              style={({ pressed }) => [styles.collapseHead, pressed && styles.pressed]}
            >
              <View style={styles.collapseCopy}>
                <Text style={styles.collapseTitle}>Auto payout schedule</Text>
                <Text style={styles.collapseSub}>{scheduleSummary}</Text>
              </View>
              {scheduleOpen ? (
                <ChevronUp color={p.onSurfaceVariant} size={18} />
              ) : (
                <ChevronDown color={p.onSurfaceVariant} size={18} />
              )}
            </Pressable>

            {scheduleOpen ? (
              <View style={styles.collapseBody}>
                <View style={styles.chipRow}>
                  {(
                    [
                      { key: 'manual', label: 'Manual' },
                      { key: 'daily', label: 'Daily' },
                      { key: 'weekly', label: 'Weekly' },
                    ] as const
                  ).map((item) => {
                    const active = scheduleType === item.key;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => {});
                          onChangeScheduleType(item.key);
                        }}
                        style={({ pressed }) => [
                          styles.chipBtn,
                          active && styles.chipBtnActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {scheduleType === 'weekly' ? (
                  <View style={styles.chipRow}>
                    {WEEKDAY_LABELS.map((label, day) => {
                      const active = weeklyDay === day;
                      return (
                        <Pressable
                          key={label}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => {});
                            onChangeWeeklyDay(day);
                          }}
                          style={({ pressed }) => [
                            styles.dayBtn,
                            active && styles.chipBtnActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <PrimaryButton
                  label="Save schedule"
                  loading={schedulePending}
                  disabled={schedulePending}
                  onPress={onSaveSchedule}
                />
                {scheduleMsg ? <Text style={styles.hint}>{scheduleMsg}</Text> : null}
                {payoutsData.schedule.schedule !== 'manual' && payoutsData.schedule.enabled ? (
                  <Text style={styles.hint}>
                    Next auto payout:{' '}
                    {payoutsData.schedule.nextRunAt
                      ? new Date(payoutsData.schedule.nextRunAt).toLocaleString('en-IN')
                      : payoutsData.schedule.schedule}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* Recent Payouts */}
            {(payoutsData.items ?? []).length > 0 ? (
              <View style={styles.recentWrap}>
                <Text style={styles.recentTitle}>Recent payouts</Text>
                {(payoutsData.items ?? []).slice(0, 5).map((item) => (
                  <View key={item.payoutId} style={styles.historyRow}>
                    <View style={styles.historyCopy}>
                      <Text style={styles.historyAmt}>
                        {formatInrPaise(item.netPayoutPaise)}
                        {item.feePaise > 0 ? ` · fee ${formatInrPaise(item.feePaise)}` : ''}
                      </Text>
                      <Text style={styles.hint}>
                        {payoutItemTimingLabel(item)} ·{' '}
                        {new Date(item.requestedAt).toLocaleString('en-IN')}
                        {item.status === 'failed' && item.failureReason
                          ? ` · ${item.failureReason}`
                          : ''}
                      </Text>
                    </View>
                    <StatusPill
                      label={payoutStatusLabel(item.status)}
                      tone={payoutStatusTone(item.status)}
                    />
                  </View>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      {/* Collapsible Payout Account (UPI) Card */}
      <View style={styles.card}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: accountOpen }}
          onPress={toggleAccount}
          style={({ pressed }) => [styles.header, pressed && styles.pressed]}
        >
          <View style={styles.artWrap}>
            <Image
              source={ASSETS_3D.utility.upi}
              style={styles.artImg}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
            <View pointerEvents="none" style={styles.artVignette} />
          </View>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>Payout Account</Text>
            <Text style={styles.sub}>
              {payoutsEnabled ? 'UPI account verified' : 'Add UPI ID to receive payouts'}
            </Text>
          </View>
          <StatusPill
            label={(linkedStatus || 'setup').replace(/_/g, ' ').toUpperCase()}
            tone={payoutsEnabled ? 'emerald' : 'neutral'}
          />
          {accountOpen ? (
            <ChevronUp color={p.onSurfaceVariant} size={18} />
          ) : (
            <ChevronDown color={p.onSurfaceVariant} size={18} />
          )}
        </Pressable>

        {accountOpen ? (
          <View style={styles.collapseBody}>
            <TextInput
              accessibilityLabel="Account holder name"
              placeholder="Account holder name"
              placeholderTextColor={p.outline}
              value={accountHolder}
              onChangeText={onChangeAccountHolder}
              style={styles.input}
            />
            <TextInput
              accessibilityLabel="UPI ID"
              placeholder="UPI ID (e.g. name@bank)"
              placeholderTextColor={p.outline}
              value={upiId}
              onChangeText={onChangeUpiId}
              autoCapitalize="none"
              style={styles.input}
            />
            <PrimaryButton
              label="Save Payout Account"
              loading={onboardPending}
              disabled={!accountHolder.trim() || !upiId.trim()}
              onPress={onSaveAccount}
            />
            {payoutMsg ? <Text style={styles.okText}>{payoutMsg}</Text> : null}
            {payoutErr ? <Text style={styles.errorText}>{payoutErr}</Text> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 11,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  artWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  artImg: { width: '100%', height: '100%' },
  artVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
  },
  headerCopy: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.bold, fontSize: 15, color: p.onBackground },
  sub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  statBox: { flex: 1, alignItems: 'center', gap: 2 },
  statLabel: {
    fontFamily: fonts.bold,
    fontSize: 8.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  statValue: {
    fontFamily: fonts.extrabold,
    fontSize: 14.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  statAccent: { color: p.primary },
  statWarn: { color: '#B45309' },
  statDivider: { width: 1, height: 26, backgroundColor: '#DAE3DC' },
  quotaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F3F7F4',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  quotaText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    lineHeight: 15,
  },
  quotaWarn: { color: '#92400E' },
  hint: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 16 },
  warnText: { fontFamily: fonts.semibold, fontSize: 12, color: '#92400E', lineHeight: 16 },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  slabList: { gap: 7 },
  slabCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 58,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: '#E1EAE3',
    backgroundColor: '#F8FAF9',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  slabCardActive: {
    borderColor: p.primary,
    backgroundColor: '#ECFDF5',
  },
  slabCardDisabled: { opacity: 0.5 },
  slabCopy: { flex: 1, gap: 2 },
  slabTitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: p.onBackground,
  },
  slabTitleActive: { color: '#065F46' },
  slabArrival: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B6C4BB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: { borderColor: p.primary },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: p.primary,
  },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F7F4',
    borderWidth: 1,
    borderColor: '#E1EAE3',
    paddingHorizontal: 14,
    fontFamily: fonts.medium,
    fontSize: 14,
    color: p.onSurface,
  },
  cta: { minHeight: 50 },
  guideLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#DCE5DE',
    backgroundColor: '#F8FBF9',
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 56,
  },
  guideIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guideCopy: { flex: 1, gap: 1 },
  guideTitle: { fontFamily: fonts.bold, fontSize: 13, color: p.onBackground },
  guideSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, lineHeight: 14.5 },
  collapseHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#EEF2EF',
    paddingTop: 12,
    minHeight: 44,
  },
  collapseCopy: { gap: 1 },
  collapseTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onBackground },
  collapseSub: { fontFamily: fonts.medium, fontSize: 12, color: p.primary },
  collapseBody: { gap: 10, paddingTop: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chipBtn: {
    minHeight: 44,
    minWidth: 78,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: '#F3F7F4',
    borderWidth: 1,
    borderColor: '#DCE5DE',
    paddingHorizontal: 12,
  },
  dayBtn: {
    minHeight: 42,
    minWidth: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.full,
    backgroundColor: '#F3F7F4',
    borderWidth: 1,
    borderColor: '#DCE5DE',
    paddingHorizontal: 8,
  },
  chipBtnActive: { backgroundColor: '#071A14', borderColor: '#071A14' },
  chipText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.onSurfaceVariant },
  chipTextActive: { color: '#FFFFFF', fontFamily: fonts.bold },
  recentWrap: {
    borderTopWidth: 1,
    borderTopColor: '#EEF2EF',
    paddingTop: 12,
    gap: 8,
  },
  recentTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onBackground },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 4,
  },
  historyCopy: { flex: 1, gap: 1 },
  historyAmt: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  pressed: { opacity: 0.78 },
});
