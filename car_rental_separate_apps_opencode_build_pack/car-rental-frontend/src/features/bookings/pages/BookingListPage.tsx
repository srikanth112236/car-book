import { useState, useMemo } from 'react';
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

const STATUSES = [
  'Draft', 'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived',
  'Ride Started', 'Ride In Progress', 'Completed', 'Cancelled', 'No Show', 'Refunded',
];

export function BookingListPage() {
  const can = useCan();
  const [filters, setFilters] = useState<BookingFilters>({ page: 1 });
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useBookings(filters);
  const quota = useBookingQuota();
  const quotaLocked = Boolean(quota.data?.isTrial && quota.data.reached);

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((b: any) => {
      return (
        (b.branchId && b.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
        (b.hubLocation && b.hubLocation.toLowerCase().includes(activeCity.toLowerCase())) ||
        (b.city && b.city.toLowerCase() === activeCity.toLowerCase()) ||
        (b.pickupLocation && b.pickupLocation.toLowerCase().includes(activeCity.toLowerCase()))
      );
    });

    return {
      ...data,
      data: filtered,
    };
  }, [data, activeBranchId, activeCity]);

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
