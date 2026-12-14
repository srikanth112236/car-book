import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCan } from '@/app/permissions';
import { useAuthStore } from '@/app/store';
import { paymentsApi, refundsApi } from '@/features/finance/api/finance.api';
import { useRefunds, useRefundPayment } from '@/features/finance/hooks/useFinance';
import { useToast } from '@/shared/components/feedback/Toast';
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
  const toast = useToast();
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const [refunding, setRefunding] = useState(false);
  const [refundAmt, setRefundAmt] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundActionBusy, setRefundActionBusy] = useState(false);
  const { data: payment, isLoading, error, refetch } = useQuery({
    queryKey: ['payment', id],
    queryFn: () => paymentsApi.get(id as string),
    enabled: Boolean(id) && can('payments.view'),
  });
  const { data: refundPage, refetch: refetchRefunds } = useRefunds(payment?._id);
  const { mutate: refund, isPending: refundBusy } = useRefundPayment();
  const refundable = payment && ['Paid', 'Partially Refunded'].includes(payment.status);
  const refundRec = (payment?.audit as { refund?: { amount: number; reason?: string; at?: string } } | undefined)?.refund;
  const refundRows = refundPage?.data ?? [];

  const runRefundAction = async (fn: () => Promise<unknown>, message: string) => {
    setRefundActionBusy(true);
    try {
      await fn();
      toast(message, 'ok');
      await Promise.all([refetch(), refetchRefunds(), qc.invalidateQueries({ queryKey: ['refunds'] })]);
    } catch (err: any) {
      toast(err?.message || 'Refund action failed', 'danger');
    } finally {
      setRefundActionBusy(false);
    }
  };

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
              <Button
                variant="secondary"
                onClick={() => {
                  setRefundAmt(String(Math.max(0, Number(payment.amount) - Number(payment.refundedAmount || 0))));
                  setRefundReason('');
                  setRefunding(true);
                }}
              >
                <span className="text-danger">Request refund</span>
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
      <Card>
        <CardTitle>Refund requests</CardTitle>
        {refundRows.length === 0 ? (
          <p className="mt-2 text-sm text-ink-mute">No refund requests.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {refundRows.map((request) => (
              <div key={request._id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold">{request.refundNumber}</span>
                    <span className="ml-2 text-sm font-semibold">{inr(request.amount)}</span>
                    {request.reason && <span className="ml-2 text-xs text-ink-mute">{request.reason}</span>}
                  </div>
                  <StatusBadge status={request.status} />
                </div>
                <p className="mt-1 text-xs text-ink-mute">
                  Requested {fmtDateTime(request.requestedAt)}
                  {request.approvedAt ? ` ? approved ${fmtDateTime(request.approvedAt)}` : ''}
                  {request.providerRefundId ? ` ? gateway ${request.providerRefundId}` : ''}
                </p>
                {request.lastError && <p className="mt-1 text-xs text-danger">{request.lastError}</p>}
                {can('payments.refund') && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {request.status === 'PendingApproval' && String(request.requestedBy) !== String(user?._id) && (
                      <>
                        <Button
                          size="sm"
                          disabled={refundActionBusy}
                          onClick={() => runRefundAction(() => refundsApi.approve(request._id), 'Refund approved')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={refundActionBusy}
                          onClick={() => runRefundAction(() => refundsApi.reject(request._id, 'Rejected by approver'), 'Refund rejected')}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {request.status === 'Approved' && (
                      <Button
                        size="sm"
                        disabled={refundActionBusy}
                        onClick={() => runRefundAction(() => refundsApi.execute(request._id), 'Refund executed')}
                      >
                        Execute gateway refund
                      </Button>
                    )}
                    {request.status === 'Processing' && request.providerRefundId && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={refundActionBusy}
                        onClick={() => runRefundAction(() => refundsApi.sync(request._id), 'Refund status synced')}
                      >
                        Sync gateway status
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={refunding}
        onClose={() => setRefunding(false)}
        title={`Refund ${payment.paymentNumber}?`}
        message="This creates a refund request only. A second authorised person must approve it before any gateway refund or ledger change. This is fully audited."
        confirmLabel="Request refund"
        danger
        confirming={refundBusy}
        onConfirm={() =>
          refund(
            {
              id: payment._id,
              amount: refundAmt ? Number(refundAmt) : undefined,
              reason: refundReason || undefined,
              idempotencyKey: crypto.randomUUID(),
            },
            { onSuccess: () => { setRefunding(false); void refetch(); void refetchRefunds(); } },
          )
        }
      >
        <div>
          <label htmlFor="pd-refund-amt" className="field-label">Amount (blank = full)</label>
          <Input id="pd-refund-amt" type="number" min={0} value={refundAmt} onChange={(e) => setRefundAmt(e.target.value)} />
          <label htmlFor="pd-refund-reason" className="field-label mt-3">Reason</label>
          <Input id="pd-refund-reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Cancellation, service issue, duplicate charge..." />
        </div>
      </ConfirmDialog>
    </div>
  );
}
