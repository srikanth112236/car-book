import { useState } from 'react';
import { useCheckAvailability } from '@/features/bookings/hooks/useBookings';
import { useCan } from '@/app/permissions';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';

/** Server-side availability probe — blocks nothing by itself, backend decides. */
export function AvailabilityChecker({ vehicleId, driverId, scheduledAt }: { vehicleId?: string; driverId?: string; scheduledAt?: string }) {
  const can = useCan();
  const { mutate, data, isPending, reset } = useCheckAvailability();
  const [hours, setHours] = useState(4);
  const ready = Boolean(vehicleId || driverId);

  if (!can('bookings.view')) return null;

  return (
    <div className="rounded-lg border border-line bg-[#f7f9f8] p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">Availability</span>
        {data && (
          <Badge tone={data.available ? 'ok' : 'danger'}>
            {data.available ? 'Available' : 'Conflict'}
          </Badge>
        )}
        <span className="ml-auto flex items-center gap-2">
          <label className="text-xs text-ink-mute flex items-center gap-1.5">
            Duration:
            <input
              type="number"
              min={0.5}
              max={72}
              step={0.5}
              value={hours}
              onChange={(e) => setHours(Number(e.target.value) || 4)}
              className="w-16 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink"
            />
            <span>hrs</span>
          </label>
          {data && (
            <Button variant="ghost" size="sm" onClick={() => reset()}>
              Clear
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={!ready || isPending}
            onClick={() =>
              mutate({
                vehicleId: vehicleId || undefined,
                driverId: driverId || undefined,
                scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
                estimatedHours: hours,
              })
            }
          >
            {isPending ? 'Checking…' : 'Check now'}
          </Button>
        </span>
      </div>

      {!ready && <p className="text-xs text-ink-mute">Pick a vehicle or driver to probe the schedule.</p>}

      {data && data.window && (
        <p className="text-xs text-ink-mute">
          Checked window: <span className="font-medium text-ink">{new Date(data.window.start).toLocaleString()}</span>
          {' → '}
          <span className="font-medium text-ink">{new Date(data.window.end).toLocaleString()}</span>
        </p>
      )}

      {data && !data.available && (
        <ul className="space-y-1">
          {data.conflicts.map((c: any, i: number) => (
            <li key={i} className="text-sm font-medium text-danger flex items-start gap-1">
              <span>•</span>
              <span>
                {c.resource}: {c.message}
                {c.bookingId && (
                  <a href={`/admin/bookings/${c.bookingId}`} className="ml-1.5 text-brand underline text-xs font-semibold">
                    View {c.bookingNumber || 'booking'}
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
