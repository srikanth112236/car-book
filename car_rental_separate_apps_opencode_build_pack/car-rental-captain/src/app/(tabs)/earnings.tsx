import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Share2, Wallet } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, ApiError, newIdempotencyKey } from '../../api/client';
import { CommissionPerformanceCard } from '../../components/earnings/CommissionPerformanceCard';
import { EarningsHeroCard } from '../../components/earnings/EarningsHeroCard';
import { EarningsSkeleton } from '../../components/earnings/EarningsSkeleton';
import { LedgerRow, type LedgerEntryItem } from '../../components/earnings/LedgerRow';
import { PayoutHubCard } from '../../components/earnings/PayoutHubCard';
import { RewardsSummaryCard } from '../../components/earnings/RewardsSummaryCard';
import { useCaptainI18n } from '../../lib/language';
import { EmptyState, StatusPill } from '../../components/ui/Primitives';
import { useRewardsSnapshotQuery } from '../../hooks/useRewardsSnapshotQuery';
import { useRewardsSync } from '../../hooks/useRewardsSync';
import {
  buildPayoutSlabCards,
  buildStatementBreakdownRows,
  parseRupeesToPaise,
  payoutErrorMessage,
  payoutSlabLabel,
  payoutStatusLabel,
  resolvePayoutQuota,
  statementRangeForTab,
  type CaptainPayoutItem,
  type CaptainPayoutsSnapshot,
  type CaptainStatement,
  type EarningsTab,
  type PayoutSpeedSlab,
} from '../../lib/payout-view';
import { formatRewardRupees, type RewardSnapshotView } from '../../lib/rewards-view';
import {
  evaluateCashBlock,
  getSlabProgressPct,
  type CaptainFinanceSummary,
} from '../../lib/rider-payment-view';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

type LinkedAccountStatus = {
  status?: string;
  accountId?: string;
  kycStatus?: string;
  payoutsEnabled?: boolean;
};

type SectionTab = 'overview' | 'payouts' | 'ledger';

const TIME_TABS: { key: EarningsTab; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'statement', label: 'Statement' },
];

const SECTION_TABS: { key: SectionTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'payouts', label: 'Payouts' },
  { key: 'ledger', label: 'Ledger' },
];

export default function CaptainEarningsScreen() {
  const { t } = useCaptainI18n();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { status: rewardsSyncStatus } = useRewardsSync('captain');

  const [tab, setTab] = useState<EarningsTab>('today');
  const [section, setSection] = useState<SectionTab>('overview');
  const [accountHolder, setAccountHolder] = useState('');
  const [upiId, setUpiId] = useState('');
  const [payoutMsg, setPayoutMsg] = useState<string | null>(null);
  const [payoutErr, setPayoutErr] = useState<string | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [selectedSlab, setSelectedSlab] = useState<PayoutSpeedSlab>('instant_15m');
  const [instantMsg, setInstantMsg] = useState<string | null>(null);
  const [instantErr, setInstantErr] = useState<string | null>(null);
  const [scheduleOverride, setScheduleOverride] = useState<'manual' | 'daily' | 'weekly' | null>(null);
  const [weeklyDayOverride, setWeeklyDayOverride] = useState<number | null>(null);
  const [scheduleMsg, setScheduleMsg] = useState<string | null>(null);
  const [shareErr, setShareErr] = useState<string | null>(null);
  const instantKeyRef = useRef<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['captain-finance-summary'],
    queryFn: () => api<CaptainFinanceSummary>('/rider/rides/finance/summary'),
  });

  const rewardsQuery = useRewardsSnapshotQuery<RewardSnapshotView>(
    ['captain-rewards'],
    () => api<RewardSnapshotView>('/rider/rewards'),
  );
  const rewards = rewardsQuery.data;
  const rewardsFreeDayActive = Boolean(
    rewards?.freeDayActive || rewards?.commission?.freeDayActive,
  );
  const rewardsFreeDayCredits = Math.max(
    Number(rewards?.freeDays?.availableCount ?? 0),
    Number(rewards?.commission?.freeDayCreditsAvailable ?? 0),
  );

  const ledgerQuery = useQuery({
    queryKey: ['captain-ledger'],
    queryFn: () => api<LedgerEntryItem[]>('/rider/rides/ledger?page=1&limit=30'),
  });

  const linkedQuery = useQuery({
    queryKey: ['captain-linked-account'],
    queryFn: () => api<LinkedAccountStatus>('/rider/rides/linked-account').catch(() => null),
  });

  const payoutsQuery = useQuery({
    queryKey: ['captain-payouts'],
    queryFn: () =>
      api<CaptainPayoutsSnapshot>('/rider/rides/finance/payouts?page=1&limit=20'),
  });
  const payoutsData = payoutsQuery.data;
  const serverScheduleType = payoutsData?.schedule.schedule;
  const scheduleType =
    scheduleOverride ??
    (serverScheduleType === 'daily' || serverScheduleType === 'weekly'
      ? serverScheduleType
      : 'manual');
  const weeklyDay = weeklyDayOverride ?? payoutsData?.schedule.weeklyDay ?? 1;

  const range = useMemo(() => statementRangeForTab(tab, new Date()), [tab]);
  const statementQuery = useQuery({
    queryKey: ['captain-statement', range.from, range.to],
    enabled: tab !== 'today',
    queryFn: () =>
      api<CaptainStatement>(
        `/rider/rides/finance/statement?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&format=json`,
      ),
  });
  const statement = statementQuery.data;

  const invalidateFinance = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['captain-finance-summary'] });
    void qc.invalidateQueries({ queryKey: ['captain-payouts'] });
    void qc.invalidateQueries({ queryKey: ['captain-ledger'] });
    void qc.invalidateQueries({ queryKey: ['captain-statement'] });
    void qc.invalidateQueries({ queryKey: ['captain-rewards'] });
  }, [qc]);

  const onboardMutation = useMutation({
    mutationFn: () =>
      api('/rider/rides/linked-account', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { accountHolderName: accountHolder.trim(), upiId: upiId.trim() },
      }),
    onSuccess: () => {
      setPayoutErr(null);
      setPayoutMsg('Payout setup submitted for verification.');
      setAccountHolder('');
      setUpiId('');
      void qc.invalidateQueries({ queryKey: ['captain-linked-account'] });
    },
    onError: (err: Error) => setPayoutErr(err.message),
  });

  const instantMutation = useMutation({
    mutationFn: async (payload: { amountPaise?: number; speedSlab: PayoutSpeedSlab }) => {
      if (!instantKeyRef.current) instantKeyRef.current = newIdempotencyKey();
      return api<CaptainPayoutItem>('/rider/rides/finance/payouts/instant', {
        method: 'POST',
        idempotencyKey: instantKeyRef.current,
        body: {
          ...(payload.amountPaise ? { amountPaise: payload.amountPaise } : {}),
          speedSlab: payload.speedSlab,
        },
      });
    },
    onSuccess: (res, payload) => {
      instantKeyRef.current = null;
      setInstantErr(null);
      setWithdrawAmount('');
      const slab = payload?.speedSlab ?? 'instant_15m';
      const scheduledAt = res.eligibleAt ? new Date(res.eligibleAt) : null;
      setInstantMsg(
        res.status === 'failed'
          ? `Payout failed (${res.failureReason ?? 'provider error'}). Balance released — your daily request slot is free again.`
          : res.status === 'requested' && slab !== 'instant_15m'
            ? `${payoutSlabLabel(slab)} scheduled: ${formatInrPaise(res.netPayoutPaise)} (₹0 fee)${
                scheduledAt
                  ? ` · eligible ${scheduledAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`
                  : ''
              }.`
            : `${payoutSlabLabel(slab)} ${payoutStatusLabel(res.status).toLowerCase()}: ${formatInrPaise(res.netPayoutPaise)}${
                res.feePaise > 0 ? ` (after ${formatInrPaise(res.feePaise)} fee)` : ''
              }.`,
      );
      invalidateFinance();
    },
    onError: (err: Error) => {
      instantKeyRef.current = null;
      setInstantErr(payoutErrorMessage(err as any));
      if (
        err instanceof ApiError &&
        (err.code === 'PAYOUT_DAILY_LIMIT_REACHED' || err.reasonCode === 'DAILY_REQUEST_LIMIT')
      ) {
        setInstantMsg(null);
        void qc.invalidateQueries({ queryKey: ['captain-payouts'] });
      }
    },
  });

  const scheduleMutation = useMutation({
    mutationFn: () =>
      api('/rider/rides/finance/payouts/schedule', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          schedule: scheduleType,
          enabled: scheduleType !== 'manual',
          ...(scheduleType === 'weekly' ? { weeklyDay } : {}),
          minAmountPaise: payoutsData?.minAmountPaise ?? 0,
        },
      }),
    onSuccess: () => {
      setScheduleMsg(
        scheduleType === 'manual'
          ? 'Auto payout off. Withdraw manually anytime.'
          : `Auto ${scheduleType} payout saved.`,
      );
      void qc.invalidateQueries({ queryKey: ['captain-payouts'] });
    },
    onError: (err: Error) => setScheduleMsg(err.message),
  });

  const shareStatement = useCallback(async () => {
    try {
      setShareErr(null);
      const csvStatement = await api<CaptainStatement>(
        `/rider/rides/finance/statement?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&format=csv`,
      );
      if (!csvStatement.csv) throw new Error('Statement CSV is unavailable right now.');
      await Share.share({
        title: 'Kwiqdo earnings statement',
        message: csvStatement.csv,
      });
    } catch (error: unknown) {
      setShareErr(
        error instanceof Error ? error.message : 'Could not share statement.',
      );
    }
  }, [range.from, range.to]);

  const handleWithdraw = useCallback(() => {
    setInstantErr(null);
    setInstantMsg(null);
    if (!withdrawAmount.trim()) {
      instantMutation.mutate({ speedSlab: selectedSlab });
      return;
    }
    const amountPaise = parseRupeesToPaise(withdrawAmount);
    if (amountPaise === null) {
      setInstantErr('Enter a valid amount in rupees.');
      return;
    }
    instantMutation.mutate({ amountPaise, speedSlab: selectedSlab });
  }, [instantMutation, selectedSlab, withdrawAmount]);

  const handleSelectSlab = useCallback((slab: PayoutSpeedSlab) => {
    setInstantErr(null);
    setInstantMsg(null);
    setSelectedSlab(slab);
  }, []);

  const handleSaveSchedule = useCallback(() => {
    setScheduleMsg(null);
    scheduleMutation.mutate();
  }, [scheduleMutation]);

  const handleRefreshAll = useCallback(() => {
    void summaryQuery.refetch();
    void ledgerQuery.refetch();
    void payoutsQuery.refetch();
    void rewardsQuery.refetch();
    if (tab !== 'today') void statementQuery.refetch();
  }, [ledgerQuery, payoutsQuery, rewardsQuery, statementQuery, summaryQuery, tab]);

  const handleOpenMilestones = useCallback(() => router.push('/milestones'), []);
  const handleOpenFreeDay = useCallback(() => router.push('/rewards/free-day'), []);
  const handleOpenReferrals = useCallback(() => router.push('/referrals'), []);

  const summary = summaryQuery.data;
  const cashBlock = evaluateCashBlock(summary);
  const slabPct = getSlabProgressPct(summary);
  const onlineSharePct = summary?.onlineSharePct ?? 0;
  const minOnlinePct = summary?.onlinePolicy?.minOnlineSharePct ?? 40;
  const isTodayTab = tab === 'today';
  const tabLabel = tab === 'week' ? 'This Week' : tab === 'month' ? 'This Month' : 'Statement';
  const heroAmountPaise = isTodayTab
    ? (summary?.todayEarningsPaise ?? 0)
    : (statement?.totals.netRideEarningsPaise ?? 0);
  const payoutQuota = resolvePayoutQuota(payoutsData);
  const selectedSlabCard =
    buildPayoutSlabCards(payoutsData, selectedSlab).find((card) => card.selected) ?? null;
  const instantDisabled =
    instantMutation.isPending ||
    !payoutsData ||
    payoutsData.instantPayoutEnabled !== true ||
    payoutsData.availablePaise < payoutsData.minAmountPaise ||
    payoutQuota.limitReached ||
    selectedSlabCard?.available === false;

  const listEntries: LedgerEntryItem[] = useMemo(
    () => (isTodayTab ? (ledgerQuery.data ?? []) : [...(statement?.entries ?? [])].reverse()),
    [isTodayTab, ledgerQuery.data, statement?.entries],
  );

  const summaryRows = useMemo(() => {
    if (!summary) return [];
    const grossPaise = isTodayTab
      ? (summary.todayGrossFarePaise ?? 0)
      : (statement?.totals.grossFarePaise ?? 0);
    const feePaise = isTodayTab
      ? summary.todayCommissionPaise
      : (statement?.totals.commissionPaise ?? 0);
    return [
      { label: 'Net Earnings', value: formatInrPaise(heroAmountPaise), accent: true },
      { label: 'Gross Fare', value: formatInrPaise(grossPaise) },
      { label: 'Commission Fee', value: `-${formatInrPaise(feePaise)}`, debit: feePaise > 0 },
      { label: 'Payable Balance', value: formatInrPaise(summary.payablePaise), accent: true },
      { label: 'Cash Dues', value: formatInrPaise(summary.duesPaise), warn: summary.duesPaise > 0 },
      { label: 'Commission Slab', value: `#${summary.slabNumber} (${(summary.rateBps / 100).toFixed(1)}%)` },
      { label: 'Online Share', value: `${onlineSharePct}% (min ${minOnlinePct}%)`, warn: onlineSharePct < minOnlinePct },
      { label: 'Total Rewards', value: formatRewardRupees(rewards?.totalEarnedPaise ?? 0), accent: true },
    ];
  }, [heroAmountPaise, isTodayTab, minOnlinePct, onlineSharePct, rewards?.totalEarnedPaise, statement?.totals.commissionPaise, statement?.totals.grossFarePaise, summary]);

  const renderLedgerItem = useCallback(
    ({ item }: { item: LedgerEntryItem }) => <LedgerRow item={item} />,
    [],
  );

  const showSkeleton = summaryQuery.isLoading && !summary;
  const activeLedgerData = section === 'ledger' && !showSkeleton ? listEntries : [];
  const bottomPad = Math.max(insets.bottom, 12) + 88;

  const header = (
    <View style={[styles.headerWrap, { paddingTop: Math.max(insets.top, 8) }]}>
      {/* Compact Header + Time Range Selector */}
      <View style={styles.topBar}>
        <Text style={styles.title}>Earnings</Text>
        {tab === 'statement' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share statement CSV"
            onPress={() => void shareStatement()}
            style={({ pressed }) => [styles.csvPill, pressed && styles.pressed]}
          >
            <Share2 color={p.primary} size={14} strokeWidth={2.3} />
            <Text style={styles.csvPillText}>CSV</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.segment} accessibilityRole="tablist">
        {TIME_TABS.map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setTab(item.key);
              }}
              style={({ pressed }) => [
                styles.segItem,
                active && styles.segItemActive,
                pressed && !active && styles.segPressed,
              ]}
            >
              <Text
                style={[styles.segText, active && styles.segTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
              >
                {item.key === 'today'
                  ? t('today')
                  : item.key === 'week'
                    ? t('week')
                    : item.key === 'month'
                      ? t('month')
                      : t('statement')}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {showSkeleton ? <EarningsSkeleton /> : null}

      {summaryQuery.error ? (
        <View style={styles.errorCard}>
          <Text style={styles.errorText}>{(summaryQuery.error as Error).message}</Text>
        </View>
      ) : null}

      {summary ? (
        <>
          <EarningsHeroCard
            isTodayTab={isTodayTab}
            tabLabel={tabLabel}
            heroAmountPaise={heroAmountPaise}
            rideCount={isTodayTab ? summary.todayRideCount : (statement?.totals.rideCount ?? 0)}
            grossFarePaise={statement?.totals.grossFarePaise}
            commissionPaise={
              isTodayTab
                ? summary.todayCommissionPaise
                : (statement?.totals.commissionPaise ?? 0)
            }
            payablePaise={summary.payablePaise}
            duesPaise={summary.duesPaise}
            onRefresh={handleRefreshAll}
          />

          {/* Compact 3-View Underline Tab Bar (Overview | Payouts | Ledger) */}
          <View style={styles.viewTabs} accessibilityRole="tablist">
            {SECTION_TABS.map((item) => {
              const active = section === item.key;
              const label =
                item.key === 'overview'
                  ? t('overview')
                  : item.key === 'payouts'
                    ? t('payouts')
                    : listEntries.length > 0
                      ? `${t('ledger')} (${listEntries.length})`
                      : t('ledger');
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    setSection(item.key);
                  }}
                  style={[styles.viewTab, active && styles.viewTabActive]}
                >
                  <Text
                    style={[styles.viewTabText, active && styles.viewTabTextActive]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* TAB 1: COMPACT TABULAR OVERVIEW */}
          {section === 'overview' ? (
            <View style={styles.tabBody}>
              <View style={styles.tableCard}>
                <View style={styles.tableHead}>
                  <Text style={styles.tableHeadText}>
                    {isTodayTab ? 'TODAY SUMMARY' : `${tabLabel.toUpperCase()} SUMMARY`}
                  </Text>
                  <StatusPill
                    label={`${isTodayTab ? summary.todayRideCount : (statement?.totals.rideCount ?? 0)} rides`}
                    tone="neutral"
                  />
                </View>
                {summaryRows.map((row, idx) => (
                  <View
                    key={row.label}
                    style={[
                      styles.tableRow,
                      idx < summaryRows.length - 1 && styles.tableBorder,
                      idx % 2 === 1 && styles.tableRowAlt,
                    ]}
                  >
                    <Text style={styles.tableLabel}>{row.label}</Text>
                    <Text
                      style={[
                        styles.tableValue,
                        row.accent && styles.tableAccent,
                        row.debit && styles.debitText,
                        row.warn && styles.warnValue,
                      ]}
                    >
                      {row.value}
                    </Text>
                  </View>
                ))}
              </View>

              <CommissionPerformanceCard
                summary={summary}
                slabPct={slabPct}
                onlineSharePct={onlineSharePct}
                minOnlinePct={minOnlinePct}
                cashBlockReasons={cashBlock.reasons}
                rewardsSyncStatus={rewardsSyncStatus}
              />

              <RewardsSummaryCard
                rewards={rewards}
                freeDayActive={rewardsFreeDayActive}
                freeDayCredits={rewardsFreeDayCredits}
                onOpenMilestones={handleOpenMilestones}
                onOpenFreeDay={handleOpenFreeDay}
                onOpenReferrals={handleOpenReferrals}
              />
            </View>
          ) : null}

          {/* TAB 2: FOCUSED PAYOUTS & UPI */}
          {section === 'payouts' ? (
            <PayoutHubCard
              payoutsData={payoutsData}
              payoutsLoading={payoutsQuery.isLoading}
              payoutsError={payoutsQuery.error as Error | null}
              withdrawAmount={withdrawAmount}
              onChangeWithdrawAmount={setWithdrawAmount}
              instantPending={instantMutation.isPending}
              instantDisabled={instantDisabled}
              instantMsg={instantMsg}
              instantErr={instantErr}
              onWithdraw={handleWithdraw}
              selectedSlab={selectedSlab}
              onSelectSlab={handleSelectSlab}
              onOpenPaymentsGuide={() => router.push('/payments-guide')}
              scheduleType={scheduleType}
              weeklyDay={weeklyDay}
              schedulePending={scheduleMutation.isPending}
              scheduleMsg={scheduleMsg}
              onChangeScheduleType={setScheduleOverride}
              onChangeWeeklyDay={setWeeklyDayOverride}
              onSaveSchedule={handleSaveSchedule}
              linkedStatus={linkedQuery.data?.status}
              payoutsEnabled={linkedQuery.data?.payoutsEnabled}
              accountHolder={accountHolder}
              upiId={upiId}
              onboardPending={onboardMutation.isPending}
              payoutMsg={payoutMsg}
              payoutErr={payoutErr}
              onChangeAccountHolder={setAccountHolder}
              onChangeUpiId={setUpiId}
              onSaveAccount={() => onboardMutation.mutate()}
            />
          ) : null}

          {/* TAB 3: STATEMENT BREAKDOWN (when Week/Month/Statement selected in Ledger) */}
          {section === 'ledger' && !isTodayTab && statement?.totals ? (
            <View style={styles.tableCard}>
              <View style={styles.tableHead}>
                <Text style={styles.tableHeadText}>{tabLabel.toUpperCase()} BREAKDOWN</Text>
                <StatusPill label={`${statement.totals.rideCount} rides`} tone="neutral" />
              </View>
              {buildStatementBreakdownRows(statement.totals).map((row, idx, arr) => (
                <View
                  key={row.key}
                  style={[
                    styles.tableRow,
                    idx < arr.length - 1 && styles.tableBorder,
                    idx % 2 === 1 && styles.tableRowAlt,
                  ]}
                >
                  <Text style={styles.tableLabel}>{row.label}</Text>
                  <Text
                    style={[
                      styles.tableValue,
                      row.amountPaise < 0 && styles.debitText,
                    ]}
                  >
                    {row.amountPaise === 0
                      ? formatInrPaise(0)
                      : `${row.amountPaise > 0 ? '+' : '-'}${formatInrPaise(Math.abs(row.amountPaise))}`}
                  </Text>
                </View>
              ))}
              {shareErr ? <Text style={styles.errorInline}>{shareErr}</Text> : null}
              {statementQuery.isLoading ? <ActivityIndicator color={p.primary} /> : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );

  return (
    <View style={styles.container}>
      <FlashList
        data={activeLedgerData}
        keyExtractor={(item) => item.entryId}
        ListHeaderComponent={header}
        renderItem={renderLedgerItem}
        contentInsetAdjustmentBehavior="automatic"
        ListEmptyComponent={
          section === 'ledger' && !showSkeleton ? (
            <View style={styles.emptyCard}>
              <EmptyState
                Icon={Wallet}
                title={
                  ledgerQuery.isLoading || statementQuery.isLoading
                    ? 'Loading ledger…'
                    : 'No ledger entries yet'
                }
                body="Completed rides, commissions, and payouts appear here automatically."
              />
            </View>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={
              summaryQuery.isRefetching ||
              ledgerQuery.isRefetching ||
              payoutsQuery.isRefetching ||
              statementQuery.isRefetching
            }
            onRefresh={handleRefreshAll}
            tintColor={p.primary}
            colors={[p.primary]}
          />
        }
        contentContainerStyle={[styles.listContent, { paddingBottom: bottomPad }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  listContent: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
  },
  headerWrap: { gap: 12, marginBottom: 4 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: p.onBackground,
    letterSpacing: -0.4,
  },
  csvPill: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.full,
    paddingHorizontal: 12,
  },
  csvPillText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  segment: {
    flexDirection: 'row',
    backgroundColor: '#E8EEEA',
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
    paddingHorizontal: 4,
  },
  segPressed: { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE5DE',
  },
  segText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: '#071A14' },
  viewTabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#DCE5DE',
  },
  viewTab: {
    flex: 1,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2.5,
    borderBottomColor: 'transparent',
  },
  viewTabActive: { borderBottomColor: '#071A14' },
  viewTabText: { fontFamily: fonts.semibold, fontSize: 13, color: p.onSurfaceVariant },
  viewTabTextActive: { fontFamily: fonts.extrabold, color: '#071A14' },
  tabBody: { gap: 12 },
  tableCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    overflow: 'hidden',
  },
  tableHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#F3F7F4',
    borderBottomWidth: 1,
    borderBottomColor: '#E1EAE3',
  },
  tableHeadText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.primary,
    letterSpacing: 0.7,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  tableRowAlt: { backgroundColor: '#FAFDFB' },
  tableBorder: { borderBottomWidth: 1, borderBottomColor: '#EEF2EF' },
  tableLabel: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurfaceVariant },
  tableValue: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  tableAccent: { color: p.primary, fontFamily: fonts.extrabold },
  debitText: { color: '#B91C1C' },
  warnValue: { color: '#B45309' },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: radii.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  errorInline: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C', padding: 12 },
  emptyCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    marginTop: 4,
  },
  pressed: { opacity: 0.78 },
});
