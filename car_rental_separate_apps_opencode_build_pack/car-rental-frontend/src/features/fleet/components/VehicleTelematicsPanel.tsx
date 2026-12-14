import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';

interface Position {
  _id: string;
  at: string;
  provider: string;
  lat?: number;
  lng?: number;
  speedKph?: number;
  odometer?: number;
  engineHours?: number;
  ignition?: boolean;
}

export function VehicleTelematicsPanel({ vehicleId }: { vehicleId: string }) {
  const [positions, setPositions] = useState<Position[]>([]);
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [rows, st] = await Promise.all([
          api<Position[]>(`/vehicles/${vehicleId}/telematics`).catch(() => []),
          api<any>('/telematics/status').catch(() => null),
        ]);
        setPositions(rows ?? []);
        setStatus(st);
      } finally {
        setLoading(false);
      }
    })();
  }, [vehicleId]);

  const latest = positions[0];

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Latest telematics position</CardTitle>
        {loading ? (
          <p className="mt-3 text-sm text-ink-mute">Loading…</p>
        ) : latest ? (
          <div className="mt-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={latest.ignition ? 'ok' : 'neutral'}>
                {latest.ignition ? 'Ignition on' : 'Ignition off'}
              </Badge>
              <Badge tone="neutral">{latest.provider}</Badge>
              <span className="ml-auto text-xs text-ink-mute">{new Date(latest.at).toLocaleString()}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-ink-soft">
              <span>Speed: {latest.speedKph ?? 0} km/h</span>
              <span>Odometer: {latest.odometer ?? 0} km</span>
              <span>Engine hours: {latest.engineHours ?? 0}</span>
              <span>
                Position: {latest.lat !== undefined && latest.lng !== undefined
                  ? `${latest.lat.toFixed(5)}, ${latest.lng.toFixed(5)}`
                  : '—'}
              </span>
            </div>
            {latest.lat !== undefined && latest.lng !== undefined && (
              <a
                className="inline-block text-xs font-semibold text-brand-700 hover:underline"
                href={`https://maps.google.com/?q=${latest.lat},${latest.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                Open in Maps →
              </a>
            )}
          </div>
        ) : (
          <p className="mt-3 text-sm text-ink-mute">
            No telematics positions received yet. The webhook adapter is ready at <code>POST /telematics/ingest</code>.
          </p>
        )}
      </Card>

      <Card>
        <CardTitle>Adapter status</CardTitle>
        <div className="mt-3 space-y-2 text-sm text-ink-soft">
          <p>
            Provider: <span className="font-semibold">{status?.provider ?? 'webhook'}</span>
          </p>
          <p>Positions stored: {status?.totalPositions ?? positions.length}</p>
          <p>
            Last ingest:{' '}
            {status?.lastIngestAt ? new Date(status.lastIngestAt).toLocaleString() : 'Never'}
          </p>
          <p className="text-xs text-ink-mute">
            Send GPS/OBD payloads with vehicleId, at, lat, lng, speedKph, odometer and engineHours. The latest position
            updates the vehicle telematics snapshot and meter values.
          </p>
        </div>
      </Card>
    </div>
  );
}
