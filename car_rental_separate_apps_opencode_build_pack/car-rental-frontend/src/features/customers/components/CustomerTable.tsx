import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Pagination } from '@/shared/components/data/Pagination';
import { Button } from '@/shared/components/ui/Button';
import { ConfirmModal } from '@/shared/components/ui/ConfirmModal';
import type { Customer, Paged } from '@/features/customers/types';

export function CustomerTable({
  page,
  loading,
  error,
  onRetry,
  onPage,
  onEdit,
  onDelete,
}: {
  page: Paged<Customer> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onPage: (page: number) => void;
  onEdit?: (customer: Customer) => void;
  onDelete?: (customer: Customer) => void;
}) {
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const { pathname } = useLocation();
  const customerBase = pathname.startsWith('/sales') ? '/sales/customers' : '/admin/customers';

  const columns: ColumnDef<Customer>[] = useMemo(
    () => [
      {
        header: 'Customer ID & Name',
        accessorKey: 'customerNumber',
        cell: ({ row }) => (
          <div>
            <Link to={`${customerBase}/${row.original._id}`} className="font-bold text-teal-700 hover:underline">
              {row.original.customerNumber}
            </Link>
            <p className="text-xs font-semibold text-slate-800">{row.original.name}</p>
          </div>
        ),
      },
      {
        header: 'Mobile Phone',
        accessorKey: 'phone',
        cell: ({ row }) => <span className="font-mono font-semibold text-slate-700 text-xs">{row.original.phone || '—'}</span>,
      },
      {
        header: 'Email Address',
        accessorKey: 'email',
        cell: (i) => <span className="text-xs text-slate-600 font-medium">{String(i.getValue() ?? '—')}</span>,
      },
      {
        header: 'Status',
        accessorKey: 'status',
        cell: (i) => <StatusBadge status={String(i.getValue())} />,
      },
      {
        header: 'Registered',
        accessorKey: 'createdAt',
        cell: (i) => <span className="text-xs text-slate-500">{new Date(String(i.getValue())).toLocaleDateString()}</span>,
      },
      {
        header: 'Actions',
        id: 'actions',
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 justify-end">
            <Link to={`${customerBase}/${row.original._id}`}>
              <Button size="sm" variant="secondary">
                View
              </Button>
            </Link>
            {onEdit && (
              <Button size="sm" variant="secondary" onClick={() => onEdit(row.original)}>
                Edit
              </Button>
            )}
            {onDelete && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => setDeleteTarget(row.original)}
              >
                Delete
              </Button>
            )}
          </div>
        ),
      },
    ],
    [onEdit, onDelete],
  );

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={page?.data ?? []}
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No customers registered yet"
        emptyDescription="Convert a qualified lead or click 'New customer' to add a customer record."
      />
      {page && <Pagination meta={page.meta} onPage={onPage} />}

      {/* Styled Confirmation Modal */}
      {deleteTarget && (
        <ConfirmModal
          open={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (onDelete && deleteTarget) {
              onDelete(deleteTarget);
              setDeleteTarget(null);
            }
          }}
          title="Delete Customer Account"
          description={`Are you sure you want to delete ${deleteTarget.name} (${deleteTarget.customerNumber})? This will permanently remove their profile and CRM history.`}
          confirmText="Delete Account"
          variant="danger"
        />
      )}
    </div>
  );
}

