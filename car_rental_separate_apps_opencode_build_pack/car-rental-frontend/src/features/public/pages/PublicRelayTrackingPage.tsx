import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';

export function PublicRelayTrackingPage() {
  const { legId } = useParams<{ legId: string }>();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!legId || !token) {
      setError('Relay tracking link is missing its secure token');
      return;
    }
    try {
      const result = await api<any>(
        `/public/relay/legs/${encodeURIComponent(legId)}/tracking?token=${encodeURIComponent(token)}`,
      );
      setData(result);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Tracking link is invalid or expired');
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => window.clearInterval(timer);
  }, [legId, token]);

  const position = data?.position;
  const leg = data?.leg;
  const mapUrl = position?.lat != null && position?.lng != null
    ? `https://www.google.com/maps?q=${encodeURIComponent(`${position.lat},${position.lng}`)}`
    : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-10" data-testid="public-relay-tracking">
      <PageHeader
        title="Relay leg live tracking"
        description="This secure per-leg link refreshes every 30 seconds and is read-only."
      />
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {error}
          <Link to="/" className="ml-2 underline">Back to home</Link>
        </div>
      )}
      {data && leg && (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {data.booking?.bookingNumber || 'Relay journey'} · Leg {leg.sequence}
                {leg.legNumber !== leg.sequence ? ` (replacement L${leg.legNumber})` : ''}
              </CardTitle>
              <span data-testid="public-relay-leg-status">
                <StatusBadge status={leg.status} />
              </span>
            </div>
            <p className="mt-2 text-sm font-medium text-slate-800">
              {leg.pickupAddress} &rarr; {leg.dropoffAddress}
            </p>
            <p className="mt-1 text-xs text-ink-mute">
              Scheduled {new Date(leg.scheduledAt).toLocaleString()} · {leg.estimatedHours}h · {leg.estimatedKm} km
            </p>
            {data.booking?.status && (
              <p className="mt-2 text-xs text-ink-soft">Journey status: <strong>{data.booking.status}</strong></p>
            )}
            {leg.escalation && leg.escalation.status && leg.escalation.status !== 'none' && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-semibold text-amber-900">
                This leg is {leg.escalation.status}: {leg.escalation.reason || 'Operations are arranging coverage.'}
              </p>
            )}
            {leg.replacedByLegId && (
              <p className="mt-2 text-xs font-semibold text-rose-700">
                This leg was replaced. Use the latest tracking link shared by the operator.
              </p>
            )}
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardTitle>Driver & vehicle</CardTitle>
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-3"><span className="text-ink-mute">Driver</span><strong>{data.driver?.name || 'Not assigned yet'}</strong></div>
                {data.driver?.phone && (
                  <div className="flex justify-between gap-3"><span className="text-ink-mute">Contact</span><a className="font-bold text-brand-700" href={`tel:${data.driver.phone}`}>{data.driver.phone}</a></div>
                )}
                <div className="flex justify-between gap-3"><span className="text-ink-mute">Vehicle</span><strong>{data.vehicle?.registrationNumber || 'Not assigned yet'}</strong></div>
                {data.vehicle?.name && (
                  <div className="flex justify-between gap-3"><span className="text-ink-mute">Model</span><span>{data.vehicle.name}</span></div>
                )}
                <div className="flex justify-between gap-3"><span className="text-ink-mute">Pickup QR</span><strong>{leg.pickupVerifiedAt ? 'Verified' : 'Pending'}</strong></div>
                <div className="flex justify-between gap-3"><span className="text-ink-mute">Dropoff QR</span><strong>{leg.dropoffVerifiedAt ? 'Verified' : 'Pending'}</strong></div>
              </div>
            </Card>

            <Card>
              <CardTitle>Vehicle position</CardTitle>
              {position ? (
                <div className="mt-3 space-y-2 text-sm">
                  <div className="grid grid-cols-2 gap-3">
                    <div><div className="text-xs text-ink-mute">Latitude</div><div className="font-mono font-bold">{position.lat ?? '—'}</div></div>
                    <div><div className="text-xs text-ink-mute">Longitude</div><div className="font-mono font-bold">{position.lng ?? '—'}</div></div>
                    <div><div className="text-xs text-ink-mute">Speed</div><div className="font-bold">{position.speedKph ?? 0} km/h</div></div>
                    <div><div className="text-xs text-ink-mute">Updated</div><div className="font-bold">{position.at ? new Date(position.at).toLocaleTimeString() : '—'}</div></div>
                  </div>
                  {position.lat != null && position.lng != null && (
                    <iframe
                      title="Live vehicle map"
                      className="h-56 w-full rounded-xl border border-line"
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
          </div>
        </>
      )}
    </div>
  );
}
