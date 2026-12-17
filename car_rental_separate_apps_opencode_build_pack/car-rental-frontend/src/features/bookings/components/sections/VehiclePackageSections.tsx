import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Select } from '@/shared/components/ui/Select';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { usePackages } from '@/features/bookings/hooks/useBookings';
import { useVehicleAvailability } from '@/features/bookings/hooks/useVehicleAvailability';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import { classFromCategory } from '@/features/bookings/hooks/useBookingWizard';
import { useBranchStore } from '@/app/branch-store';

import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';
import { packageBookability } from '@/features/catalog/bookability';
import { resolvePackageTripType } from '@/features/catalog/tenant-catalog';

const CATEGORIES = [
  'Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus',
  'Bike', 'Auto', 'Truck', 'Trailer', 'JCB', 'Crane', 'Equipment',
];

/** Normalized category matching shared by vehicle + package filters.
 * Backend seeds use rich names ("Executive Sedan", "Premium SUV", "Luxury Sedan",
 * "Multi-Utility Van") while the wizard dropdown uses short names
 * ("Sedan", "SUV", ...). Strict `===` therefore hid every plan.
 * This matches when either normalized string contains the other
 * OR any significant token overlaps (e.g. "Sedan" ↔ "Executive Sedan",
 * "SUV" ↔ "Premium SUV", "Luxury" ↔ "Luxury Sedan"). */
export function normCategory(s?: string) {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function categoryTokens(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function matchPackageCategory(pkgCategory?: string, target?: string): boolean {
  if (!target) return true;
  if (!pkgCategory) return true; // universal plan (no category) applies everywhere
  const a = normCategory(pkgCategory);
  const b = normCategory(target);
  if (!a || !b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const at = new Set(categoryTokens(pkgCategory));
  const bt = new Set(categoryTokens(target));
  for (const t of at) {
    if (bt.has(t)) return true;
  }
  return false;
}

/** Resolve a backend category name (e.g. "Executive Sedan") to the wizard's
 * short dropdown option ("Sedan") while keeping unknown names intact. */
function wizardCategoryFor(name?: string): string {
  if (!name) return '';
  return CATEGORIES.find((c) => matchPackageCategory(name, c)) ?? name;
}

/** Load vehicle categories once so raw category IDs from vehicles can be mapped
 * back to their human-readable names for filtering, labels and package matching. */
function useVehicleCategoryNames() {
  const { data: rows = [] } = useQuery({
    queryKey: ['lookup', 'vehicle-categories'],
    queryFn: () =>
      api<any[]>('/vehicle-categories').then((r: any) => (Array.isArray(r) ? r : r?.data ?? [])),
  });
  const byId = new Map<string, string>(
    rows.map((c: any) => [String(c._id), String(c.name || c.code || '')]),
  );
  return (categoryId?: string) => (categoryId ? byId.get(String(categoryId)) || '' : '');
}

interface VehicleOption {
  _id: string;
  registrationNumber: string;
  model?: string;
  categoryId?: string;
  assetClass?: string;
  status: string;
}

export function VehicleSection({ wizard }: { wizard: WizardApi }) {
  const can = useCan();
  const { state, patch } = wizard;
  const [showAllVehicles, setShowAllVehicles] = useState(false);

  const { data: allVehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: ['lookup', 'vehicles'],
    queryFn: () =>
      api<{ success: boolean; data: VehicleOption[] }>('/vehicles?page=1&limit=200').then(
        (r) => r.data ?? [],
      ),
    enabled: can('vehicles.view'),
  });
  const categoryNameFor = useVehicleCategoryNames();

  const matchCategory = (catId?: string, target?: string) => {
    if (!target) return true;
    if (!catId) return false;
    const resolved = categoryNameFor(catId);
    if (resolved) return matchPackageCategory(resolved, target);
    const c1 = catId.toLowerCase().replace(/[^a-z0-9]/g, '');
    const c2 = target.toLowerCase().replace(/[^a-z0-9]/g, '');
    return c1.includes(c2) || c2.includes(c1);
  };

  const filteredBase = allVehicles.filter(
    (v) => !state.vehicleCategory || matchCategory(v.categoryId, state.vehicleCategory),
  );

  const isAvailableStatus = (s?: string) => (s || '').toLowerCase() === 'available';

  // Available-only: status must read Available AND the vehicle must be free in
  // the selected trip window (live /availability/check). Reserved / Assigned /
  // On Trip vehicles are hidden to avoid confusion — "Show all fleet" reveals
  // everything if dispatch ever needs it.
  const estHrsNum = Number(state.estimatedHours) || undefined;
  const { availableIds, pending: checkingAvail } = useVehicleAvailability(
    filteredBase.map((v) => v._id),
    state.scheduledAt,
    estHrsNum,
    can('bookings.create'),
  );

  const freeCount = filteredBase.filter(
    (v) => isAvailableStatus(v.status) && (!state.scheduledAt || checkingAvail || availableIds.has(v._id)),
  ).length;

  const filtered = showAllVehicles
    ? allVehicles
    : filteredBase.filter(
        (v) =>
          v._id === state.vehicleId ||
          (isAvailableStatus(v.status) && (!state.scheduledAt || checkingAvail || availableIds.has(v._id))),
      );

  const selectedVehicle =
    filtered.find((v) => v._id === state.vehicleId) ??
    allVehicles.find((v) => v._id === state.vehicleId);

  const availNote = !state.scheduledAt
    ? `${freeCount} Available in this category — pick a trip time to verify live`
    : checkingAvail
      ? 'Checking live availability…'
      : `${freeCount} of ${filteredBase.length} Available & free for ${new Date(state.scheduledAt).toLocaleString()}`;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-cat" className="field-label">Vehicle category</label>
          <Select
            id="bw-cat"
            value={state.vehicleCategory}
            onChange={(v) => {
              patch({
                vehicleCategory: v,
                packageId: '',
                assetClass: classFromCategory(v),
                rateCardId: '',
                rateUnit: '',
                units: '',
              });
              if (state.vehicleId) {
                const ok = allVehicles.some(
                  (veh) => veh._id === state.vehicleId && matchCategory(veh.categoryId, v),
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
          <div className="flex items-center justify-between">
            <span className="field-label mb-0">
              Vehicle (optional — dispatcher can assign later)
              {selectedVehicle && (
                <span className="ml-2">
                  <span className={selectedVehicle.status === 'Available' ? 'text-ok font-semibold' : 'text-danger font-semibold'}>
                    {selectedVehicle.status}
                  </span>
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => setShowAllVehicles((v) => !v)}
              className="text-xs font-semibold text-brand-700 hover:underline"
            >
              {showAllVehicles ? 'Filter by category' : 'Show all fleet'}
            </button>
          </div>
          {loadingVehicles ? (
            <p className="py-2 text-sm text-ink-mute">Loading vehicles…</p>
          ) : filtered.length === 0 ? (
            <div className="mt-1 flex items-center justify-between rounded-md border border-line bg-[#f7f9f8] px-3 py-2.5 text-sm">
              <span className="text-ink-mute">
                {filteredBase.length === 0
                  ? `No vehicles in ${state.vehicleCategory || 'this category'}`
                  : `No Available vehicles free for the selected time — Reserved / Assigned / On Trip are hidden`}
              </span>
              <button
                type="button"
                onClick={() => setShowAllVehicles(true)}
                className="ml-2 font-semibold text-brand-700 hover:underline text-xs"
              >
                View all {allVehicles.length} vehicles
              </button>
            </div>
          ) : (
            <div className="mt-1">
              {availNote && !showAllVehicles && (
                <p className="mb-1 text-xs font-medium text-ink-soft" aria-live="polite">{availNote}</p>
              )}
              <Combobox
                label="Vehicle"
                value={state.vehicleId}
                onChange={(v) => {
                  const picked = allVehicles.find((veh) => veh._id === v);
                  const pickedCategoryName = categoryNameFor(picked?.categoryId);
                  const pickedCategory = wizardCategoryFor(pickedCategoryName) || state.vehicleCategory;
                  const pickedClass = picked?.assetClass || classFromCategory(pickedCategoryName || pickedCategory);
                  if (
                    picked?.categoryId &&
                    state.vehicleCategory &&
                    pickedCategoryName &&
                    !matchPackageCategory(pickedCategoryName, state.vehicleCategory)
                  ) {
                    // Vehicle belongs to a different family (e.g. picked SUV while
                    // dropdown says Sedan) — follow the vehicle so its plans/prices show.
                    patch({ vehicleId: v, vehicleCategory: pickedCategory, assetClass: pickedClass, packageId: '' });
                  } else {
                    patch({ vehicleId: v, ...(pickedClass ? { assetClass: pickedClass } : {}) });
                  }
                }}
                placeholder={`Choose from ${filtered.length} Available ${showAllVehicles ? 'fleet' : state.vehicleCategory} vehicle(s)`}
                options={filtered.map((v) => ({
                  value: v._id,
                  label: `${v.registrationNumber}${v.model ? ` · ${v.model}` : ''}${v.categoryId ? ` (${categoryNameFor(v.categoryId) || v.categoryId})` : ''} · ${v.status}`,
                }))}
              />
            </div>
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
  const { activeBranchId } = useBranchStore();
  const { data: packages, isLoading } = usePackages(activeBranchId);
  const { data: rateCards = [] } = useQuery({
    queryKey: ['rate-cards', activeBranchId],
    queryFn: () =>
      api<any[]>(
        `/rate-cards${activeBranchId && activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : ''}`,
      ),
  });
  const relevantCards = (rateCards as any[]).filter(
    (c) => c.active !== false && c.assetClass === state.assetClass,
  );
  const selectedCard = (rateCards as any[]).find((c) => c._id === state.rateCardId) ?? null;

  const selectPackage = (id: string) => {
    patch({
      packageId: state.packageId === id ? '' : id,
      rateCardId: '',
      rateUnit: '',
      units: '',
    });
  };

  const selectRateCard = (card: any) => {
    if (state.rateCardId === card._id) {
      patch({ rateCardId: '', rateUnit: '', units: '' });
      return;
    }
    const firstRule = card.rules?.[0];
    patch({
      rateCardId: card._id,
      assetClass: card.assetClass,
      packageId: '',
      rateUnit: firstRule?.unit ?? '',
      units: String(firstRule?.minUnits || 1),
    });
  };

  // Selected vehicle's real family (e.g. "Sedan" from "Nexon EV (Sedan)").
  // Packages must follow the VEHICLE when one is picked, not just the dropdown.
  const { data: allVehicles = [] } = useQuery({
    queryKey: ['lookup', 'vehicles'],
    queryFn: () =>
      api<{ success: boolean; data: VehicleOption[] }>('/vehicles?page=1&limit=200').then(
        (r) => r.data ?? [],
      ),
  });
  const categoryNameFor = useVehicleCategoryNames();
  const selectedVehicleCategory = categoryNameFor(
    allVehicles.find((v) => v._id === state.vehicleId)?.categoryId,
  );

  const targets = [state.vehicleCategory, selectedVehicleCategory].filter(Boolean);
  const { data: catalogue } = useServiceOfferings();
  const offerings = catalogue?.offerings ?? [];
  const enabledPackages = ((packages as any[]) ?? []).filter((p: any) => p.active !== false);
  const matchesChosenService = (p: any) => {
    if (state.rentalModel && p.rentalModel && p.rentalModel !== state.rentalModel) return false;
    if (state.tripType && p.rentalModel && p.tripType) {
      const pkgTrip = resolvePackageTripType(offerings, p.tripType);
      if (pkgTrip && pkgTrip !== resolvePackageTripType(offerings, state.tripType)) return false;
    }
    return true;
  };
  const all = enabledPackages.filter(
    (p: any) => matchesChosenService(p) && (offerings.length ? packageBookability(p, offerings).bookable : true),
  );
  const relevant =
    targets.length === 0
      ? all
      : all.filter((p: any) => targets.some((t) => matchPackageCategory(p.vehicleCategory, t)));

  const selectedPkg = (enabledPackages as any[]).find((p: any) => p._id === state.packageId) ?? null;
  const selectedBookable = !selectedPkg || !offerings.length || packageBookability(selectedPkg, offerings).bookable;
  const staleSelection =
    Boolean(state.packageId && selectedPkg) &&
    ((targets.length > 0 && !targets.some((t) => matchPackageCategory(selectedPkg.vehicleCategory, t))) ||
      !selectedBookable ||
      !matchesChosenService(selectedPkg));
  // If a stale plan is selected (e.g. category switched), drop it so pricing
  // never quotes against the wrong family.
  useEffect(() => {
    if (staleSelection) patch({ packageId: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleSelection]);

  const scopeLabel = selectedVehicleCategory || state.vehicleCategory || 'All categories';

  return (
    <div>
      <span className="field-label">
        Package {relevant.length > 0 ? `(${relevant.length} for ${scopeLabel})` : '(none for this category — quote uses ad-hoc pricing)'}
      </span>
      {selectedPkg && (
        <p className="mt-1 text-sm font-semibold text-brand-700">
          Selected: {selectedPkg.name} · {selectedPkg.hours}h · {selectedPkg.km}km · ₹
          {Number(selectedPkg.basePrice ?? 0).toLocaleString()} base
          {state.packageId && (
            <button
              type="button"
              onClick={() => patch({ packageId: '' })}
              className="ml-2 text-xs font-semibold text-ink-mute hover:underline"
            >
              Clear
            </button>
          )}
        </p>
      )}
      {isLoading ? (
        <p className="text-sm text-ink-mute">Loading packages…</p>
      ) : (
        <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {relevant.map((p: any) => (
            <button
              key={p._id}
              type="button"
              aria-pressed={state.packageId === p._id}
              onClick={() => selectPackage(p._id)}
              className={
                state.packageId === p._id
                  ? 'rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                  : 'rounded-lg border border-line bg-surface p-3 text-left hover:border-brand-500'
              }
            >
              <span className="block text-sm font-bold text-ink">{p.name}</span>
              <span className="mt-0.5 block text-xs text-ink-soft">
                {p.vehicleCategory ? `${p.vehicleCategory} · ` : ''}
                {p.hours}h · {p.km}km · ₹{Number(p.basePrice ?? 0).toLocaleString()} base
              </span>
              <span className="mt-0.5 block text-xs font-semibold text-brand-700">
                + ₹{Number(p.extraKmRate ?? 0)}/km extra · ₹{Number(p.extraHourRate ?? 0)}/hr extra
                {p.driverPerDay ? ` · driver ₹${Number(p.driverPerDay).toLocaleString()}/day` : ''}
              </span>
            </button>
          ))}
          {relevant.length === 0 && (
            <p className="text-sm text-ink-mute">
              No packages for {scopeLabel} — continue without one
              {all.length > 0 ? ` or pick from all ${all.length} plans below.` : '.'}
            </p>
          )}
        </div>
      )}
      {relevant.length === 0 && all.length > 0 && !isLoading && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {all.slice(0, 6).map((p: any) => (
            <button
              key={p._id}
              type="button"
              aria-pressed={state.packageId === p._id}
              onClick={() => selectPackage(p._id)}
              className={
                state.packageId === p._id
                  ? 'rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                  : 'rounded-lg border border-dashed border-line bg-surface p-3 text-left hover:border-brand-500'
              }
            >
              <span className="block text-sm font-bold text-ink">{p.name}</span>
              <span className="mt-0.5 block text-xs text-ink-soft">
                {p.vehicleCategory ? `${p.vehicleCategory} · ` : ''}
                {p.hours}h · {p.km}km · ₹{Number(p.basePrice ?? 0).toLocaleString()} base
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <span className="field-label">
          Rate card {relevantCards.length > 0 ? `(${relevantCards.length} for ${state.assetClass})` : `(none for ${state.assetClass})`}
        </span>
        <p className="mt-0.5 text-xs text-ink-mute">
          A rate card prices by hour, day, month, km, ton, lift or trip and overrides package pricing.
        </p>
        {relevantCards.length === 0 ? (
          <p className="mt-1 text-sm text-ink-mute">
            No rate card for this class — use a package or ad-hoc pricing, or create one under Fleet → Rate Cards.
          </p>
        ) : (
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {relevantCards.map((card: any) => (
              <button
                key={card._id}
                type="button"
                aria-pressed={state.rateCardId === card._id}
                onClick={() => selectRateCard(card)}
                className={
                  state.rateCardId === card._id
                    ? 'rounded-lg border-2 border-brand-600 bg-brand-50 p-3 text-left'
                    : 'rounded-lg border border-line bg-surface p-3 text-left hover:border-brand-500'
                }
              >
                <span className="block text-sm font-bold text-ink">{card.name}</span>
                <span className="mt-0.5 block text-xs text-ink-soft">
                  {(card.rules ?? []).map((r: any) => r.unit).join(' · ')}
                  {card.branchId ? ' · branch-specific' : ' · workspace default'}
                </span>
              </button>
            ))}
          </div>
        )}

        {selectedCard && (
          <div className="mt-3 rounded-lg border border-line bg-[#f7f9f8] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-ink-mute">Pricing unit</span>
              {(selectedCard.rules ?? []).map((r: any) => (
                <button
                  key={r.unit}
                  type="button"
                  aria-pressed={state.rateUnit === r.unit}
                  onClick={() => patch({ rateUnit: r.unit, units: String(r.minUnits || 1) })}
                  className={
                    state.rateUnit === r.unit
                      ? 'rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white'
                      : 'rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink-soft'
                  }
                >
                  {r.unit} · ₹{Number(r.baseRate || 0).toLocaleString()}
                </button>
              ))}
            </div>
            <div className="mt-2 max-w-[180px]">
              <label htmlFor="bw-units" className="field-label">
                Units ({state.rateUnit || 'unit'})
              </label>
              <Input
                id="bw-units"
                type="number"
                min={0}
                value={state.units}
                onChange={(e) => patch({ units: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
