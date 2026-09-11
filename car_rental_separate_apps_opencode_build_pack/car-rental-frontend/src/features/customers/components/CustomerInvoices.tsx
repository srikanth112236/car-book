import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import type { ColumnDef } from '@tanstack/react-table';

interface InvoiceRow {
  _id: string;
  invoiceNumber: string;
  total: number;
  paid: number;
  balance: number;
  status: string;
}

const columns: ColumnDef<InvoiceRow>[] = [
  { header: 'Invoice', accessorKey: 'invoiceNumber', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
  { header: 'Total', accessorKey: 'total', cell: (i) => `₹${Number(i.getValue()).toLocaleString()}` },
  { header: 'Paid', accessorKey: 'paid', cell: (i) => `₹${Number(i.getValue()).toLocaleString()}` },
  { header: 'Balance', accessorKey: 'balance', cell: (i) => `₹${Number(i.getValue()).toLocaleString()}` },
  { header: 'Status', accessorKey: 'status', cell: (i) => <StatusBadge status={String(i.getValue())} /> },
];

export function CustomerInvoices({ customerId }: { customerId: string }) {
  const can = useCan();
  const bookingsQ = useQuery({
    queryKey: ['customer', customerId, 'bookings'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string }[] }>(`/bookings?customerId=${customerId}&limit=50`),
    enabled: can('invoices.view'),
  });
  const bookingIds = (bookingsQ.data?.data ?? []).map((b) => b._id);

  const invoicesQ = useQuery({
    queryKey: ['customer', customerId, 'invoices', bookingIds.join(',')],
    queryFn: async () => {
      const all: InvoiceRow[] = [];
      for (const bid of bookingIds.slice(0, 10)) {
        const r = await api<{ success: boolean; data: InvoiceRow[] }>(`/invoices?bookingId=${bid}&limit=5`);
        all.push(...r.data);
      }
      return all;
    },
    enabled: can('invoices.view') && bookingsQ.isSuccess,
  });

  if (!can('invoices.view')) return <p className="text-sm text-ink-mute">No access to invoices.</p>;
  return (
    <Card>
      <CardTitle>Invoices</CardTitle>
      <div className="mt-4">
        {bookingsQ.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <DataTable
            columns={columns}
            data={invoicesQ.data ?? []}
            loading={invoicesQ.isLoading}
            error={invoicesQ.error}
            onRetry={() => void invoicesQ.refetch()}
            emptyTitle="No invoices yet"
            emptyDescription="Invoices are generated per booking in Finance."
          />
        )}
      </div>
    </Card>
  );
}
