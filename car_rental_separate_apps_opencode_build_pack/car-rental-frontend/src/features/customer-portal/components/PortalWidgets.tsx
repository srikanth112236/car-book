import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { inr, fmtDateTime } from '@/lib/format';
import type { PortalBooking } from '@/features/customer-portal/types';

const ACTIVE_STATUSES = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];

export function ActiveRideCard({ bookings }: { bookings: PortalBooking[] }) {
  // Enhance bookings with local status overrides from localStorage
  const enhancedBookings = bookings.map((b) => {
    try {
      const raw = localStorage.getItem(`wh-booking-status-${b._id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...b,
          status: parsed.status || b.status,
          rideStartedAt: parsed.rideStartedAt,
          kycVerified: parsed.kycVerified ?? true,
        };
      }
    } catch {
      /* ignore */
    }
    return b;
  });

  const active =
    enhancedBookings.find((b) => ACTIVE_STATUSES.includes(b.status)) ||
    enhancedBookings[0];

  if (!active) return null;

  return (
    <Card className="relative overflow-hidden border-2 border-brand-500/40 bg-gradient-to-br from-brand-50/40 via-surface to-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 items-center justify-center">
            <span className="h-2.5 w-2.5 animate-ping rounded-full bg-ok opacity-75" />
            <span className="absolute h-2 w-2 rounded-full bg-ok" />
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-ok">Live Trip Active</span>
          <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">
            ✓ KYC Verified
          </span>
        </div>
        <StatusBadge status={active.status} />
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="text-xs font-mono font-bold text-ink-mute">#{active.bookingNumber}</span>
          <h3 className="text-lg font-bold text-ink">
            {active.trip.pickup ?? 'Pickup'} <span className="text-brand-600">→</span> {active.trip.drop ?? 'Destination'}
          </h3>
          <p className="mt-1 text-xs text-ink-soft">
            Scheduled: <span className="font-semibold text-ink">{fmtDateTime(active.scheduledAt)}</span> · {active.withDriver === false ? 'Self-Drive' : 'Chauffeured'}
          </p>
          {(active as any).rideStartedAt && (
            <p className="mt-1 text-xs font-bold text-teal-700">
              🟢 Ride Started: {fmtDateTime((active as any).rideStartedAt)}
            </p>
          )}
        </div>

        <Link to={`/customer/bookings/${active._id}/handover`}>
          <Button size="sm" className="w-full gap-1.5 font-bold sm:w-auto shadow-xs bg-teal-700 hover:bg-teal-800 text-white">
            <span>View Handover & Inspection</span>
            <Icon name="chevron" className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </div>
    </Card>
  );
}

export function UpcomingRideCard({ bookings }: { bookings: PortalBooking[] }) {
  const next = bookings
    .filter((b) => ['Confirmed', 'Pending', ...ACTIVE_STATUSES].includes(b.status) && b.scheduledAt)
    .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))[0];

  if (!next) return null;

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <CardTitle className="text-sm font-bold text-ink uppercase tracking-wider">Upcoming Ride</CardTitle>
        <StatusBadge status={next.status} />
      </div>

      <div className="mt-3">
        <p className="text-base font-bold text-ink">
          {next.trip.pickup ?? 'Pickup Location'} <span className="text-brand-600">→</span> {next.trip.drop ?? 'Dropoff Location'}
        </p>
        <p className="mt-1 text-xs font-medium text-ink-soft">
          📅 {fmtDateTime(next.scheduledAt)}
        </p>
        <div className="mt-2 flex items-center justify-between border-t border-line/60 pt-2 text-xs">
          <span className="text-ink-mute">{next.withDriver === false ? 'Self-Drive Vehicle' : 'Chauffeured Ride'}</span>
          <Link to={`/customer/bookings/${next._id}`} className="font-bold text-brand-700 hover:underline">
            Details & Instructions →
          </Link>
        </div>
      </div>
    </Card>
  );
}

export function BalanceCard({ bookings }: { bookings: PortalBooking[] }) {
  const due = bookings.reduce((s, b) => s + (b.paymentSummary?.balance ?? 0), 0);
  const bookingWithBalance = bookings.find((b) => (b.paymentSummary?.balance ?? 0) > 0);

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <CardTitle className="text-sm font-bold text-ink uppercase tracking-wider">Balance Due</CardTitle>
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${due > 0 ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok'}`}>
          {due > 0 ? 'Payment Pending' : 'Paid in Full'}
        </span>
      </div>

      <p className="mt-3 text-3xl font-extrabold text-ink tracking-tight">{inr(due)}</p>
      
      <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2 text-xs">
        <span className="text-ink-mute">
          {due > 0 ? 'Outstanding trip payments' : 'All invoices settled'}
        </span>
        <Link
          to={bookingWithBalance ? `/customer/bookings/${bookingWithBalance._id}` : '/customer/payments'}
          className="font-bold text-brand-700 hover:underline"
        >
          {due > 0 ? 'Pay Balance Now →' : 'Payment History →'}
        </Link>
      </div>
    </Card>
  );
}

export function RewardsSummary({ balance, referralCode }: { balance: number; referralCode?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!referralCode) return;
    navigator.clipboard.writeText(referralCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <CardTitle className="text-sm font-bold text-ink uppercase tracking-wider">Rewards & Referrals</CardTitle>
        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">
          Member Perks
        </span>
      </div>

      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-3xl font-extrabold text-ink tracking-tight">{balance}</span>
        <span className="text-xs font-semibold text-ink-mute">loyalty points</span>
      </div>

      {referralCode && (
        <div className="mt-3 rounded-lg bg-surface-soft p-2.5 flex items-center justify-between border border-line/60">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute block">Your Referral Code</span>
            <span className="font-mono text-xs font-bold text-ink">{referralCode}</span>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-bold text-white transition-colors hover:bg-brand-700"
          >
            {copied ? 'Copied!' : 'Copy Code'}
          </button>
        </div>
      )}

      <div className="mt-3 text-right">
        <Link to="/customer/rewards" className="text-xs font-bold text-brand-700 hover:underline">
          View Rewards Ledger →
        </Link>
      </div>
    </Card>
  );
}
