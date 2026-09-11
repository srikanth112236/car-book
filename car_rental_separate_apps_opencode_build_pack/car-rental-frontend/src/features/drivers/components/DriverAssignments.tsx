import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import type { Driver } from '@/features/drivers/types';

interface BookingRow {
  _id: string;
  bookingNumber: string;
  status: string;
  scheduledAt?: string;
}

export function DriverAssignments({ driver }: { driver: Driver }) {
  const can = useCan();
  const { data, isLoading } = useQuery({
    queryKey: ['bookings', 'all'],
    queryFn: () => api<{ success: boolean; data: BookingRow[] }>('/bookings?page=1&limit=200').then((r) => r.data),
    enabled: can('bookings.view'),
  });
  const mine = (data ?? []).filter(
    (b) => (b as unknown as { driverId?: string }).driverId === driver._id,
  );

  if (!can('bookings.view')) return <p className="text-sm text-ink-mute">No access to assignments.</p>;
  if (isLoading) return <Skeleton className="h-32 w-full" />;

  return (
    <Card>
      <CardTitle>Current & recent assignments ({mine.length})</CardTitle>
      {mine.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">No bookings assigned to this driver.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {mine.map((b) => (
            <li key={b._id} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
              <span className="font-semibold">{b.bookingNumber}</span>
              <StatusBadge status={b.status} />
              <span className="ml-auto text-ink-mute">
                {b.scheduledAt ? new Date(b.scheduledAt).toLocaleString() : '—'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
