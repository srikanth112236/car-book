import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { Icon } from '@/shared/components/ui/Icon';
import { fmtDate, inr } from '@/lib/format';

export function PortalRewardsPage() {
  const rewards = usePortalStore((s) => s.snapshot?.rewards);
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const toast = useToast();
  const qc = useQueryClient();
  const points = rewards?.balance ?? 0;
  const eligibleBookings = bookings.filter(
    (b) =>
      !['Cancelled', 'Refunded', 'No Show', 'Lost'].includes(String(b.status)) &&
      Number(b.paymentSummary?.balance || 0) > 0,
  );
  const [bookingId, setBookingId] = useState('');
  const [pointsToRedeem, setPointsToRedeem] = useState('');
  const [requestKey, setRequestKey] = useState(() => globalThis.crypto?.randomUUID?.() || String(Date.now()));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRequestKey(globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`);
  }, [bookingId, pointsToRedeem]);

  // VIP Tier Logic
  let tier = 'Silver Member';
  let nextTier = 'Gold Member';
  let targetPoints = 1000;

  if (points >= 2000) {
    tier = 'Platinum Elite';
    nextTier = 'Top Status Reached';
    targetPoints = 2000;
  } else if (points >= 800) {
    tier = 'Gold Member';
    nextTier = 'Platinum Elite';
    targetPoints = 2000;
  }

  const progressPct = Math.min(100, Math.round((points / targetPoints) * 100));
  const selectedBooking = eligibleBookings.find((b) => String(b._id) === bookingId);

  const redeem = useMutation({
    mutationFn: () => {
      if (!bookingId) throw new Error('Choose a trip to apply points to');
      const value = Number(pointsToRedeem);
      if (!Number.isInteger(value) || value <= 0) throw new Error('Enter a positive whole number of points');
      return portalApi.redeemRewards(
        bookingId,
        value,
        `portal-redeem:${requestKey}`,
      );
    },
    onSuccess: async (res) => {
      toast(
        `Redeemed ${res.points} pts = ${inr(Number(res.value))} off. New balance ${inr(Number(res.balance))}.`,
        'ok',
      );
      setPointsToRedeem('');
      setError(null);
      await usePortalStore.getState().refresh();
      await qc.invalidateQueries({ queryKey: ['portal'] });
    },
    onError: (err: any) => {
      const message = err?.message || 'Could not redeem points';
      setError(message);
      toast(message, 'danger');
    },
  });

  return (
    <div className="space-y-6 pb-12">
      <Link
        to="/customer/savings"
        data-testid="portal-rewards-savings-link"
        className="flex items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-bold text-teal-800 hover:bg-teal-100"
      >
        <span>View instant ride discounts, monthly caps &amp; legacy savings</span>
        <span aria-hidden>→</span>
      </Link>
      {/* Hero Banner */}
      <div className="rounded-2xl border border-amber-800/10 bg-gradient-to-r from-amber-900 via-slate-900 to-amber-950 p-6 text-white shadow-lg md:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="max-w-xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-300 backdrop-blur-md">
              Loyalty rewards club
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
              {points} available reward points
            </h1>
            <p className="text-sm text-amber-100/80">
              Redeem points directly against an outstanding trip balance. The server validates the points,
              deducts them from your ledger and reduces the trip balance in one transaction.
            </p>
          </div>

          <div className="min-w-[220px] space-y-2 rounded-xl border border-white/10 bg-white/10 p-4 backdrop-blur-md">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-amber-200">Estimated tier</span>
              <span className="font-bold text-amber-300">{tier}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/80">
              <div className="h-full bg-gradient-to-r from-amber-400 to-yellow-300 transition-all duration-500" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="flex justify-between text-[11px] text-amber-200/80">
              <span>{points} pts</span>
              <span>Next: {nextTier}</span>
            </div>
          </div>
        </div>
      </div>

      <Card className="space-y-4 p-5">
        <div>
          <CardTitle>Use points on a trip</CardTitle>
          <CardDescription>
            Choose a pending or confirmed trip with an outstanding balance. Redemption is capped by the
            operator's reward policy and the trip balance.
          </CardDescription>
        </div>

        {eligibleBookings.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
            There are no trips with an outstanding balance right now. Points remain available for your next booking.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end">
            <div>
              <label htmlFor="reward-booking" className="field-label text-xs font-semibold text-slate-700">
                Trip
              </label>
              <select
                id="reward-booking"
                value={bookingId}
                onChange={(e) => { setBookingId(e.target.value); setError(null); }}
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">Choose a trip</option>
                {eligibleBookings.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.bookingNumber} · balance {inr(Number(b.paymentSummary?.balance || 0))}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="reward-points" className="field-label text-xs font-semibold text-slate-700">
                Points
              </label>
              <input
                id="reward-points"
                type="number"
                min={1}
                max={Math.max(1, points)}
                value={pointsToRedeem}
                onChange={(e) => { setPointsToRedeem(e.target.value); setError(null); }}
                placeholder="e.g. 200"
                className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <Button
              onClick={() => redeem.mutate()}
              loading={redeem.isPending}
              disabled={!bookingId || !pointsToRedeem || points <= 0}
              className="h-11 bg-teal-700 font-bold text-white hover:bg-teal-800"
            >
              Redeem
            </Button>
          </div>
        )}

        {selectedBooking && (
          <p className="text-[11px] text-slate-500">
            Selected {selectedBooking.bookingNumber} · outstanding {inr(Number(selectedBooking.paymentSummary?.balance || 0))}.
            The server applies the configured points-to-value rate and maximum redemption percentage.
          </p>
        )}
        {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-semibold text-rose-800">{error}</p>}
      </Card>

      {/* Rewards Ledger History */}
      <Card className="space-y-4 p-5">
        <div>
          <CardTitle>Reward points ledger</CardTitle>
          <CardDescription>Full log of earned, redeemed and adjusted reward transactions</CardDescription>
        </div>

        <ul className="divide-y divide-slate-100">
          {(rewards?.recent ?? []).map((t) => (
            <li key={t._id} className="flex items-center justify-between py-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-800">{t.description || 'Trip reward points'}</div>
                <div className="text-slate-500">{fmtDate(t.createdAt)}</div>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={t.type.replace(/_/g, ' ')} />
                <span className={`font-mono text-sm font-bold ${t.points > 0 ? 'text-emerald-600' : 'text-slate-700'}`}>
                  {t.points > 0 ? '+' : ''}{t.points} pts
                </span>
              </div>
            </li>
          ))}
          {(rewards?.recent ?? []).length === 0 && (
            <li className="py-4 text-center text-xs text-slate-500">No reward transactions recorded yet. Complete rides to earn points.</li>
          )}
        </ul>
      </Card>
    </div>
  );
}

export function PortalReferralsPage() {
  const referrals = usePortalStore((s) => s.snapshot?.referrals);
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const shareCode = async () => {
    const code = referrals?.code;
    if (!code) {
      toast('Your referral code is not available yet. Please contact support.', 'info');
      return;
    }
    const text = `Use my referral code ${code} for your next booking.`;
    try {
      if (navigator.share) {
        await navigator.share({ text });
      } else {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        toast('Referral link copied to clipboard!', 'ok');
        setTimeout(() => setCopied(false), 2500);
      }
    } catch {
      /* user dismissed share dialog */
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Refer & Earn Hero */}
      <div className="rounded-2xl border border-teal-800/10 bg-gradient-to-r from-teal-900 via-slate-900 to-emerald-950 p-6 text-white shadow-lg md:p-8">
        <div className="max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full bg-emerald-400/20 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-300 backdrop-blur-md">
            🎁 Referral programme
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
            Invite Friends & Earn Rewards
          </h1>
          <p className="text-sm text-slate-300">
            Share your unique referral code. Reward amounts are applied according to your operator's active referral rules.
          </p>
        </div>
      </div>

      {/* Referral Code Card */}
      <Card className="p-6 text-center space-y-4 max-w-xl mx-auto border-teal-200 bg-teal-50/30">
        <span className="text-xs font-bold uppercase tracking-wider text-teal-800">Your Exclusive Referral Code</span>
        <div className="font-mono text-3xl font-extrabold tracking-widest text-slate-900 bg-white py-3 px-6 rounded-xl border border-teal-200 shadow-sm inline-block">
          {referrals?.code ?? 'Code pending'}
        </div>
        <div>
          <Button onClick={() => void shareCode()} disabled={!referrals?.code} className="py-2.5 px-6 font-bold bg-teal-700 hover:bg-teal-800 text-white">
            {copied ? '✓ Link Copied!' : '🚀 Share Referral Code'}
          </Button>
        </div>
      </Card>

      {/* Referral Performance Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card className="p-5 flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 text-xl font-bold">
            ✓
          </div>
          <div>
            <div className="text-2xl font-extrabold text-slate-900">{referrals?.rewarded ?? 0}</div>
            <div className="text-xs text-slate-500 font-medium">Successful Completed Referrals</div>
          </div>
        </Card>

        <Card className="p-5 flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700 text-xl font-bold">
            ⏳
          </div>
          <div>
            <div className="text-2xl font-extrabold text-slate-900">{referrals?.pending ?? 0}</div>
            <div className="text-xs text-slate-500 font-medium">Pending Signup & Booking Invites</div>
          </div>
        </Card>
      </div>
    </div>
  );
}
