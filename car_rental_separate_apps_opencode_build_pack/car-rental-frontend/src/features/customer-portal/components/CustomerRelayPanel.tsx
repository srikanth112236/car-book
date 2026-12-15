import { useQuery } from '@tanstack/react-query';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import { fmtDateTime, inr } from '@/lib/format';

export function CustomerRelayPanel({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['portal', 'relay', bookingId],
    queryFn: () => portalApi.relayBooking(bookingId),
    enabled: Boolean(bookingId),
    retry: false,
    refetchInterval: 60_000,
  });
  const legs = data?.legs || [];
  if (!legs.length) return null;

  const copyLegLink = (leg: any) => {
    if (!leg.trackingPath) return;
    const url = `${window.location.origin}${leg.trackingPath}`;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    toast(`Leg ${leg.legNumber} live tracking link copied`, 'ok');
  };

  return (
    <div data-testid="customer-relay-panel">
    <Card className="p-5 space-y-4 border-teal-200 bg-teal-50/30">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Multi-leg relay journey</CardTitle>
          <p className="mt-0.5 text-xs text-ink-soft">
            Your journey has {legs.length} chauffeur legs with a dedicated vehicle, driver and handover for each leg.
          </p>
        </div>
        <Badge tone="info">{data?.relay?.summary?.completed || 0}/{legs.length} legs completed</Badge>
      </div>

      <div className="space-y-3">
        {legs.map((leg: any) => (
          <div key={leg._id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2" data-testid="customer-relay-leg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-slate-900">
                  Leg {leg.sequence}
                  {leg.legNumber !== leg.sequence ? ` (replacement L${leg.legNumber})` : ''}
                </span>
                <StatusBadge status={leg.status} />
                {leg.replacedLegId && <Badge tone="warn">Replacement</Badge>}
              </div>
              <span className="text-xs font-bold text-teal-700">{inr(Number(leg.fareShare || 0))}</span>
            </div>
            <p className="text-xs font-medium text-slate-700">
              {leg.pickupAddress} &rarr; {leg.dropoffAddress}
            </p>
            <p className="text-[11px] text-ink-mute">
              {fmtDateTime(leg.scheduledAt)} · {leg.estimatedHours}h · {leg.estimatedKm} km
            </p>
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-lg border border-line p-2">
                <span className="block text-[10px] font-bold uppercase text-ink-mute">Driver & vehicle</span>
                <span className="font-semibold text-slate-800">
                  {leg.driver?.name || 'Driver assignment pending'}
                  {leg.vehicle?.registrationNumber ? ` · ${leg.vehicle.registrationNumber}` : ''}
                </span>
                {leg.driver?.phone && <span className="mt-0.5 block text-[11px] text-ink-mute">{leg.driver.phone}</span>}
              </div>
              <div className="rounded-lg border border-line p-2">
                <span className="block text-[10px] font-bold uppercase text-ink-mute">Handover QR</span>
                <span className="font-semibold text-slate-800">
                  Pickup {leg.pickupVerifiedAt ? 'verified' : 'pending'} · Dropoff {leg.dropoffVerifiedAt ? 'verified' : 'pending'}
                </span>
                {leg.pickupQrToken && !leg.pickupVerifiedAt && (
                  <code className="mt-1 block break-all text-[10px] text-slate-500">{leg.pickupQrToken}</code>
                )}
                {leg.dropoffQrToken && !leg.dropoffVerifiedAt && (
                  <code className="mt-1 block break-all text-[10px] text-slate-500">{leg.dropoffQrToken}</code>
                )}
              </div>
            </div>
            {leg.escalation && leg.escalation.status !== 'none' && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-semibold text-amber-900">
                Leg status: {leg.escalation.status}
                {leg.escalation.reason ? ` — ${leg.escalation.reason}` : ''}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {leg.trackingPath && (
                <>
                  <a
                    href={leg.trackingPath}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center rounded-md border border-line px-3 text-xs font-bold text-teal-700 hover:border-teal-500"
                    data-testid={`customer-relay-open-${leg.legNumber}`}
                  >
                    Open live leg tracking
                  </a>
                  <Button size="sm" variant="secondary" onClick={() => copyLegLink(leg)}>
                    Copy leg link
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-ink-mute">
        Each leg tracking link is read-only and expires automatically. It shows only that leg&apos;s route, handoff state and vehicle position.
      </p>
    </Card>
    </div>
  );
}
