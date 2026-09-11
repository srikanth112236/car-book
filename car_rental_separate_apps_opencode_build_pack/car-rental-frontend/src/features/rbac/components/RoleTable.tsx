import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { useCan } from '@/app/permissions';
import { useDeleteRole, useRoles } from '@/features/rbac/hooks/useRoles';
import type { Role } from '@/features/rbac/types';

export function RoleTable({ onCreate }: { onCreate: () => void }) {
  const can = useCan();
  const { data, isLoading, error, refetch } = useRoles();
  const { mutate: remove, isPending } = useDeleteRole();
  const [deleting, setDeleting] = useState<Role | null>(null);
  const canManage = can('roles.manage');

  const columns: ColumnDef<Role>[] = [
    { header: 'Role', accessorKey: 'name', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
    { header: 'Description', accessorKey: 'description', cell: (i) => <span className="text-ink-soft">{String(i.getValue() ?? '—')}</span> },
    {
      header: 'Permissions',
      accessorKey: 'permissions',
      cell: (i) => <Badge tone="brand">{(i.getValue() as string[]).length}</Badge>,
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Link to={`/admin/roles/${row.original._id}`}>
            <Button variant="ghost" size="sm">
              {canManage ? 'Edit' : 'View'}
            </Button>
          </Link>
          {canManage && (
            <Button variant="ghost" size="sm" disabled={isPending} onClick={() => setDeleting(row.original)}>
              <span className="text-danger">Delete</span>
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={onCreate}>New role</Button>
        </div>
      )}
      <DataTable
        columns={columns}
        data={data ?? []}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        emptyTitle="No roles yet"
        emptyDescription="Create roles to bundle permissions for your team."
      />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete role ${deleting?.name ?? ''}?`}
        message="Staff holding this role lose its permissions immediately. This cannot be undone."
        confirmLabel="Delete role"
        danger
        confirming={isPending}
        onConfirm={() => deleting && remove(deleting._id, { onSuccess: () => setDeleting(null) })}
      />
    </div>
  );
}
