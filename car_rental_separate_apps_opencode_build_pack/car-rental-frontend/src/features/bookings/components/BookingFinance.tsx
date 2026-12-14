import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { useEntitlements } from '@/app/entitlements';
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
  const queryClient = useQueryClient();
  const { feature } = useEntitlements();
  const onlineEnabled = feature('onlinePayments');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('UPI');
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [depositBusy, setDepositBusy] = useState(false);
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
  const depositAmount = Number((booking as any).depositAmount ?? 0);
  const depositStatus = String((booking as any).depositStatus || 'none');
  const refreshBooking = () => {
    void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
    void queryClient.invalidateQueries({ queryKey: ['bookings'] });
  };

  const payOnline = async () => {
    setOnlineBusy(true);
    try {
      const order = await api<any>('/payments/razorpay/order', {
        method: 'POST',
        body: { bookingId, amount: amount ? Number(amount) : undefined },
      });
      const result = await triggerRazorpayCheckout({
        key: order.keyId,
        orderId: order.orderId,
        amount: order.amount,
        name: 'Fleet payment',
        description: `Booking ${booking.bookingNumber}`,
        prefillName: (booking as any).customerName || 'Customer',
        prefillEmail: (booking as any).customerEmail || undefined,
        prefillContact: (booking as any).customerPhone || undefined,
      });
      await api('/payments/razorpay/verify', {
        method: 'POST',
        body: {
          bookingId,
          razorpayOrderId: result.razorpay_order_id,
          razorpayPaymentId: result.razorpay_payment_id,
          razorpaySignature: result.razorpay_signature,
        },
      });
      toast('Online payment verified and recorded', 'ok');
      setAmount('');
      refreshBooking();
      void refetchInvoice();
    } catch (err: any) {
      toast(err?.message || 'Online payment failed', 'danger');
    } finally {
      setOnlineBusy(false);
    }
  };

  const depositAction = async (action: 'hold' | 'release' | 'forfeit') => {
    setDepositBusy(true);
    try {
      await api(`/bookings/${bookingId}/deposit`, {
        method: 'POST',
        body: { action, amount: action === 'hold' ? depositAmount : undefined },
      });
      toast(`Deposit ${action} recorded`, 'ok');
      refreshBooking();
      void refetchInvoice();
    } catch (err: any) {
      toast(err?.message || `Deposit ${action} failed`, 'danger');
    } finally {
      setDepositBusy(false);
    }
  };

  const collectDepositOnline = async () => {
    setDepositBusy(true);
    try {
      const order = await api<any>(`/bookings/${bookingId}/deposit/order`, { method: 'POST' });
      const result = await triggerRazorpayCheckout({
        key: order.keyId,
        orderId: order.orderId,
        amount: order.amount,
        name: 'Refundable security deposit',
        description: `Booking ${booking.bookingNumber}`,
        prefillName: (booking as any).customerName || 'Customer',
        prefillContact: (booking as any).customerPhone || undefined,
      });
      await api(`/bookings/${bookingId}/deposit/verify`, {
        method: 'POST',
        body: {
          razorpayOrderId: result.razorpay_order_id,
          razorpayPaymentId: result.razorpay_payment_id,
          razorpaySignature: result.razorpay_signature,
        },
      });
      toast('Deposit collected and held', 'ok');
      refreshBooking();
      void refetchInvoice();
    } catch (err: any) {
      toast(err?.message || 'Deposit collection failed', 'danger');
    } finally {
      setDepositBusy(false);
    }
  };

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
            {can('payments.manage') && onlineEnabled && (
              <Button type="button" variant="secondary" loading={onlineBusy} onClick={() => void payOnline()}>
                Pay online
              </Button>
            )}
          </form>
        )}
        <div className="mt-5 border-t border-line pt-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-ink-mute">Security deposit</div>
              <div className="mt-1 text-sm font-semibold text-ink">
                ₹{depositAmount.toLocaleString()} · {depositStatus}
              </div>
            </div>
            {can('payments.manage') && depositAmount > 0 && (
              <div className="flex flex-wrap gap-2">
                {depositStatus !== 'held' && (
                  <>
                    <Button size="sm" variant="secondary" loading={depositBusy} onClick={() => void depositAction('hold')}>
                      Hold
                    </Button>
                    {onlineEnabled && (
                      <Button size="sm" variant="secondary" loading={depositBusy} onClick={() => void collectDepositOnline()}>
                        Collect online
                      </Button>
                    )}
                  </>
                )}
                {depositStatus === 'held' && (
                  <>
                    <Button size="sm" variant="secondary" loading={depositBusy} onClick={() => void depositAction('release')}>
                      Release
                    </Button>
                    <Button size="sm" variant="danger" loading={depositBusy} onClick={() => void depositAction('forfeit')}>
                      Forfeit
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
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
