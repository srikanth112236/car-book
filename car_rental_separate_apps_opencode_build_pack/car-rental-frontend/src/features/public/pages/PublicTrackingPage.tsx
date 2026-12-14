import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { fmtDateTime, inr } from '@/lib/format';

export function PublicTrackingPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [receipt, setReceipt] = useState<any>(null);
  const [supportTickets, setSupportTickets] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const load = async () => {
    if (!id || !token) {
      setError('Tracking link is missing its secure token');
      return;
    }
    try {
      const tracking = await api<any>(
        `/public/booking/${encodeURIComponent(id)}/tracking?token=${encodeURIComponent(token)}`,
      );
      setData(tracking);
      if (tracking?.readOnly) {
        setReceipt(null);
        setSupportTickets([]);
      } else {
        const [receiptResult, tickets] = await Promise.all([
          api<any>(`/public/booking/${encodeURIComponent(id)}/receipt?token=${encodeURIComponent(token)}`).catch(() => null),
          api<any[]>(`/public/booking/support?token=${encodeURIComponent(token)}`).catch(() => []),
        ]);
        setReceipt(receiptResult);
        setSupportTickets(Array.isArray(tickets) ? tickets : []);
      }
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Tracking link is invalid or expired');
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [id, token]);

  const retryPayment = async () => {
    setBusy(true);
    try {
      const retry = await api<any>('/public/booking/payment/retry', { method: 'POST', body: { token } });
      if (retry?.alreadyProcessed) {
        await load();
        return;
      }
      const payment = retry?.payment;
      if (!payment?.orderId) throw new Error('Payment order was not created');
      const result = await triggerRazorpayCheckout({
        key: payment.keyId,
        orderId: payment.orderId,
        amount: payment.amount,
        name: 'Guest booking payment',
        description: `Booking ${retry.booking?.bookingNumber || ''}`,
      });
      await api('/public/booking/payment/verify', {
        method: 'POST',
        body: {
          token: retry.guestToken || token,
          razorpayOrderId: result.razorpay_order_id,
          razorpayPaymentId: result.razorpay_payment_id,
          razorpaySignature: result.razorpay_signature,
        },
      });
      toast('Payment verified', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Payment retry failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const createSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) return;
    setBusy(true);
    try {
      await api('/public/booking/support', {
        method: 'POST',
        body: { token, subject: subject.trim(), description: description.trim(), category: 'Guest booking' },
      });
      setSubject('');
      setDescription('');
      toast('Support ticket created', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not create support ticket', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const requestRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundReason.trim()) return;
    setBusy(true);
    try {
      await api('/public/booking/refund', {
        method: 'POST',
        body: { token, reason: refundReason.trim() },
      });
      setRefundReason('');
      toast('Refund request submitted for approval', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not submit refund request', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const printReceipt = () => window.print();
  const readOnly = Boolean(data?.readOnly);
  const position = data?.position;
  const mapUrl = position?.lat != null && position?.lng != null
    ? `https://www.google.com/maps?q=${encodeURIComponent(`${position.lat},${position.lng}`)}`
    : null;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 space-y-5">
      <PageHeader title="Guest booking & live tracking" description="This secure link refreshes every 30 seconds." />
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {error}
          <Link to="/book/recover" className="ml-2 underline">Recover booking</Link>
        </div>
      )}
      {data && (
        <>
          <Card>
            <CardTitle>Booking {data.booking?.bookingNumber}</CardTitle>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              <StatusBadge status={data.booking?.status || 'Unknown'} />
              <span className="text-ink-soft">
                {[data.booking?.trip?.pickup, data.booking?.trip?.drop].filter(Boolean).join(' → ') || 'Route pending'}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Total</span><div className="font-bold">{inr(Number(data.booking?.total || 0))}</div></div>
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Paid</span><div className="font-bold">{inr(Number(data.booking?.paymentSummary?.paid || 0))}</div></div>
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Balance</span><div className="font-bold">{inr(Number(data.booking?.paymentSummary?.balance || 0))}</div></div>
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Deposit</span><div className="font-bold capitalize">{data.booking?.depositStatus || 'none'}</div></div>
            </div>
            {!readOnly && Number(data.booking?.paymentSummary?.balance || 0) > 0 && data.booking?.status === 'Pending' && (
              <Button onClick={() => void retryPayment()} loading={busy} className="mt-4 font-bold">Retry payment</Button>
            )}
          </Card>

          {(data.booking?.delivery?.mode === 'doorstep' || data.booking?.damageWaiver) && (
          <Card>
            <CardTitle>Protection & doorstep</CardTitle>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Waiver</span><div className="font-bold">{data.booking?.damageWaiver?.label || 'None'}</div></div>
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Coverage left</span><div className="font-bold">{inr(Number(data.booking?.damageWaiver?.remainingCoverage ?? data.booking?.damageWaiver?.coverageLimit ?? 0))}</div></div>
              <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Doorstep</span><div className="font-bold capitalize">{data.booking?.delivery?.status || 'Hub'}</div></div>
              {!readOnly && data.booking?.delivery?.otp && (
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Delivery OTP</span><div className="font-mono font-bold">{data.booking.delivery.otp}</div></div>
              )}
              {!readOnly && data.booking?.delivery?.collectionOtp && (
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Collection OTP</span><div className="font-mono font-bold">{data.booking.delivery.collectionOtp}</div></div>
              )}
            </div>
          </Card>
          )}

          <Card>
            <CardTitle>Vehicle position</CardTitle>
            {position ? (
              <div className="mt-3 space-y-2 text-sm">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div><div className="text-xs text-ink-mute">Latitude</div><div className="font-mono font-bold">{position.lat ?? '—'}</div></div>
                  <div><div className="text-xs text-ink-mute">Longitude</div><div className="font-mono font-bold">{position.lng ?? '—'}</div></div>
                  <div><div className="text-xs text-ink-mute">Speed</div><div className="font-bold">{position.speedKph ?? 0} km/h</div></div>
                  <div><div className="text-xs text-ink-mute">Updated</div><div className="font-bold">{position.at ? new Date(position.at).toLocaleTimeString() : '—'}</div></div>
                </div>
                {position.lat != null && position.lng != null && (
                  <iframe
                    title="Live vehicle map"
                    className="h-64 w-full rounded-xl border border-line"
                    loading="lazy"
                    src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(position.lng) - 0.01}%2C${Number(position.lat) - 0.01}%2C${Number(position.lng) + 0.01}%2C${Number(position.lat) + 0.01}&layer=mapnik&marker=${Number(position.lat)}%2C${Number(position.lng)}`}
                  />
                )}
                {mapUrl && <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-block text-sm font-bold text-brand-700 hover:underline">Open live position in Maps</a>}
              </div>
            ) : (
              <p className="mt-3 text-sm text-ink-mute">{data.message || 'Live position is not available yet.'}</p>
            )}
          </Card>

          {!readOnly && (
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Receipt</CardTitle>
                <Button size="sm" variant="secondary" onClick={printReceipt}>Print</Button>
              </div>
              {receipt?.receipt ? (
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between"><span>Receipt</span><strong>{receipt.receipt.receiptNumber}</strong></div>
                  <div className="flex justify-between"><span>Status</span><strong>{receipt.receipt.invoiceStatus}</strong></div>
                  <div className="flex justify-between"><span>Grand total</span><strong>{inr(Number(receipt.receipt.total || 0))}</strong></div>
                  <div className="flex justify-between"><span>Paid</span><strong>{inr(Number(receipt.receipt.paid || 0))}</strong></div>
                  <div className="flex justify-between"><span>Balance</span><strong>{inr(Number(receipt.receipt.balance || 0))}</strong></div>
                  {(receipt.payments || []).map((payment: any) => (
                    <div key={payment._id} className="rounded border border-line p-2">
                      <div className="flex justify-between"><span>{payment.paymentNumber}</span><strong>{inr(Number(payment.amount || 0))}</strong></div>
                      <div className="text-ink-mute">{payment.status} · {payment.method} · {payment.paidAt ? fmtDateTime(payment.paidAt) : '—'}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs text-ink-mute">Receipt is not available yet.</p>
              )}
            </Card>

            <Card>
              <CardTitle>Refund status</CardTitle>
              <div className="mt-3 space-y-2">
                {(receipt?.refunds || []).map((refund: any) => (
                  <div key={refund._id} className="rounded border border-line p-2 text-xs">
                    <div className="flex justify-between"><span className="font-mono font-bold">{refund.refundNumber}</span><strong>{inr(Number(refund.amount || 0))}</strong></div>
                    <div className="text-ink-mute">{refund.status} · {refund.reason || 'No reason'}</div>
                  </div>
                ))}
                {(receipt?.refunds || []).length === 0 && <p className="text-xs text-ink-mute">No refund requests yet.</p>}
                <form onSubmit={requestRefund} className="space-y-2 border-t border-line pt-2">
                  <Textarea value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Reason for refund request" rows={2} />
                  <Button type="submit" loading={busy} disabled={!refundReason.trim()} variant="secondary" className="font-bold">Request refund</Button>
                </form>
              </div>
            </Card>
          </div>
          )}

          {readOnly && (
            <Card>
              <CardTitle>Read-only live tracking</CardTitle>
              <p className="mt-3 text-sm text-ink-soft">
                This shared link only shows trip status and vehicle position. Receipts, refunds and support
                require the booking owner&apos;s private guest link.
              </p>
            </Card>
          )}

          {!readOnly && (
          <Card>
            <CardTitle>Guest support</CardTitle>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <form onSubmit={createSupportTicket} className="space-y-2">
                <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" required />
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the issue" rows={3} required />
                <Button type="submit" loading={busy} disabled={!subject.trim() || !description.trim()} className="font-bold">Create support ticket</Button>
              </form>
              <div className="space-y-2">
                {supportTickets.map((ticket) => (
                  <div key={ticket._id} className="rounded-lg border border-line p-3 text-xs">
                    <div className="flex justify-between gap-2"><span className="font-mono font-bold">{ticket.ticketId}</span><StatusBadge status={ticket.status} /></div>
                    <div className="mt-1 font-semibold">{ticket.subject}</div>
                    <div className="text-ink-mute">{ticket.category} · {ticket.priority} · {ticket.comments?.length || 0} messages</div>
                  </div>
                ))}
                {supportTickets.length === 0 && <p className="text-xs text-ink-mute">No support tickets for this booking yet.</p>}
              </div>
            </div>
          </Card>
          )}
        </>
      )}
    </div>
  );
}
