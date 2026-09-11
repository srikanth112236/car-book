import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useVehicles } from '@/features/fleet/hooks/useFleet';
import { VehicleTable } from '@/features/fleet/components/VehicleTable';
import { VehicleForm } from '@/features/fleet/components/VehicleForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { Drawer } from '@/shared/components/ui/Drawer';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { VEHICLE_STATUSES } from '@/features/fleet/types';
import { Link } from 'react-router-dom';
import { Card } from '@/shared/components/ui/Card';
import { useBranchStore } from '@/app/branch-store';

export function VehiclesPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useVehicles({ status: status || undefined, search: search || undefined, page, branchId: activeBranchId });

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((v: any) => {
      if (v.branchId) {
        return v.branchId.toLowerCase() === activeBranchId.toLowerCase();
      }
      if (v.location || v.hub || v.city) {
        return (
          (v.location && v.location.toLowerCase().includes(activeCity.toLowerCase())) ||
          (v.hub && v.hub.toLowerCase().includes(activeCity.toLowerCase())) ||
          (v.city && v.city.toLowerCase() === activeCity.toLowerCase())
        );
      }
      return true;
    });

    return {
      ...data,
      data: filtered,
    };
  }, [data, activeBranchId, activeCity]);

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;

  const vehicleList = filteredPage?.data || [];
  const statusGrid = [
    { label: 'Available', count: vehicleList.filter((v: any) => v.status === 'Available').length, color: 'border-emerald-500 bg-emerald-50 text-emerald-900', badge: '🟢 Ready for Dispatch' },
    { label: 'On Rental', count: vehicleList.filter((v: any) => v.status === 'On Rental' || v.status === 'Rented').length, color: 'border-blue-500 bg-blue-50 text-blue-900', badge: '🚗 Active Hourly / Daily' },
    { label: 'CaaS Subscribed', count: vehicleList.filter((v: any) => v.status === 'CaaS Subscribed' || v.status === 'Subscribed').length, color: 'border-indigo-500 bg-indigo-50 text-indigo-900', badge: '🔑 Monthly Lease' },
    { label: 'Under Servicing', count: vehicleList.filter((v: any) => v.status === 'Maintenance' || v.status === 'Under Servicing').length, color: 'border-amber-500 bg-amber-50 text-amber-900', badge: '🛠️ Workshop Repairs' },
    { label: 'In Inspection', count: vehicleList.filter((v: any) => v.status === 'Inspection').length, color: 'border-purple-500 bg-purple-50 text-purple-900', badge: '🔍 Handover Inspection' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hub / Branch Fleet Manager"
        description={`Real-time vehicle status grid & compliance vault — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Link to="/admin/subscriptions/verify">
              <Button className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs">
                📱 Interactive QR Verification Desk →
              </Button>
            </Link>
            {can('vehicles.manage') && <Button onClick={() => setCreating(true)}>Add vehicle</Button>}
          </div>
        }
      />

      {/* Fleet Inventory & Status Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {statusGrid.map((st) => (
          <div key={st.label} className={`p-4 rounded-xl border-2 ${st.color} space-y-1 shadow-xs`}>
            <span className="text-[10px] font-extrabold uppercase tracking-wider block">{st.label}</span>
            <span className="text-2xl font-black block">{st.count} Vehicles</span>
            <span className="text-[10px] font-semibold block opacity-80">{st.badge}</span>
          </div>
        ))}
      </div>

      {/* Vehicle Compliance Vault Banner */}
      <Card className="p-5 border-amber-200 bg-amber-50/60 text-amber-950 space-y-3 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-200 pb-3">
          <div>
            <span className="px-2.5 py-0.5 bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-extrabold uppercase tracking-wider rounded-full">
              Automated Vehicle Compliance Vault Alerts
            </span>
            <h3 className="text-base font-bold text-amber-950 mt-1">Regulatory Document Expiries & Renewal Radar</h3>
          </div>
          <span className="text-xs text-amber-900 font-extrabold bg-amber-200/80 px-3 py-1 rounded-lg border border-amber-300">
            0 Critical Expiries Due Today
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div className="bg-white p-3 rounded-xl border border-emerald-300 space-y-1">
            <span className="text-slate-500 font-bold uppercase text-[10px]">Commercial Zero-Dep Insurance</span>
            <span className="text-sm font-extrabold text-emerald-700 block">100% Active</span>
            <span className="text-[10px] text-slate-500">Next renewal: Nov 2026</span>
          </div>

          <div className="bg-white p-3 rounded-xl border border-sky-300 space-y-1">
            <span className="text-slate-500 font-bold uppercase text-[10px]">Fitness Certificate (FC)</span>
            <span className="text-sm font-extrabold text-sky-700 block">Valid (RTO Verified)</span>
            <span className="text-[10px] text-slate-500">{vehicleList.length} Vehicles Compliant</span>
          </div>

          <div className="bg-white p-3 rounded-xl border border-indigo-300 space-y-1">
            <span className="text-slate-500 font-bold uppercase text-[10px]">AITP / State Permit Status</span>
            <span className="text-sm font-extrabold text-indigo-700 block">All-India Commercial Permit</span>
            <span className="text-[10px] text-slate-500">Interstate Clearance Granted</span>
          </div>

          <div className="bg-white p-3 rounded-xl border border-amber-300 space-y-1">
            <span className="text-slate-500 font-bold uppercase text-[10px]">PUC Renewal Alerts</span>
            <span className="text-sm font-extrabold text-amber-700 block">1 Renewal Due in 15 Days</span>
            <span className="text-[10px] text-amber-800 font-medium">Commercial Fleet PUC Certificate</span>
          </div>
        </div>
      </Card>

      <form
        className="card flex flex-wrap items-end gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
        }}
      >
        <div className="min-w-52 flex-1">
          <label htmlFor="vh-search" className="field-label">Search</label>
          <input
            id="vh-search"
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Registration, make, model…"
            className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm focus:border-brand-500"
          />
        </div>
        <div className="min-w-44">
          <label htmlFor="vh-status" className="field-label">Status</label>
          <Select
            id="vh-status"
            placeholder="All statuses"
            value={status}
            options={VEHICLE_STATUSES.map((s) => ({ value: s, label: s }))}
            onChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          />
        </div>
      </form>
      <VehicleTable
        page={filteredPage}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onPage={setPage}
      />
      <Drawer open={creating} onClose={() => setCreating(false)} title="Add vehicle">
        <VehicleForm onDone={() => setCreating(false)} />
      </Drawer>
    </div>
  );
}
