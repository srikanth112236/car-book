import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { Pagination } from '@/shared/components/data/Pagination';
import { StatusBadge } from '@/shared/components/ui/Badge';
import type { Booking, Paged } from '@/features/bookings/types';

const columns: ColumnDef<Booking>[] = [
  {
    header: 'Booking',
    accessorKey: 'bookingNumber',
    cell: ({ row }) => (
      <div>
        <Link to={`/admin/bookings/${row.original._id}`} className="font-semibold text-brand-700 hover:underline">
          {row.original.bookingNumber}
        </Link>
        <p className="text-xs text-ink-mute">{row.original.bookingType}</p>
      </div>
    ),
  },
  {
    header: 'Total',
    id: 'total',
    cell: ({ row }) => `₹${Number(row.original.pricingSnapshot?.total ?? 0).toLocaleString()}`,
  },
  {
    header: 'Paid',
    id: 'paid',
    cell: ({ row }) => `₹${Number(row.original.paymentSummary?.paid ?? 0).toLocaleString()}`,
  },
  {
    header: 'Status',
    accessorKey: 'status',
    cell: (i) => <StatusBadge status={String(i.getValue())} />,
  },
  {
    header: 'Scheduled',
    accessorKey: 'scheduledAt',
    cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleString() : '—'),
  },
];

export function BookingTable({
  page,
  loading,
  error,
  onRetry,
  onPage,
}: {
  page: Paged<Booking> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onPage: (page: number) => void;
}) {
  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={page?.data ?? []}
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No bookings yet"
        emptyDescription="Create your first booking to get dispatch moving."
      />
      {page && <Pagination meta={page.meta} onPage={onPage} />}
    </div>
  );
}
