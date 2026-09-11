import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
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

export function DriverTable({
  data,
  loading,
  error,
  onRetry,
  onEdit,
  onViewDetail,
}: DriverTableProps) {
  const updateStatusMutation = useDriverStatus();
  const deleteMutation = useDeleteDriver();
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const handleStatusSelect = (driver: Driver, newStatus: string) => {
    setUpdatingId(driver._id);
    updateStatusMutation.mutate(
      { id: driver._id, status: newStatus },
      { onSettled: () => setUpdatingId(null) }
    );
  };

  const handleDelete = (driver: Driver) => {
    if (window.confirm(`Are you sure you want to remove driver ${driver.name} (${driver.phone}) from company records?`)) {
      deleteMutation.mutate(driver._id);
    }
  };

  const columns: ColumnDef<Driver>[] = [
    {
      header: 'Driver & Contact',
      accessorKey: 'name',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => onViewDetail(d)}
              className="font-extrabold text-slate-900 hover:text-blue-700 text-sm text-left block"
            >
              {d.name}
            </button>
            <div className="text-xs text-slate-500 font-mono">{d.phone}</div>
            {d.email && <div className="text-[10px] text-slate-400">{d.email}</div>}
          </div>
        );
      },
    },
    {
      header: 'Driving License & Exp',
      accessorKey: 'licenseNumber',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-1 font-mono text-xs">
            <div className="font-bold text-slate-800">{d.licenseNumber || 'DL-PENDING'}</div>
            <div className="flex items-center gap-1.5 text-[10px]">
              <span className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded font-semibold">{d.licenseType || 'LMV'}</span>
              <span className="text-slate-500">{d.drivingExperienceYears || 3} Yrs Exp</span>
            </div>
            {d.licenseExpiry && (
              <div className="text-[10px] text-amber-700 font-bold">
                Exp: {new Date(d.licenseExpiry).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Govt Verification',
      accessorKey: 'policeVerificationStatus',
      cell: ({ row }) => {
        const d = row.original;
        const isCleared = d.policeVerificationStatus?.includes('Cleared') || d.policeVerificationStatus === 'Cleared ✓';
        return (
          <div className="space-y-1 text-xs">
            <span className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-full border ${
              isCleared ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-900 border-amber-300'
            }`}>
              {d.policeVerificationStatus || 'Cleared ✓'}
            </span>
            {d.aadhaarNumber && (
              <div className="text-[10px] font-mono text-slate-500">
                Aadhaar: {d.aadhaarNumber}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Assigned Hub & Pay',
      accessorKey: 'branchId',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-0.5 text-xs font-mono">
            <span className="font-bold text-slate-800 block">{d.city || d.hub || 'Hyderabad Hub'}</span>
            <span className="text-emerald-700 font-extrabold block">{inr(d.baseSalary || 22000)} / mo</span>
            <span className="text-[10px] text-slate-400 block">{d.preferredShift || 'Day Shift'}</span>
          </div>
        );
      },
    },
    {
      header: 'Status & Duty',
      accessorKey: 'status',
      cell: ({ row }) => {
        const d = row.original;
        return (
          <div className="space-y-1.5">
            <StatusBadge status={d.status || 'Available'} />
            <div className="flex items-center gap-1 text-[11px] font-bold text-amber-600">
              <span>★</span> {Number(d.rating ?? 5.0).toFixed(1)}
            </div>
          </div>
        );
      },
    },
    {
      header: 'Actions Hub',
      id: 'actions',
      cell: ({ row }) => {
        const d = row.original;
        const isUpdating = updatingId === d._id;

        return (
          <div className="flex items-center gap-1.5 justify-end">
            <button
              onClick={() => onViewDetail(d)}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg text-xs transition"
              title="View Driver Dossier & Verification"
            >
              👁️ Dossier
            </button>
            <button
              onClick={() => onEdit(d)}
              className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-900 font-bold rounded-lg text-xs border border-blue-200 transition"
              title="Edit Driver Profile"
            >
              ✏️ Edit
            </button>

            {/* Quick Status Dropdown */}
            <select
              value={d.status || 'Available'}
              disabled={isUpdating}
              onChange={(e) => handleStatusSelect(d, e.target.value)}
              className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:border-slate-400 transition"
            >
              <option value="Available">Available</option>
              <option value="On Duty">On Duty</option>
              <option value="Off Duty">Off Duty</option>
              <option value="On Leave">On Leave</option>
              <option value="Inactive">Inactive</option>
            </select>

            <button
              onClick={() => handleDelete(d)}
              className="p-1 hover:bg-rose-100 text-rose-700 rounded-lg text-xs transition"
              title="Delete Driver"
            >
              🗑️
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
      emptyTitle="No drivers registered"
      emptyDescription="Click 'Add Driver' to register chauffeurs for your fleet."
    />
  );
}
