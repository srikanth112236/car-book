import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { vehiclesApi } from '@/features/fleet/api/fleet.api';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Vehicle } from '@/features/fleet/types';

export function SalesVehiclesPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);

  const { data: vehicleData, isLoading, refetch } = useQuery({
    queryKey: ['sales', 'vehicles'],
    queryFn: () => vehiclesApi.all(),
  });

  const vehicles = useMemo(() => vehicleData?.data || [], [vehicleData]);

  // Client filtering
  const filtered = useMemo(() => {
    return vehicles.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const reg = (v.registrationNumber || '').toLowerCase();
        const make = (v.make || '').toLowerCase();
        const model = (v.model || '').toLowerCase();
        const variant = (v.variant || '').toLowerCase();
        if (!reg.includes(q) && !make.includes(q) && !model.includes(q) && !variant.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [vehicles, search, statusFilter]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Fleet Inventory & Specs</h1>
            <Badge tone="info">Read Only</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Browse complete fleet vehicle specifications, seating capacities, fuel types, and live availability statuses.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filter toolbar */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
            <input
              type="text"
              placeholder="Search by registration number, make, model, variant..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="Available">Available</option>
              <option value="OnTrip">On Trip</option>
              <option value="Reserved">Reserved</option>
              <option value="Maintenance">Maintenance</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Vehicles Grid / Table */}
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Vehicle / Registration</th>
                <th className="px-4 py-3">Make & Model</th>
                <th className="px-4 py-3">Capacity & Transmission</th>
                <th className="px-4 py-3">Fuel & Specs</th>
                <th className="px-4 py-3">Odometer</th>
                <th className="px-4 py-3">Operational Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-ink-mute">
                    Loading fleet inventory...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-ink-mute">
                    <Icon name="fleet" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No vehicles found matching filters.
                  </td>
                </tr>
              ) : (
                filtered.map((v) => (
                  <tr
                    key={v._id}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    onClick={() => setSelectedVehicle(v)}
                  >
                    <td className="px-4 py-3 font-semibold">
                      <div className="font-bold text-ink text-sm tracking-wide">
                        {v.registrationNumber}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        {v.color || 'Standard Color'} · {v.year || 2024}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">
                        {v.make} {v.model}
                      </div>
                      <div className="text-[11px] text-ink-mute">{v.variant || 'Standard'}</div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-ink">
                        👥 {v.seats || 4} Seater
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        ⚙️ {v.transmission || 'Manual'} · 🧳 {v.luggageCapacity || 2} Bags
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                        ⛽ {v.fuelType || 'Petrol / Diesel'}
                      </span>
                    </td>

                    <td className="px-4 py-3 font-medium text-ink">
                      {(v.currentKm || 0).toLocaleString()} km
                    </td>

                    <td className="px-4 py-3">
                      <StatusBadge status={v.status} />
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedVehicle(v);
                        }}
                      >
                        Specs
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Vehicle Specs In-Depth Modal */}
      {selectedVehicle && (
        <Modal
          open={!!selectedVehicle}
          onClose={() => setSelectedVehicle(null)}
          title={`Vehicle Specification Card: ${selectedVehicle.registrationNumber}`}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">
                  {selectedVehicle.make} {selectedVehicle.model} ({selectedVehicle.year || '2024'})
                </h4>
                <p className="text-xs text-ink-mute">
                  Plate: {selectedVehicle.registrationNumber} · {selectedVehicle.variant || 'Variant'}
                </p>
              </div>
              <StatusBadge status={selectedVehicle.status} />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Seating Capacity</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedVehicle.seats || 4} Passengers</span>
              </div>
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Luggage Capacity</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedVehicle.luggageCapacity || 2} Large Bags</span>
              </div>
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Transmission</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedVehicle.transmission || 'Manual'}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Fuel Type</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedVehicle.fuelType || 'Petrol'}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Color</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedVehicle.color || 'White / Silver'}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Current Odometer</span>
                <span className="font-bold text-ink mt-0.5 block">{(selectedVehicle.currentKm || 0).toLocaleString()} km</span>
              </div>
            </div>

            {selectedVehicle.notes && (
              <div className="p-3 bg-slate-50 rounded border border-line text-xs">
                <span className="font-bold text-ink block mb-1">Vehicle Fleet Notes:</span>
                <p className="text-ink-mute">{selectedVehicle.notes}</p>
              </div>
            )}

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-950">
              <span className="font-bold block mb-0.5">Customer Pitch Summary:</span>
              Premium {selectedVehicle.make} {selectedVehicle.model} with {selectedVehicle.seats || 4} comfortable seats, {selectedVehicle.transmission || 'Manual'} transmission, and spacious boot space. Ready for immediate corporate or leisure booking.
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelectedVehicle(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesVehiclesPage;
