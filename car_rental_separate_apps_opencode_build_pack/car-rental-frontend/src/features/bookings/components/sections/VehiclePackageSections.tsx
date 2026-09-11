import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Select } from '@/shared/components/ui/Select';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { usePackages } from '@/features/bookings/hooks/useBookings';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

const CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus'];

interface VehicleOption {
  _id: string;
  registrationNumber: string;
  model?: string;
  categoryId?: string;
  status: string;
}

export function VehicleSection({ wizard }: { wizard: WizardApi }) {
  const can = useCan();
  const { state, patch } = wizard;

  const { data: vehicles, isLoading: loadingVehicles } = useQuery({
    queryKey: ['lookup', 'vehicles', state.vehicleCategory],
    queryFn: () =>
      api<{ success: boolean; data: VehicleOption[] }>('/vehicles?page=1&limit=200').then((r) =>
        r.data.filter((v) => !state.vehicleCategory || v.categoryId === state.vehicleCategory),
      ),
    enabled: can('vehicles.view'),
  });

  const filtered = (vehicles ?? []).filter(
    (v) => !state.vehicleCategory || v.categoryId === state.vehicleCategory,
  );
  const selectedVehicle =
    filtered.find((v) => v._id === state.vehicleId) ??
    (vehicles ?? []).find((v) => v._id === state.vehicleId);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-cat" className="field-label">Vehicle category</label>
          <Select
            id="bw-cat"
            value={state.vehicleCategory}
            onChange={(v) => {
              patch({ vehicleCategory: v });
              if (state.vehicleId) {
                const ok = (vehicles ?? []).some(
                  (veh) => veh._id === state.vehicleId && veh.categoryId === v,
                );
                if (!ok) patch({ vehicleId: '' });
              }
            }}
            options={CATEGORIES.map((c) => ({ value: c, label: c }))}
          />
        </div>
        <div>
          <span className="field-label">Need a driver?</span>
          <div className="flex overflow-hidden rounded-md border border-line">
            {[
              { label: 'With driver', value: true },
              { label: 'Self-drive', value: false },
            ].map((o) => (
              <button
                key={String(o.value)}
                type="button"
                aria-pressed={state.withDriver === o.value}
                onClick={() => patch({ withDriver: o.value })}
                className={
                  state.withDriver === o.value
                    ? 'flex-1 border-r border-brand-600 bg-brand-600 py-2.5 text-sm font-semibold text-white last:border-r-0'
                    : 'flex-1 border-r border-line bg-surface py-2.5 text-sm font-medium text-ink-soft last:border-r-0 hover:bg-brand-50'
                }
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-mute">
            {state.withDriver
              ? 'Driver: Assigned → Accepted → Arrived → Ride'
              : 'Self-drive: Confirmed → Ride, no driver steps'}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <span className="field-label">
            Vehicle (optional — dispatcher can assign later)
            {selectedVehicle && (
              <span className="ml-2">
                <span className={selectedVehicle.status === 'Available' ? 'text-ok' : 'text-danger'}>
                  {selectedVehicle.status}
                </span>
              </span>
            )}
          </span>
          {loadingVehicles ? (
            <p className="py-2 text-sm text-ink-mute">Loading vehicles…</p>
          ) : filtered.length === 0 ? (
            <p className="rounded-md border border-line bg-[#f7f9f8] px-3 py-2.5 text-sm text-ink-mute">
              No vehicles in {state.vehicleCategory || 'this category'}
            </p>
          ) : (
            <Combobox
              label="Vehicle"
              value={state.vehicleId}
              onChange={(v) => patch({ vehicleId: v })}
              placeholder={`Choose from ${filtered.length} ${state.vehicleCategory} vehicle(s)`}
              options={filtered.map((v) => ({
                value: v._id,
                label: `${v.registrationNumber}${v.model ? ` · ${v.model}` : ''} · ${v.status}`,
              }))}
            />
          )}
        </div>
        <div>
          <label htmlFor="bw-km" className="field-label">Estimated KM</label>
          <Input
            id="bw-km"
            type="number"
            min={0}
            value={state.estimatedKm}
            onChange={(e) => patch({ estimatedKm: e.target.value })}
            placeholder="e.g. 250"
          />
        </div>
        <div>
          <label htmlFor="bw-hrs" className="field-label">Estimated hours</label>
          <Input
            id="bw-hrs"
            type="number"
            min={0}
            value={state.estimatedHours}
            onChange={(e) => patch({ estimatedHours: e.target.value })}
            placeholder="e.g. 8"
          />
        </div>
      </div>
      <VehicleLiveStatus vehicleId={state.vehicleId} scheduledAt={state.scheduledAt} />
    </div>
  );
}

interface ScheduleConflict {
  resource: string;
  bookingId?: string;
  bookingNumber?: string;
  status?: string;
  scheduledAt?: string;
  trip?: Record<string, string | undefined>;
  message: string;
}

interface VehicleSchedule {
  vehicle: { _id: string; registrationNumber: string; status: string; currentKm?: number };
  currentTrip: {
    bookingId: string;
    bookingNumber: string;
    status: string;
    scheduledAt?: string;
    trip?: Record<string, string | undefined>;
    driverId?: string;
  } | null;
  upcoming: {
    bookingId: string;
    bookingNumber: string;
    status: string;
    scheduledAt?: string;
    trip?: Record<string, string | undefined>;
  }[];
  availability: { at: string; available: boolean; conflicts: ScheduleConflict[] };
}

function routeOf(trip?: Record<string, string | undefined>) {
  if (!trip) return '';
  return [trip.pickup, trip.drop].filter(Boolean).join(' → ');
}

/**
 * Live vehicle panel: current trip (booking, route, date), upcoming trips,
 * and the exact verdict for the wizard's trip date — refreshed every 10s.
 */
export function VehicleLiveStatus({ vehicleId, scheduledAt }: { vehicleId: string; scheduledAt: string }) {
  const atIso = scheduledAt ? new Date(scheduledAt).toISOString() : undefined;
  const { data, isPending } = useQuery({
    queryKey: ['vehicle-schedule', vehicleId, atIso ?? 'now'],
    queryFn: () =>
      api<VehicleSchedule>(`/vehicles/${vehicleId}/schedule${atIso ? `?at=${encodeURIComponent(atIso)}` : ''}`),
    enabled: Boolean(vehicleId),
    refetchInterval: 10_000,
  });

  if (!vehicleId) {
    return (
      <div className="rounded-lg border border-line bg-[#f7f9f8] p-3">
        <p className="text-sm text-ink-mute">Pick a vehicle to see its live trip and availability.</p>
      </div>
    );
  }

  const blocked = data ? ['Maintenance', 'Inactive', 'Retired'].includes(data.vehicle.status) : false;
  const verdict = !data ? (
    <Badge tone="neutral">{isPending ? 'Checking…' : '—'}</Badge>
  ) : blocked ? (
    <Badge tone="danger">{data.vehicle.status}</Badge>
  ) : data.availability.available ? (
    <Badge tone="ok">Available{scheduledAt ? ` · free for ${new Date(scheduledAt).toLocaleString()}` : ''}</Badge>
  ) : (
    <Badge tone="danger">Busy{scheduledAt ? ` · clashes ${new Date(scheduledAt).toLocaleString()}` : ''}</Badge>
  );

  return (
    <div className="space-y-3 rounded-lg border border-line bg-[#f7f9f8] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">
          {data ? `${data.vehicle.registrationNumber} · ${data.vehicle.status}` : 'Availability'}
        </span>
        {verdict}
        {blocked && <span className="text-xs text-danger">— choose a different vehicle</span>}
        <span className="ml-auto flex items-center gap-1 text-xs text-ink-mute" aria-live="polite">
          <span aria-hidden="true" className="inline-block h-2 w-2 animate-pulse rounded-full bg-ok" />
          Live
        </span>
      </div>

      {data?.currentTrip && (
        <div className="rounded-md border border-warn/40 bg-surface p-2.5 text-sm">
          <p className="font-semibold text-ink">
            On trip now:{' '}
            <Link
              to={`/admin/bookings/${data.currentTrip.bookingId}`}
              className="text-brand-700 hover:underline"
            >
              {data.currentTrip.bookingNumber}
            </Link>{' '}
            · {data.currentTrip.status}
          </p>
          <p className="mt-0.5 text-ink-soft">
            {routeOf(data.currentTrip.trip) || 'Route TBD'}
            {data.currentTrip.scheduledAt
              ? ` · since ${new Date(data.currentTrip.scheduledAt).toLocaleString()}`
              : ''}
          </p>
        </div>
      )}

      {data && !data.availability.available && (
        <ul className="space-y-1.5">
          {data.availability.conflicts.map((c, i) => (
            <li key={i} className="rounded-md border border-danger/30 bg-surface p-2.5 text-sm">
              <span className="font-medium text-danger">{c.message}</span>
              {c.bookingId && (
                <>
                  {' '}
                  <Link to={`/admin/bookings/${c.bookingId}`} className="font-semibold text-brand-700 hover:underline">
                    Open {c.bookingNumber}
                  </Link>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {data && data.upcoming.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">
            Upcoming ({data.upcoming.length})
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {data.upcoming.slice(0, 3).map((u) => (
              <li key={u.bookingId} className="flex flex-wrap items-center gap-2 rounded-md bg-surface p-2 text-xs">
                <Link to={`/admin/bookings/${u.bookingId}`} className="font-bold text-brand-700 hover:underline">
                  {u.bookingNumber}
                </Link>
                <Badge tone="neutral">{u.status}</Badge>
                <span className="text-ink-soft">{routeOf(u.trip)}</span>
                <span className="ml-auto text-ink-mute">
                  {u.scheduledAt ? new Date(u.scheduledAt).toLocaleString() : 'Unscheduled'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data && data.upcoming.length === 0 && !blocked && (
        <p className="text-xs text-ink-mute">No upcoming trips — fully free.</p>
      )}
    </div>
  );
}

export function PackageSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch } = wizard;
  const { data: packages, isLoading } = usePackages((state as any).branchId);
  const relevant = ((packages as any[]) ?? []).filter(
    (p: any) => !state.vehicleCategory || p.vehicleCategory === state.vehicleCategory,
  );

  return (
    <div>
      <span className="field-label">
        Package {relevant.length > 0 ? '' : '(none for this category — quote uses ad-hoc pricing)'}
      </span>
      {isLoading ? (
        <p className="text-sm text-ink-mute">Loading packages…</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {relevant.map((p: any) => (
            <button
              key={p._id}
              type="button"
              aria-pressed={state.packageId === p._id}
              onClick={() => patch({ packageId: state.packageId === p._id ? '' : p._id })}
              className={
                state.packageId === p._id
                  ? 'rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                  : 'rounded-lg border border-line bg-surface p-3 text-left hover:border-brand-500'
              }
            >
              <span className="block text-sm font-bold text-ink">{p.name}</span>
              <span className="mt-0.5 block text-xs text-ink-soft">
                {p.hours}h · {p.km}km · ₹{p.basePrice.toLocaleString()} base
              </span>
            </button>
          ))}
          {relevant.length === 0 && <p className="text-sm text-ink-mute">No packages — continue without one.</p>}
        </div>
      )}
    </div>
  );
}
