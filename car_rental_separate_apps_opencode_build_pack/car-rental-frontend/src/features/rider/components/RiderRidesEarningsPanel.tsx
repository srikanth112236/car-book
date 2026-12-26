import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Info,
  RefreshCw,
  Share2,
  TrendingUp,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import { RiderApiError, newRiderIdempotencyKey, riderRidesApi } from '../api/rider-rides.api';
import {
  buildRiderOnlineShareView,
  buildRiderPaymentWarnings,
  buildRiderSlabProgress,
  buildRiderStatementBreakdownRows,
  formatPaise,
  ledgerEntryTypeLabel,
  resolveRiderDuesCaps,
  riderPayoutBlockerLabel,
  riderPayoutStatusLabel,
  riderReferralProgressLabel,
  riderReferralStatusLabel,
  riderShiftSuggestionLabel,
  riderStatementRangeForPreset,
  type RideLedgerEntryView,
  type RiderFinanceSummaryView,
  type RiderPayoutsView,
  type RiderReferralSummaryView,
  type RiderShiftSuggestionsView,
  type RiderStatementPreset,
  type RiderStatementView,
} from '../lib/rider-rides-view';

export interface RiderRidesEarningsPanelProps {
  token: string;
  vehicleClass?: string;
}

const DUE_CLASSES = ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'];

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not load local rides earnings.';
}

function formatDateTime(iso: unknown): string {
  if (!iso) return 'time unavailable';
  const parsed = new Date(String(iso));
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : 'time unavailable';
}

function formatSlabRange(slab: { fromRide: number; toRide: number | null }): string {
  return `Rides ${slab.fromRide}-${slab.toRide ?? 'plus'}`;
}

function formatPercent(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded}%`;
}

function toneClass(tone: 'danger' | 'warn' | 'info'): string {
  if (tone === 'danger') return 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]';
  if (tone === 'warn') return 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]';
  return 'border-[#c8d7ef] bg-[#eef4fc] text-[#274c7a]';
}

/**
 * Local Rides rider earnings panel (Phase 7.2): today's slab progress,
 * rolling 40% online-share indicator, balance/dues with caps, dues repayment
 * guidance and recent ride ledger entries, all from server finance APIs.
 */
export function RiderRidesEarningsPanel({ token, vehicleClass }: RiderRidesEarningsPanelProps) {
  const [summary, setSummary] = useState<RiderFinanceSummaryView | null>(null);
  const [ledger, setLedger] = useState<RideLedgerEntryView[]>([]);
  const [payouts, setPayouts] = useState<RiderPayoutsView | null>(null);
  const [referrals, setReferrals] = useState<RiderReferralSummaryView | null>(null);
  const [shiftSuggestions, setShiftSuggestions] = useState<RiderShiftSuggestionsView | null>(null);
  const [shiftBusy, setShiftBusy] = useState(false);
  const [shiftMsg, setShiftMsg] = useState<string | null>(null);
  const [referralsError, setReferralsError] = useState<string | null>(null);
  const [referralApplyCode, setReferralApplyCode] = useState('');
  const [referralBusy, setReferralBusy] = useState(false);
  const [referralMsg, setReferralMsg] = useState<string | null>(null);
  const [referralErr, setReferralErr] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [statement, setStatement] = useState<RiderStatementView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [payoutsError, setPayoutsError] = useState<string | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [instantBusy, setInstantBusy] = useState(false);
  const [instantMsg, setInstantMsg] = useState<string | null>(null);
  const [instantErr, setInstantErr] = useState<string | null>(null);
  const [scheduleType, setScheduleType] = useState<'manual' | 'daily' | 'weekly'>('manual');
  const [weeklyDay, setWeeklyDay] = useState(1);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleMsg, setScheduleMsg] = useState<string | null>(null);
  const [statementPreset, setStatementPreset] = useState<RiderStatementPreset>('month');
  const [statementBusy, setStatementBusy] = useState(false);
  const [statementErr, setStatementErr] = useState<string | null>(null);
  const instantKeyRef = useRef<string | null>(null);
  const scheduleHydratedRef = useRef(false);

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setLedgerError(null);
    setPayoutsError(null);
    setReferralsError(null);
    const [summaryResult, ledgerResult, payoutsResult, referralsResult, shiftResult] =
      await Promise.allSettled([
        riderRidesApi.getFinanceSummary(token),
        riderRidesApi.listLedger(token, 1, 20),
        riderRidesApi.getPayouts(token, 1, 20),
        riderRidesApi.getReferrals(token),
        riderRidesApi.getShiftSuggestions(token),
      ]);
    if (summaryResult.status === 'fulfilled') {
      setSummary(summaryResult.value ?? null);
    } else {
      setError(errorMessage(summaryResult.reason));
    }
    if (ledgerResult.status === 'fulfilled') {
      setLedger(Array.isArray(ledgerResult.value) ? ledgerResult.value : []);
    } else {
      setLedger([]);
      setLedgerError(errorMessage(ledgerResult.reason));
    }
    if (payoutsResult.status === 'fulfilled') {
      setPayouts(payoutsResult.value ?? null);
      const schedule = payoutsResult.value?.schedule;
      if (schedule && !scheduleHydratedRef.current) {
        scheduleHydratedRef.current = true;
        if (schedule.schedule === 'daily' || schedule.schedule === 'weekly') {
          setScheduleType(schedule.schedule);
        }
        if (typeof schedule.weeklyDay === 'number') setWeeklyDay(schedule.weeklyDay);
      }
    } else {
      setPayouts(null);
      setPayoutsError(errorMessage(payoutsResult.reason));
    }
    if (referralsResult.status === 'fulfilled') {
      setReferrals(referralsResult.value ?? null);
    } else {
      setReferrals(null);
      setReferralsError(errorMessage(referralsResult.reason));
    }
    setShiftSuggestions(shiftResult.status === 'fulfilled' ? (shiftResult.value ?? null) : null);
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const slabs = buildRiderSlabProgress(summary);
  const onlineShare = buildRiderOnlineShareView(summary);
  const warnings = buildRiderPaymentWarnings(summary, vehicleClass ?? undefined);

  const handleInstantPayout = async () => {
    if (!token || instantBusy) return;
    setInstantErr(null);
    setInstantMsg(null);
    let amountPaise: number | undefined;
    const raw = withdrawAmount.trim();
    if (raw) {
      const rupees = Number(raw.replace(/[₹,]/g, ''));
      if (!Number.isFinite(rupees) || rupees <= 0) {
        setInstantErr('Enter a valid amount in rupees.');
        return;
      }
      amountPaise = Math.round(rupees * 100);
    }
    if (!instantKeyRef.current) instantKeyRef.current = newRiderIdempotencyKey();
    setInstantBusy(true);
    try {
      const result = await riderRidesApi.requestInstantPayout(
        token,
        amountPaise ? { amountPaise } : {},
        instantKeyRef.current,
      );
      instantKeyRef.current = null;
      setWithdrawAmount('');
      setInstantMsg(
        result.status === 'failed'
          ? `Payout failed (${result.failureReason ?? 'provider error'}). Balance released — no money moved.`
          : `Instant payout ${riderPayoutStatusLabel(result.status).toLowerCase()}: ${formatPaise(result.netPayoutPaise ?? 0)} to your payout account.`,
      );
      await load();
    } catch (err) {
      setInstantErr(errorMessage(err));
    } finally {
      setInstantBusy(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!token || scheduleBusy) return;
    setScheduleBusy(true);
    setScheduleMsg(null);
    try {
      await riderRidesApi.setPayoutSchedule(
        token,
        {
          schedule: scheduleType,
          enabled: scheduleType !== 'manual',
          ...(scheduleType === 'weekly' ? { weeklyDay } : {}),
          minAmountPaise: payouts?.minAmountPaise ?? 0,
        },
        newRiderIdempotencyKey(),
      );
      setScheduleMsg(
        scheduleType === 'manual'
          ? 'Automatic payout off. Withdraw manually anytime.'
          : `Automatic ${scheduleType} payout saved.`,
      );
      await load();
    } catch (err) {
      setScheduleMsg(errorMessage(err));
    } finally {
      setScheduleBusy(false);
    }
  };

  const handleLoadStatement = async (preset: RiderStatementPreset) => {
    if (!token) return;
    setStatementPreset(preset);
    setStatementErr(null);
    setStatementBusy(true);
    try {
      const range = riderStatementRangeForPreset(preset);
      const result = await riderRidesApi.getStatement(token, { ...range, format: 'json' });
      setStatement(result);
    } catch (err) {
      setStatementErr(errorMessage(err));
    } finally {
      setStatementBusy(false);
    }
  };

  const handleDownloadStatement = async () => {
    if (!token || statementBusy) return;
    setStatementErr(null);
    setStatementBusy(true);
    try {
      const range = riderStatementRangeForPreset(statementPreset);
      const result = await riderRidesApi.getStatement(token, { ...range, format: 'csv' });
      if (!result.csv) throw new Error('Statement CSV is unavailable right now.');
      const blob = new Blob([result.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename ?? 'wheelhouse-earnings-statement.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setStatementErr(errorMessage(err));
    } finally {
      setStatementBusy(false);
    }
  };

  const payoutBlockers = payouts?.blockers ?? [];
  const myJoiningEvent = referrals?.events.find((event) => event.relation === 'referee');

  const handleSaveTopShiftWindow = async (index: number) => {
    const suggestion = shiftSuggestions?.suggestions?.[index];
    if (!token || !suggestion || shiftBusy) return;
    setShiftBusy(true);
    setShiftMsg(null);
    try {
      await riderRidesApi.saveShiftPlan(
        token,
        {
          windows: [
            {
              dayOfWeek: suggestion.dayOfWeek,
              startHour: suggestion.hourIst,
              endHour: Math.min(24, suggestion.hourIst + 3),
            },
          ],
          remindersEnabled: true,
        },
        newRiderIdempotencyKey(),
      );
      setShiftMsg('Top window saved to your shift plan with reminders on.');
    } catch (err) {
      setShiftMsg(errorMessage(err));
    } finally {
      setShiftBusy(false);
    }
  };

  const handleApplyReferral = async () => {
    if (!token || referralBusy) return;
    const code = referralApplyCode.trim().toUpperCase().replace(/[-\s]/g, '');
    if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(code)) {
      setReferralErr('Enter the 8-character referral code.');
      return;
    }
    setReferralErr(null);
    setReferralMsg(null);
    setReferralBusy(true);
    try {
      const result = await riderRidesApi.applyReferral(token, code, newRiderIdempotencyKey());
      setReferralApplyCode('');
      setReferralMsg(
        result.status === 'rewarded'
          ? 'Joining bonus credited to your earnings balance.'
          : `Code applied. Complete ${result.qualificationRequired} trips to unlock your joining bonus.`,
      );
      await load();
    } catch (err) {
      setReferralErr(errorMessage(err));
    } finally {
      setReferralBusy(false);
    }
  };
  const instantDisabled =
    instantBusy ||
    !token ||
    payouts?.instantPayoutEnabled !== true ||
    (payouts?.availablePaise ?? 0) < (payouts?.minAmountPaise ?? 0);

  return (
    <section
      id="rider-rides-earnings"
      data-testid="rider-rides-earnings-panel"
      className="space-y-4 rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Local rides
          </p>
          <h2 className="mt-0.5 flex items-center gap-1.5 text-base font-extrabold">
            <TrendingUp size={16} aria-hidden className="text-[#1f6b3a]" /> Rides earnings, slabs
            &amp; dues
          </h2>
          <p className="mt-0.5 text-[11px] text-[#6c655c]">
            Today&apos;s commission slabs, rolling online-payment share policy, balance/dues and ride
            ledger from the server finance summary.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/rider/ride"
            data-testid="rider-rides-go-to-mode"
            className="inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] px-2.5 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
          >
            Ride mode
          </Link>
          <button
            type="button"
            data-testid="rider-rides-earnings-refresh"
            onClick={() => void load()}
            disabled={loading || !token}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden /> Refresh
          </button>
        </div>
      </div>

      {!token ? (
        <p
          data-testid="rider-rides-earnings-token-missing"
          className="rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-xs text-[#7a5714]"
        >
          Rider sign-in required. Open the rider app and sign in to see local rides earnings.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          data-testid="rider-rides-earnings-error"
          className="flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      ) : null}

      {loading && !summary ? (
        <p role="status" className="text-xs font-semibold text-[#837b6f]">
          Loading local rides earnings...
        </p>
      ) : null}

      {summary ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">Today</p>
              <p data-testid="rider-rides-today-earnings" className="mt-1 text-base font-extrabold">
                {formatPaise(slabs.todayEarningsPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#837b6f]">
                {slabs.todayRideCount} completed ride{slabs.todayRideCount === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                Today commission
              </p>
              <p data-testid="rider-rides-today-commission" className="mt-1 text-base font-extrabold">
                {formatPaise(slabs.todayCommissionPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#837b6f]">Locked per completed ride</p>
            </div>
            <div className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
                Balance (payable)
              </p>
              <p data-testid="rider-rides-balance" className="mt-1 flex items-center gap-1 text-base font-extrabold text-[#1f6b3a]">
                <Wallet size={14} aria-hidden /> {formatPaise(warnings.payablePaise || summary.payablePaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#2f5d3e]">From completed rides</p>
            </div>
            <div className="rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#8a2f25]">Dues</p>
              <p data-testid="rider-rides-dues" className="mt-1 text-base font-extrabold text-[#8a2f25]">
                {formatPaise(warnings.duesPaise || summary.duesPaise)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#8a2f25]/80">
                {warnings.hardCapPaise !== undefined
                  ? `Hard cap ${formatPaise(warnings.hardCapPaise)}${vehicleClass ? ` (${vehicleClass})` : ''}`
                  : 'Caps by class below'}
              </p>
            </div>
          </div>

          <div
            data-testid="rider-rides-slab-progress"
            className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Today&apos;s commission slabs</h3>
                <p
                  data-testid="rider-rides-current-slab"
                  data-slab-number={slabs.slabNumber}
                  className="mt-0.5 text-xs font-semibold text-[#4a453d]"
                >
                  Current slab {slabs.slabNumber}: {slabs.slabRangeLabel} (effective{' '}
                  {formatPercent(slabs.ratePercent)})
                </p>
              </div>
              <span className="rounded-full border border-[#e5e2dc] bg-white px-2.5 py-1 text-[11px] font-bold text-[#555]">
                {slabs.nextSlabLabel}
              </span>
            </div>
            <ol className="mt-3 grid gap-2 sm:grid-cols-3">
              {slabs.slabs.map((slab) => (
                <li
                  key={slab.slab}
                  data-testid={`rider-rides-slab-${slab.slab}`}
                  data-current={slab.current ? 'true' : 'false'}
                  className={`rounded-xl border p-2.5 text-xs ${
                    slab.current
                      ? 'border-[#1f6b3a] bg-[#eef8f1] font-bold text-[#1f6b3a]'
                      : 'border-[#e5e2dc] bg-white text-[#555]'
                  }`}
                >
                  <p className="flex items-center justify-between gap-2">
                    <span>{formatSlabRange(slab)}</span>
                    {slab.current ? (
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase">
                        <CheckCircle2 size={11} aria-hidden /> Current
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 text-[11px]">{formatPercent(slab.ratePercent)} commission</p>
                </li>
              ))}
            </ol>
            <div className="mt-3">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#e5e2dc]" aria-hidden>
                <div
                  className="h-full rounded-full bg-[#1f6b3a]"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        slabs.slabs.length > 0
                          ? slabs.nextSlabRidesRemaining > 0
                            ? Math.round(
                                ((slabs.currentSlab
                                  ? Math.max(0, slabs.todayRideCount - slabs.currentSlab.fromRide + 1)
                                  : 0) /
                                  Math.max(
                                    1,
                                    (slabs.currentSlab?.toRide ?? slabs.todayRideCount) -
                                      (slabs.currentSlab?.fromRide ?? 1) +
                                      1,
                                  )) *
                                  100,
                              )
                            : 100
                          : 0,
                      ),
                    )}%`,
                  }}
                />
              </div>
              <p
                data-testid="rider-rides-slab-progress-label"
                className="mt-1.5 text-[11px] font-semibold text-[#4a453d]"
              >
                {slabs.progressLabel}
              </p>
            </div>
          </div>

          <div
            data-testid="rider-rides-online-share"
            data-online-share-pct={onlineShare.pct}
            data-min-share-pct={onlineShare.minPct}
            data-enforced={onlineShare.enforced ? 'true' : 'false'}
            className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Online payment share (server policy)</h3>
                <p className="mt-0.5 text-[11px] text-[#6c655c]">
                  Rolling window {onlineShare.windowRides} rides; minimum {onlineShare.minPct}% online
                  (online + company QR; default 40%), recovery at {onlineShare.recoveryPct}%.
                </p>
              </div>
              <span
                data-testid="rider-rides-online-share-policy"
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                  onlineShare.policy === 'online_only'
                    ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
                    : 'border-[#e5e2dc] bg-white text-[#555]'
                }`}
              >
                Policy: {onlineShare.policyLabel}
              </span>
            </div>
            <div className="mt-3">
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-[#e5e2dc]" aria-hidden>
                <div
                  className={`h-full rounded-full ${
                    onlineShare.belowMinimum && onlineShare.enforced
                      ? 'bg-[#b45309]'
                      : onlineShare.belowMinimum
                        ? 'bg-[#d6a23d]'
                        : 'bg-[#1f6b3a]'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, onlineShare.pct))}%` }}
                />
                <span
                  className="absolute top-0 h-3 w-0.5 bg-[#1f1f1f]"
                  style={{ left: `${Math.min(100, Math.max(0, onlineShare.minPct))}%` }}
                />
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span
                  data-testid="rider-rides-online-share-pct"
                  className="font-extrabold text-[#1f1f1f]"
                >
                  {onlineShare.pct}% online
                </span>
                <span className="font-semibold text-[#6c655c]">
                  Threshold {onlineShare.minPct}% - sample {onlineShare.rollingWindowRides}/
                  {onlineShare.minSampleRides} {onlineShare.enforced ? '(rule active)' : '(not enforced yet)'}
                </span>
              </div>
              <p
                data-testid="rider-rides-online-share-copy"
                className="mt-1.5 text-[11px] text-[#4a453d]"
              >
                {onlineShare.statusCopy}
              </p>
            </div>
          </div>

          {warnings.warnings.length > 0 ? (
            <ul data-testid="rider-rides-warnings" className="space-y-1.5">
              {warnings.warnings.map((entry) => (
                <li
                  key={entry.code}
                  data-testid={`rider-rides-warning-${entry.code}`}
                  className={`flex items-start gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-semibold ${toneClass(entry.tone)}`}
                >
                  {entry.tone === 'info' ? (
                    <Info size={13} aria-hidden className="mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
                  )}
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3">
            <h3 className="text-sm font-bold">Dues caps by vehicle class</h3>
            <ul data-testid="rider-rides-dues-caps" className="mt-2 grid gap-1.5 text-[11px] sm:grid-cols-2">
              {DUE_CLASSES.map((klass) => {
                const caps = resolveRiderDuesCaps(summary, klass);
                if (caps.source === 'unavailable') return null;
                const active = vehicleClass && vehicleClass === klass;
                return (
                  <li
                    key={klass}
                    data-testid={`rider-rides-dues-cap-${klass}`}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                      active
                        ? 'border-[#1f6b3a] bg-[#eef8f1] font-bold text-[#1f6b3a]'
                        : 'border-[#e5e2dc] bg-white text-[#555]'
                    }`}
                  >
                    <span>{klass}</span>
                    <span>
                      Soft {caps.softPaise !== undefined ? formatPaise(caps.softPaise) : 'n/a'} / Hard{' '}
                      {caps.hardPaise !== undefined ? formatPaise(caps.hardPaise) : 'n/a'}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] leading-relaxed text-[#6c655c]">
              Outstanding dues are auto-offset from future online/QR payouts and append-only ledger
              credits. There is no in-app repayment gateway in v1; contact support for manual dues
              repayment.
            </p>
            <Link
              to="/rider/support"
              data-testid="rider-dues-repayment-link"
              className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-[#1f6b3a] px-3 py-1.5 text-[11px] font-bold text-[#1f6b3a]"
            >
              Dues repayment help
            </Link>
          </div>

          <div
            data-testid="rider-rides-ledger"
            className="rounded-2xl border border-[#e5e2dc] bg-white p-3"
          >
            <h3 className="text-sm font-bold">Recent ride ledger entries</h3>
            {ledgerError ? (
              <p data-testid="rider-rides-ledger-error" role="alert" className="mt-2 text-[11px] font-semibold text-[#8a2f25]">
                {ledgerError}
              </p>
            ) : ledger.length === 0 ? (
              <p data-testid="rider-rides-ledger-empty" className="mt-2 text-xs text-[#6c655c]">
                No ride ledger entries yet. Completed rides post append-only fare/commission entries
                here.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[#efede8]">
                {ledger.map((entry) => {
                  const amount = Number(entry.amountPaise) || 0;
                  return (
                    <li
                      key={entry.entryId || `${entry.type}-${entry.occurredAt}`}
                      data-testid="rider-rides-ledger-entry"
                      className="flex items-start justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold">{ledgerEntryTypeLabel(entry.type)}</p>
                        <p className="break-words text-[11px] text-[#6c655c]">
                          {entry.description || entry.rideId || entry.referenceId || entry.entryId}
                        </p>
                        <p className="text-[10px] text-[#837b6f]">
                          {formatDateTime(entry.occurredAt)}
                          {entry.balanceAfterPaise !== undefined
                            ? ` - balance ${formatPaise(entry.balanceAfterPaise)}`
                            : ''}
                        </p>
                      </div>
                      <p
                        className={`shrink-0 font-extrabold ${
                          amount < 0 ? 'text-[#8a2f25]' : 'text-[#1f6b3a]'
                        }`}
                      >
                        {amount < 0 ? '-' : '+'}
                        {formatPaise(Math.abs(amount))}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div
            data-testid="rider-rides-instant-payout"
            className="rounded-2xl border border-[#b9dfc6] bg-[#eef8f1] p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-bold">
                  <Zap size={15} aria-hidden className="text-[#1f6b3a]" /> Instant payout
                </h3>
                <p className="mt-0.5 text-[11px] text-[#2f5d3e]">
                  Withdraw settled balance to your verified payout account. Fees apply only to
                  accelerated payouts beyond the daily free instant.
                </p>
              </div>
              <span
                data-testid="rider-rides-instant-payout-state"
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                  payouts?.instantPayoutEnabled === true && payoutBlockers.length === 0
                    ? 'border-[#b9dfc6] bg-white text-[#1f6b3a]'
                    : 'border-[#f0d9a6] bg-white text-[#7a5714]'
                }`}
              >
                {payouts?.instantPayoutEnabled !== true
                  ? 'Not enabled'
                  : payoutBlockers.length > 0
                    ? 'Blocked'
                    : 'Available'}
              </span>
            </div>

            {payoutsError ? (
              <p data-testid="rider-rides-payouts-error" role="alert" className="mt-2 text-[11px] font-semibold text-[#8a2f25]">
                {payoutsError}
              </p>
            ) : payouts ? (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-white p-2">
                    <p className="text-[10px] font-bold uppercase">Available</p>
                    <p data-testid="rider-rides-payout-available" className="text-sm font-extrabold text-[#1f6b3a]">
                      {formatPaise(payouts.availablePaise ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-2">
                    <p className="text-[10px] font-bold uppercase">Pending</p>
                    <p className="text-sm font-extrabold">{formatPaise(payouts.pendingPaise ?? 0)}</p>
                  </div>
                  <div className="rounded-xl bg-white p-2">
                    <p className="text-[10px] font-bold uppercase">Est. fee</p>
                    <p className="text-sm font-extrabold">
                      {payouts.freeInstantApplied
                        ? 'Free today'
                        : formatPaise(payouts.estimatedFeePaise ?? 0)}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-[#2f5d3e]">
                  Minimum {formatPaise(payouts.minAmountPaise ?? 0)} · {payouts.payoutsToday ?? 0}/
                  {payouts.maxPerDay ?? 0} instant payouts today
                </p>
                {payoutBlockers.slice(0, 3).map((code) => (
                  <p key={code} className="text-[11px] font-semibold text-[#7a5714]">
                    • {riderPayoutBlockerLabel(code)}
                  </p>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="rider-instant-amount">
                    Instant payout amount in rupees
                  </label>
                  <input
                    id="rider-instant-amount"
                    data-testid="rider-instant-amount"
                    inputMode="decimal"
                    placeholder="Amount ₹ (blank = all)"
                    value={withdrawAmount}
                    onChange={(event) => setWithdrawAmount(event.target.value)}
                    className="min-h-11 flex-1 rounded-xl border border-[#b9dfc6] bg-white px-3 text-sm"
                  />
                  <button
                    type="button"
                    data-testid="rider-instant-withdraw"
                    onClick={() => void handleInstantPayout()}
                    disabled={instantDisabled}
                    className="min-h-11 rounded-xl bg-[#1f6b3a] px-4 text-sm font-bold text-white disabled:opacity-45"
                  >
                    {instantBusy ? 'Sending…' : 'Withdraw now'}
                  </button>
                </div>
                {instantMsg ? (
                  <p data-testid="rider-instant-success" className="text-[11px] font-bold text-[#1f6b3a]">
                    {instantMsg}
                  </p>
                ) : null}
                {instantErr ? (
                  <p data-testid="rider-instant-error" role="alert" className="text-[11px] font-semibold text-[#8a2f25]">
                    {instantErr}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 border-t border-[#d7ead9] pt-3">
                  <label className="text-[11px] font-bold" htmlFor="rider-payout-schedule">
                    Auto payout
                  </label>
                  <select
                    id="rider-payout-schedule"
                    data-testid="rider-payout-schedule"
                    value={scheduleType}
                    onChange={(event) =>
                      setScheduleType(event.target.value as 'manual' | 'daily' | 'weekly')
                    }
                    className="min-h-11 rounded-xl border border-[#b9dfc6] bg-white px-2 text-sm"
                  >
                    <option value="manual">Manual only</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                  {scheduleType === 'weekly' ? (
                    <select
                      aria-label="Weekly payout day"
                      data-testid="rider-payout-weekly-day"
                      value={weeklyDay}
                      onChange={(event) => setWeeklyDay(Number(event.target.value))}
                      className="min-h-11 rounded-xl border border-[#b9dfc6] bg-white px-2 text-sm"
                    >
                      {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
                        (label, day) => (
                          <option key={label} value={day}>
                            {label}
                          </option>
                        ),
                      )}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    data-testid="rider-payout-schedule-save"
                    onClick={() => void handleSaveSchedule()}
                    disabled={scheduleBusy}
                    className="min-h-11 rounded-xl border border-[#1f6b3a] px-3 text-xs font-bold text-[#1f6b3a] disabled:opacity-45"
                  >
                    {scheduleBusy ? 'Saving…' : 'Save schedule'}
                  </button>
                  {scheduleMsg ? <p className="text-[11px] text-[#2f5d3e]">{scheduleMsg}</p> : null}
                </div>

                {(payouts.items ?? []).length > 0 ? (
                  <ul data-testid="rider-rides-payout-history" className="divide-y divide-[#d7ead9]">
                    {(payouts.items ?? []).slice(0, 5).map((item) => (
                      <li key={item.payoutId} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                        <span>
                          <span className="font-extrabold">{formatPaise(item.netPayoutPaise ?? 0)}</span>{' '}
                          <span className="text-[10px] text-[#2f5d3e]">
                            {formatDateTime(item.requestedAt)}
                            {item.status === 'failed' && item.failureReason
                              ? ` · ${item.failureReason}`
                              : ''}
                          </span>
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            item.status === 'paid'
                              ? 'border-[#b9dfc6] bg-white text-[#1f6b3a]'
                              : item.status === 'failed'
                                ? 'border-[#e6c9c4] bg-white text-[#8a2f25]'
                                : 'border-[#f0d9a6] bg-white text-[#7a5714]'
                          }`}
                        >
                          {riderPayoutStatusLabel(item.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>

          <div
            data-testid="rider-rides-statement"
            className="rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Earnings statement</h3>
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor="rider-statement-preset">
                  Statement period
                </label>
                <select
                  id="rider-statement-preset"
                  data-testid="rider-statement-preset"
                  value={statementPreset}
                  onChange={(event) =>
                    void handleLoadStatement(event.target.value as RiderStatementPreset)
                  }
                  className="min-h-11 rounded-xl border border-[#e5e2dc] bg-white px-2 text-xs"
                >
                  <option value="week">This week</option>
                  <option value="month">This month</option>
                  <option value="statement">Statement (month)</option>
                </select>
                <button
                  type="button"
                  data-testid="rider-statement-load"
                  onClick={() => void handleLoadStatement(statementPreset)}
                  disabled={statementBusy}
                  className="min-h-11 rounded-xl border border-[#e5e2dc] bg-white px-3 text-xs font-semibold disabled:opacity-45"
                >
                  {statementBusy ? 'Loading…' : 'View'}
                </button>
                <button
                  type="button"
                  data-testid="rider-statement-download"
                  onClick={() => void handleDownloadStatement()}
                  disabled={statementBusy}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[#1f6b3a] px-3 text-xs font-bold text-white disabled:opacity-45"
                >
                  <Download size={13} aria-hidden /> CSV
                </button>
              </div>
            </div>
            {statementErr ? (
              <p role="alert" className="mt-2 text-[11px] font-semibold text-[#8a2f25]">
                {statementErr}
              </p>
            ) : null}
            {statement?.totals ? (
              <div className="mt-2">
                <ul className="divide-y divide-[#efede8]">
                  {buildRiderStatementBreakdownRows(statement.totals).map((row) => (
                    <li key={row.key} className="flex items-center justify-between py-1.5 text-xs">
                      <span className="text-[#4a453d]">{row.label}</span>
                      <span className={`font-extrabold ${row.amountPaise < 0 ? 'text-[#8a2f25]' : 'text-[#1f6b3a]'}`}>
                        {row.amountPaise === 0
                          ? formatPaise(0)
                          : `${row.amountPaise > 0 ? '+' : '-'}${formatPaise(Math.abs(row.amountPaise))}`}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-[11px] text-[#6c655c]">
                  Opening {formatPaise(statement.openingBalancePaise ?? 0)} · Closing{' '}
                  {formatPaise(statement.closingBalancePaise ?? 0)} · {statement.totals.rideCount ?? 0} rides
                  (reconciles to ledger)
                </p>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-[#6c655c]">
                Choose a period and tap View to load the server statement, or download the CSV.
              </p>
            )}
          </div>

          <div
            data-testid="rider-rides-referrals"
            className="rounded-2xl border border-[#e5e2dc] bg-white p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-bold">
                  <Users size={15} aria-hidden className="text-[#1f6b3a]" /> Referrals &amp;
                  joining bonus
                </h3>
                <p className="mt-0.5 text-[11px] text-[#6c655c]">
                  Share your code — pilots earn a joining bonus after qualifying trips and you
                  earn when they qualify.
                </p>
              </div>
              <span className="rounded-full border border-[#e5e2dc] bg-[#faf9f6] px-2.5 py-1 text-[11px] font-bold text-[#555]">
                {referrals?.invitedCount ?? 0} invited
              </span>
            </div>
            {referralsError ? (
              <p role="alert" className="mt-2 text-[11px] font-semibold text-[#8a2f25]">
                {referralsError}
              </p>
            ) : referrals ? (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    data-testid="rider-referral-code"
                    className="text-2xl font-black tracking-[0.2em] text-[#1f6b3a]"
                  >
                    {referrals.code}
                  </p>
                  <button
                    type="button"
                    data-testid="rider-referral-copy"
                    onClick={() => {
                      void navigator.clipboard?.writeText(referrals.code).catch(() => undefined);
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    }}
                    className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 text-xs font-bold text-[#1f6b3a]"
                  >
                    <Copy size={13} aria-hidden /> {copiedCode ? 'Copied' : 'Copy code'}
                  </button>
                  <button
                    type="button"
                    data-testid="rider-referral-share"
                    onClick={() => {
                      const message = referrals.share?.message ?? referrals.shareMessage;
                      if (navigator.share) {
                        void navigator.share({ title: 'Join Kwiqdo Pilot', text: message }).catch(() => undefined);
                      } else {
                        void navigator.clipboard?.writeText(message).catch(() => undefined);
                        setCopiedCode(true);
                        setTimeout(() => setCopiedCode(false), 2000);
                      }
                    }}
                    className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 text-xs font-bold text-[#1f6b3a]"
                  >
                    <Share2 size={13} aria-hidden /> Share invite
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-[#faf9f6] p-2">
                    <p className="text-[10px] font-bold uppercase">Invited</p>
                    <p className="text-sm font-extrabold">{referrals.invitedCount}</p>
                  </div>
                  <div className="rounded-xl bg-[#faf9f6] p-2">
                    <p className="text-[10px] font-bold uppercase">Rewarded</p>
                    <p className="text-sm font-extrabold">{referrals.rewardedCount}</p>
                  </div>
                  <div className="rounded-xl bg-[#faf9f6] p-2">
                    <p className="text-[10px] font-bold uppercase">Earned</p>
                    <p className="text-sm font-extrabold text-[#1f6b3a]">
                      {formatPaise(referrals.totalRewardedPaise)}
                    </p>
                  </div>
                </div>
                {myJoiningEvent ? (
                  <p data-testid="rider-referral-joining" className="rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-[11px] font-semibold text-[#1f6b3a]">
                    Your joining bonus: {riderReferralProgressLabel(myJoiningEvent)} ·{' '}
                    {formatPaise(myJoiningEvent.refereeRewardPaise)}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor="rider-referral-apply">
                      Referral code to apply
                    </label>
                    <input
                      id="rider-referral-apply"
                      data-testid="rider-referral-apply"
                      placeholder="Invite code e.g. ABCD2345"
                      value={referralApplyCode}
                      onChange={(event) => setReferralApplyCode(event.target.value)}
                      className="min-h-11 flex-1 rounded-xl border border-[#e5e2dc] px-3 text-sm uppercase"
                    />
                    <button
                      type="button"
                      data-testid="rider-referral-apply-btn"
                      onClick={() => void handleApplyReferral()}
                      disabled={referralBusy}
                      className="min-h-11 rounded-xl bg-[#1f6b3a] px-3 text-xs font-bold text-white disabled:opacity-45"
                    >
                      {referralBusy ? 'Applying…' : 'Apply code'}
                    </button>
                  </div>
                )}
                {referralMsg ? (
                  <p className="text-[11px] font-bold text-[#1f6b3a]">{referralMsg}</p>
                ) : null}
                {referralErr ? (
                  <p role="alert" className="text-[11px] font-semibold text-[#8a2f25]">
                    {referralErr}
                  </p>
                ) : null}
                {(referrals.events ?? []).filter((event) => event.relation === 'referrer').length > 0 ? (
                  <ul data-testid="rider-referral-events" className="divide-y divide-[#efede8]">
                    {(referrals.events ?? [])
                      .filter((event) => event.relation === 'referrer')
                      .slice(0, 5)
                      .map((event) => (
                        <li key={event.eventId} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                          <span>
                            <span className="font-bold">
                              {event.refereeType === 'captain' ? 'Pilot invite' : 'Customer invite'}
                            </span>{' '}
                            <span className="text-[10px] text-[#6c655c]">
                              {riderReferralProgressLabel(event)} · reward{' '}
                              {formatPaise(event.referrerRewardPaise)}
                            </span>
                          </span>
                          <span className="rounded-full border border-[#e5e2dc] bg-[#faf9f6] px-2 py-0.5 text-[10px] font-bold text-[#555]">
                            {riderReferralStatusLabel(event.status)}
                          </span>
                        </li>
                      ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>

          {shiftSuggestions && (shiftSuggestions.suggestions?.length ?? 0) > 0 ? (
            <div
              data-testid="rider-rides-shift-suggestions"
              className="rounded-2xl border border-[#e5e2dc] bg-white p-3"
            >
              <h3 className="text-sm font-bold">Best shift windows (28-day demand)</h3>
              <ul className="mt-2 divide-y divide-[#efede8]">
                {(shiftSuggestions.suggestions ?? []).slice(0, 5).map((suggestion, index) => (
                  <li key={`${suggestion.dayOfWeek}-${suggestion.hourIst}`} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                    <span>
                      <span className="font-bold">{riderShiftSuggestionLabel(suggestion)}</span>{' '}
                      <span className="text-[10px] text-[#6c655c]">
                        {suggestion.demandCount} rides · avg {formatPaise(suggestion.avgNetEarningsPaise)}
                      </span>
                    </span>
                    <button
                      type="button"
                      data-testid={`rider-shift-save-top-${index}`}
                      onClick={() => void handleSaveTopShiftWindow(index)}
                      disabled={shiftBusy}
                      className="min-h-11 shrink-0 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-2.5 text-[11px] font-bold text-[#1f6b3a] disabled:opacity-45"
                    >
                      Save window
                    </button>
                  </li>
                ))}
              </ul>
              {shiftMsg ? <p className="mt-2 text-[11px] font-bold text-[#1f6b3a]">{shiftMsg}</p> : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
