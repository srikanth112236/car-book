import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { packagesApi } from '@/features/bookings/api/bookings.api';
import { Card } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { RentalPackage } from '@/features/bookings/types';

export function SalesPackagesPage() {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedPackage, setSelectedPackage] = useState<RentalPackage | null>(null);

  const { data: packages = [], isLoading, refetch } = useQuery({
    queryKey: ['sales', 'packages'],
    queryFn: () => packagesApi.listAll().catch(() => packagesApi.list()),
  });

  // Extract unique categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of packages) {
      if (p.vehicleCategory) set.add(p.vehicleCategory);
    }
    return Array.from(set);
  }, [packages]);

  // Client-side filtering
  const filtered = useMemo(() => {
    return packages.filter((pkg) => {
      if (categoryFilter !== 'ALL' && pkg.vehicleCategory !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesName = pkg.name?.toLowerCase().includes(q);
        const matchesCat = pkg.vehicleCategory?.toLowerCase().includes(q);
        const matchesTrip = pkg.tripType?.toLowerCase().includes(q);
        if (!matchesName && !matchesCat && !matchesTrip) return false;
      }
      return true;
    });
  }, [packages, search, categoryFilter]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Rental Packages & Tariff Plans</h1>
            <Badge tone="info">Read Only</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Complete tariff sheets, hourly slabs, extra kilometer rates, and chauffeur allowances for fast customer quoting.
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
              placeholder="Search package name, vehicle category, trip type..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {/* Packages Table */}
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Package Name</th>
                <th className="px-4 py-3">Vehicle Class</th>
                <th className="px-4 py-3">Trip Type</th>
                <th className="px-4 py-3">Included Allowance</th>
                <th className="px-4 py-3">Base Tariff</th>
                <th className="px-4 py-3">Extra Surcharges</th>
                <th className="px-4 py-3">Driver Allowance</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-ink-mute">
                    Loading package catalogue...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-ink-mute">
                    <Icon name="tag" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No packages match your search criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((pkg) => (
                  <tr
                    key={pkg._id}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    onClick={() => setSelectedPackage(pkg)}
                  >
                    <td className="px-4 py-3 font-semibold">
                      <div className="font-bold text-ink text-sm">{pkg.name}</div>
                      <div className="text-[11px] text-ink-mute">
                        {pkg.active !== false ? (
                          <span className="text-emerald-700 font-medium">● Active Tariff</span>
                        ) : (
                          <span className="text-rose-700 font-medium">● Archived</span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                        {pkg.vehicleCategory}
                      </span>
                    </td>

                    <td className="px-4 py-3 font-medium text-ink">
                      {pkg.tripType || 'Hourly / Local'}
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">
                        {pkg.hours} Hours · {pkg.km} Km
                      </div>
                      <div className="text-[11px] text-ink-mute">Standard package threshold</div>
                    </td>

                    <td className="px-4 py-3 font-black text-emerald-700 text-sm">
                      ₹{pkg.basePrice.toLocaleString()}
                    </td>

                    <td className="px-4 py-3 text-[11px] text-ink">
                      <div>+ ₹{pkg.extraKmRate}/km</div>
                      <div>+ ₹{pkg.extraHourRate}/hr</div>
                    </td>

                    <td className="px-4 py-3 text-[11px] text-ink font-medium">
                      {pkg.driverAllowance ? `₹${pkg.driverAllowance}/day` : pkg.driverPerDay ? `₹${pkg.driverPerDay}/day` : 'Included'}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPackage(pkg);
                        }}
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Package In-Depth Modal */}
      {selectedPackage && (
        <Modal
          open={!!selectedPackage}
          onClose={() => setSelectedPackage(null)}
          title={`Tariff Card: ${selectedPackage.name}`}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">{selectedPackage.name}</h4>
                <p className="text-xs text-ink-mute">
                  Applicable for {selectedPackage.vehicleCategory} · {selectedPackage.tripType || 'General Rental'}
                </p>
              </div>
              <Badge tone={selectedPackage.active !== false ? 'ok' : 'danger'}>
                {selectedPackage.active !== false ? 'Active Rate Plan' : 'Inactive'}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-emerald-50 rounded border border-emerald-200">
                <span className="text-emerald-800 block text-[11px] font-semibold uppercase">Base Package Tariff</span>
                <span className="font-black text-emerald-900 mt-1 block text-lg">
                  ₹{selectedPackage.basePrice.toLocaleString()}
                </span>
                <span className="text-emerald-700 text-[11px] block mt-0.5">
                  Includes {selectedPackage.hours} Hours & {selectedPackage.km} Kilometers
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px] font-semibold uppercase">Extra Kilometer Tariff</span>
                <span className="font-bold text-ink mt-1 block text-base">
                  ₹{selectedPackage.extraKmRate} / km
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  Billed post {selectedPackage.km} km limit
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px] font-semibold uppercase">Extra Hourly Surcharge</span>
                <span className="font-bold text-ink mt-1 block text-base">
                  ₹{selectedPackage.extraHourRate} / hour
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  Billed post {selectedPackage.hours} hours duration
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px] font-semibold uppercase">Chauffeur Allowance / Day</span>
                <span className="font-bold text-ink mt-1 block text-base">
                  ₹{selectedPackage.driverAllowance || selectedPackage.driverPerDay || 0}
                </span>
                <span className="text-ink-mute text-[11px] block mt-0.5">
                  Standard driver daily allowance
                </span>
              </div>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">
              <span className="font-bold block mb-0.5">Quoting Pro-Tip for Sales Rep:</span>
              Share this tariff when preparing proposals for customers needing {selectedPackage.vehicleCategory} class for {selectedPackage.hours}h/{selectedPackage.km}km itineraries. Tolls, parking, and state border taxes are charged on actuals.
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelectedPackage(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesPackagesPage;
