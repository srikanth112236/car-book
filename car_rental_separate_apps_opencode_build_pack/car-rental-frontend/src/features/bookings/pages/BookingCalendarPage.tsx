import { useMemo, useState } from 'react';
import { useCan } from '@/app/permissions';
import { useAllBookings } from '@/features/bookings/hooks/useBookings';
import { CalendarDayView } from '@/features/bookings/components/CalendarDayView';
import { CalendarWeekView } from '@/features/bookings/components/CalendarWeekView';
import { CalendarMonthView } from '@/features/bookings/components/CalendarMonthView';
import { CalendarToolbar, type CalFilters } from '@/features/bookings/components/CalendarToolbar';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

import { useBranchStore } from '@/app/branch-store';

export function BookingCalendarPage() {
  const can = useCan();
  const [filters, setFilters] = useState<CalFilters>({ view: 'week', status: '', anchor: new Date() });
  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data, isLoading, error, refetch } = useAllBookings(activeBranchId);

  const bookings = useMemo(() => {
    let all = data?.data ?? [];
    if (activeBranchId !== 'all') {
      all = all.filter((b: any) => {
        if (b.branchId) return b.branchId.toLowerCase() === activeBranchId.toLowerCase();
        return false;
      });
    }
    return filters.status ? all.filter((b) => b.status === filters.status) : all;
  }, [data, filters.status, activeBranchId]);

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  return (
    <div className="space-y-5">
      <PageHeader title="Schedule" description={`Day, week and month views of booked trips — Active Hub: ${activeBranchName}`} />
      <CalendarToolbar filters={filters} onChange={(p) => setFilters((f) => ({ ...f, ...p }))} />
      {isLoading ? (
        <Skeleton className="h-96 w-full" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : filters.view === 'day' ? (
        <CalendarDayView bookings={bookings} anchor={filters.anchor} />
      ) : filters.view === 'week' ? (
        <CalendarWeekView bookings={bookings} anchor={filters.anchor} />
      ) : (
        <CalendarMonthView bookings={bookings} anchor={filters.anchor} />
      )}
    </div>
  );
}
