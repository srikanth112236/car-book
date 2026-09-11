import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useInvoices } from '@/features/finance/hooks/useFinance';
import { DataTable } from '@/shared/components/data/DataTable';
import { Pagination } from '@/shared/components/data/Pagination';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { inr, fmtDate } from '@/lib/format';
import type { Invoice } from '@/features/finance/types';
import { useBranchStore } from '@/app/branch-store';

const columns: ColumnDef<Invoice>[] = [
  {
    header: 'Invoice',
    accessorKey: 'invoiceNumber',
    cell: ({ row }) => (
      <Link to={`/admin/invoices/${row.original._id}`} className="font-semibold text-teal-700 hover:underline">
        {row.original.invoiceNumber}
      </Link>
    ),
  },
  { header: 'Total', accessorKey: 'total', cell: (i) => inr(Number(i.getValue())) },
  { header: 'Paid', accessorKey: 'paid', cell: (i) => inr(Number(i.getValue())) },
  { header: 'Balance', accessorKey: 'balance', cell: (i) => inr(Number(i.getValue())) },
  { header: 'Status', accessorKey: 'status', cell: (i) => <StatusBadge status={String(i.getValue())} /> },
  { header: 'Issued', accessorKey: 'issuedAt', cell: (i) => fmtDate(String(i.getValue() ?? '')) },
];

export function InvoicesPage() {
  const can = useCan();
  const [page, setPage] = useState(1);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useInvoices(page);

  const filteredPage = useMemo(() => {
    const rawList = (data?.data || []) as any[];

    if (activeBranchId === 'all') {
      return { data: rawList, meta: data?.meta || { total: rawList.length, page: 1, pages: 1 } };
    }

    const filtered = rawList.filter((inv: any) => {
      if (inv.branchId) return inv.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (inv.city) return inv.city.toLowerCase().includes(activeCity.toLowerCase()) || activeBranchName.toLowerCase().includes(inv.city.toLowerCase());
      return true;
    });

    return {
      data: filtered,
      meta: { total: filtered.length, page: 1, pages: 1 },
    };
  }, [data, activeBranchId, activeBranchName, activeCity]);

  if (!can('invoices.view')) return <AccessDenied permission="invoices.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Invoices"
        description={`Tax invoice billing ledger — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <div className="space-y-3">
        <DataTable
          columns={columns}
          data={filteredPage?.data ?? []}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          emptyTitle="No invoices generated yet"
          emptyDescription="Create a booking to generate your first tax invoice for this location."
        />
        {data && <Pagination meta={data.meta} onPage={setPage} />}
      </div>
      <Card className="p-4">
        <CardTitle className="text-sm font-bold">How invoicing works</CardTitle>
        <p className="mt-1 text-xs text-slate-600">
          Open a <Link to="/admin/bookings" className="font-bold text-teal-700 hover:underline">booking</Link> →
          finance section → Generate invoice. Totals freeze at generation time; later payments update
          paid/balance automatically.
        </p>
      </Card>
    </div>
  );
}
