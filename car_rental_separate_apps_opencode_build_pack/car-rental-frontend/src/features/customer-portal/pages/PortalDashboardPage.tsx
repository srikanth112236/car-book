import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { useQuery } from '@tanstack/react-query';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { Icon } from '@/shared/components/ui/Icon';
import { CustomerOnboardingWizardModal } from '@/features/customer-portal/components/CustomerOnboardingWizardModal';
import {
  ActiveRideCard,
  BalanceCard,
  RewardsSummary,
  UpcomingRideCard,
} from '@/features/customer-portal/components/PortalWidgets';

export function PortalDashboardPage() {
  const phone = usePortalStore((s) => s.phone);
  const snapshot = usePortalStore((s) => s.snapshot);
  const refresh = usePortalStore((s) => s.refresh);
  const loading = usePortalStore((s) => s.loading);
  const { data: offers } = useQuery({ queryKey: ['portal', 'offers'], queryFn: portalApi.offers });

  const [showOnboarding, setShowOnboarding] = useState(() => {
    if (typeof localStorage === 'undefined' || !phone) return false;
    const key = `wh-cust-onboard-${phone}`;
    return !localStorage.getItem(key);
  });

  const handleCloseOnboarding = () => {
    if (phone && typeof localStorage !== 'undefined') {
      localStorage.setItem(`wh-cust-onboard-${phone}`, 'true');
    }
    setShowOnboarding(false);
  };

  if (!snapshot) return <Skeleton className="h-64 w-full" />;

  const activeBookingsCount = snapshot.bookings.filter((b) =>
    ['Confirmed', 'Pending', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started'].includes(b.status),
  ).length;

  return (
    <div className="space-y-5">
      {/* Welcome Banner Header */}
      <div className="rounded-2xl bg-gradient-to-r from-brand-700 via-brand-600 to-teal-600 p-6 text-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-white/20 px-2 py-0.5 text-xs font-bold uppercase tracking-wider backdrop-blur-xs">
                VIP Customer
              </span>
              {snapshot.customer.customerNumber && (
                <span className="font-mono text-xs opacity-90">#{snapshot.customer.customerNumber}</span>
              )}
            </div>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
              Welcome back, {snapshot.customer.name}!
            </h1>
            <p className="mt-1 text-xs opacity-90 sm:text-sm">
              Manage your bookings, track active rides, and view your loyalty rewards in one place.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowOnboarding(true)}
              className="bg-white/20 text-white border-white/30 hover:bg-white/30 backdrop-blur-xs font-bold flex items-center gap-1.5"
            >
              <span>✨</span>
              <span>Feature Guide</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void refresh()}
              className="bg-white/10 text-white border-white/20 hover:bg-white/20 backdrop-blur-xs"
            >
              <Icon name="reports" className="h-4 w-4" />
              <span>{loading ? 'Refreshing...' : 'Refresh Status'}</span>
            </Button>
          </div>
        </div>

        {/* Quick Stats Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/20 pt-4 sm:grid-cols-4">
          <div>
            <span className="text-[11px] uppercase tracking-wider opacity-80">Total Trips</span>
            <p className="text-xl font-bold">{snapshot.bookings.length}</p>
          </div>
          <div>
            <span className="text-[11px] uppercase tracking-wider opacity-80">Active / Scheduled</span>
            <p className="text-xl font-bold">{activeBookingsCount}</p>
          </div>
          <div>
            <span className="text-[11px] uppercase tracking-wider opacity-80">Reward Points</span>
            <p className="text-xl font-bold">{snapshot.rewards.balance} pts</p>
          </div>
          <div>
            <span className="text-[11px] uppercase tracking-wider opacity-80">Referral Code</span>
            <p className="font-mono text-sm font-bold truncate">{snapshot.customer.referralCode ?? '—'}</p>
          </div>
        </div>
      </div>

      {/* Security & Realtime System Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700 text-lg border border-teal-200">
            🔒
          </span>
          <div>
            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
              Protected Customer Session
              <span className="bg-emerald-50 text-emerald-700 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-emerald-200">
                DPDP Verified
              </span>
            </h4>
            <p className="text-[11px] text-slate-500">256-bit SSL Encrypted • Token Validated • Automatic Timeout Active</p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <span className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            WebSocket Live Sync
          </span>
        </div>
      </div>

      {/* Active Trip Banner if any */}
      <ActiveRideCard bookings={snapshot.bookings} />

      {/* Grid Dashboard Widgets */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <UpcomingRideCard bookings={snapshot.bookings} />
        <BalanceCard bookings={snapshot.bookings} />
        <RewardsSummary balance={snapshot.rewards.balance} referralCode={snapshot.customer.referralCode} />

        {/* Exclusive Offers Card */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-bold text-ink uppercase tracking-wider">Promos & Offers</CardTitle>
            <span className="rounded-md bg-ok/15 px-2 py-0.5 text-[11px] font-bold text-ok">Special Deals</span>
          </div>

          {(offers ?? []).length === 0 ? (
            <CardDescription className="mt-3 text-xs text-ink-mute">No promotional offers active right now.</CardDescription>
          ) : (
            <ul className="mt-3 divide-y divide-line/60">
              {(offers ?? []).slice(0, 3).map((o) => (
                <li key={o._id} className="py-2 first:pt-0 last:pb-0">
                  <p className="text-xs font-bold text-ink">{o.title}</p>
                  {o.description && <p className="text-[11px] text-ink-soft line-clamp-1">{o.description}</p>}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 text-right border-t border-line/60 pt-2">
            <Link to="/customer/offers" className="text-xs font-bold text-brand-700 hover:underline">
              View All Offers →
            </Link>
          </div>
        </Card>
      </div>

      {/* Quick Action Bottom Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line/80 bg-surface p-4 shadow-card">
        <div>
          <h4 className="text-sm font-bold text-ink">Need a new ride or custom quote?</h4>
          <p className="text-xs text-ink-soft">Calculate rates, select vehicle categories, and reserve instantly.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/customer/quote">
            <Button size="sm" className="font-bold shadow-xs">
              Get Instant Quote
            </Button>
          </Link>
          <Link to="/customer/bookings">
            <Button variant="secondary" size="sm" className="font-semibold">
              All My Trips
            </Button>
          </Link>
        </div>
      </div>

      {/* Customer Onboarding Feature Wizard Modal */}
      <CustomerOnboardingWizardModal open={showOnboarding} onClose={handleCloseOnboarding} />
    </div>
  );
}
