import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';

type RouteTrip = {
  id?: string;
  bookingNumber?: string;
  status?: string;
  scheduledAt?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
};

export function DriverRoutePlanner({ trips }: { trips: RouteTrip[] }) {
  const ordered = [...trips]
    .filter((trip) => trip.pickupAddress || trip.dropoffAddress)
    .sort((a, b) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime());
  if (ordered.length === 0) return null;

  const pickupStops = ordered.map((trip) => trip.pickupAddress).filter(Boolean) as string[];
  const finalDrop = [...ordered].reverse().map((trip) => trip.dropoffAddress).find(Boolean);
  const stops = [...pickupStops, ...(finalDrop ? [finalDrop] : [])];
  const destination = stops[stops.length - 1];
  const waypoints = stops.slice(1, -1);
  const mapsUrl = destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}${
        waypoints.length
          ? `&waypoints=${waypoints.map((stop) => encodeURIComponent(stop)).join('|')}`
          : ''
      }&travelmode=driving`
    : null;

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Today&apos;s route plan</CardTitle>
          <CardDescription>Time-ordered pickups with a single multi-stop driving route.</CardDescription>
        </div>
        <Badge tone="neutral">{ordered.length} stops</Badge>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {ordered.map((trip, index) => (
          <li key={trip.id || `${trip.bookingNumber}-${index}`} className="flex gap-2 rounded-xl border border-slate-200 p-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-black text-white">
              {index + 1}
            </span>
            <div className="min-w-0 text-xs">
              <p className="truncate font-bold text-slate-900">
                {trip.bookingNumber || 'Trip'} · {trip.status || 'Assigned'}
              </p>
              <p className="truncate text-slate-500">{trip.pickupAddress || 'Pickup address pending'}</p>
              <p className="mt-0.5 text-[10px] font-semibold text-slate-600">
                {trip.scheduledAt ? new Date(trip.scheduledAt).toLocaleString('en-IN') : 'Time not set'}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {mapsUrl && (
        <a href={mapsUrl} target="_blank" rel="noreferrer">
          <Button size="sm" variant="secondary">Open multi-stop route</Button>
        </a>
      )}
    </Card>
  );
}
