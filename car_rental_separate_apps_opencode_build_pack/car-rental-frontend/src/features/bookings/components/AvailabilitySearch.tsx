import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { Input } from '@/shared/components/ui/Input';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { Badge } from '@/shared/components/ui/Badge';
import { useDriverAvailability, useVehicleAvailability, toIsoForServer } from '@/features/bookings/hooks/useVehicleAvailability';
import { usePackages } from '@/features/bookings/hooks/useBookings';
import { driversApi } from '@/features/drivers/api/drivers.api';
import { SlotAlternatives } from '@/features/bookings/components/SlotAlternatives';
import { VehicleSchedulePanel } from '@/features/bookings/components/VehicleSchedulePanel';
import { DriverSchedulePanel } from '@/features/bookings/components/DriverSchedulePanel';
import { matchPackageCategory } from '@/features/bookings/components/sections/VehiclePackageSections';

const CATEGORIES = ['', 'Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus'];
const PREFS_KEY = 'wh-findfree';

function loadPrefs(): { hours: string; category: string; withDriver: boolean } {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        hours: typeof p.hours === 'string' && Number(p.hours) > 0 ? p.hours : '4',
        category: typeof p.category === 'string' ? p.category : '',
        withDriver: p.withDriver !== false,
      };
    }
  } catch {
    /* fresh defaults */
  }
  return { hours: '4', category: '', withDriver: true };
}

const defaultWhen = () => {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * ONE search screen for availability: date + time + duration → ALL free
 * vehicles and ALL free drivers side by side, each searchable, cheapest
 * first — pick a combo and the live verdict + Book action appear below.
 * Replaces the old split Find-free / Slot-checker tabs.
 */
export function AvailabilitySearch({ dossierVehicles = [], dossierDrivers = [] }: { dossierVehicles?: any[]; dossierDrivers?: any[] }) {
  const can = useCan();
  const { activeBranchId } = useBranchStore();
  const [when, setWhen] = useState(defaultWhen);
  const prefs = useMemo(loadPrefs, []);
  const [hours, setHours] = useState(prefs.hours);
  const [category, setCategory] = useState(prefs.category);
  const [withDriver, setWithDriver] = useState(prefs.withDriver);
  const [searched, setSearched] = useState(false);
  const [vehicleQ, setVehicleQ] = useState('');
  const [driverQ, setDriverQ] = useState('');
  const [pickedVehicle, setPickedVehicle] = useState('');
  const [pickedDriver, setPickedDriver] = useState('');
  const [dossierVehicleId, setDossierVehicleId] = useState<string | null>(null);
  const [dossierDriverId, setDossierDriverId] = useState<string | null>(null);

  const branchQ = activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : '';

  const { data: allVehicles = [] } = useQuery({
    queryKey: ['lookup', 'vehicles', activeBranchId],
    queryFn: () =>
      api<{ success: boolean; data: any[] } | any[]>(`/vehicles?page=1&limit=200${branchQ}`).then((r) =>
        Array.isArray(r) ? r : r.data || [],
      ),
    enabled: can('vehicles.view'),
  });

  const { data: allDrivers = [] } = useQuery({
    queryKey: ['lookup', 'drivers', activeBranchId],
    queryFn: () =>
      driversApi.list(undefined, activeBranchId !== 'all' ? activeBranchId : undefined).then((r) =>
        (Array.isArray(r) ? r : []) as any[],
      ),
    enabled: can('drivers.view'),
  });

  const { data: plans = [] } = usePackages();

  const candVehicles = useMemo(() => {
    const list = (allVehicles as any[]).filter((v) => (v.status || '').toLowerCase() === 'available');
    if (!category) return list;
    const matched = list.filter((v) => matchPackageCategory(v.categoryId, category));
    return matched.length > 0 ? matched : list;
  }, [allVehicles, category]);

  const candDrivers = useMemo(
    () => (allDrivers as any[]).filter((d) => d.status !== 'Inactive'),
    [allDrivers],
  );

  const estHrs = Number(hours) > 0 ? Number(hours) : 4;
  const { availableIds: freeVehicles, pending: checkingV } = useVehicleAvailability(
    (candVehicles as any[]).map((v) => v._id),
    when,
    estHrs,
    searched && can('bookings.view'),
  );
  const { availableIds: freeDrivers, pending: checkingD } = useDriverAvailability(
    (candDrivers as any[]).map((d) => d._id),
    when,
    estHrs,
    searched && withDriver && can('bookings.view'),
  );

  const baseOf = (v: any): number | null => {
    const list = ((plans as any[]) ?? []).filter((p: any) => p.active !== false);
    const hit = list.find((p: any) => v.categoryId && matchPackageCategory(p.vehicleCategory, v.categoryId));
    return hit ? Number(hit.basePrice ?? 0) : null;
  };

  const qv = vehicleQ.toLowerCase().trim();
  const freeVehicleList = (candVehicles as any[])
    .filter((v) => freeVehicles.has(v._id))
    .filter((v) =>
      qv
        ? (v.registrationNumber || '').toLowerCase().includes(qv) || (v.model || '').toLowerCase().includes(qv)
        : true,
    )
    .sort((a, b) => (baseOf(a) ?? Number.MAX_SAFE_INTEGER) - (baseOf(b) ?? Number.MAX_SAFE_INTEGER));

  const qd = driverQ.toLowerCase().trim();
  const freeDriverList = (candDrivers as any[])
    .filter((d) => freeDrivers.has(d._id))
    .filter((d) => (qd ? (d.name || '').toLowerCase().includes(qd) || (d.phone || '').includes(qd) : true));

  const checking = checkingV || (withDriver && checkingD);
  const atLabel = toIsoForServer(when) ? new Date(when).toLocaleString() : '—';

  const search = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ hours, category, withDriver }));
    } catch {
      /* private mode */
    }
    setPickedVehicle('');
    setPickedDriver('');
    setSearched(true);
  };

  return (
    <div className="space-y-4">
      {/* One search row: date + time + duration */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <span className="field-label">Date & time *</span>
          <DateTimePicker value={when} onChange={setWhen} />
        </div>
        <div>
          <label htmlFor="as-hours" className="field-label">Duration (hrs)</label>
          <Input id="as-hours" type="number" min={0.5} max={72} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
        </div>
        <div>
          <span className="field-label">Category</span>
          <Select
            value={category}
            onChange={setCategory}
            options={[{ value: '', label: 'Any category' }, ...CATEGORIES.filter(Boolean).map((c) => ({ value: c, label: c }))]}
          />
        </div>
        <div>
          <span className="field-label">Driver needed?</span>
          <div className="flex overflow-hidden rounded-md border border-line">
            {[
              { label: 'With driver', value: true },
              { label: 'Self-drive', value: false },
            ].map((o) => (
              <button
                key={String(o.value)}
                type="button"
                aria-pressed={withDriver === o.value}
                onClick={() => setWithDriver(o.value)}
                className={
                  withDriver === o.value
                    ? 'flex-1 bg-brand-600 py-2 text-xs font-semibold text-white'
                    : 'flex-1 bg-surface py-2 text-xs font-medium text-ink-soft hover:bg-brand-50'
                }
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={search} disabled={!toIsoForServer(when)}>
          🔍 Search free {category || 'fleet'}{withDriver ? ' + drivers' : ''}
        </Button>
        {searched && checking && <Badge tone="neutral">Checking live…</Badge>}
        {searched && !checking && (
          <span className="text-xs font-semibold text-ink-soft" aria-live="polite">
            {freeVehicleList.length} vehicle(s){withDriver ? ` · ${freeDriverList.length} driver(s)` : ''} free for {atLabel} · {estHrs}h
          </span>
        )}
      </div>

      {!searched && (
        <p className="text-xs text-ink-mute">Set date, time and duration, press Search — every free vehicle and driver appears below, ready to book.</p>
      )}

      {searched && !checking && freeVehicleList.length === 0 && (
        <p className="rounded-lg border border-line bg-[#f7f9f8] p-3 text-sm text-ink-mute">
          Nothing free for {atLabel} — try a different time, duration, or category.
        </p>
      )}

      {searched && (
        <div className={`grid grid-cols-1 gap-4 ${withDriver ? 'lg:grid-cols-2' : ''}`}>
          {/* Free vehicles */}
          <section aria-label="Free vehicles">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink">Vehicles free ({freeVehicleList.length})</h3>
              <input
                type="search"
                value={vehicleQ}
                onChange={(e) => setVehicleQ(e.target.value)}
                placeholder="Search reg / model…"
                aria-label="Search free vehicles"
                className="w-44 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-mute"
              />
            </div>
            {freeVehicleList.length === 0 && !checking ? (
              <p className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-ink-mute">No free vehicles match.</p>
            ) : (
              <ul className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-1">
                {freeVehicleList.map((v: any) => {
                  const base = baseOf(v);
                  const picked = pickedVehicle === v._id;
                  const dossier = dossierVehicles.find((d: any) => d._id === v._id);
                  return (
                    <li key={v._id} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={picked}
                        onClick={() => setPickedVehicle(picked ? '' : v._id)}
                        className={
                          picked
                            ? 'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                            : 'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-ok/40 bg-ok/5 p-3 text-left hover:border-brand-500'
                        }
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-mono text-sm font-bold text-ink">{v.registrationNumber}</span>
                          <span className="block truncate text-xs text-ink-soft">
                            {[v.model, v.categoryId].filter(Boolean).join(' · ')}
                            {base !== null ? ` · from ₹${base.toLocaleString()}` : ''}
                          </span>
                        </span>
                        <span className={`shrink-0 text-xs font-bold ${picked ? 'text-brand-700' : 'text-ink-mute'}`}>
                          {picked ? '✓ Picked' : 'Pick'}
                        </span>
                      </button>
                      <button
                        type="button"
                        title={dossier ? `Open schedule: ${dossier.bookingCount} trip(s) in period` : 'Open schedule dossier'}
                        aria-label={`Schedule of ${v.registrationNumber}`}
                        onClick={() => setDossierVehicleId(v._id)}
                        className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-3 text-xs font-bold text-brand-700 hover:bg-brand-50"
                      >
                        🗓
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Free drivers */}
          {withDriver && (
            <section aria-label="Free drivers">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Drivers free ({freeDriverList.length})</h3>
                <input
                  type="search"
                  value={driverQ}
                  onChange={(e) => setDriverQ(e.target.value)}
                  placeholder="Search name / phone…"
                  aria-label="Search free drivers"
                  className="w-44 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-mute"
                />
              </div>
              {freeDriverList.length === 0 && !checking ? (
                <p className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-ink-mute">
                  No free drivers match — continue with vehicle only; dispatch assigns later.
                </p>
              ) : (
                <ul className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto pr-1">
                  {freeDriverList.map((d: any) => {
                    const picked = pickedDriver === d._id;
                    const dossier = dossierDrivers.find((x: any) => x._id === d._id);
                    return (
                      <li key={d._id} className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-pressed={picked}
                          onClick={() => setPickedDriver(picked ? '' : d._id)}
                          className={
                            picked
                              ? 'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                              : 'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-ok/40 bg-ok/5 p-3 text-left hover:border-brand-500'
                          }
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold text-ink">{d.name}</span>
                            <span className="block truncate text-xs text-ink-soft">{d.phone} · {d.status}</span>
                          </span>
                          <span className={`shrink-0 text-xs font-bold ${picked ? 'text-brand-700' : 'text-ink-mute'}`}>
                            {picked ? '✓ Picked' : 'Pick'}
                          </span>
                        </button>
                        <button
                          type="button"
                          title={dossier ? `Open schedule: ${dossier.bookingCount} trip(s) in period` : 'Open schedule dossier'}
                          aria-label={`Schedule of ${d.name}`}
                          onClick={() => setDossierDriverId(d._id)}
                          className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-3 text-xs font-bold text-brand-700 hover:bg-brand-50"
                        >
                          🗓
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {/* Picked combo → live verdict + Book (checker, answered) */}
      {searched && Boolean(pickedVehicle || (withDriver && pickedDriver)) && (
        <div>
          <h3 className="mb-1.5 text-sm font-bold text-ink">Picked combo — live verdict</h3>
          <SlotAlternatives
            vehicleId={pickedVehicle}
            driverId={withDriver ? pickedDriver : undefined}
            scheduledAt={when}
            hours={estHrs}
            vehicles={(allVehicles as any[]).filter((v) => (v.status || '').toLowerCase() === 'available') as any[]}
            onUseTime={setWhen}
            showAlternatives={false}
          />
        </div>
      )}

      {/* Schedule dossiers — same panels as every other tab */}
      {dossierVehicleId && (() => {
        const v = dossierVehicles.find((x: any) => x._id === dossierVehicleId);
        return v ? <VehicleSchedulePanel vehicle={v} onClose={() => setDossierVehicleId(null)} /> : null;
      })()}
      {dossierDriverId && (() => {
        const d = dossierDrivers.find((x: any) => x._id === dossierDriverId);
        return d ? <DriverSchedulePanel driver={d} onClose={() => setDossierDriverId(null)} /> : null;
      })()}
    </div>
  );
}
