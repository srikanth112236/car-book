import { useState, useMemo } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { vehiclesApi } from '@/features/fleet/api/fleet.api';
import { driversApi } from '@/features/drivers/api/drivers.api';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';

export function SalesAvailabilityPage() {
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [search, setSearch] = useState('');

  // Fetch vehicles
  const { data: vehiclesData, isLoading: loadingVehicles } = useQuery({
    queryKey: ['sales', 'vehicles'],
    queryFn: () => vehiclesApi.all(),
  });
  const vehicles = useMemo(() => vehiclesData?.data || [], [vehiclesData]);

  // Fetch drivers
  const { data: drivers = [], isLoading: loadingDrivers } = useQuery({
    queryKey: ['sales', 'drivers'],
    queryFn: () => driversApi.list(),
  });

  // Probe mutation
  const probeMutation = useMutation({
    mutationFn: (params: { vehicleId?: string; driverId?: string; scheduledAt?: string }) =>
      bookingsApi.checkAvailability(params),
  });

  const handleCheck = () => {
    if (!selectedVehicleId && !selectedDriverId) return;
    probeMutation.mutate({
      vehicleId: selectedVehicleId || undefined,
      driverId: selectedDriverId || undefined,
      scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
    });
  };

  // Fleet stats
  const totalVehicles = vehicles.length;
  const availableVehicles = vehicles.filter((v) => v.status === 'Available').length;
  const onTripVehicles = vehicles.filter((v) => v.status === 'OnTrip').length;
  const maintenanceVehicles = vehicles.filter((v) => v.status === 'Maintenance').length;

  // Filtered vehicles list for radar
  const filteredVehicles = useMemo(() => {
    if (!search.trim()) return vehicles;
    const q = search.toLowerCase();
    return vehicles.filter(
      (v) =>
        v.registrationNumber?.toLowerCase().includes(q) ||
        v.make?.toLowerCase().includes(q) ||
        v.model?.toLowerCase().includes(q)
    );
  }, [vehicles, search]);

  return (
    <div className="space-y-6 pb-12">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Fleet & Driver Availability</h1>
          <Badge tone="info">Read Only Radar</Badge>
        </div>
        <p className="text-sm text-ink-mute mt-1">
          Verify vehicle and chauffeur schedules in real-time before confirming reservations or promising dates to clients.
        </p>
      </div>

      {/* Fleet Stats Overview */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="bg-surface p-4 border-l-4 border-l-slate-700">
          <div className="text-xs font-semibold text-ink-mute uppercase">Total Inventory</div>
          <div className="text-2xl font-black text-ink mt-1">{loadingVehicles ? '...' : totalVehicles}</div>
          <div className="text-[11px] text-ink-mute mt-0.5">Active fleet assets</div>
        </Card>

        <Card className="bg-surface p-4 border-l-4 border-l-emerald-600">
          <div className="text-xs font-semibold text-ink-mute uppercase">Available Now</div>
          <div className="text-2xl font-black text-emerald-700 mt-1">{loadingVehicles ? '...' : availableVehicles}</div>
          <div className="text-[11px] text-emerald-800 mt-0.5">Ready for dispatch</div>
        </Card>

        <Card className="bg-surface p-4 border-l-4 border-l-indigo-600">
          <div className="text-xs font-semibold text-ink-mute uppercase">On Active Trip</div>
          <div className="text-2xl font-black text-indigo-700 mt-1">{loadingVehicles ? '...' : onTripVehicles}</div>
          <div className="text-[11px] text-indigo-800 mt-0.5">Currently on road</div>
        </Card>

        <Card className="bg-surface p-4 border-l-4 border-l-amber-600">
          <div className="text-xs font-semibold text-ink-mute uppercase">In Service / Bay</div>
          <div className="text-2xl font-black text-amber-700 mt-1">{loadingVehicles ? '...' : maintenanceVehicles}</div>
          <div className="text-[11px] text-amber-800 mt-0.5">Workshop maintenance</div>
        </Card>
      </div>

      {/* Interactive Reservation Schedule Probe */}
      <Card className="bg-surface border border-line shadow-xs p-5 space-y-4">
        <div className="border-b border-line pb-3">
          <CardTitle className="text-base font-bold text-ink flex items-center gap-2">
            <Icon name="search" className="h-4 w-4 text-brand-600" />
            Schedule Availability Conflict Probe
          </CardTitle>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-ink mb-1">
                Select Vehicle
              </label>
              <select
                value={selectedVehicleId}
                onChange={(e) => setSelectedVehicleId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">-- Choose Vehicle --</option>
                {vehicles.map((v) => (
                  <option key={v._id} value={v._id}>
                    {v.registrationNumber} ({v.make} {v.model} - {v.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink mb-1">
                Select Chauffeur (Optional)
              </label>
              <select
                value={selectedDriverId}
                onChange={(e) => setSelectedDriverId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">-- Choose Chauffeur --</option>
                {drivers.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name} ({d.city || 'Hub'} - {d.status || 'Available'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink mb-1">
                Proposed Trip Date & Time
              </label>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="primary"
              size="sm"
              disabled={(!selectedVehicleId && !selectedDriverId) || probeMutation.isPending}
              onClick={handleCheck}
            >
              {probeMutation.isPending ? 'Checking System...' : 'Test Availability Now'}
            </Button>
            {probeMutation.data && (
              <Button variant="ghost" size="sm" onClick={() => probeMutation.reset()}>
                Reset Probe
              </Button>
            )}
          </div>

          {/* Probe Results Display */}
          {probeMutation.data && (
            <div
              className={`p-4 rounded-lg border ${
                probeMutation.data.available
                  ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                  : 'bg-rose-50/80 border-rose-300 text-rose-950'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="text-lg">
                  {probeMutation.data.available ? '✅' : '⚠️'}
                </span>
                <span className="font-bold text-sm">
                  {probeMutation.data.available
                    ? 'Guaranteed Available! No conflicting reservations or maintenance bookings found.'
                    : 'Schedule Conflict Detected! Resource is allocated or unavailable during this window.'}
                </span>
              </div>

              {!probeMutation.data.available && probeMutation.data.conflicts && (
                <ul className="mt-2 space-y-1 text-xs">
                  {probeMutation.data.conflicts.map((c: any, i: number) => (
                    <li key={i} className="font-semibold text-rose-700">
                      • {c.resource}: {c.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Fleet Live Radar Table */}
      <Card className="p-0 overflow-hidden">
        <div className="p-4 border-b border-line flex flex-col sm:flex-row justify-between items-center gap-3">
          <div>
            <h3 className="font-bold text-sm text-ink">Live Fleet Status Radar</h3>
            <p className="text-xs text-ink-mute">Real-time occupancy status across all active vehicles</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Icon name="search" className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-mute" />
            <input
              type="text"
              placeholder="Search vehicles..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Registration Plate</th>
                <th className="px-4 py-3">Make & Model</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Seating</th>
                <th className="px-4 py-3">Transmission</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {filteredVehicles.map((v) => (
                <tr key={v._id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-bold font-mono text-ink text-sm">
                    {v.registrationNumber}
                  </td>
                  <td className="px-4 py-3 font-medium text-ink">
                    {v.make} {v.model}
                  </td>
                  <td className="px-4 py-3 text-ink-mute">
                    {(v as any).category?.name || v.categoryId || 'Sedan'}
                  </td>
                  <td className="px-4 py-3 text-ink-mute">{v.seats || 4} Seater</td>
                  <td className="px-4 py-3 text-ink-mute">{v.transmission || 'Manual'}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={v.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
export default SalesAvailabilityPage;
