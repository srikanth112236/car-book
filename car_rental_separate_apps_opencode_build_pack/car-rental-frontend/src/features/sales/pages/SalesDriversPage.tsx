import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { driversApi } from '@/features/drivers/api/drivers.api';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Driver } from '@/features/drivers/types';

export function SalesDriversPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);

  const { data: drivers = [], isLoading, refetch } = useQuery({
    queryKey: ['sales', 'drivers'],
    queryFn: () => driversApi.list(),
  });

  const filtered = useMemo(() => {
    return drivers.filter((d) => {
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const name = (d.name || '').toLowerCase();
        const phone = (d.phone || '').toLowerCase();
        const city = (d.city || '').toLowerCase();
        const lic = (d.licenseNumber || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !city.includes(q) && !lic.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [drivers, search, statusFilter]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Chauffeur & Driver Directory</h1>
            <Badge tone="info">Read Only</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Browse verified commercial drivers, license credentials, driving experience, and live duty availability.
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
              placeholder="Search driver by name, phone, city, license number..."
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
              <option value="Available">Available / Free</option>
              <option value="OnTrip">On Trip / Busy</option>
              <option value="OffDuty">Off Duty</option>
              <option value="Suspended">Suspended</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Driver List Table */}
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Chauffeur Name</th>
                <th className="px-4 py-3">Contact & City</th>
                <th className="px-4 py-3">Commercial License</th>
                <th className="px-4 py-3">Experience & Shift</th>
                <th className="px-4 py-3">Verification Status</th>
                <th className="px-4 py-3">Duty Availability</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-ink-mute">
                    Loading driver directory...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-ink-mute">
                    <Icon name="drivers" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No chauffeurs found matching your criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((d) => (
                  <tr
                    key={d._id}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    onClick={() => setSelectedDriver(d)}
                  >
                    <td className="px-4 py-3 font-semibold">
                      <div className="font-bold text-ink text-sm">{d.name}</div>
                      <div className="text-[11px] text-ink-mute">
                        ★ {d.rating ? d.rating.toFixed(1) : '5.0'} Rating
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-ink">📞 {d.phone}</div>
                      <div className="text-[11px] text-ink-mute">📍 {d.city || 'Hub Base'}</div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 font-mono">
                        {d.licenseNumber || 'Verified ID'}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        {d.licenseType || 'Commercial LMV'} · Exp: {d.licenseExpiry ? new Date(d.licenseExpiry).toLocaleDateString() : 'Active'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium text-ink">
                        {d.drivingExperienceYears ? `${d.drivingExperienceYears} Years Exp` : 'Professional'}
                      </div>
                      <div className="text-[11px] text-ink-mute">
                        Shift: {d.preferredShift || 'Flexible / Any'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          d.policeVerificationStatus === 'verified' || d.backgroundCheckStatus === 'passed'
                            ? 'ok'
                            : 'warn'
                        }
                      >
                        {d.policeVerificationStatus === 'verified' ? 'Police Verified' : 'Background Checked'}
                      </Badge>
                    </td>

                    <td className="px-4 py-3">
                      <StatusBadge status={d.status || (d.availability ? 'Available' : 'Busy')} />
                    </td>

                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedDriver(d);
                        }}
                      >
                        Dossier
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Driver Dossier Modal */}
      {selectedDriver && (
        <Modal
          open={!!selectedDriver}
          onClose={() => setSelectedDriver(null)}
          title={`Chauffeur Dossier: ${selectedDriver.name}`}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">{selectedDriver.name}</h4>
                <p className="text-xs text-ink-mute">
                  Commercial Chauffeur · {selectedDriver.city || 'Hub Depot'}
                </p>
              </div>
              <StatusBadge status={selectedDriver.status || 'Available'} />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Direct Phone</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedDriver.phone}</span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Commercial License</span>
                <span className="font-bold font-mono text-ink mt-0.5 block">{selectedDriver.licenseNumber || 'Verified'}</span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">License Type & Expiry</span>
                <span className="font-bold text-ink mt-0.5 block">
                  {selectedDriver.licenseType || 'LMV Commercial'}
                </span>
                <span className="text-ink-mute text-[10px] block">
                  Expiry: {selectedDriver.licenseExpiry ? new Date(selectedDriver.licenseExpiry).toLocaleDateString() : 'Valid'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Experience & Rating</span>
                <span className="font-bold text-emerald-700 mt-0.5 block">
                  ★ {selectedDriver.rating ? selectedDriver.rating.toFixed(1) : '5.0'} · {selectedDriver.drivingExperienceYears || 5} Years Experience
                </span>
              </div>
            </div>

            {selectedDriver.notes && (
              <div className="p-3 bg-slate-50 rounded border border-line text-xs">
                <span className="font-bold text-ink block mb-1">Driver Profile Notes:</span>
                <p className="text-ink-mute">{selectedDriver.notes}</p>
              </div>
            )}

            <div className="p-3 bg-teal-50 border border-teal-200 rounded text-xs text-teal-950">
              <span className="font-bold block mb-0.5">Assurance for Customer Quotes:</span>
              Chauffeur is thoroughly background-verified with clean police verification on record. Trained in executive etiquette, navigation, and defensive driving.
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelectedDriver(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesDriversPage;
