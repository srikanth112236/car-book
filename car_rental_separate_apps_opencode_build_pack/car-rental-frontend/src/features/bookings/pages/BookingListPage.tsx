import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useBookings } from '@/features/bookings/hooks/useBookings';
import { BookingTable } from '@/features/bookings/components/BookingTable';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { BookingFilters } from '@/features/bookings/api/bookings.api';
import { useBranchStore } from '@/app/branch-store';
import { BookingQuotaWidget } from '@/features/bookings/components/BookingQuotaWidget';
import { useBookingQuota } from '@/features/bookings/hooks/useBookingQuota';
import { useAuthStore } from '@/app/store';
import { api } from '@/lib/api-client';

const STATUSES = [
  'Draft', 'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived',
  'Ride Started', 'Ride In Progress', 'Completed', 'Cancelled', 'No Show', 'Refunded',
];

export function BookingListPage() {
  const can = useCan();
  const [filters, setFilters] = useState<BookingFilters>({ page: 1 });
  const { activeBranchId, activeBranchName } = useBranchStore();
  const companyId = useAuthStore((s) => s.user?.companyId || 'default');
  const viewsKey = `wh-booking-views-${companyId}`;
  const [savedViews, setSavedViews] = useState<{ name: string; filters: BookingFilters }[]>([]);
  const [viewName, setViewName] = useState('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(viewsKey);
      if (raw) setSavedViews(JSON.parse(raw));
    } catch {
      setSavedViews([]);
    }
  }, [viewsKey]);

  const persistViews = (views: { name: string; filters: BookingFilters }[]) => {
    setSavedViews(views);
    try {
      localStorage.setItem(viewsKey, JSON.stringify(views));
    } catch {
      /* ignore quota */
    }
  };

  const saveCurrentView = () => {
    const name = viewName.trim();
    if (!name) return;
    const next = [
      ...savedViews.filter((v) => v.name.toLowerCase() !== name.toLowerCase()),
      { name, filters: { ...filters, page: 1 } },
    ].slice(-8);
    persistViews(next);
    setViewName('');
  };
  
  // The API owns branch filtering and pagination. Do not re-filter here: doing
  // so hid branchless rows and made the page count differ from the result meta.
  const apiFilters = { ...filters, branchId: activeBranchId !== 'all' ? activeBranchId : undefined };
  const { data, isLoading, error, refetch } = useBookings(apiFilters);
  const quota = useBookingQuota();
  const quotaLocked = Boolean(quota.data?.isTrial && quota.data.reached);
  const { data: exceptions } = useQuery({
    queryKey: ['bookings', 'exceptions', activeBranchId],
    queryFn: () => api<any>('/bookings/exceptions'),
  });
  const filteredPage = data;

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bookings"
        description={`Quotes, trips and ride execution in one queue — Active Hub: ${activeBranchName}`}
        actions={
          can('bookings.create') && !quotaLocked ? (
            <Link to="/admin/bookings/new">
              <Button>New booking</Button>
            </Link>
          ) : undefined
        }
      />
      <BookingQuotaWidget />
      {exceptions?.summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-rose-700">Overdue pickup</span>
            <div className="mt-1 text-2xl font-black text-rose-900">{exceptions.summary.overduePickup}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">Unpaid return</span>
            <div className="mt-1 text-2xl font-black text-amber-900">{exceptions.summary.unpaidReturn}</div>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50 p-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-orange-700">Unassigned</span>
            <div className="mt-1 text-2xl font-black text-orange-900">{exceptions.summary.unassigned}</div>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-sky-700">Inspection approval</span>
            <div className="mt-1 text-2xl font-black text-sky-900">{exceptions.summary.pendingInspectionApproval}</div>
          </div>
        </div>
      )}
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-48">
          <label htmlFor="bk-status" className="field-label">Status</label>
          <Select
            id="bk-status"
            placeholder="All statuses"
            value={filters.status ?? ''}
            options={STATUSES.map((s) => ({ value: s, label: s }))}
            onChange={(v) => setFilters((f) => ({ ...f, status: v || undefined, page: 1 }))}
          />
        </div>
        <div className="ml-auto text-xs font-bold text-slate-500 self-center">
          📍 Branch Filter: <span className="text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">{activeBranchName}</span>
        </div>
        <div className="w-full border-t border-slate-100 pt-3 flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Saved views</span>
          {savedViews.length === 0 && <span className="text-xs text-slate-400">No saved views yet</span>}
          {savedViews.map((view) => (
            <span key={view.name} className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 text-xs">
              <button
                type="button"
                onClick={() => setFilters({ ...view.filters, page: 1 })}
                className="px-3 py-1 font-bold text-slate-700 hover:text-teal-700"
              >
                {view.name}
              </button>
              <button
                type="button"
                aria-label={`Delete saved view ${view.name}`}
                onClick={() => persistViews(savedViews.filter((v) => v.name !== view.name))}
                className="px-2 py-1 text-slate-400 hover:text-rose-600"
              >
                x
              </button>
            </span>
          ))}
          <input
            value={viewName}
            onChange={(e) => setViewName(e.target.value)}
            placeholder="Save current filters as..."
            className="h-8 w-52 rounded-full border border-slate-200 px-3 text-xs outline-none focus:border-teal-600"
          />
          <button
            type="button"
            onClick={saveCurrentView}
            disabled={!viewName.trim()}
            className="h-8 rounded-full bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-40"
          >
            Save view
          </button>
        </div>
      </div>
      <BookingTable
        page={filteredPage}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onPage={(page) => setFilters((f) => ({ ...f, page }))}
      />
    </div>
  );
}
