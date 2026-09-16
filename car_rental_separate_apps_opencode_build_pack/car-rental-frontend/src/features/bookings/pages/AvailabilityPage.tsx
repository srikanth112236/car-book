import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Icon } from '@/shared/components/ui/Icon';
import { TableSkeleton } from '@/shared/components/feedback/Skeleton';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';
import { TimeRangeSelector, getRange, type Preset } from '@/features/bookings/components/TimeRangeSelector';
import { DriverSchedulePanel } from '@/features/bookings/components/DriverSchedulePanel';
import { VehicleSchedulePanel } from '@/features/bookings/components/VehicleSchedulePanel';
import { AvailabilitySearch } from '@/features/bookings/components/AvailabilitySearch';
import { DayTimeline, DaySheetModal, describeTripState, tripStateLabel, type DaySheetRow, type TimelineItem } from '@/features/bookings/components/DayTimeline';
import { useAvailabilityDashboard } from '@/features/bookings/hooks/useBookings';

type Tab = 'search' | 'timeline' | 'drivers' | 'vehicles';

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'search', label: 'Search & book', icon: 'search' },
  { key: 'timeline', label: 'Timeline', icon: 'reports' },
  { key: 'drivers', label: 'Drivers', icon: 'crm' },
  { key: 'vehicles', label: 'Vehicles', icon: 'fleet' },
];

const isDriverBusy = (s: string) => ['Assigned', 'On Duty'].includes(s);
const isDriverOff = (s: string) => ['Off Duty', 'On Leave', 'Leave'].includes(s);
const isVehicleBusy = (s: string) => ['On Trip', 'Reserved', 'Assigned'].includes(s);
const isVehicleDown = (s: string) => ['Inactive', 'Retired'].includes(s);

function LoadBar({ hours, maxHours }: { hours: number; maxHours: number }) {
  const pct = maxHours > 0 ? Math.min(100, Math.round((hours / maxHours) * 100)) : 0;
  const color = pct > 80 ? 'bg-danger' : pct > 50 ? 'bg-warning' : 'bg-ok';
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-20 rounded-full bg-line overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[10px] text-ink-mute font-medium">{hours}h</span>
    </div>
  );
}

const toISODate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export function AvailabilityPage() {
  const can = useCan();
  const [tab, setTab] = useState<Tab>('search');
  const [preset, setPreset] = useState<Preset>('next7');
  const [search, setSearch] = useState('');
  const [driverChip, setDriverChip] = useState('all');
  const [vehicleChip, setVehicleChip] = useState('all');
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  // Timeline state
  const [tlKind, setTlKind] = useState<'vehicles' | 'drivers'>('vehicles');
  const [tlZoom, setTlZoom] = useState<'day' | 'full'>('day');
  const [tlDay, setTlDay] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [sheetOpen, setSheetOpen] = useState(false);

  const { activeBranchId } = useBranchStore();

  const range = useMemo(() => getRange(preset), [preset]);
  const fromISO = range.from.toISOString();
  const toISO = range.to.toISOString();

  const { data: dashboard, isLoading } = useAvailabilityDashboard(
    fromISO,
    toISO,
    activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
  );

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  // Compute max hours in the period for load bars
  const periodDays = Math.max(1, Math.ceil((range.to.getTime() - range.from.getTime()) / 86400000));
  const maxDriverHours = periodDays * 12; // assume 12 working hours/day

  // Attention strip: expiring licenses + maintenance fleet
  const licenseRisk = (dashboard?.drivers ?? []).filter(
    (d: any) => d.licenseExpiry && new Date(d.licenseExpiry).getTime() < Date.now() + 30 * 86400000,
  ).length;
  const maintCount = (dashboard?.vehicles ?? []).filter((v: any) => v.status === 'Maintenance').length;

  // Filter drivers/vehicles by search + status chips
  const filteredDrivers = useMemo(() => {
    let list = dashboard?.drivers ?? [];
    const q = search.toLowerCase().trim();
    if (q) list = list.filter((d: any) => d.name?.toLowerCase().includes(q) || d.phone?.includes(q));
    if (driverChip === 'avail') list = list.filter((d: any) => d.status === 'Available');
    else if (driverChip === 'busy') list = list.filter((d: any) => isDriverBusy(d.status));
    else if (driverChip === 'off') list = list.filter((d: any) => isDriverOff(d.status));
    else if (driverChip === 'inactive') list = list.filter((d: any) => d.status === 'Inactive');
    return list;
  }, [dashboard?.drivers, search, driverChip]);

  const filteredVehicles = useMemo(() => {
    let list = dashboard?.vehicles ?? [];
    const q = search.toLowerCase().trim();
    if (q) {
      list = list.filter((v: any) =>
        v.registrationNumber?.toLowerCase().includes(q) ||
        v.make?.toLowerCase().includes(q) ||
        v.model?.toLowerCase().includes(q)
      );
    }
    if (vehicleChip === 'avail') list = list.filter((v: any) => v.status === 'Available');
    else if (vehicleChip === 'busy') list = list.filter((v: any) => isVehicleBusy(v.status));
    else if (vehicleChip === 'maint') list = list.filter((v: any) => v.status === 'Maintenance');
    else if (vehicleChip === 'inactive') list = list.filter((v: any) => isVehicleDown(v.status));
    return list;
  }, [dashboard?.vehicles, search, vehicleChip]);

  const selectedDriver = selectedDriverId ? dashboard?.drivers?.find((d: any) => d._id === selectedDriverId) : null;
  const selectedVehicle = selectedVehicleId ? dashboard?.vehicles?.find((v: any) => v._id === selectedVehicleId) : null;

  // Timeline items (normalized) + day sheet rows
  const tlItems: TimelineItem[] = useMemo(() => {
    const routeOf = (t: any) => [t?.pickup, t?.drop || t?.dropoff].filter(Boolean).join(' → ') || '—';
    if (tlKind === 'vehicles') {
      return ((dashboard?.vehicles ?? []) as any[]).map((v) => ({
        _id: v._id,
        label: v.registrationNumber,
        sub: [v.make, v.model].filter(Boolean).join(' '),
        status: v.status,
        bookings: (v.bookings ?? []).map((b: any) => ({
          bookingId: b.bookingId,
          bookingNumber: b.bookingNumber,
          status: b.status,
          scheduledAt: b.scheduledAt,
          estimatedHours: b.estimatedHours,
          route: routeOf(b.trip),
          peer: b.driverName,
        })),
      }));
    }
    return ((dashboard?.drivers ?? []) as any[]).map((d) => ({
      _id: d._id,
      label: d.name,
      sub: d.phone,
      status: d.status,
      bookings: (d.bookings ?? []).map((b: any) => ({
        bookingId: b.bookingId,
        bookingNumber: b.bookingNumber,
        status: b.status,
        scheduledAt: b.scheduledAt,
        estimatedHours: b.estimatedHours,
        route: routeOf(b.trip),
        peer: b.vehicleReg,
      })),
    }));
  }, [dashboard, tlKind]);

  const sheetRows: DaySheetRow[] = useMemo(() => {
    const start = new Date(tlDay);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    const fmt = (iso: string) =>
      new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    const rows: (DaySheetRow & { t: number })[] = [];
    for (const it of tlItems) {
      for (const b of it.bookings) {
        const s = new Date(b.scheduledAt).getTime();
        if (!Number.isFinite(s) || s < start.getTime() || s >= end.getTime()) continue;
        const e = new Date(s + (Number(b.estimatedHours) || 4) * 3600 * 1000);
        rows.push({
          t: s,
          resource: it.label,
          start: fmt(b.scheduledAt),
          end: fmt(e.toISOString()),
          ref: b.bookingNumber,
          refId: b.bookingId,
          route: b.route || '—',
          status: b.status,
        });
      }
    }
    return rows.sort((a, b) => a.t - b.t).map(({ t: _t, ...r }) => r);
  }, [tlItems, tlDay]);

  const switchTab = (t: Tab) => {
    setTab(t);
    setSearch('');
    setSelectedDriverId(null);
    setSelectedVehicleId(null);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Availability" description="Search a slot and book what's free, day timelines, workload per status. Auto-refreshes every 30s." />

      {/* Attention strip */}
      {(licenseRisk > 0 || maintCount > 0) && (
        <div className="flex flex-wrap gap-2" role="status">
          {licenseRisk > 0 && (
            <button type="button" onClick={() => switchTab('drivers')} className="rounded-full border border-warning/50 bg-warning/10 px-3 py-1.5 text-xs font-bold text-ink hover:underline">
              ⚠ {licenseRisk} driver license(s) expiring within 30 days — review →
            </button>
          )}
          {maintCount > 0 && (
            <button type="button" onClick={() => { switchTab('vehicles'); setVehicleChip('maint'); }} className="rounded-full border border-warning/50 bg-warning/10 px-3 py-1.5 text-xs font-bold text-ink hover:underline">
              🔧 {maintCount} vehicle(s) in maintenance — review →
            </button>
          )}
        </div>
      )}

      {/* Tab bar */}
      <div className="flex items-center gap-2 p-1.5 bg-slate-100/90 border border-line rounded-xl w-fit max-w-full overflow-x-auto">
        {TABS.map((t) => {
          const isActive = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => switchTab(t.key)}
              className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 whitespace-nowrap ${
                isActive
                  ? 'bg-white text-brand-700 shadow-xs ring-1 ring-black/5'
                  : 'text-ink-mute hover:text-ink hover:bg-slate-200/50'
              }`}
            >
              <Icon name={t.icon} className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ──────── Search & book Tab ──────── */}
      {tab === 'search' && (
        <Card>
          <CardTitle>Search date, time & duration — book what is free</CardTitle>
          <CardDescription>Pick a slot, see every free vehicle and driver side by side, pick a combo and book. One screen, no guessing.</CardDescription>
          <div className="mt-4">
            <AvailabilitySearch
              dossierVehicles={(dashboard?.vehicles ?? []) as any[]}
              dossierDrivers={(dashboard?.drivers ?? []) as any[]}
            />
          </div>
        </Card>
      )}

      {/* ──────── Timeline Tab ──────── */}
      {tab === 'timeline' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-line/60">
              {(['vehicles', 'drivers'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTlKind(k)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize transition-all ${
                    tlKind === k ? 'bg-white text-brand-700 shadow-xs ring-1 ring-black/5' : 'text-ink-mute hover:text-ink'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-line/60" title="Timeline zoom">
              {(['day', 'full'] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setTlZoom(z)}
                  title={z === 'day' ? '5 AM – 11 PM' : 'Full 24 hours'}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    tlZoom === z ? 'bg-white text-brand-700 shadow-xs ring-1 ring-black/5' : 'text-ink-mute hover:text-ink'
                  }`}
                >
                  {z === 'day' ? 'Day' : '24h'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setTlDay((d) => { const n = new Date(d); n.setDate(n.getDate() - 1); return n; })}>←</Button>              <input
                type="date"
                value={toISODate(tlDay)}
                onChange={(e) => { const d = new Date(`${e.target.value}T00:00:00`); if (!isNaN(d.getTime())) setTlDay(d); }}
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
                aria-label="Timeline day"
              />
              <Button variant="ghost" size="sm" onClick={() => { const d = new Date(); d.setHours(0, 0, 0, 0); setTlDay(d); }}>Today</Button>
              <Button variant="ghost" size="sm" onClick={() => setTlDay((d) => { const n = new Date(d); n.setDate(n.getDate() + 1); return n; })}>→</Button>
            </div>
            <span className="text-xs font-semibold text-ink-soft">
              {tlDay.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setSheetOpen(true)} className="ml-auto">
              🧾 Day sheet (PDF)
            </Button>
          </div>
          {isLoading ? (
            <Card>
              <div className="p-4">
                <TableSkeleton rows={6} />
              </div>
            </Card>
          ) : (
            <DayTimeline
              items={tlItems}
              day={tlDay}
              startHour={tlZoom === 'day' ? 5 : 0}
              endHour={tlZoom === 'day' ? 23 : 24}
              onSelect={(id) => (tlKind === 'vehicles' ? setSelectedVehicleId(id) : setSelectedDriverId(id))}
            />
          )}
          <DaySheetModal
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            dayLabel={tlDay.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            rows={sheetRows}
          />
        </div>
      )}

      {/* ──────── Driver Availability Tab ──────── */}
      {tab === 'drivers' && (
        <div className="space-y-4">
          {/* Controls row */}
          <div className="flex flex-wrap items-center gap-3">
            <TimeRangeSelector value={preset} onChange={setPreset} />
            <div className="flex items-center gap-1.5">
              {[['all', 'All'], ['avail', 'Available'], ['busy', 'On duty'], ['off', 'Off / leave'], ['inactive', 'Inactive']].map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setDriverChip(v)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                    driverChip === v ? 'bg-brand-600 text-white border-brand-600' : 'border-line text-ink-mute hover:text-ink'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <input
              type="text"
              placeholder="Search drivers…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ml-auto w-56 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-mute"
            />
          </div>

          {/* Summary cards */}
          {dashboard && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <SummaryCard label="Total Drivers" value={dashboard.driverSummary.total} icon="👥" />
              <SummaryCard label="Available" value={dashboard.driverSummary.available} icon="🟢" tone="ok" />
              <SummaryCard label="On Duty" value={dashboard.driverSummary.onDuty} icon="🔵" tone="info" />
              <SummaryCard label="Off / Leave" value={dashboard.driverSummary.offDuty} icon="🔴" tone="danger" />
            </div>
          )}

          {/* Driver table */}
          {isLoading ? (
            <Card>
              <div className="p-4">
                <TableSkeleton rows={6} />
              </div>
            </Card>
          ) : filteredDrivers.length === 0 ? (
            <EmptyState
              title="No drivers match"
              description="Try a different status filter or clear the search."
            />
          ) : (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-line text-ink-mute font-semibold uppercase tracking-wider">
                      <th className="py-2.5 px-3">Driver</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-center">Bookings</th>
                      <th className="py-2.5 px-3">Load</th>
                      <th className="py-2.5 px-3 text-center">Vehicles</th>
                      <th className="py-2.5 px-3">Shift</th>
                      <th className="py-2.5 px-3"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50">
                    {filteredDrivers.map((d: any) => {
                      const licenseWarn = d.licenseExpiry && new Date(d.licenseExpiry).getTime() < Date.now() + 30 * 86400000;
                      const trip = describeTripState(d.bookings ?? [], Date.now());
                      const tripLabel = tripStateLabel(trip);
                      return (
                        <tr
                          key={d._id}
                          className={`hover:bg-tint/50 transition cursor-pointer ${
                            selectedDriverId === d._id ? 'bg-brand/5' : ''
                          }`}
                          onClick={() => setSelectedDriverId(selectedDriverId === d._id ? null : d._id)}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-ink">{d.name}</div>
                            <div className="text-ink-mute text-[10px]">{d.phone}</div>
                            {licenseWarn && <div className="text-danger text-[10px] font-semibold">⚠ License expiring</div>}
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusBadge status={d.status} />
                            <div className={`mt-0.5 text-[10px] font-semibold ${trip.kind === 'busy' ? 'text-danger' : trip.kind === 'free' ? 'text-ok' : 'text-ink-mute'}`} title={trip.ref ? `Trip ${trip.ref}` : undefined}>
                              {tripLabel}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className={`text-sm font-bold ${d.bookingCount > 6 ? 'text-danger' : 'text-ink'}`}>
                              {d.bookingCount}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <LoadBar hours={d.totalBookedHours} maxHours={maxDriverHours} />
                          </td>
                          <td className="py-2.5 px-3 text-center text-ink-mute">{d.vehicles.length}</td>
                          <td className="py-2.5 px-3 text-ink-mute">{d.preferredShift || '—'}</td>
                          <td className="py-2.5 px-3 text-right">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline">
                              Schedule {selectedDriverId === d._id ? '▲' : '▼'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ──────── Vehicle Availability Tab ──────── */}
      {tab === 'vehicles' && (
        <div className="space-y-4">
          {/* Controls row */}
          <div className="flex flex-wrap items-center gap-3">
            <TimeRangeSelector value={preset} onChange={setPreset} />
            <div className="flex items-center gap-1.5">
              {[['all', 'All'], ['avail', 'Available'], ['busy', 'On trip'], ['maint', 'Maintenance'], ['inactive', 'Inactive']].map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVehicleChip(v)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                    vehicleChip === v ? 'bg-brand-600 text-white border-brand-600' : 'border-line text-ink-mute hover:text-ink'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <input
              type="text"
              placeholder="Search vehicles…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ml-auto w-56 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-mute"
            />
          </div>

          {/* Summary cards */}
          {dashboard && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <SummaryCard label="Total Vehicles" value={dashboard.vehicleSummary.total} icon="🚗" />
              <SummaryCard label="Available" value={dashboard.vehicleSummary.available} icon="🟢" tone="ok" />
              <SummaryCard label="On Trip" value={dashboard.vehicleSummary.onTrip} icon="🔵" tone="info" />
              <SummaryCard label="Maintenance" value={dashboard.vehicleSummary.maintenance} icon="🔧" tone="warning" />
              <SummaryCard label="Inactive" value={dashboard.vehicleSummary.inactive} icon="🔴" tone="danger" />
            </div>
          )}

          {/* Vehicle table */}
          {isLoading ? (
            <Card>
              <div className="p-4">
                <TableSkeleton rows={6} />
              </div>
            </Card>
          ) : filteredVehicles.length === 0 ? (
            <EmptyState
              title="No vehicles match"
              description="Try a different status filter or clear the search."
            />
          ) : (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-line text-ink-mute font-semibold uppercase tracking-wider">
                      <th className="py-2.5 px-3">Vehicle</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-center">Bookings</th>
                      <th className="py-2.5 px-3">Load</th>
                      <th className="py-2.5 px-3 text-center">Drivers</th>
                      <th className="py-2.5 px-3"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50">
                    {filteredVehicles.map((v: any) => {
                      const trip = describeTripState(v.bookings ?? [], Date.now());
                      const tripLabel = tripStateLabel(trip);
                      return (
                      <tr
                        key={v._id}
                        className={`hover:bg-tint/50 transition cursor-pointer ${
                          selectedVehicleId === v._id ? 'bg-brand/5' : ''
                        }`}
                        onClick={() => setSelectedVehicleId(selectedVehicleId === v._id ? null : v._id)}
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-ink font-mono">{v.registrationNumber}</div>
                          <div className="text-ink-mute text-[10px]">{[v.make, v.model].filter(Boolean).join(' ')}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusBadge status={v.status} />
                          <div className={`mt-0.5 text-[10px] font-semibold ${trip.kind === 'busy' ? 'text-danger' : trip.kind === 'free' ? 'text-ok' : 'text-ink-mute'}`} title={trip.ref ? `Trip ${trip.ref}` : undefined}>
                            {tripLabel}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className="text-sm font-bold text-ink">{v.bookingCount}</span>
                        </td>
                        <td className="py-2.5 px-3">
                          <LoadBar hours={v.totalBookedHours} maxHours={maxDriverHours} />
                        </td>
                        <td className="py-2.5 px-3 text-center text-ink-mute">{v.drivers.length}</td>
                        <td className="py-2.5 px-3 text-right">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline">
                            Schedule {selectedVehicleId === v._id ? '▲' : '▼'}
                          </span>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Dossiers open from tables AND timeline (modals live at page root) */}
      {selectedDriver && (
        <DriverSchedulePanel driver={selectedDriver} onClose={() => setSelectedDriverId(null)} />
      )}
      {selectedVehicle && (
        <VehicleSchedulePanel vehicle={selectedVehicle} onClose={() => setSelectedVehicleId(null)} />
      )}
    </div>
  );
}

/* ── Summary Card ── */
function SummaryCard({ label, value, icon, tone }: { label: string; value: number; icon: string; tone?: 'ok' | 'info' | 'warning' | 'danger' }) {
  const bgMap = {
    ok: 'bg-ok/10 border-ok/30',
    info: 'bg-info/10 border-info/30',
    warning: 'bg-warning/10 border-warning/30',
    danger: 'bg-danger/10 border-danger/30',
  };
  const bg = tone ? bgMap[tone] : 'bg-tint border-line';
  return (
    <div className={`rounded-xl border p-3 ${bg}`}>
      <div className="flex items-center gap-2">
        <span className="text-lg">{icon}</span>
        <div>
          <div className="text-xl font-bold text-ink">{value}</div>
          <div className="text-[10px] font-semibold text-ink-mute uppercase tracking-wider">{label}</div>
        </div>
      </div>
    </div>
  );
}
