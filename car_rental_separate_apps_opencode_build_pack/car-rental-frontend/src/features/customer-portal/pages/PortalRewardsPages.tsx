import { useState } from 'react';
import { usePortalStore } from '@/features/customer-portal/store';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { Icon } from '@/shared/components/ui/Icon';
import { fmtDate } from '@/lib/format';

const REWARD_VOUCHERS = [
  { id: 'v1', points: 300, title: '₹250 OFF Next Outstation Trip', code: 'WHEEL250', desc: 'Valid on sedan & SUV outstation bookings' },
  { id: 'v2', points: 500, title: 'Free SUV Upgrade Pass', code: 'UPGRADE-SUV', desc: 'Upgrade sedan reservation to Ertiga/Carens SUV' },
  { id: 'v3', points: 800, title: '₹750 OFF Airport Transfer', code: 'AIRPORT750', desc: 'Valid on airport pickup and drop rides' },
  { id: 'v4', points: 1000, title: 'VIP Zero Cancellation Pass', code: 'VIP-NOCANCEL', desc: '100% refund on last minute ride cancellations' },
];

export function PortalRewardsPage() {
  const rewards = usePortalStore((s) => s.snapshot?.rewards);
  const toast = useToast();
  const [redeemed, setRedeemed] = useState<string[]>([]);
  const points = rewards?.balance ?? 0;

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

  const redeemVoucher = (v: typeof REWARD_VOUCHERS[number]) => {
    if (points < v.points) {
      toast(`You need ${v.points - points} more points to redeem this voucher`, 'info');
      return;
    }
    setRedeemed((prev) => [...prev, v.id]);
    toast(`Voucher code ${v.code} unlocked! Copied to clipboard.`, 'ok');
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Hero Banner */}
      <div className="rounded-2xl border border-amber-800/10 bg-gradient-to-r from-amber-900 via-slate-900 to-amber-950 p-6 text-white shadow-lg md:p-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-300 backdrop-blur-md">
              👑 Loyalty Rewards Club
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
              {points} Available Reward Points
            </h1>
            <p className="text-sm text-amber-100/80">
              Earn 10 points for every ₹100 spent on chauffeured rides. Redeem points for instant discounts and vehicle class upgrades.
            </p>
          </div>

          <div className="rounded-xl bg-white/10 p-4 backdrop-blur-md border border-white/10 space-y-2 min-w-[200px]">
            <div className="flex justify-between items-center text-xs">
              <span className="text-amber-200 font-semibold">Tier Status</span>
              <span className="font-bold text-amber-300">{tier}</span>
            </div>
            <div className="w-full bg-slate-800/80 h-2 rounded-full overflow-hidden">
              <div className="bg-gradient-to-r from-amber-400 to-yellow-300 h-full transition-all duration-500" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="text-[11px] text-amber-200/80 flex justify-between">
              <span>{points} pts</span>
              <span>Next: {nextTier}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Rewards Vouchers Store */}
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Redeem Reward Vouchers</h2>
          <p className="text-xs text-slate-500">Use your accumulated points to unlock instant savings</p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {REWARD_VOUCHERS.map((v) => {
            const isRedeemed = redeemed.includes(v.id);
            const canAfford = points >= v.points;
            return (
              <Card key={v.id} className="p-4 flex flex-col justify-between space-y-3 hover:border-amber-400 transition-all">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                      {v.points} Points Needed
                    </span>
                    {isRedeemed && <Badge tone="ok">Unlocked</Badge>}
                  </div>
                  <h3 className="font-bold text-slate-900 mt-2">{v.title}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">{v.desc}</p>
                </div>

                <div className="border-t pt-2 flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-slate-700">Code: {v.code}</span>
                  <Button
                    size="sm"
                    variant={isRedeemed ? 'ghost' : canAfford ? 'primary' : 'secondary'}
                    onClick={() => redeemVoucher(v)}
                    disabled={isRedeemed}
                    className="font-bold text-xs"
                  >
                    {isRedeemed ? '✓ Unlocked' : canAfford ? 'Redeem Voucher' : `${v.points - points} pts needed`}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Rewards Ledger History */}
      <Card className="p-5 space-y-4">
        <div>
          <CardTitle>Reward Points Ledger</CardTitle>
          <CardDescription>Full log of earned and redeemed reward transactions</CardDescription>
        </div>

        <ul className="divide-y divide-slate-100">
          {(rewards?.recent ?? []).map((t) => (
            <li key={t._id} className="py-3 flex items-center justify-between text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-800">{t.description || 'Trip Reward Points'}</div>
                <div className="text-slate-400">{fmtDate(t.createdAt)}</div>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={t.type.replace(/_/g, ' ')} />
                <span className={`font-mono font-bold text-sm ${t.points > 0 ? 'text-emerald-600' : 'text-slate-700'}`}>
                  {t.points > 0 ? '+' : ''}{t.points} pts
                </span>
              </div>
            </li>
          ))}
          {(rewards?.recent ?? []).length === 0 && (
            <li className="py-4 text-center text-xs text-slate-400">No reward transactions recorded yet. Complete rides to earn points!</li>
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
    const code = referrals?.code ?? 'WHEEL100';
    const text = `Book your chauffeured rides with WheelHouse Ops — Use my referral code ${code} to get ₹300 OFF your first trip!`;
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
            🎁 Give ₹300, Get 500 Reward Points
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
            Invite Friends & Earn Free Ride Credits
          </h1>
          <p className="text-sm text-slate-300">
            Share your unique referral code with friends and colleagues. When they complete their first ride, they get ₹300 off and you earn 500 reward points!
          </p>
        </div>
      </div>

      {/* Referral Code Card */}
      <Card className="p-6 text-center space-y-4 max-w-xl mx-auto border-teal-200 bg-teal-50/30">
        <span className="text-xs font-bold uppercase tracking-wider text-teal-800">Your Exclusive Referral Code</span>
        <div className="font-mono text-3xl font-extrabold tracking-widest text-slate-900 bg-white py-3 px-6 rounded-xl border border-teal-200 shadow-sm inline-block">
          {referrals?.code ?? 'WHEEL100'}
        </div>
        <div>
          <Button onClick={() => void shareCode()} className="py-2.5 px-6 font-bold bg-teal-700 hover:bg-teal-800 text-white">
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
