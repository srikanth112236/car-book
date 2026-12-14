import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { useDriverStatus, useDeleteDriver } from '@/features/drivers/hooks/useDrivers';
import { inr } from '@/lib/format';
import type { Driver } from '@/features/drivers/types';

interface DriverTableProps {
  data: Driver[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onEdit: (driver: Driver) => void;
  onViewDetail: (driver: Driver) => void;
}

export function DriverTable({ data, loading, error, onRetry, onEdit, onViewDetail }: DriverTableProps) {
  const updateStatusMutation = useDriverStatus();
  const deleteMutation = useDeleteDriver();
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const handleStatusSelect = (driver: Driver, newStatus: string) => {
    setUpdatingId(driver._id);
    updateStatusMutation.mutate(
      { id: driver._id, status: newStatus },
      { onSettled: () => setUpdatingId(null) },
    );
  };

  const handleDelete = (driver: Driver) => {
    if (window.confirm(`Remove ${driver.name} from your driver list? Past trips and payments stay in your records.`)) {
      deleteMutation.mutate(driver._id);
    }
  };

  const columns: ColumnDef<Driver>[] = [
    {
      header: 'Driver',
      accessorKey: 'name',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onViewDetail(d)}
              className="block text-left text-sm font-bold text-ink hover:text-brand-700"
            >
              {d.name}
            </button>
            <div className="text-xs text-ink-soft">{d.phone}</div>
            {d.email && <div className="text-[11px] text-ink-mute">{d.email}</div>}
          </div>
        );
      },
    },
    {
      header: 'Licence',
      accessorKey: 'licenseNumber',
      cell: ({ row }) => {
        const d = row.original;
        const expiry = d.licenseExpiry ? new Date(d.licenseExpiry) : null;
        const expired = expiry ? expiry.getTime() < Date.now() : false;
        return (
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-ink">{d.licenseNumber || 'Not recorded'}</div>
            <div className="text-ink-soft">
              {d.licenseType || 'Type not recorded'}
              {d.drivingExperienceYears ? ` · ${d.drivingExperienceYears} yr experience` : ''}
            </div>
            {expiry && (
              <div className={expired ? 'font-semibold text-danger' : 'text-ink-mute'}>
                {expired ? 'Expired ' : 'Valid until '}
                {expiry.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Verification',
      accessorKey: 'policeVerificationStatus',
      cell: ({ row }) => {
        const status = row.original.policeVerificationStatus;
        const cleared = status ? /clear|verif/i.test(status) : false;
        return (
          <Badge tone={!status ? 'neutral' : cleared ? 'ok' : 'warn'}>
            {status || 'Not recorded'}
          </Badge>
        );
      },
    },
    {
      header: 'Base and shift',
      accessorKey: 'branchId',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-0.5 text-xs">
            <span className="block font-semibold text-ink">{d.hub || d.city || '—'}</span>
            {d.preferredShift && <span className="block text-ink-soft">{d.preferredShift} shift</span>}
            {d.baseSalary ? <span className="block text-ink-mute">{inr(d.baseSalary)} / month</span> : null}
          </div>
        );
      },
    },
    {
      header: 'Status',
      accessorKey: 'status',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-1">
            <StatusBadge status={d.status || 'Available'} />
            {d.rating != null && (
              <div className="text-[11px] font-semibold text-warn">★ {Number(d.rating).toFixed(1)} rating</div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => {
        const d = row.original;
        const isUpdating = updatingId === d._id;
        return (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              onClick={() => onViewDetail(d)}
              className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink-soft hover:text-brand-700"
              title={`Open ${d.name}'s profile`}
            >
              View
            </button>
            <button
              onClick={() => onEdit(d)}
              className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink-soft hover:text-brand-700"
              title={`Edit ${d.name}`}
            >
              Edit
            </button>
            <select
              value={d.status || 'Available'}
              disabled={isUpdating}
              onChange={(e) => handleStatusSelect(d, e.target.value)}
              aria-label={`Change ${d.name}'s status`}
              className="rounded-lg border border-line bg-surface px-2 py-1 text-xs font-semibold text-ink"
            >
              <option value="Available">Available</option>
              <option value="On Duty">On duty</option>
              <option value="Off Duty">Off duty</option>
              <option value="On Leave">On leave</option>
              <option value="Inactive">Inactive</option>
            </select>
            <button
              onClick={() => handleDelete(d)}
              className="rounded-lg px-2 py-1 text-xs font-bold text-ink-mute hover:text-danger"
              title={`Remove ${d.name}`}
            >
              Remove
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={data ?? []}
      loading={loading}
      error={error}
      onRetry={onRetry}
      emptyTitle="No drivers yet"
      emptyDescription="Add a driver to start assigning trips."
    />
  );
}
