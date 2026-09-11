import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { Pagination } from '@/shared/components/data/Pagination';
import { StatusBadge } from '@/shared/components/ui/Badge';
import type { Paged, Vehicle } from '@/features/fleet/types';

const columns: ColumnDef<Vehicle>[] = [
  {
    header: 'Vehicle',
    accessorKey: 'registrationNumber',
    cell: ({ row }) => (
      <div>
        <Link to={`/admin/vehicles/${row.original._id}`} className="font-semibold text-brand-700 hover:underline">
          {row.original.registrationNumber}
        </Link>
        <p className="text-xs text-ink-mute">
          {[row.original.make, row.original.model].filter(Boolean).join(' ') || '—'}
        </p>
      </div>
    ),
  },
  { header: 'Category', accessorKey: 'categoryId', cell: (i) => String(i.getValue() ?? '—') },
  { header: 'Seats', accessorKey: 'seats', cell: (i) => String(i.getValue() ?? '—') },
  {
    header: 'Status',
    accessorKey: 'status',
    cell: (i) => <StatusBadge status={String(i.getValue())} />,
  },
  {
    header: 'KM',
    accessorKey: 'currentKm',
    cell: (i) => Number(i.getValue() ?? 0).toLocaleString(),
  },
];

export function VehicleTable({
  page,
  loading,
  error,
  onRetry,
  onPage,
}: {
  page: Paged<Vehicle> | undefined;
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
        emptyTitle="No vehicles yet"
        emptyDescription="Add your first vehicle to start dispatching."
      />
      {page && <Pagination meta={page.meta} onPage={onPage} />}
    </div>
  );
}
