import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { ColumnDef } from '@tanstack/react-table';

interface PaymentRow {
  _id: string;
  paymentNumber: string;
  amount: number;
  method: string;
  status: string;
  paidAt?: string;
}

const columns: ColumnDef<PaymentRow>[] = [
  { header: 'Payment', accessorKey: 'paymentNumber', cell: (i) => <span className="font-medium">{String(i.getValue())}</span> },
  { header: 'Amount', accessorKey: 'amount', cell: (i) => `₹${Number(i.getValue()).toLocaleString()}` },
  { header: 'Method', accessorKey: 'method' },
  { header: 'Status', accessorKey: 'status', cell: (i) => <StatusBadge status={String(i.getValue())} /> },
  {
    header: 'Paid at',
    accessorKey: 'paidAt',
    cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleString() : '—'),
  },
];

export function CustomerPayments({ customerId }: { customerId: string }) {
  const can = useCan();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customer', customerId, 'payments'],
    queryFn: () =>
      api<{ success: boolean; data: PaymentRow[] }>(`/payments?customerId=${customerId}&limit=50`),
    enabled: can('payments.view'),
  });

  if (!can('payments.view')) return <p className="text-sm text-ink-mute">No access to payments.</p>;
  return (
    <Card>
      <CardTitle>Payments</CardTitle>
      <div className="mt-4">
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          emptyTitle="No payments yet"
          emptyDescription="Payments linked to this customer will appear here."
        />
      </div>
    </Card>
  );
}
