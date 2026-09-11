import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { useCan } from '@/app/permissions';
import { usePayments, useRecordPayment, useRefundPayment } from '@/features/finance/hooks/useFinance';
import { DataTable } from '@/shared/components/data/DataTable';
import { Pagination } from '@/shared/components/data/Pagination';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Drawer } from '@/shared/components/ui/Drawer';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { inr, fmtDateTime } from '@/lib/format';
import type { Payment } from '@/features/finance/types';

const STATUSES = ['Pending', 'Processing', 'Paid', 'Failed', 'Partially Refunded', 'Refunded'];
const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Online gateway', 'Other'];

import { Card } from '@/shared/components/ui/Card';
import { useToast } from '@/shared/components/feedback/Toast';
import { useBranchStore } from '@/app/branch-store';
import { useMemo } from 'react';

export function PaymentsPage() {
  const can = useCan();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [recording, setRecording] = useState(false);
  const [refunding, setRefunding] = useState<Payment | null>(null);
  const [refundAmt, setRefundAmt] = useState('');
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = usePayments(page, status);
  const { mutate: refund, isPending: refundBusy } = useRefundPayment();

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((p: any) => {
      return (
        (p.branchId && p.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
        (p.city && p.city.toLowerCase() === activeCity.toLowerCase()) ||
        (p.location && p.location.toLowerCase().includes(activeCity.toLowerCase())) ||
        !p.city
      );
    });

    return {
      ...data,
      data: filtered,
    };
  }, [data, activeBranchId, activeCity]);

  const columns: ColumnDef<Payment>[] = [    {
      header: 'Payment',
      accessorKey: 'paymentNumber',
      cell: ({ row }) => (
        <Link to={`/admin/payments/${row.original._id}`} className="font-semibold text-brand-700 hover:underline">
          {row.original.paymentNumber}
        </Link>
      ),
    },
    { header: 'Amount', accessorKey: 'amount', cell: (i) => inr(Number(i.getValue())) },
    { header: 'Method', accessorKey: 'method' },
    { header: 'Status', accessorKey: 'status', cell: (i) => <StatusBadge status={String(i.getValue())} /> },
    { header: 'Paid at', accessorKey: 'paidAt', cell: (i) => fmtDateTime(String(i.getValue() ?? '')) },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) =>
        can('payments.refund') && ['Paid', 'Partially Refunded'].includes(row.original.status) ? (
          <Button variant="ghost" size="sm" onClick={() => { setRefunding(row.original); setRefundAmt(String(row.original.amount)); }}>
            <span className="text-danger">Refund</span>
          </Button>
        ) : null,
    },
  ];

  if (!can('payments.view')) return <AccessDenied permission="payments.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="💳 Real Payments & Finance Ledger"
        description={`Unified payment transactions ledger — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('payments.view') ? <Button onClick={() => setRecording(true)}>Record collection</Button> : undefined}
          </div>
        }
      />

      {/* Standalone Finance Navigation Links */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <Link
          to="/admin/finance/revenue"
          className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 transition flex items-center gap-3 text-emerald-950 font-bold text-xs"
        >
          <span className="text-xl">💳</span>
          <div>
            <div className="font-black">Revenue Collections</div>
            <div className="text-[10px] text-emerald-700 font-normal">Streams & Breakdown</div>
          </div>
        </Link>

        <Link
          to="/admin/finance/payroll"
          className="p-3 bg-sky-50 border border-sky-200 rounded-xl hover:bg-sky-100 transition flex items-center gap-3 text-sky-950 font-bold text-xs"
        >
          <span className="text-xl">👨‍✈️</span>
          <div>
            <div className="font-black">Driver & Staff Payroll</div>
            <div className="text-[10px] text-sky-700 font-normal">Salary Setup & Paystubs</div>
          </div>
        </Link>

        <Link
          to="/admin/finance/expenses"
          className="p-3 bg-purple-50 border border-purple-200 rounded-xl hover:bg-purple-100 transition flex items-center gap-3 text-purple-950 font-bold text-xs"
        >
          <span className="text-xl">🏷️</span>
          <div>
            <div className="font-black">Operational Expenses</div>
            <div className="text-[10px] text-purple-700 font-normal">Servicing, FASTag & Rent</div>
          </div>
        </Link>

        <Link
          to="/admin/finance/reminders"
          className="p-3 bg-amber-50 border border-amber-200 rounded-xl hover:bg-amber-100 transition flex items-center gap-3 text-amber-950 font-bold text-xs"
        >
          <span className="text-xl">📱</span>
          <div>
            <div className="font-black">Payment Reminders</div>
            <div className="text-[10px] text-amber-700 font-normal">Automated Overdue Alerts</div>
          </div>
        </Link>
      </div>

      {/* Real Payments Data Table */}
      <div className="space-y-4">
        <div className="card flex flex-wrap items-end gap-3 p-4 bg-white border border-slate-200 rounded-xl">
          <div className="min-w-44">
            <label htmlFor="pay-status" className="field-label">Status Filter</label>
            <Select
              id="pay-status"
              placeholder="All statuses"
              value={status}
              options={STATUSES.map((s) => ({ value: s, label: s }))}
              onChange={(v) => { setStatus(v); setPage(1); }}
            />
          </div>
        </div>
        <div className="space-y-3">
          <DataTable
            columns={columns}
            data={filteredPage?.data ?? []}
            loading={isLoading}
            error={error}
            onRetry={() => void refetch()}
            emptyTitle="No payments found in DB"
            emptyDescription="Record the first payment transaction to see it here."
          />
          {data && <Pagination meta={data.meta} onPage={setPage} />}
        </div>
      </div>

      <RecordPaymentDrawer open={recording} onClose={() => setRecording(false)} />
      <ConfirmDialog
        open={refunding !== null}
        onClose={() => setRefunding(null)}
        title={`Refund ${refunding?.paymentNumber ?? ''}?`}
        message={`Refunding ${refunding ? inr(Number(refundAmt) || 0) : ''} returns money to the customer and updates the booking balance. Earned reward points can be reversed. This cannot be undone — confirm to proceed.`}
        confirmLabel="Process refund"
        danger
        confirming={refundBusy}
        onConfirm={() =>
          refunding &&
          refund(
            {
              id: refunding._id,
              amount: refundAmt ? Math.min(Math.max(Number(refundAmt), 0.01), Number(refunding.amount)) : Number(refunding.amount),
              // Phase 3: refunds require a fresh idempotency key per attempt.
              idempotencyKey: crypto.randomUUID(),
            },
            { onSuccess: () => setRefunding(null) },
          )
        }
      >
        <div>
          <label htmlFor="refund-amt" className="field-label">Amount (blank = full)</label>
          <Input id="refund-amt" type="number" min={0} value={refundAmt} onChange={(e) => setRefundAmt(e.target.value)} />
        </div>
      </ConfirmDialog>
    </div>
  );
}

function RecordPaymentDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { mutate, isPending } = useRecordPayment(onClose);
  const [bookingId, setBookingId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('UPI');
  const [formError, setFormError] = useState('');

  return (
    <Drawer open={open} onClose={onClose} title="Record payment">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setFormError('');
          // Phase 3: booking is required; amount is clamped server-side.
          if (!bookingId.trim()) {
            setFormError('Booking ID is required — payments must link to a booking.');
            return;
          }
          if (!amount || Number(amount) <= 0) {
            setFormError('Enter an amount greater than zero.');
            return;
          }
          mutate({
            bookingId: bookingId.trim(),
            amount: Number(amount),
            method,
            // Phase 3: UUID idempotency per payment attempt.
            idempotencyKey: crypto.randomUUID(),
          });
        }}
      >
        <div>
          <label htmlFor="rp-booking" className="field-label">Booking ID (required)</label>
          <Input id="rp-booking" value={bookingId} onChange={(e) => setBookingId(e.target.value)} placeholder="Links payment to a booking" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="rp-amt" className="field-label">Amount (₹)</label>
            <Input id="rp-amt" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label htmlFor="rp-method" className="field-label">Method</label>
            <Select id="rp-method" value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: m }))} />
          </div>
        </div>
        <p className="text-xs text-ink-mute">Amounts above the booking balance are rejected server-side.</p>
        {formError && <p role="alert" className="text-xs font-bold text-danger">{formError}</p>}
        <div className="flex justify-end">
          <Button type="submit" loading={isPending}>Record</Button>
        </div>
      </form>
    </Drawer>
  );
}
