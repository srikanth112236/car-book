import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr, fmtDateTime } from '@/lib/format';

export function DoorstepPanel({ booking }: { booking: any }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [otp, setOtp] = useState('');
  const delivery = booking?.delivery;
  const waiver = booking?.damageWaiver;

  const act = useMutation({
    mutationFn: (action: string) =>
      api(`/bookings/${booking._id}/delivery/${action}`, {
        method: 'POST',
        body: action === 'delivered' || action === 'collected' ? { otp } : {},
      }),
    onSuccess: () => {
      toast('Doorstep status updated', 'ok');
      setOtp('');
      void qc.invalidateQueries({ queryKey: ['booking', booking._id] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not update doorstep status', 'danger'),
  });

  if (!delivery || delivery.mode !== 'doorstep') {
    if (!waiver) return null;
    return (
      <Card className="space-y-2">
        <CardTitle>Damage waiver</CardTitle>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <Badge tone="brand">{waiver.label || waiver.tier}</Badge>
          <span>Covers up to {inr(waiver.coverageLimit)}</span>
          {waiver.remainingCoverage !== undefined && (
            <span>Remaining {inr(waiver.remainingCoverage)}</span>
          )}
          <span>Fee {inr(waiver.feeGross ?? waiver.fee)}</span>
          <span>Accepted {waiver.acceptedAt ? fmtDateTime(waiver.acceptedAt) : '—'}</span>
        </div>
      </Card>
    );
  }

  const status = String(delivery.status || 'pending');
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Doorstep delivery</CardTitle>
        <Badge tone={status === 'collected' ? 'ok' : status === 'delivered' ? 'info' : 'warn'}>
          {status.replace('_', ' ')}
        </Badge>
      </div>
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <Info label="Address" value={delivery.address || '—'} />
        <Info label="Fee" value={inr(delivery.feeGross ?? delivery.fee)} />
        <Info label="Delivery OTP" value={delivery.otp || '—'} />
        <Info label="Collection OTP" value={delivery.collectionOtp || '—'} />
        <Info label="Delivered" value={delivery.deliveredAt ? fmtDateTime(delivery.deliveredAt) : 'Pending'} />
        <Info label="Collected" value={delivery.collectedAt ? fmtDateTime(delivery.collectedAt) : 'Pending'} />
      </div>
      {waiver && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 p-2 text-[11px] text-brand-900">
          <Badge tone="brand">{waiver.label || waiver.tier}</Badge>
          <span>Covers up to {inr(waiver.coverageLimit)}</span>
          {waiver.remainingCoverage !== undefined && (
            <span>Remaining {inr(waiver.remainingCoverage)}</span>
          )}
          <span>Fee {inr(waiver.feeGross ?? waiver.fee)}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {status === 'pending' && (
          <Button size="sm" variant="secondary" onClick={() => act.mutate('assign')} disabled={act.isPending}>
            Mark assigned
          </Button>
        )}
        {['pending', 'assigned'].includes(status) && (
          <Button size="sm" variant="secondary" onClick={() => act.mutate('en_route')} disabled={act.isPending}>
            Mark en route
          </Button>
        )}
        {status === 'en_route' && (
          <>
            <input
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="Delivery OTP"
              className="h-9 w-32 rounded-md border border-line bg-surface px-2 text-xs"
            />
            <Button size="sm" onClick={() => act.mutate('delivered')} disabled={act.isPending || !otp}>
              Confirm delivered
            </Button>
          </>
        )}
        {status === 'delivered' && (
          <>
            <input
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="Collection OTP"
              className="h-9 w-32 rounded-md border border-line bg-surface px-2 text-xs"
            />
            <Button size="sm" onClick={() => act.mutate('collected')} disabled={act.isPending || !otp}>
              Confirm collected
            </Button>
          </>
        )}
      </div>
      <p className="text-[11px] text-ink-mute">
        The ride cannot start until delivery is confirmed, and the booking cannot complete until collection is confirmed.
      </p>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-soft/60 p-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-0.5 font-bold text-ink">{value}</p>
    </div>
  );
}
