import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { Pagination } from '@/shared/components/data/Pagination';
import { Badge } from '@/shared/components/ui/Badge';
import type { Paged, Vehicle } from '@/features/fleet/types';
import { vehicleStatusInfo } from '@/features/fleet/fleet-copy';

export function VehicleTable({
  page,
  loading,
  error,
  onRetry,
  onPage,
  categoryNames = {},
}: {
  page: Paged<Vehicle> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onPage: (page: number) => void;
  categoryNames?: Record<string, string>;
}) {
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
    {
      header: 'Category',
      accessorKey: 'categoryId',
      cell: (i) => {
        const id = String(i.getValue() ?? '');
        return categoryNames[id] || '—';
      },
    },
    { header: 'Seats', accessorKey: 'seats', cell: (i) => String(i.getValue() ?? '—') },
    {
      header: 'Status',
      accessorKey: 'status',
      cell: (i) => {
        const info = vehicleStatusInfo(String(i.getValue() ?? ''));
        return (
          <span title={info.meaning}>
            <Badge tone={info.tone === 'brand' ? 'info' : info.tone}>{info.label}</Badge>
          </span>
        );
      },
    },
    {
      header: 'Distance',
      accessorKey: 'currentKm',
      cell: (i) => (i.getValue() == null ? '—' : `${Number(i.getValue()).toLocaleString('en-IN')} km`),
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={page?.data ?? []}
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No vehicles yet"
        emptyDescription="Add your first vehicle to start taking bookings."
      />
      {page && <Pagination meta={page.meta} onPage={onPage} />}
    </div>
  );
}
