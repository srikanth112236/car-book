import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { DataTable } from '@/shared/components/data/DataTable';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import type { ColumnDef } from '@tanstack/react-table';

interface Row {
  _id: string;
  registrationNumber: string;
  bookingNumber: string;
  status: string;
  scheduledAt?: string;
}

const columns: ColumnDef<Row>[] = [
  { header: 'Booking', accessorKey: 'bookingNumber', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
  { header: 'Status', accessorKey: 'status' },
  {
    header: 'Scheduled',
    accessorKey: 'scheduledAt',
    cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleString() : '—'),
  },
];

export function VehicleHistory({ vehicleId }: { vehicleId: string }) {
  const can = useCan();
  const { data, isLoading } = useQuery({
    queryKey: ['bookings', 'all'],
    queryFn: () => api<{ success: boolean; data: Row[] }>('/bookings?page=1&limit=200').then((r) => r.data),
    enabled: can('bookings.view'),
  });
  const mine = (data ?? []).filter((b) => (b as unknown as { vehicleId?: string }).vehicleId === vehicleId);

  if (!can('bookings.view')) return <p className="text-sm text-ink-mute">No access to booking history.</p>;
  if (isLoading) return <Skeleton className="h-32 w-full" />;

  return (
    <Card>
      <CardTitle>Booking history ({mine.length})</CardTitle>
      <div className="mt-4">
        <DataTable
          columns={columns}
          data={mine}
          emptyTitle="Never dispatched"
          emptyDescription="Bookings using this vehicle will appear here."
        />
      </div>
    </Card>
  );
}
