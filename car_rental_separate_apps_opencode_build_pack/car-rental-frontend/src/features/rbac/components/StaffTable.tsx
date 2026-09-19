import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useCan } from '@/app/permissions';
import { useBranches } from '@/features/settings/hooks/useSettings';
import type { StaffMember } from '@/features/rbac/types';

export function StaffTable({
  data,
  meta,
  loading,
  error,
  onRetry,
  onEdit,
  page,
  onPage,
}: {
  data: StaffMember[];
  meta?: { total: number; page: number; limit: number; pages: number };
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onEdit: (member: StaffMember) => void;
  page: number;
  onPage: (page: number) => void;
}) {
  const can = useCan();
  const canEdit = can('users.manage');
  const { data: branches = [] } = useBranches();
  const branchName = (id: string) => branches.find((b: any) => b._id === id)?.name ?? id.slice(-4);

  const columns: ColumnDef<StaffMember>[] = [
    { header: 'Name', accessorKey: 'name', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
    { header: 'Email', accessorKey: 'email' },
    { header: 'Phone', accessorKey: 'phone' },
    {
      header: 'Branch access',
      id: 'access',
      cell: ({ row }) => {
        const m = row.original as any;
        const ids: string[] = Array.isArray(m.branchIds) && m.branchIds.length > 0 ? m.branchIds : m.branchId ? [m.branchId] : [];
        if (m.allBranches || ids.length === 0) {
          return <span className="inline-block rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">All branches</span>;
        }
        return (
          <span className="block max-w-52 truncate text-xs text-ink" title={ids.map(branchName).join(', ')}>
            📍 {ids.map(branchName).join(', ')}
          </span>
        );
      },
    },
    {
      header: 'Status',
      accessorKey: 'status',
      cell: (i) => <StatusBadge status={String(i.getValue())} />,
    },
    {
      header: 'Last login',
      accessorKey: 'lastLoginAt',
      cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleString() : '—'),
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => {
        const isLocked = row.original.status === 'suspended' || (row.original as any).isLocked;
        return canEdit ? (
          <div className="flex items-center gap-2">
            {isLocked && (
              <Button
                variant="secondary"
                size="sm"
                className="text-xs font-bold text-amber-700 bg-amber-50 border-amber-200 hover:bg-amber-100"
                onClick={async () => {
                  try {
                    const token = localStorage.getItem('wh-auth-store');
                    const auth = token ? JSON.parse(token)?.state?.token : null;
                    const res = await fetch(`/api/v1/users/${row.original._id}/unlock`, {
                      method: 'POST',
                      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
                    });
                    const json = await res.json();
                    if (!res.ok) throw new Error(json.message || 'Failed to unlock');
                    alert(`✓ Account unlocked for ${row.original.name}`);
                    onRetry();
                  } catch (err: any) {
                    alert(`✕ ${err.message || 'Unlock failed'}`);
                  }
                }}
              >
                🔓 Unlock Account
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => onEdit(row.original)}>
              Edit
            </Button>
          </div>
        ) : (
          <span className="text-xs text-ink-mute">No access</span>
        );
      },
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={data}
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No staff yet"
        emptyDescription="Invite your first team member to get operations running."
      />
      {meta && meta.pages > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-mute">
          <span>
            Page {meta.page} of {meta.pages} · {meta.total} members
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
              Prev
            </Button>
            <Button variant="secondary" size="sm" disabled={page >= meta.pages} onClick={() => onPage(page + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
