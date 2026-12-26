import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  RefreshCw,
  Share2,
  Sparkles,
  Ticket,
  Users,
  Wallet,
} from 'lucide-react';
import { ridesCustomerApi } from '@/features/rides-customer/api/rides-customer.api';
import type {
  RideCashbackWallet,
  RideCustomerDiscountEntry,
  RideCustomerRewards,
  RideReferralSummary,
} from '@/features/rides-customer/types';

function formatPaise(paise: unknown): string {
  const safe = Number.isFinite(Number(paise)) ? Math.round(Number(paise)) : 0;
  const hasFraction = Math.abs(safe) % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(safe / 100);
}

function formatDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function daysUntil(iso?: string): string {
  const target = new Date(String(iso ?? '')).getTime();
  if (!Number.isFinite(target)) return '';
  const days = Math.max(0, Math.ceil((target - Date.now()) / 86_400_000));
  return days <= 0 ? 'Resets today' : `Resets in ${days} day${days === 1 ? '' : 's'}`;
}

function discountStatusLabel(status: string): string {
  const value = String(status ?? '').toLowerCase();
  if (value === 'applied') return 'Applied';
  if (value === 'reserved') return 'Reserved';
  if (value === 'reversed') return 'Reversed';
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Recorded';
}

function legacyWalletRemaining(wallet: RideCashbackWallet | undefined): {
  remaining: number;
  max: number;
  next: number;
  expiring: number;
} {
  const max = Math.max(1, Math.floor(Number(wallet?.maxRides || 5)));
  const remaining = Math.max(0, Math.floor(Number(wallet?.ridesRemaining || 0)));
  const installments = Array.isArray(wallet?.installmentsPaise) ? wallet!.installmentsPaise! : [];
  const used =
    wallet?.installmentsUsed !== undefined
      ? Math.floor(Number(wallet.installmentsUsed) || 0)
      : Math.max(0, installments.length - remaining);
  const next = Math.max(
    0,
    Math.round(Number(wallet?.nextInstallmentPaise ?? installments[used] ?? 0)),
  );
  const expiring = Math.max(
    0,
    Math.round(Number(wallet?.totalCashbackPaise || 0)) -
      Math.round(Number(wallet?.usedPaise || 0)) -
      Math.round(Number(wallet?.settledPaise || 0)),
  );
  return { remaining, max, next, expiring };
}

function discountEntriesFrom(
  snapshotEntries: RideCustomerDiscountEntry[] | undefined,
  historyEntries: RideCustomerDiscountEntry[] | undefined,
): RideCustomerDiscountEntry[] {
  const source =
    Array.isArray(snapshotEntries) && snapshotEntries.length > 0
      ? snapshotEntries
      : Array.isArray(historyEntries)
        ? historyEntries
        : [];
  const seen = new Set<string>();
  const rows: RideCustomerDiscountEntry[] = [];
  for (const entry of source) {
    const key = entry.discountId || `${entry.rideId}:${entry.reservedAt || entry.appliedAt || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(entry);
  }
  return rows.sort((a, b) =>
    String(b.appliedAt || b.reservedAt || b.reversedAt || '').localeCompare(
      String(a.appliedAt || a.reservedAt || a.reversedAt || ''),
    ),
  );
}

export function PortalSavingsPage() {
  const qc = useQueryClient();
  const [applyCode, setApplyCode] = useState('');
  const [referralMsg, setReferralMsg] = useState<string | null>(null);
  const [referralErr, setReferralErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const rewardsQuery = useQuery({
    queryKey: ['portal', 'rides-rewards'],
    queryFn: () => ridesCustomerApi.getRewards(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
  });
  const discountHistoryQuery = useQuery({
    queryKey: ['portal', 'rides-rewards-discounts-history'],
    queryFn: () => ridesCustomerApi.getDiscountHistory(1, 20),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const legacyHistoryQuery = useQuery({
    queryKey: ['portal', 'rides-rewards-history'],
    queryFn: () => ridesCustomerApi.getRewardsHistory(1, 20),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const referralsQuery = useQuery({
    queryKey: ['portal', 'rides-referrals'],
    queryFn: () => ridesCustomerApi.getReferrals(),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const applyReferralMutation = useMutation({
    mutationFn: (code: string) =>
      ridesCustomerApi.applyReferral(code, crypto.randomUUID()),
    onSuccess: (res) => {
      setReferralErr(null);
      setApplyCode('');
      setReferralMsg(
        res.status === 'rewarded'
          ? 'Joining bonus credited — it will draw on your rides as extra discount.'
          : 'Code applied. Your joining bonus unlocks after your first completed paid ride.',
      );
      void qc.invalidateQueries({ queryKey: ['portal', 'rides-referrals'] });
      void qc.invalidateQueries({ queryKey: ['portal', 'rides-rewards'] });
    },
    onError: (error: Error) => setReferralErr(error.message),
  });
  const referrals: RideReferralSummary | undefined = referralsQuery.data;
  const myJoiningEvent = referrals?.events.find((event) => event.relation === 'referee');

  const snapshot: RideCustomerRewards | undefined = rewardsQuery.data;
  const discount = snapshot?.discount;
  const referralCreditPaise = Number(discount?.referralCreditPaise ?? 0) || 0;
  const passActive = Boolean(discount?.passActive ?? snapshot?.passActive);
  const discountEntries = discountEntriesFrom(
    discount?.recentEntries,
    discountHistoryQuery.data?.items,
  );
  const appliedThisMonth = Math.max(
    0,
    Math.round(Number(discount?.monthlyUsedPaise ?? discountHistoryQuery.data?.appliedTotalPaise ?? 0)),
  );
  const monthlyCap = Math.max(0, Math.round(Number(discount?.monthlyCapPaise || 0)));
  const monthlyRemaining = Math.max(0, Math.round(Number(discount?.monthlyRemainingPaise || 0)));
  const monthlyReserved = Math.max(0, Math.round(Number(discount?.monthlyReservedPaise || 0)));
  const monthlyPct =
    monthlyCap > 0 ? Math.max(0, Math.min(100, Math.round((appliedThisMonth / monthlyCap) * 100))) : 0;
  const completedRides = Math.max(0, Math.floor(Number(discount?.completedRides ?? 0)));
  const nextRideOrdinal = Math.max(1, Math.floor(Number(discount?.nextRideOrdinal ?? completedRides + 1)));

  const legacyWallet = snapshot?.wallet;
  const legacyWalletInfo = legacyWalletRemaining(legacyWallet);
  const legacyHistoryItems = Array.isArray(legacyHistoryQuery.data?.items)
    ? legacyHistoryQuery.data!.items!
    : [];

  const refresh = () => {
    void rewardsQuery.refetch();
    void discountHistoryQuery.refetch();
    void legacyHistoryQuery.refetch();
    void referralsQuery.refetch();
  };

  useEffect(() => {
    const onForeground = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const onPush = (event: Event) => {
      const payload = (event as CustomEvent)?.detail as Record<string, unknown> | undefined;
      const name = String(payload?.event ?? payload?.type ?? '').toLowerCase();
      const isRewardsEvent =
        !name ||
        name.startsWith('savings.') ||
        name.startsWith('milestone.') ||
        name.startsWith('commission.') ||
        name.includes('discount') ||
        name.includes('reward');
      if (isRewardsEvent && document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onForeground);
    window.addEventListener('focus', onForeground);
    window.addEventListener('wh:ride-push-received', onPush);
    return () => {
      document.removeEventListener('visibilitychange', onForeground);
      window.removeEventListener('focus', onForeground);
      window.removeEventListener('wh:ride-push-received', onPush);
    };
    // Refetch handles are stable; event listeners are installed once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errorMessage =
    rewardsQuery.error instanceof Error ? rewardsQuery.error.message : 'Could not load savings.';

  return (
    <div data-testid="portal-savings-page" className="space-y-5 pb-12">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.12em] text-teal-700">
            <Sparkles size={12} aria-hidden /> Instant ride discounts · IST month
          </p>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900">
            Savings &amp; Ride Discounts
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Platform-funded discounts applied before tax and fees. Legacy cashback history stays
            readable below.
            {snapshot?.asOf
              ? ` As of ${formatDate(snapshot.asOf)} ${new Date(snapshot.asOf).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`
              : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={rewardsQuery.isFetching}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={14} aria-hidden /> Refresh
        </button>
      </section>

      {rewardsQuery.isLoading && !snapshot ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs font-semibold text-slate-500">
          Loading your savings snapshot...
        </div>
      ) : null}

      {rewardsQuery.isError && !snapshot ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
        >
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <div>
            <p className="font-bold">Could not load savings</p>
            <p className="mt-0.5">{errorMessage}</p>
          </div>
        </div>
      ) : null}

      {snapshot ? (
        <>
          {/* Hero */}
          <section className="rounded-2xl bg-gradient-to-br from-[#071A14] via-[#0b2b22] to-[#0f5e4f] p-6 text-white shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
                  Your monthly savings
                </span>
                <p className="mt-3 text-3xl font-extrabold tabular-nums">
                  {formatPaise(appliedThisMonth)}
                </p>
                <p className="mt-1 text-xs font-semibold text-emerald-100">
                  {discount?.nextRideEligible
                    ? `Ride #${nextRideOrdinal} qualifies · ${discount.nextRideRuleLabel}`
                    : discount?.nextRideRuleLabel || 'Instant ride discounts apply automatically at checkout'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                <span className="rounded-full bg-white/10 px-3 py-1.5">
                  {completedRides} completed ride{completedRides === 1 ? '' : 's'} this month
                </span>
                {discount?.monthKey ? (
                  <span className="rounded-full bg-white/10 px-3 py-1.5">{discount.monthKey}</span>
                ) : null}
                <span className="rounded-full bg-emerald-400/20 px-3 py-1.5 text-emerald-100">
                  {passActive ? 'Kwiqdo Pass active' : 'No Pass'}
                </span>
              </div>
            </div>
          </section>

          {/* Discount rules */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                  <Ticket size={15} aria-hidden className="text-teal-700" /> Your instant discount
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {passActive ? 'With Kwiqdo Pass (₹99/month)' : 'Without Pass'}
                </p>
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div
                className={`rounded-xl border p-3 text-xs ${
                  passActive
                    ? 'border-emerald-200 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-extrabold text-slate-900">With Pass</p>
                  {passActive ? (
                    <span className="rounded-full bg-[#0f5e4f] px-2 py-0.5 text-[10px] font-extrabold text-white">
                      Active
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  10% off every ride · up to ₹50/ride · up to ₹399/month
                </p>
              </div>
              <div
                className={`rounded-xl border p-3 text-xs ${
                  !passActive
                    ? 'border-emerald-200 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-extrabold text-slate-900">No Pass</p>
                  {!passActive ? (
                    <span className="rounded-full bg-[#0f5e4f] px-2 py-0.5 text-[10px] font-extrabold text-white">
                      Active
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  5% off on rides 1, 3, 5 each month · up to ₹30/ride · up to ₹199/month
                </p>
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              Discounts are platform-funded and applied to the ride fare before tax/fees. Pilot
              commission is calculated on the original gross fare. Discounts are reserved at booking,
              committed when the ride completes and reversed on cancel or refund.
            </p>
          </section>

          {/* Monthly cap progress */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">This month&apos;s discount cap</h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {formatPaise(appliedThisMonth)} applied of {formatPaise(monthlyCap)} monthly cap
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${
                  monthlyPct >= 100
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {formatPaise(monthlyRemaining)} left
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Monthly discount cap used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={monthlyPct}
              className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200"
            >
              <div className="h-full rounded-full bg-[#0f5e4f]" style={{ width: `${monthlyPct}%` }} />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
              <span>
                Reserved {formatPaise(monthlyReserved)} · per-ride cap{' '}
                {formatPaise(discount?.perRideCapPaise ?? 0)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock size={11} aria-hidden /> {daysUntil(discount?.monthEnd || snapshot.monthEnd)}
              </span>
            </div>
            {discount?.nextRideEligible ? (
              <p className="mt-3 flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 size={14} aria-hidden /> Ride #{nextRideOrdinal} qualifies for your next
                discount
              </p>
            ) : (
              <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
                Next eligible ride #{nextRideOrdinal}: {discount?.nextRideRuleLabel || 'discount rules apply automatically'}
              </p>
            )}
          </section>

          {/* Recent discounts */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
              <Gift size={15} aria-hidden className="text-teal-700" /> Recent ride discounts
            </h2>
            {discountHistoryQuery.isLoading && !discountEntries.length ? (
              <p className="mt-3 text-xs font-semibold text-slate-500">Loading discount history...</p>
            ) : discountEntries.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No discounts applied yet. Complete a qualifying ride to see the instant discount here.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {discountEntries.slice(0, 10).map((entry, idx) => (
                  <li
                    key={entry.discountId || `${entry.rideId}-${idx}`}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800">
                        {formatDate(entry.appliedAt || entry.reservedAt || entry.reversedAt) ||
                          entry.monthKey}{' '}
                        · Ride #{entry.rideOrdinal} · {entry.rideId}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {entry.ruleLabel} · fare {formatPaise(entry.farePaise)} ·{' '}
                        {discountStatusLabel(entry.status)}
                      </p>
                    </div>
                    <p className="shrink-0 font-extrabold tabular-nums text-emerald-700">
                      {entry.status === 'reversed' ? '' : '−'}
                      {formatPaise(entry.appliedPaise)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Referrals */}
          <section
            data-testid="portal-referrals-card"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                  <Users size={15} aria-hidden className="text-teal-700" /> Referrals &amp; invites
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Friends earn a joining bonus after their first paid ride. You earn when they
                  qualify — credited as extra ride discount.
                </p>
              </div>
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">
                {referrals?.invitedCount ?? 0} invited
              </span>
            </div>
            {referralsQuery.isLoading ? (
              <p className="mt-3 text-xs font-semibold text-slate-500">Loading referrals...</p>
            ) : referrals ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    data-testid="portal-referral-code"
                    className="text-2xl font-black tracking-[0.2em] text-teal-700"
                  >
                    {referrals.code}
                  </p>
                  <button
                    type="button"
                    data-testid="portal-referral-copy"
                    onClick={() => {
                      void navigator.clipboard?.writeText(referrals.code).catch(() => undefined);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800"
                  >
                    <Copy size={13} aria-hidden /> {copied ? 'Copied' : 'Copy code'}
                  </button>
                  <button
                    type="button"
                    data-testid="portal-referral-share"
                    onClick={() => {
                      const message = referrals.share?.message ?? referrals.shareMessage;
                      if (navigator.share) {
                        void navigator.share({ title: 'Ride with Kwiqdo', text: message }).catch(() => undefined);
                      } else {
                        void navigator.clipboard?.writeText(message).catch(() => undefined);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800"
                  >
                    <Share2 size={13} aria-hidden /> Share invite
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Invited</p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-slate-900">{referrals.invitedCount}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Rewarded</p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-slate-900">{referrals.rewardedCount}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Bonus earned</p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-emerald-700">{formatPaise(referrals.totalRewardedPaise)}</p>
                  </div>
                </div>
                {referralCreditPaise > 0 ? (
                  <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                    <CheckCircle2 size={13} aria-hidden className="mr-1 inline" />
                    {formatPaise(referralCreditPaise)} referral bonus available — applied as extra
                    discount on upcoming rides.
                  </p>
                ) : null}
                {myJoiningEvent ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                    Your joining bonus: {myJoiningEvent.status === 'rewarded' ? 'credited' : myJoiningEvent.status} ·{' '}
                    {formatPaise(myJoiningEvent.refereeRewardPaise)}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor="portal-referral-apply">
                      Referral code to apply
                    </label>
                    <input
                      id="portal-referral-apply"
                      data-testid="portal-referral-apply"
                      placeholder="Invite code e.g. ABCD2345"
                      value={applyCode}
                      onChange={(event) => setApplyCode(event.target.value)}
                      className="min-h-[44px] flex-1 rounded-xl border border-slate-200 px-3 text-sm uppercase"
                    />
                    <button
                      type="button"
                      data-testid="portal-referral-apply-btn"
                      disabled={applyReferralMutation.isPending}
                      onClick={() => {
                        const code = applyCode.trim().toUpperCase().replace(/[-\s]/g, '');
                        if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(code)) {
                          setReferralErr('Enter the 8-character referral code.');
                          return;
                        }
                        setReferralMsg(null);
                        setReferralErr(null);
                        applyReferralMutation.mutate(code);
                      }}
                      className="min-h-[44px] rounded-xl bg-[#0f5e4f] px-3 text-xs font-bold text-white disabled:opacity-45"
                    >
                      {applyReferralMutation.isPending ? 'Applying…' : 'Apply code'}
                    </button>
                  </div>
                )}
                {referralMsg ? (
                  <p className="text-[11px] font-bold text-emerald-700">{referralMsg}</p>
                ) : null}
                {referralErr ? (
                  <p role="alert" className="text-[11px] font-semibold text-rose-700">
                    {referralErr}
                  </p>
                ) : null}
                {(referrals.events ?? []).filter((event) => event.relation === 'referrer').length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {(referrals.events ?? [])
                      .filter((event) => event.relation === 'referrer')
                      .slice(0, 5)
                      .map((event) => (
                        <li key={event.eventId} className="flex items-center justify-between gap-3 py-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-800">
                              {event.refereeType === 'captain' ? 'Pilot invite' : 'Customer invite'}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {event.status === 'rewarded'
                                ? 'Bonus credited'
                                : event.status === 'pending'
                                  ? event.refereeType === 'customer'
                                    ? 'Waiting for first paid ride'
                                    : `${event.qualificationProgress} of ${event.qualificationRequired} trips`
                                  : event.status.replace(/_/g, ' ')}{' '}
                              · reward {formatPaise(event.referrerRewardPaise)}
                            </p>
                          </div>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold capitalize text-slate-600">
                            {event.status}
                          </span>
                        </li>
                      ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                Referrals are unavailable right now. Pull refresh to retry.
              </p>
            )}
          </section>

          {/* Legacy v2 cashback (read-only) */}
          <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                  <Wallet size={15} aria-hidden className="text-slate-600" /> Legacy cashback history
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Read-only · legacy v2 cashback is no longer granted or redeemed. New rides use the
                  instant discounts above.
                </p>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600">
                Read-only
              </span>
            </div>
            {legacyWallet ? (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Unlocked
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-slate-900">
                      {formatPaise(legacyWallet.totalCashbackPaise)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Used
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-slate-900">
                      {formatPaise(legacyWallet.usedPaise)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      Unused
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-slate-900">
                      {formatPaise(legacyWalletInfo.expiring)}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {legacyWalletInfo.remaining} of {legacyWalletInfo.max} legacy cashback rides left.
                  Unused legacy cashback does not pay out as cash.
                </p>
              </div>
            ) : null}
            {legacyHistoryItems.length > 0 ? (
              <ul className="mt-3 divide-y divide-slate-200">
                {legacyHistoryItems.slice(0, 6).map((entry, idx) => (
                  <li
                    key={entry.walletId || entry.monthKey || `legacy-${idx}`}
                    className="flex items-center justify-between gap-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800">
                        {entry.monthKey || 'Legacy month'}
                        {entry.tierCode ? ` · ${entry.tierCode.replace(/_/g, ' ')}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {String(entry.status || 'active').replace(/_/g, ' ')} · used{' '}
                        {formatPaise(entry.usedPaise)}
                      </p>
                    </div>
                    <p className="shrink-0 font-extrabold tabular-nums text-slate-900">
                      {formatPaise(entry.totalCashbackPaise)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : !legacyWallet ? (
              <p className="mt-3 text-xs text-slate-500">No legacy cashback history on this account.</p>
            ) : null}
          </section>

          {/* How it works */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-extrabold text-slate-900">How ride discounts work</h2>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-600">
              <li className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-700" />
                Only completed, payment-settled, non-test rides with a non-zero fare count toward your
                monthly ride sequence. Cancelled, failed, refunded and zero-fare rides do not count.
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-700" />
                Without Pass: 5% off completed rides 1, 3 and 5 each IST month (up to ₹30/ride, ₹199/month).
                With Pass: 10% off every ride (up to ₹50/ride, ₹399/month).
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-700" />
                Discounts are platform-funded and shown as a separate line on quotes, payments and receipts
                before tax/fees.
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-700" />
                Discounts are reserved at booking, committed on completion and reversed on cancellation,
                refund or dispute. Unused monthly cap expires at month end.
              </li>
            </ul>
            <p className="mt-4 text-[11px] font-semibold">
              <Link to="/customer/rewards" className="text-teal-700 underline underline-offset-2">
                View legacy booking reward points ledger
              </Link>
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
