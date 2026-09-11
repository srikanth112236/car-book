import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { ColumnDef } from '@tanstack/react-table';

interface BookingRow {
  _id: string;
  bookingNumber: string;
  bookingType: string;
  status: string;
  scheduledAt?: string;
}

const columns: ColumnDef<BookingRow>[] = [
  { header: 'Booking', accessorKey: 'bookingNumber', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
  { header: 'Type', accessorKey: 'bookingType' },
  { header: 'Status', accessorKey: 'status', cell: (i) => <StatusBadge status={String(i.getValue())} /> },
  {
    header: 'Scheduled',
    accessorKey: 'scheduledAt',
    cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleString() : '—'),
  },
];

export function CustomerBookings({ customerId }: { customerId: string }) {
  const can = useCan();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customer', customerId, 'bookings'],
    queryFn: () =>
      api<{ success: boolean; data: BookingRow[] }>(`/bookings?customerId=${customerId}&limit=50`),
    enabled: can('bookings.view'),
  });

  if (!can('bookings.view')) return <p className="text-sm text-ink-mute">No access to bookings.</p>;
  return (
    <Card>
      <CardTitle>Bookings</CardTitle>
      <div className="mt-4">
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          emptyTitle="No bookings yet"
          emptyDescription="Bookings for this customer will appear here."
        />
      </div>
    </Card>
  );
}
