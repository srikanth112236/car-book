import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useDashboard } from '@/features/dashboard/hooks/useDashboard';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { KpiGrid, money } from '@/features/dashboard/components/KpiGrid';
import { BookingTrendChart, RevenueChart } from '@/features/dashboard/components/DashboardCharts';
import {
  AssetClassReadinessWidget,
  DashboardActions,
  CustomerHealthWidget,
  FleetUtilizationWidget,
  LeadConversionWidget,
  PendingActionsWidget,
  UpcomingBookingsWidget,
} from '@/features/dashboard/components/DashboardWidgets';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { useCan } from '@/app/permissions';
import { useAuthStore, readPersistedSession } from '@/app/store';

import { useBranchStore } from '@/app/branch-store';
import { OnboardingWizardModal } from '@/features/admin/OnboardingWizardModal';
import { RoleWelcomeGuideModal } from '@/shared/components/ui/RoleWelcomeGuideModal';
import { DailyUpgradeBanner } from '@/features/admin/DailyUpgradeBanner';

function SystemStatus() {
  const { data } = useQuery({
    queryKey: ['health-ready'],
    queryFn: () => api<{ success: boolean; mongo: string; redis: string }>('/health/ready'),
    refetchInterval: 30_000,
  });
  if (!data) return null;
  return (
    <span className="flex items-center gap-2 text-sm text-ink-soft">
      <StatusBadge status={data.mongo === 'connected' ? 'Connected' : 'Down'} />
      queue {data.redis}
    </span>
  );
}

function ContractRadarWidget() {
  return (
    <Card className="p-5 border-sky-100 space-y-4 bg-gradient-to-br from-sky-50/50 via-white to-sky-50/20 text-ink col-span-full shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sky-100 pb-3">
        <div>
          <span className="px-2.5 py-0.5 bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-extrabold uppercase tracking-wider rounded-full">
            Contract Lifecycle Radar
          </span>
          <h3 className="text-base font-bold text-ink mt-1">Digital Rental Agreements & Expiry Analytics</h3>
        </div>
        <Link to="/admin/contracts">
          <Button size="sm" className="bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs shadow-xs">
            View All Contracts Hub →
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-white p-3.5 rounded-xl border border-sky-200/80 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">New Contracts (This Week)</span>
          <span className="text-2xl font-black text-sky-700 block">14</span>
          <span className="text-[10px] text-slate-500">Created or starting this week</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-red-200 shadow-xs space-y-1">
          <span className="text-red-700 font-bold uppercase text-[10px]">Expiring Today</span>
          <span className="text-2xl font-black text-red-600 block">2</span>
          <span className="text-[10px] text-slate-500">End date is today</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-amber-200 shadow-xs space-y-1">
          <span className="text-amber-800 font-bold uppercase text-[10px]">Expiring Next 3 Days</span>
          <span className="text-2xl font-black text-amber-600 block">5</span>
          <span className="text-[10px] text-slate-500">Ends in 1 to 3 days</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-emerald-200 shadow-xs space-y-1">
          <span className="text-emerald-800 font-bold uppercase text-[10px]">Expiring Next Week</span>
          <span className="text-2xl font-black text-emerald-600 block">9</span>
          <span className="text-[10px] text-slate-500">Ends in 4 to 7 days</span>
        </div>
      </div>
    </Card>
  );
}

function RecentActivity() {
  const can = useCan();
  const { data } = useQuery({
    queryKey: ['notifications', 'recent'],
    queryFn: () => api<{ data: { _id: string; event: string; title: string; status: string }[] }>('/notifications?limit=5'),
    enabled: can('notifications.view'),
  });
  if (!can('notifications.view') || !data?.data.length) return null;
  return (
    <Card>
      <CardTitle>Recent activity</CardTitle>
      <ul className="mt-3 space-y-2">
        {data.data.map((n) => (
          <li key={n._id} className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={n.status} />
            <span className="font-medium">{n.title}</span>
            <span className="text-xs text-ink-mute">{n.event}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ConsolidatedFinancialWidget() {
  const { activeBranchId, activeBranchName } = useBranchStore();
  const [multiCityPricing, setMultiCityPricing] = useState(true);
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'financial-summary', activeBranchId],
    queryFn: () =>
      api<{
        data: {
          mrr: number;
          avgDailyYield: number;
          collected30d: number;
          expenses30d: number;
          netProfit30d: number;
          totalVehicles: number;
          onRent: number;
          utilisationPct: number;
          activeSubscriptions: number;
        };
      }>(`/reports/financial-summary?branchId=${encodeURIComponent(activeBranchId || 'all')}`),
  });
  const s = data?.data;
  const value = (v: string | number | undefined) => (isLoading ? '…' : v === undefined || v === null ? '—' : v);

  return (
    <Card className="p-5 border-indigo-100 space-y-4 bg-gradient-to-br from-indigo-50/40 via-white to-indigo-50/20 text-ink col-span-full shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold uppercase tracking-wider rounded-full">
              Consolidated Financial Console
            </span>
            <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold rounded-full">
              📍 Selected Hub: {activeBranchName}
            </span>
          </div>
          <h3 className="text-base font-bold text-ink mt-1">Consolidated Multi-Branch Financial Dashboard</h3>
        </div>

        {/* Multi-City Operations Toggle */}
        <div className="flex items-center gap-3 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-xs font-bold text-slate-700">Multi-City Dynamic Pricing</span>
          <button
            type="button"
            onClick={() => setMultiCityPricing(!multiCityPricing)}
            className={`w-11 h-6 flex items-center rounded-full p-1 transition duration-300 ${
              multiCityPricing ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
            }`}
          >
            <span className="bg-white w-4 h-4 rounded-full shadow-md" />
          </button>
          <span className={`text-[10px] font-black ${multiCityPricing ? 'text-emerald-700' : 'text-slate-500'}`}>
            {multiCityPricing ? 'ACTIVE' : 'OFF'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Monthly Recurring Revenue (MRR)</span>
          <span className="text-2xl font-black text-slate-800 block">{value(s ? money(s.mrr) : undefined)}</span>
          <span className="text-[10px] text-slate-400">
            {s ? `${s.activeSubscriptions} active subscription${s.activeSubscriptions === 1 ? '' : 's'}` : 'Active rental subscriptions'}
          </span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Daily Rental Yield</span>
          <span className="text-2xl font-black text-slate-800 block">{value(s ? money(s.avgDailyYield) : undefined)}</span>
          <span className="text-[10px] text-slate-400">30-day average collected</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Net Profit (30d)</span>
          <span
            className={`text-2xl font-black block ${
              s && s.netProfit30d < 0 ? 'text-rose-600' : 'text-slate-800'
            }`}
          >
            {value(s ? money(s.netProfit30d) : undefined)}
          </span>
          <span className="text-[10px] text-slate-400">
            {s ? `${money(s.collected30d)} collected − ${money(s.expenses30d)} expenses` : 'Revenue minus recorded expenses'}
          </span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Fleet Utilization Rate</span>
          <span className="text-2xl font-black text-slate-800 block">{value(s ? `${s.utilisationPct}%` : undefined)}</span>
          <span className="text-[10px] text-slate-400">
            {s ? `${s.onRent} of ${s.totalVehicles} vehicles on trip` : 'Live fleet status'}
          </span>
        </div>
      </div>
    </Card>
  );
}

function VehiclePandLTracker() {
  const { activeBranchId } = useBranchStore();
  const can = useCan();
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'vehicle-pnl', activeBranchId],
    queryFn: () =>
      api<{
        data: Array<{
          vehicleId: string;
          registration: string;
          model: string;
          status: string;
          revenue: number;
          expenses: number;
          assetCost?: number;
          netProfit: number;
          marginPct: number | null;
          bookings: number;
          utilisationPct: number;
        }>;
        meta: { expensesTracked: boolean };
      }>(`/reports/vehicle-pnl?branchId=${encodeURIComponent(activeBranchId || 'all')}&limit=10`),
    enabled: can('reports.view'),
  });
  const rows = data?.data ?? [];

  return (
    <Card className="p-5 border-slate-200 space-y-4 col-span-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Vehicle Performance & Yield</h3>
          <p className="text-xs text-slate-500">
            Revenue from real bookings, minus operational expenses and asset finance/depreciation from the financials
            tab. Complete financials on a vehicle to make the asset cost accurate.
          </p>
        </div>
        <span className="px-2.5 py-1 bg-slate-100 font-mono text-xs font-bold text-slate-700 rounded-lg whitespace-nowrap">
          {isLoading ? 'Loading…' : `${rows.length} vehicle${rows.length === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs font-sans">
          <thead>
            <tr className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px] border-b">
              <th className="p-3">Vehicle</th>
              <th className="p-3">Status</th>
              <th className="p-3">Bookings</th>
              <th className="p-3">Revenue (Gross)</th>
              <th className="p-3">Expenses</th>
              <th className="p-3">Asset cost</th>
              <th className="p-3">Utilisation</th>
              <th className="p-3">Net Profit</th>
              <th className="p-3">Margin (%)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((car) => (
              <tr key={car.vehicleId} className="hover:bg-slate-50 transition">
                <td className="p-3 font-semibold">
                  <span className="font-mono text-slate-900 font-bold block">{car.registration}</span>
                  <span className="text-[11px] text-slate-500">{car.model}</span>
                </td>
                <td className="p-3">
                  <StatusBadge status={car.status} />
                </td>
                <td className="p-3 font-bold text-slate-700">{car.bookings}</td>
                <td className="p-3 font-extrabold text-emerald-700">{money(car.revenue)}</td>
                <td className="p-3 font-bold text-slate-700">{money(car.expenses)}</td>
                <td className="p-3 font-bold text-slate-700">{money(car.assetCost ?? 0)}</td>
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-20 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(car.utilisationPct, 100)}%` }} />
                    </div>
                    <span className="font-bold text-slate-700">{car.utilisationPct}%</span>
                  </div>
                </td>
                <td className={`p-3 font-extrabold ${car.netProfit < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {money(car.netProfit)}
                </td>
                <td className="p-3">
                  {car.marginPct === null ? (
                    <span className="text-slate-400" title="No revenue recorded for this vehicle">—</span>
                  ) : (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                        car.marginPct < 0 ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {car.marginPct}%
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!isLoading && rows.length === 0 && (
          <p className="py-8 text-center text-sm text-slate-400">
            {can('reports.view') ? 'No vehicle activity recorded yet.' : 'You do not have permission to view fleet reports.'}
          </p>
        )}
      </div>
    </Card>
  );
}

export function DashboardPage() {
  const { activeBranchName, activeBranchId } = useBranchStore();
  const { data, isLoading, refetch } = useDashboard();
  const user = useAuthStore((s) => s.user);

  const isSuperAdmin = Boolean(user?.isPlatformSuperAdmin || user?.role === 'SUPERADMIN');
  const isRestrictedStaff = user?.role === 'STAFF' || (user?.allBranches === false && user?.role !== 'TENANT_ADMIN');
  const [showWizard, setShowWizard] = useState(false);
  const [showStaffGuide, setShowStaffGuide] = useState(false);
  const [subData, setSubData] = useState<any>(null);

  useEffect(() => {
    if (isRestrictedStaff && user?._id && !user?.mustChangePassword) {
      const guideKey = `welcome_guide_${user._id}_${user.role || 'STAFF'}`;
      if (!localStorage.getItem(guideKey)) {
        setShowStaffGuide(true);
      }
    }
  }, [isRestrictedStaff, user]);

  useEffect(() => {
    const fetchSub = async () => {
      // 1. SuperAdmin or restricted non-admin staff -> Skip business onboarding
      if (isSuperAdmin || isRestrictedStaff) return;
      // 2. If password change is required, DO NOT trigger onboarding wizard yet
      if (user?.mustChangePassword) return;

      try {
        const res = await api<any>('/saas/my-subscription');
        setSubData(res);
        if (res?.tenant && res.tenant.onboardingCompleted !== true) {
          setShowWizard(true);
        }
      } catch {
        /* ignore error */
      }
    };
    fetchSub();
  }, [user, isSuperAdmin, isRestrictedStaff]);

  // Refetch dashboard metrics when the active branch hub changes
  useEffect(() => {
    refetch();
  }, [activeBranchId, refetch]);

  const trialTimer = subData?.trialTimer;

  return (
    <div className="space-y-5">
      {/* Onboarding Wizard Modal - Only for Tenant Owner/Admin after password change */}
      {!isSuperAdmin && !isRestrictedStaff && !user?.mustChangePassword && (
        <OnboardingWizardModal isOpen={showWizard} onClose={() => setShowWizard(false)} />
      )}

      {/* 5-Slide Dynamic Role Welcome Guide for Restricted / Custom Staff */}
      {isRestrictedStaff && !user?.mustChangePassword && (
        <RoleWelcomeGuideModal
          isOpen={showStaffGuide}
          onClose={() => {
            setShowStaffGuide(false);
            if (user?._id) {
              localStorage.setItem(`welcome_guide_${user._id}_${user.role || 'STAFF'}`, 'true');
            }
          }}
        />
      )}

      {/* Staff Workspace Tour Banner */}
      {isRestrictedStaff && !user?.mustChangePassword && (
        <div className="rounded-2xl bg-amber-50/80 border border-amber-200/80 p-3.5 text-slate-900 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">💡</span>
            <div>
              <h4 className="text-xs font-bold text-slate-900">Custom Role Operational Workspace</h4>
              <p className="text-[11px] text-slate-600 font-medium">Your account features have been customized to your assigned department responsibilities.</p>
            </div>
          </div>
          <button
            onClick={() => setShowStaffGuide(true)}
            className="px-3.5 py-1.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-bold transition shadow-xs shrink-0 self-start sm:self-center"
          >
            Review 5-Step Guide 📋
          </button>
        </div>
      )}

      {/* Onboarding Pending Action Banner */}
      {!isSuperAdmin && !isRestrictedStaff && !user?.mustChangePassword && subData?.tenant && subData.tenant.onboardingCompleted !== true && (
        <div className="rounded-2xl bg-indigo-50/90 border border-indigo-200 p-4 text-slate-900 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700 border border-indigo-200 text-xl font-bold shrink-0">
              🚀
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">First-Time Setup: Default Location & 7-Day Free Trial</h3>
              <p className="text-xs text-slate-600">Set up your primary default hub, review CRM & dispatch workflow, and activate your operational workspace.</p>
            </div>
          </div>
          <button
            onClick={() => setShowWizard(true)}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-xs transition-all border-none self-start sm:self-center shrink-0"
          >
            Complete Onboarding Setup →
          </button>
        </div>
      )}

      {/* Trial Grace Period Warning Alert - Tenant Owners only */}
      {!isRestrictedStaff && trialTimer?.gracePeriodActive && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-slate-900 shadow-xs flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">⚠️</span>
            <div>
              <h3 className="text-sm font-black text-rose-900">Urgent: Your 7-Day Free Trial Has Expired!</h3>
              <p className="text-xs text-rose-700">Upgrade your subscription within 24 hours to prevent account data wipe.</p>
            </div>
          </div>
          <Link to="/admin/saas-billing">
            <Button size="sm" className="bg-rose-600 hover:bg-rose-700 text-white font-black text-xs px-4 py-2 rounded-xl border-none">
              Upgrade Subscription Now →
            </Button>
          </Link>
        </div>
      )}

      {/* Daily Upgrade Feature Spotlight Carousel - Tenant Owners only */}
      {!isRestrictedStaff && !isSuperAdmin && (
        <DailyUpgradeBanner />
      )}

      <PageHeader
        title="Operations overview"
        description={`Live pulse across bookings, fleet and money — Active Hub: ${activeBranchName}`}
        actions={<span className="flex items-center gap-3"><SystemStatus /><DashboardActions /></span>}
      />

      {/* Multi-Branch Consolidated Financial Dashboard */}
      <ConsolidatedFinancialWidget />

      <KpiGrid
        loading={isLoading}
        kpis={[
          { label: 'Bookings', value: String(data?.bookingsTotal ?? 0) },
          { label: 'Revenue collected', value: money(data?.revenueTotal ?? 0), hint: `${data?.revenueCount ?? 0} payments` },
          { label: 'Active rides', value: String(data?.activeRides ?? 0) },
          { label: 'New leads', value: String(data?.leadsNew ?? 0) },
          { label: 'Vehicles free', value: `${data?.vehiclesAvailable ?? 0}/${data?.vehiclesTotal ?? 0}` },
          { label: 'Drivers free', value: String(data?.driversAvailable ?? 0) },
          { label: 'Follow-ups due', value: String(data?.followupsDue ?? 0) },
          { label: 'Upcoming trips', value: String(data?.upcomingCount ?? 0) },
        ]}
      />

      {/* Digital Rental Contracts Radar Widget */}
      <ContractRadarWidget />

      {/* Vehicle Level P&L & ROI Tracker Widget */}
      <VehiclePandLTracker />

      {/* Per-asset-class readiness summary */}
      <AssetClassReadinessWidget />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <BookingTrendChart data={data?.trend ?? []} loading={isLoading} />
        <RevenueChart data={data?.revenueTrend ?? []} loading={isLoading} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <LeadConversionWidget rate={data?.conversionRate ?? 0} loading={isLoading} />
        <CustomerHealthWidget loading={isLoading} />
        <FleetUtilizationWidget total={data?.vehiclesTotal ?? 0} available={data?.vehiclesAvailable ?? 0} loading={isLoading} />
        <UpcomingBookingsWidget count={data?.upcomingCount ?? 0} loading={isLoading} />
        <PendingActionsWidget followupsDue={data?.followupsDue ?? 0} loading={isLoading} />
      </div>
      <RecentActivity />
    </div>
  );
}
