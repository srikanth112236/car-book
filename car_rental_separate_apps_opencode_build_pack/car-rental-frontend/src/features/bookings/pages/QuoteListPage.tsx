import { Link, useLocation } from 'react-router-dom';
import { useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { useQuotes } from '@/features/bookings/hooks/useBookings';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { Quote } from '@/features/bookings/types';

export function QuoteListPage() {
  const can = useCan();
  const location = useLocation();
  const isSales = location.pathname.startsWith('/sales');
  const basePath = isSales ? '/sales/quotes' : '/admin/quotes';

  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data, isLoading, error, refetch } = useQuotes(activeBranchId);

  const columns: ColumnDef<Quote>[] = useMemo(
    () => [
      {
        header: 'Quote',
        accessorKey: 'quoteNumber',
        cell: ({ row }) => (
          <Link to={`${basePath}/${row.original._id}`} className="font-semibold text-brand-700 hover:underline">
            {row.original.quoteNumber}
          </Link>
        ),
      },
      {
        header: 'Client / Prospect',
        cell: ({ row }) => {
          const q = row.original;
          const name = q.customer?.name || q.lead?.name || '—';
          const leadNum = q.lead?.leadNumber;
          return (
            <div className="flex flex-col">
              <span className="font-medium text-ink">{name}</span>
              {leadNum && (
                <span className="font-mono text-[11px] text-brand-700">{leadNum}</span>
              )}
            </div>
          );
        },
      },
      { header: 'Category', accessorKey: 'vehicleCategory' },
      {
        header: 'Total',
        accessorKey: 'total',
        cell: (i) => `₹${Number(i.getValue()).toLocaleString()}`,
      },
      {
        header: 'Status',
        accessorKey: 'status',
        cell: (i) => <StatusBadge status={String(i.getValue())} />,
      },
      {
        header: 'Created',
        accessorKey: 'createdAt',
        cell: (i) => new Date(String(i.getValue())).toLocaleDateString(),
      },
    ],
    [basePath],
  );

  const filteredQuotes = useMemo(() => {
    if (!data) return [];
    if (activeBranchId === 'all') return data;
    return data.filter((q: any) => {
      if (q.branchId) return q.branchId.toLowerCase() === activeBranchId.toLowerCase();
      return false;
    });
  }, [data, activeBranchId]);

  if (!can('quotes.view')) return <AccessDenied permission="quotes.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotes"
        description={`Server-calculated estimates — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('quotes.create') ? (
              <Link to={`${basePath}/new`}>
                <Button>New quote</Button>
              </Link>
            ) : undefined}
          </div>
        }
      />
      <DataTable
        columns={columns}
        data={filteredQuotes}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        emptyTitle="No quotes yet"
        emptyDescription="Quotes are created from the booking wizard."
      />
    </div>
  );
}
