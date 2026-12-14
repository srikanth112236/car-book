import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Modal } from '@/shared/components/ui/Modal';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr, fmtDateTime } from '@/lib/format';

interface Props {
  booking: any;
  invoice?: any;
  tracking?: any;
  onChanged?: () => void;
}

export function CustomerTripPremium({ booking, invoice, tracking, onChanged }: Props) {
  const toast = useToast();
  const qc = useQueryClient();
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [newStart, setNewStart] = useState('');

  const money = useQuery({
    queryKey: ['portal', 'booking-money', booking?._id],
    queryFn: () => api<any>(`/portal/bookings/${booking._id}/money`),
    enabled: Boolean(booking?._id),
  });

  const cancelPreview = useQuery({
    queryKey: ['portal', 'cancel-preview', booking?._id],
    queryFn: () => api<any>(`/portal/bookings/${booking._id}/cancellation-preview`),
    enabled: cancelOpen && Boolean(booking?._id),
  });

  const reschedulePreview = useQuery({
    queryKey: ['portal', 'reschedule-options', booking?._id, newStart],
    queryFn: () =>
      api<any>(
        `/portal/bookings/${booking._id}/reschedule-options?start=${encodeURIComponent(new Date(newStart).toISOString())}`,
      ),
    enabled: rescheduleOpen && Boolean(booking?._id) && Boolean(newStart),
  });

  const reschedule = useMutation({
    mutationFn: () =>
      portalApi.rescheduleBooking(booking._id, new Date(newStart).toISOString(), 'Customer portal reschedule'),
    onSuccess: () => {
      toast('Trip moved. The new slot is reserved.', 'ok');
      setRescheduleOpen(false);
      onChanged?.();
    },
    onError: (err: any) => toast(err?.message || 'Could not reschedule', 'danger'),
  });

  const cancel = useMutation({
    mutationFn: () => portalApi.cancelBooking(booking._id, 'Cancelled from trip page'),
    onSuccess: () => {
      toast('Trip cancelled. Any refundable amount will follow the policy.', 'ok');
      setCancelOpen(false);
      void qc.invalidateQueries({ queryKey: ['portal'] });
      onChanged?.();
    },
    onError: (err: any) => toast(err?.message || 'Could not cancel', 'danger'),
  });

  const canManage = ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted'].includes(String(booking?.status));
  const pricing = money.data?.pricing || booking?.pricingSnapshot || {};
  const lines = invoice?.lineItems || pricing?.lineItems || [];
  const eta = tracking?.eta;

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Live trip</CardTitle>
            <Badge tone={eta?.state === 'overdue' ? 'danger' : eta?.state === 'arrived' ? 'ok' : 'info'}>
              {booking.status}
            </Badge>
          </div>
          <div className="rounded-xl border border-line bg-gradient-to-br from-brand-50/70 to-surface p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-brand-700">ETA</p>
            <p className="mt-1 text-2xl font-black text-ink">
              {eta?.label || 'Pickup time pending'}
            </p>
            <p className="mt-1 text-xs text-ink-soft">
              {tracking?.driver?.name ? `Driver ${tracking.driver.name}` : 'Driver not assigned yet'}
              {tracking?.vehicle?.registrationNumber ? ` · ${tracking.vehicle.registrationNumber}` : ''}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <Info label="Pickup" value={booking.scheduledAt ? fmtDateTime(booking.scheduledAt) : '—'} />
            <Info label="Booking" value={booking.bookingNumber} />
            <Info label="Paid" value={inr(Number(booking.paymentSummary?.paid || 0))} />
            <Info label="Balance" value={inr(Number(booking.paymentSummary?.balance || 0))} />
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setRescheduleOpen(true)}>
                Reschedule
              </Button>
              <Button size="sm" variant="danger" onClick={() => setCancelOpen(true)}>
                Cancel trip
              </Button>
              <a href={`/customer/support`}>
                <Button size="sm" variant="secondary">Message support</Button>
              </a>
            </div>
          )}
        </Card>

        <Card className="space-y-2">
          <CardTitle>Price breakdown</CardTitle>
          <ul className="space-y-1 text-xs">
            {lines.map((line: any, index: number) => (
              <li key={index} className="flex items-start justify-between gap-3">
                <span className="text-ink-soft">{line.label}</span>
                <span className="font-semibold text-ink">{inr(Number(line.amount || 0))}</span>
              </li>
            ))}
            {Number(pricing.discount || 0) > 0 && (
              <li className="flex justify-between border-t border-line pt-1 text-ok">
                <span>Coupon discount</span>
                <span className="font-bold">−{inr(Number(pricing.discount))}</span>
              </li>
            )}
            <li className="flex justify-between border-t border-line pt-1">
              <span>Tax</span>
              <span className="font-semibold">{inr(Number(pricing.tax || invoice?.tax || 0))}</span>
            </li>
            <li className="flex justify-between text-sm font-black">
              <span>Total</span>
              <span>{inr(Number(pricing.total || invoice?.total || 0))}</span>
            </li>
          </ul>
          <p className="text-[11px] text-ink-mute">
            Final amounts are computed on the server. Coupons appear as a line item, never as a hidden edit.
          </p>
        </Card>
      </div>

      <Card className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Protection & doorstep</CardTitle>
          <div className="flex gap-1.5">
            {booking.damageWaiver && <Badge tone="brand">{booking.damageWaiver.label || booking.damageWaiver.tier}</Badge>}
            {booking.delivery?.mode === 'doorstep' && <Badge tone="info">Doorstep {booking.delivery.status}</Badge>}
          </div>
        </div>
        <div className="grid gap-2 text-xs sm:grid-cols-4">
          <Info
            label="Waiver coverage"
            value={booking.damageWaiver ? inr(Number(booking.damageWaiver.coverageLimit || 0)) : 'None'}
          />
          <Info
            label="Waiver remaining"
            value={
              booking.damageWaiver
                ? inr(Number(booking.damageWaiver.remainingCoverage ?? booking.damageWaiver.coverageLimit ?? 0))
                : '—'
            }
          />
          <Info
            label="Waiver fee"
            value={booking.damageWaiver ? inr(Number(booking.damageWaiver.feeGross ?? booking.damageWaiver.fee ?? 0)) : '—'}
          />
          <Info
            label="Doorstep"
            value={
              booking.delivery?.mode === 'doorstep'
                ? `${booking.delivery.status}${booking.delivery.address ? ` · ${booking.delivery.address}` : ''}`
                : 'Hub pickup'
            }
          />
          {booking.delivery?.mode === 'doorstep' && (
            <>
              <Info label="Delivery OTP" value={String(booking.delivery.otp || '—')} />
              <Info label="Collection OTP" value={String(booking.delivery.collectionOtp || '—')} />
            </>
          )}
        </div>
      </Card>

      <Card className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Deposit & refunds</CardTitle>
          <Badge tone={money.data?.deposit?.status === 'held' ? 'warn' : 'ok'}>
            {money.data?.deposit?.status || booking.depositStatus || 'none'}
          </Badge>
        </div>
        <div className="grid gap-2 text-xs sm:grid-cols-3">
          <Info label="Deposit" value={inr(Number(money.data?.deposit?.amount || booking.depositAmount || 0))} />
          <Info
            label="Expected release"
            value={
              money.data?.deposit?.expectedRelease
                ? fmtDateTime(money.data.deposit.expectedRelease)
                : 'Not held'
            }
          />
          <Info
            label="Refund requests"
            value={String(money.data?.refunds?.length ?? 0)}
          />
        </div>
        {!!money.data?.deposit?.transactions?.length && (
          <ul className="mt-1 space-y-1 text-[11px] text-ink-soft">
            {money.data.deposit.transactions.map((txn: any) => (
              <li key={txn._id} className="flex justify-between">
                <span className="capitalize">{txn.type}</span>
                <span>{inr(Number(txn.amount || 0))} · {txn.status}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={rescheduleOpen} onClose={() => setRescheduleOpen(false)} title="Move this trip">
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="field-label">New pickup date & time</label>
            <input
              type="datetime-local"
              className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
            />
          </div>
          {reschedulePreview.data && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                reschedulePreview.data.valid
                  ? 'border-ok/30 bg-ok/5 text-ok'
                  : 'border-danger/30 bg-danger/5 text-danger'
              }`}
            >
              {reschedulePreview.data.reason}
              {!reschedulePreview.data.valid && Array.isArray(reschedulePreview.data.conflicts) && (
                <ul className="mt-1 list-disc pl-4">
                  {reschedulePreview.data.conflicts.slice(0, 4).map((c: any, index: number) => (
                    <li key={index}>{c.reason || `${c.resource} unavailable`}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRescheduleOpen(false)}>Keep current</Button>
            <Button
              onClick={() => reschedule.mutate()}
              disabled={!newStart || !reschedulePreview.data?.valid || reschedule.isPending}
            >
              {reschedule.isPending ? 'Moving…' : 'Confirm new time'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel this trip">
        <div className="space-y-3">
          {cancelPreview.isLoading && <p className="text-sm text-ink-soft">Checking the cancellation policy…</p>}
          {cancelPreview.data && (
            <div className="space-y-2 rounded-xl border border-line bg-surface-soft/60 p-3 text-xs">
              <p className="text-ink-soft">{cancelPreview.data.explanation}</p>
              <div className="grid grid-cols-2 gap-2">
                <Info label="Paid" value={inr(cancelPreview.data.paid)} />
                <Info label="Refund" value={inr(cancelPreview.data.refundDue)} />
                <Info label="Fee retained" value={inr(cancelPreview.data.feeDue)} />
                <Info label="Cancel window" value={`${cancelPreview.data.policy.freeCancellationHours}h`} />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>Keep trip</Button>
            <Button
              variant="danger"
              onClick={() => cancel.mutate()}
              disabled={!cancelPreview.data?.canCancel || cancel.isPending}
            >
              {cancel.isPending ? 'Cancelling…' : 'Cancel trip'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-0.5 font-bold text-ink">{value}</p>
    </div>
  );
}
