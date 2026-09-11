import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useRecordPayment } from '@/features/bookings/hooks/useBookings';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Booking } from '@/features/bookings/types';

interface Invoice {
  _id: string;
  invoiceNumber: string;
  total: number;
  paid: number;
  balance: number;
  status: string;
}

export function BookingFinance({ bookingId, booking }: { bookingId: string; booking: Booking }) {
  const can = useCan();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('UPI');
  const { mutate: pay, isPending: paying } = useRecordPayment();

  const { data: invoice, refetch: refetchInvoice } = useQuery({
    queryKey: ['invoice', bookingId],
    queryFn: () =>
      api<{ success: boolean; data: Invoice[] }>(`/invoices?bookingId=${bookingId}&limit=5`).then((r) => r.data[0]),
    enabled: can('invoices.view'),
  });

  const { mutate: genInvoice, isPending: generating } = useMutation({
    mutationFn: () => api<Invoice>(`/invoices/from-booking/${bookingId}`, { method: 'POST' }),
    onSuccess: () => {
      toast('Invoice issued', 'ok');
      void refetchInvoice();
    },
    onError: () => toast('Invoice failed', 'danger'),
  });

  const balance = booking.paymentSummary?.balance ?? booking.pricingSnapshot.total;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Pricing (server snapshot)</CardTitle>
        <ul className="mt-3 space-y-1.5 text-sm">
          {(booking.pricingSnapshot.lineItems ?? []).map((l, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span className="text-ink-soft">{l.label}</span>
              <span className="font-medium">₹{Number(l.amount).toLocaleString()}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">
          <div className="flex justify-between"><dt className="text-ink-mute">Total</dt><dd className="font-bold">₹{booking.pricingSnapshot.total.toLocaleString()}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-mute">Paid</dt><dd>₹{(booking.paymentSummary?.paid ?? 0).toLocaleString()}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-mute">Balance</dt><dd className="font-bold">₹{balance.toLocaleString()}</dd></div>
        </dl>
        {can('payments.view') && balance > 0 && (
          <form
            className="mt-4 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!amount || Number(amount) <= 0) return;
              pay(
                { bookingId, amount: Number(amount), method, idempotencyKey: crypto.randomUUID() },
                { onSuccess: () => setAmount('') },
              );
            }}
          >
            <div>
              <label htmlFor="bk-pay" className="field-label">Collect payment</label>
              <Input id="bk-pay" type="number" min={0} max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
            </div>
            <div>
              <label htmlFor="bk-method" className="field-label">Method</label>
              <Select
                id="bk-method"
                value={method}
                onChange={setMethod}
                options={['Cash', 'UPI', 'Card', 'Bank transfer', 'Online gateway', 'Other'].map((m) => ({ value: m, label: m }))}
              />
            </div>
            <Button type="submit" loading={paying} disabled={!amount}>
              Record
            </Button>
          </form>
        )}
      </Card>
      <Card>
        <CardTitle>Invoice</CardTitle>
        {!can('invoices.view') ? (
          <p className="mt-3 text-sm text-ink-mute">No access to invoices.</p>
        ) : invoice ? (
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Number</dt><dd className="font-medium">{invoice.invoiceNumber}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Status</dt><dd><StatusBadge status={invoice.status} /></dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Balance</dt><dd className="font-medium">₹{invoice.balance.toLocaleString()}</dd></div>
          </dl>
        ) : (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-ink-mute">No invoice yet for this booking.</p>
            {can('invoices.create') && (
              <Button variant="secondary" onClick={() => genInvoice()} loading={generating}>
                Generate invoice
              </Button>
            )}
          </div>
        )}
        {invoice === undefined && <Skeleton className="mt-3 h-16 w-full" />}
      </Card>
    </div>
  );
}
