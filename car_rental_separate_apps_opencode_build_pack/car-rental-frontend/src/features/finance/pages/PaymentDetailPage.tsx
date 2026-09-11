import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { paymentsApi } from '@/features/finance/api/finance.api';
import { useRefundPayment } from '@/features/finance/hooks/useFinance';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { inr, fmtDateTime } from '@/lib/format';

export function PaymentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const [refunding, setRefunding] = useState(false);
  const [refundAmt, setRefundAmt] = useState('');
  const { data: payment, isLoading, error, refetch } = useQuery({
    queryKey: ['payment', id],
    queryFn: () => paymentsApi.get(id as string),
    enabled: Boolean(id) && can('payments.view'),
  });
  const { mutate: refund, isPending: refundBusy } = useRefundPayment();
  const refundable = payment && ['Paid', 'Partially Refunded'].includes(payment.status);
  const refundRec = (payment?.audit as { refund?: { amount: number; reason?: string; at?: string } } | undefined)?.refund;

  if (!can('payments.view')) return <AccessDenied permission="payments.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!payment) return <ErrorState error={new Error('Payment not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title={payment.paymentNumber}
        description={`Collected ${fmtDateTime(payment.paidAt ?? payment.createdAt)}`}
        actions={<StatusBadge status={payment.status} />}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Summary</CardTitle>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Amount</dt><dd className="text-base font-bold">{inr(payment.amount)}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Method</dt><dd className="font-medium">{payment.method}</dd></div>
            {payment.provider && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Provider</dt><dd className="font-medium">{payment.provider}</dd></div>}
            {payment.providerReference && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Reference</dt><dd className="font-mono text-xs">{payment.providerReference}</dd></div>}
            {payment.notes && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Notes</dt><dd className="font-medium">{payment.notes}</dd></div>}
          </dl>
        </Card>
        <Card>
          <CardTitle>Links</CardTitle>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Booking</dt><dd className="font-medium">{payment.bookingId ? <Link to={`/admin/bookings/${payment.bookingId}`} className="text-brand-700 hover:underline">Open booking</Link> : '—'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Customer</dt><dd className="font-medium">{payment.customerId ? <Link to={`/admin/customers/${payment.customerId}`} className="text-brand-700 hover:underline">Open profile</Link> : '—'}</dd></div>
          </dl>
          {can('payments.refund') && refundable && (
            <div className="mt-4 border-t border-line pt-4">
              <Button variant="secondary" onClick={() => { setRefundAmt(String(payment.amount)); setRefunding(true); }}>
                <span className="text-danger">Refund…</span>
              </Button>
            </div>
          )}
        </Card>
      </div>
      {refundRec && (
        <Card>
          <CardTitle>Refund record</CardTitle>
          <p className="mt-2 text-sm text-ink-soft">
            {inr(refundRec.amount)} refunded{refundRec.reason ? ` — ${refundRec.reason}` : ''}
            {refundRec.at ? ` · ${fmtDateTime(refundRec.at)}` : ''}
          </p>
        </Card>
      )}
      <ConfirmDialog
        open={refunding}
        onClose={() => setRefunding(false)}
        title={`Refund ${payment.paymentNumber}?`}
        message="Money returns to the customer, the booking balance reopens, and reward points can reverse. This is audited."
        confirmLabel="Process refund"
        danger
        confirming={refundBusy}
        onConfirm={() =>
          refund(
            { id: payment._id, amount: refundAmt ? Number(refundAmt) : undefined },
            { onSuccess: () => { setRefunding(false); void refetch(); } },
          )
        }
      >
        <div>
          <label htmlFor="pd-refund-amt" className="field-label">Amount (blank = full)</label>
          <Input id="pd-refund-amt" type="number" min={0} value={refundAmt} onChange={(e) => setRefundAmt(e.target.value)} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
