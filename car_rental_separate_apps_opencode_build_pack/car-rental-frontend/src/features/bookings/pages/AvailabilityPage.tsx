import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Combobox } from '@/shared/components/ui/Combobox';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { Badge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';
import { AvailabilityChecker } from '@/features/bookings/components/AvailabilityChecker';
import { TimeRangeSelector, getRange, type Preset } from '@/features/bookings/components/TimeRangeSelector';
import { DriverSchedulePanel } from '@/features/bookings/components/DriverSchedulePanel';
import { VehicleSchedulePanel } from '@/features/bookings/components/VehicleSchedulePanel';
import { useAvailabilityDashboard } from '@/features/bookings/hooks/useBookings';

type Tab = 'drivers' | 'vehicles' | 'checker';

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'drivers', label: 'Driver Availability', icon: '🧑✈️' },
  { key: 'vehicles', label: 'Vehicle Availability', icon: '🚗' },
  { key: 'checker', label: 'Slot Checker', icon: '🔍' },
];

function driverStatusTone(s: string): 'ok' | 'danger' | 'warning' | 'info' | 'neutral' {
  if (s === 'Available') return 'ok';
  if (['Assigned', 'On Duty'].includes(s)) return 'info';
  if (['Off Duty', 'On Leave', 'Leave'].includes(s)) return 'warning';
  if (s === 'Inactive') return 'danger';
  return 'neutral';
}

function vehicleStatusTone(s: string): 'ok' | 'danger' | 'warning' | 'info' | 'neutral' {
  if (s === 'Available') return 'ok';
  if (['On Trip', 'Reserved', 'Assigned'].includes(s)) return 'info';
  if (s === 'Maintenance') return 'warning';
  if (['Inactive', 'Retired'].includes(s)) return 'danger';
  return 'neutral';
}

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

export function AvailabilityPage() {
  const can = useCan();
  const [tab, setTab] = useState<Tab>('drivers');
  const [preset, setPreset] = useState<Preset>('next7');
  const [search, setSearch] = useState('');
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  // Slot checker state
  const [checkVehicleId, setCheckVehicleId] = useState('');
  const [checkDriverId, setCheckDriverId] = useState('');
  const [when, setWhen] = useState('');

  const { activeBranchId } = useBranchStore();

  const range = useMemo(() => getRange(preset), [preset]);
  const fromISO = range.from.toISOString();
  const toISO = range.to.toISOString();

  const { data: dashboard, isLoading } = useAvailabilityDashboard(
    fromISO,
    toISO,
    activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
  );

  // Vehicles & drivers for slot checker tab
  const { data: vehicles } = useQuery({
    queryKey: ['lookup', 'vehicles', activeBranchId],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; registrationNumber: string }[] }>(
        `/vehicles?page=1&limit=100${activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : ''}`,
      ).then((r) => r.data),
    enabled: can('vehicles.view') && tab === 'checker',
  });
  const { data: drivers } = useQuery({
    queryKey: ['lookup', 'drivers', activeBranchId],
    queryFn: () =>
      api<{ _id: string; name: string }[]>(
        `/drivers${activeBranchId && activeBranchId !== 'all' ? `?branchId=${activeBranchId}` : ''}`,
      ),
    enabled: can('drivers.view') && tab === 'checker',
  });

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  // Compute max hours in the period for load bars
  const periodDays = Math.max(1, Math.ceil((range.to.getTime() - range.from.getTime()) / 86400000));
  const maxDriverHours = periodDays * 12; // assume 12 working hours/day

  // Filter drivers/vehicles by search
  const filteredDrivers = useMemo(() => {
    if (!dashboard?.drivers) return [];
    const q = search.toLowerCase().trim();
    if (!q) return dashboard.drivers;
    return dashboard.drivers.filter((d: any) =>
      d.name?.toLowerCase().includes(q) || d.phone?.includes(q)
    );
  }, [dashboard?.drivers, search]);

  const filteredVehicles = useMemo(() => {
    if (!dashboard?.vehicles) return [];
    const q = search.toLowerCase().trim();
    if (!q) return dashboard.vehicles;
    return dashboard.vehicles.filter((v: any) =>
      v.registrationNumber?.toLowerCase().includes(q) ||
      v.make?.toLowerCase().includes(q) ||
      v.model?.toLowerCase().includes(q)
    );
  }, [dashboard?.vehicles, search]);

  const selectedDriver = selectedDriverId ? dashboard?.drivers?.find((d: any) => d._id === selectedDriverId) : null;
  const selectedVehicle = selectedVehicleId ? dashboard?.vehicles?.find((v: any) => v._id === selectedVehicleId) : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Availability" description="Fleet & driver schedules, workload, and slot conflict checking." />

      {/* Tab bar */}
      <div className="flex items-center gap-2 p-1.5 bg-slate-100/90 border border-line rounded-xl w-fit">
        {TABS.map((t) => {
          const isActive = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => { setTab(t.key); setSearch(''); setSelectedDriverId(null); setSelectedVehicleId(null); }}
              className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 ${
                isActive
                  ? 'bg-white text-brand-700 shadow-xs ring-1 ring-black/5'
                  : 'text-ink-mute hover:text-ink hover:bg-slate-200/50'
              }`}
            >
              <span>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* ──────── Driver Availability Tab ──────── */}
      {tab === 'drivers' && (
        <div className="space-y-4">
          {/* Controls row */}
          <div className="flex flex-wrap items-center gap-3">
            <TimeRangeSelector value={preset} onChange={setPreset} />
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
            <p className="text-xs text-ink-mute py-8 text-center">Loading driver schedules…</p>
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
                            <Badge tone={driverStatusTone(d.status)}>{d.status}</Badge>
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
                    {filteredDrivers.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-xs text-ink-mute">No drivers found.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {selectedDriver && (
                <DriverSchedulePanel driver={selectedDriver} onClose={() => setSelectedDriverId(null)} />
              )}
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
            <p className="text-xs text-ink-mute py-8 text-center">Loading vehicle schedules…</p>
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
                    {filteredVehicles.map((v: any) => (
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
                          <Badge tone={vehicleStatusTone(v.status)}>{v.status}</Badge>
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
                    ))}
                    {filteredVehicles.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-xs text-ink-mute">No vehicles found.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {selectedVehicle && (
                <VehicleSchedulePanel vehicle={selectedVehicle} onClose={() => setSelectedVehicleId(null)} />
              )}
            </Card>
          )}
        </div>
      )}

      {/* ──────── Slot Checker Tab ──────── */}
      {tab === 'checker' && (
        <Card>
          <CardTitle>Check a slot</CardTitle>
          <CardDescription>Same server check the booking flow uses — conflicts, maintenance and branch scope included.</CardDescription>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <span className="field-label">Vehicle</span>
              <Combobox
                label="Vehicle"
                value={checkVehicleId}
                onChange={setCheckVehicleId}
                placeholder="Any vehicle"
                options={(vehicles ?? []).map((v) => ({ value: v._id, label: v.registrationNumber }))}
              />
            </div>
            <div>
              <span className="field-label">Driver</span>
              <Combobox
                label="Driver"
                value={checkDriverId}
                onChange={setCheckDriverId}
                placeholder="Any driver"
                options={(drivers ?? []).map((d) => ({ value: d._id, label: d.name }))}
              />
            </div>
            <div>
              <span className="field-label">When</span>
              <DateTimePicker id="av-when" value={when} onChange={setWhen} />
            </div>
          </div>
          <div className="mt-4">
            <AvailabilityChecker
              vehicleId={checkVehicleId}
              driverId={checkDriverId}
              scheduledAt={when}
            />
          </div>
        </Card>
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
