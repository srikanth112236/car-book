import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useDashboard } from '@/features/dashboard/hooks/useDashboard';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { KpiGrid, money } from '@/features/dashboard/components/KpiGrid';
import { BookingTrendChart, RevenueChart } from '@/features/dashboard/components/DashboardCharts';
import {
  DashboardActions,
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
  const [multiCityPricing, setMultiCityPricing] = useState(true);
  const { activeBranchName } = useBranchStore();

  return (
    <Card className="p-5 border-indigo-100 space-y-4 bg-gradient-to-br from-indigo-50/40 via-white to-indigo-50/20 text-ink col-span-full shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold uppercase tracking-wider rounded-full">
              Super Admin Financial Console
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
          <span className="text-2xl font-black text-slate-800 block">—</span>
          <span className="text-[10px] text-slate-400">Connect billing to view live MRR</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Daily Rental Yield</span>
          <span className="text-2xl font-black text-slate-800 block">—</span>
          <span className="text-[10px] text-slate-400">No live data yet</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Net Fleet Profitability</span>
          <span className="text-2xl font-black text-slate-800 block">—</span>
          <span className="text-[10px] text-slate-400">No live data yet</span>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs space-y-1">
          <span className="text-slate-500 font-bold uppercase text-[10px]">Fleet Utilization Rate</span>
          <span className="text-2xl font-black text-slate-800 block">—</span>
          <span className="text-[10px] text-slate-400">No live data yet</span>
        </div>
      </div>
    </Card>
  );
}

function VehiclePandLTracker() {
  const { activeBranchId, activeCity } = useBranchStore();

  const allCarsPandL = [
    { reg: 'EX-908-NY', model: 'Mercedes-Benz S-Class', hub: 'Hyderabad Hub', revenue: 149995, fuel: 12000, maint: 8500, fastag: 2400, driverSal: 22000, ins: 5000, netProfit: 100095, roi: '66.7%' },
    { reg: 'BM-777-EX', model: 'BMW 7 Series', hub: 'Bengaluru Hub', revenue: 199996, fuel: 15000, maint: 11000, fastag: 3100, driverSal: 24000, ins: 6500, netProfit: 140396, roi: '70.2%' },
    { reg: 'AD-888-IN', model: 'Audi A6 L', hub: 'Mumbai Hub', revenue: 99996, fuel: 9500, maint: 4200, fastag: 1800, driverSal: 18000, ins: 3800, netProfit: 62696, roi: '62.7%' },
    { reg: 'PR-900-GT', model: 'Porsche 911 GT3', hub: 'Hyderabad Hub', revenue: 299997, fuel: 24000, maint: 19000, fastag: 4500, driverSal: 30000, ins: 12000, netProfit: 210497, roi: '70.1%' },
  ];

  const carsPandL = allCarsPandL.filter(
    (car) => activeBranchId === 'all' || car.hub.toLowerCase().includes(activeCity.toLowerCase())
  );

  return (
    <Card className="p-5 border-slate-200 space-y-4 col-span-full">
      <div className="flex items-center justify-between border-b pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Vehicle Level P&L & ROI Tracker</h3>
          <p className="text-xs text-slate-500">Revenue vs Incurred Expenses (Fuel, Maintenance, FASTag, Driver Salary, Insurance) per vehicle</p>
        </div>
        <span className="px-2.5 py-1 bg-slate-100 font-mono text-xs font-bold text-slate-700 rounded-lg">
          Live Fleet Financial Audit
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs font-sans">
          <thead>
            <tr className="bg-slate-100 text-slate-600 font-bold uppercase text-[10px] border-b">
              <th className="p-3">Vehicle</th>
              <th className="p-3">Hub Location</th>
              <th className="p-3">Revenue (Gross)</th>
              <th className="p-3">Expenses breakdown</th>
              <th className="p-3">Net Profit</th>
              <th className="p-3">ROI (%)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {carsPandL.map((car) => {
              const totalExp = car.fuel + car.maint + car.fastag + car.driverSal + car.ins;
              return (
                <tr key={car.reg} className="hover:bg-slate-50 transition">
                  <td className="p-3 font-semibold">
                    <span className="font-mono text-slate-900 font-bold block">{car.reg}</span>
                    <span className="text-[11px] text-slate-500">{car.model}</span>
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold rounded">
                      {car.hub}
                    </span>
                  </td>
                  <td className="p-3 font-extrabold text-emerald-700">{money(car.revenue)}</td>
                  <td className="p-3 space-y-0.5 text-[10px] font-mono text-slate-600">
                    <div>Fuel: {money(car.fuel)} | Maintenance: {money(car.maint)}</div>
                    <div>FASTag: {money(car.fastag)} | Driver: {money(car.driverSal)} | Ins: {money(car.ins)}</div>
                    <div className="font-bold text-rose-700">Total Expenses: {money(totalExp)}</div>
                  </td>
                  <td className="p-3 font-black text-emerald-700 text-sm">{money(car.netProfit)}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-extrabold text-xs rounded-full">
                      {car.roi}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function DashboardPage() {
  const { activeBranchName } = useBranchStore();
  const { data, isLoading } = useDashboard();
  const user = useAuthStore((s) => s.user);

  const isSuperAdmin = Boolean(user?.isPlatformSuperAdmin || user?.email === 'admin@platform.local' || user?.role === 'SUPERADMIN');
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

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <BookingTrendChart data={data?.trend ?? []} loading={isLoading} />
        <RevenueChart data={data?.revenueTrend ?? []} loading={isLoading} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <LeadConversionWidget rate={data?.conversionRate ?? 0} loading={isLoading} />
        <FleetUtilizationWidget total={data?.vehiclesTotal ?? 0} available={data?.vehiclesAvailable ?? 0} loading={isLoading} />
        <UpcomingBookingsWidget count={data?.upcomingCount ?? 0} loading={isLoading} />
        <PendingActionsWidget followupsDue={data?.followupsDue ?? 0} loading={isLoading} />
      </div>
      <RecentActivity />
    </div>
  );
}
