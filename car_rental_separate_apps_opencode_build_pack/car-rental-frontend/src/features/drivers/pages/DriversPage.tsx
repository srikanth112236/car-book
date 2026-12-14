import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useDrivers } from '@/features/drivers/hooks/useDrivers';
import { DriverTable } from '@/features/drivers/components/DriverTable';
import { DriverForm } from '@/features/drivers/components/DriverForm';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { Input } from '@/shared/components/ui/Input';
import { Drawer } from '@/shared/components/ui/Drawer';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { DRIVER_STATUSES, type Driver } from '@/features/drivers/types';
import { useBranchStore } from '@/app/branch-store';
import { inr } from '@/lib/format';

export function DriversPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingDriver, setEditingDriver] = useState<Driver | null>(null);
  const [selectedDossierDriver, setSelectedDossierDriver] = useState<Driver | null>(null);

  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useDrivers(status || undefined, activeBranchId);

  const filteredDrivers = useMemo(() => {
    let list: Driver[] = data ?? [];

    if (activeBranchId !== 'all') {
      list = list.filter((driver: Driver) => {
        if (driver.branchId) {
          return driver.branchId.toLowerCase() === activeBranchId.toLowerCase();
        }
        if (driver.branchIds && Array.isArray(driver.branchIds)) {
          return driver.branchIds.some((b: string) => b.toLowerCase() === activeBranchId.toLowerCase());
        }
        if (driver.city || driver.location || driver.hub) {
          return (
            (driver.city && driver.city.toLowerCase() === activeCity.toLowerCase()) ||
            (driver.location && driver.location.toLowerCase().includes(activeCity.toLowerCase())) ||
            (driver.hub && driver.hub.toLowerCase().includes(activeCity.toLowerCase()))
          );
        }
        return true;
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.phone.toLowerCase().includes(q) ||
          (d.email && d.email.toLowerCase().includes(q)) ||
          (d.licenseNumber && d.licenseNumber.toLowerCase().includes(q)) ||
          (d.aadhaarNumber && d.aadhaarNumber.toLowerCase().includes(q))
      );
    }

    return list;
  }, [data, activeBranchId, activeCity, searchQuery]);

  const stats = useMemo(() => {
    const total = filteredDrivers.length;
    const available = filteredDrivers.filter((d) => d.status === 'Available' || d.availability).length;
    const onDuty = filteredDrivers.filter((d) => d.status === 'On Duty' || d.status === 'Assigned').length;
    const offDuty = filteredDrivers.filter((d) => d.status === 'Off Duty' || d.status === 'Inactive').length;
    return { total, available, onDuty, offDuty };
  }, [filteredDrivers]);

  if (!can('drivers.view')) return <AccessDenied permission="drivers.view" />;

  return (
    <div className="space-y-6 text-slate-800 font-sans pb-12">
      {/* 1. Page Header & Primary Actions */}
      <FleetPageHeader
        title="Drivers"
        description={`Every driver who works with ${activeBranchName}. Keep their licence, papers and contact details up to date.`}
        help={{
          title: 'Drivers — how this page works',
          intro:
            'A driver record holds the licence, identity papers and contact details for someone who drives your vehicles. It is also where you set whether they are available for work.',
          sections: [
            {
              heading: 'Available, on duty, off duty',
              body: 'Available means free for a new trip. On duty means currently working on a booking. Off duty or on leave means do not assign work.',
            },
            {
              heading: 'Papers and verification',
              body: 'Record the licence number and expiry, plus police verification where you have it. A driver whose licence has expired is flagged on their profile.',
            },
            {
              heading: 'Pay and bank details',
              body: 'Optional. If you record salary or bank details, only people with payroll access can see the bank information.',
            },
            {
              heading: 'Open a profile',
              body: 'Click any driver to see their full profile, papers and duty history, and to edit their details.',
            },
          ],
        }}
        actions={
          can('drivers.manage') ? (
            <Button
              onClick={() => {
                setEditingDriver(null);
                setCreating(true);
              }}
            >
              + Add driver
            </Button>
          ) : undefined
        }
      />

      {/* 2. Key Metrics Summary Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4">
          <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">All drivers</span>
          <div className="mt-1 text-2xl font-bold text-ink">{stats.total}</div>
          <span className="text-[11px] text-ink-mute">In this branch</span>
        </div>

        <div className="rounded-xl border border-ok/30 bg-ok/5 p-4">
          <span className="block text-[11px] font-bold uppercase tracking-wide text-ok">Free to work</span>
          <div className="mt-1 text-2xl font-bold text-ok">{stats.available}</div>
          <span className="text-[11px] text-ink-mute">Can take a trip now</span>
        </div>

        <div className="rounded-xl border border-info/30 bg-info/5 p-4">
          <span className="block text-[11px] font-bold uppercase tracking-wide text-info">On a trip</span>
          <div className="mt-1 text-2xl font-bold text-info">{stats.onDuty}</div>
          <span className="text-[11px] text-ink-mute">Currently working</span>
        </div>

        <div className="rounded-xl border border-line bg-surface p-4">
          <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">Off duty</span>
          <div className="mt-1 text-2xl font-bold text-ink">{stats.offDuty}</div>
          <span className="text-[11px] text-ink-mute">On leave or not working</span>
        </div>
      </div>

      {/* 3. Search & Filter Toolbar */}
      <div className="card flex flex-col justify-between gap-4 p-4 md:flex-row md:items-end">
        <div className="flex flex-1 flex-col items-end gap-3 sm:flex-row">
          <div className="w-full sm:w-72">
            <label htmlFor="drv-search" className="field-label">Search</label>
            <Input
              id="drv-search"
              placeholder="Name, phone or licence number"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="text-sm"
            />
          </div>

          <div className="w-full sm:w-48">
            <label htmlFor="drv-status" className="field-label">Show only</label>
            <Select
              id="drv-status"
              placeholder="All drivers"
              value={status}
              options={DRIVER_STATUSES.map((s) => ({ value: s, label: s }))}
              onChange={setStatus}
            />
          </div>
        </div>

        <div className="text-sm text-ink-mute">
          Showing <strong className="text-ink">{filteredDrivers.length}</strong> driver(s)
        </div>
      </div>

      {/* 4. Drivers Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden p-4">
        <DriverTable
          data={filteredDrivers}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          onEdit={(driver) => {
            setEditingDriver(driver);
            setCreating(true);
          }}
          onViewDetail={(driver) => setSelectedDossierDriver(driver)}
        />
      </div>

      {/* Drawer 1: Add / Edit Driver Form Drawer */}
      {/* Drawer 1: Add / Edit Driver Form Drawer */}
      <Drawer
        open={creating}
        onClose={() => {
          setCreating(false);
          setEditingDriver(null);
        }}
        title={editingDriver ? `Edit driver: ${editingDriver.name}` : 'Add a driver'}
        className="max-w-2xl sm:max-w-3xl"
      >
        <DriverForm
          initialData={editingDriver}
          onDone={() => {
            setCreating(false);
            setEditingDriver(null);
            refetch();
          }}
        />
      </Drawer>

      {/* Drawer 2: Driver profile */}
      {selectedDossierDriver && (() => {
        const d: any = selectedDossierDriver;
        const licenceExpiry = d.licenseExpiry ? new Date(d.licenseExpiry) : null;
        const licenceExpired = licenceExpiry ? licenceExpiry.getTime() < Date.now() : false;
        const maskedAadhaar = d.aadhaarNumber
          ? `•••• •••• ${String(d.aadhaarNumber).replace(/\s/g, '').slice(-4)}`
          : 'Not provided';
        const maskedBank = d.bankAccountNumber
          ? `••••${String(d.bankAccountNumber).replace(/\s/g, '').slice(-4)}`
          : null;
        const emergency = d.emergencyContactName || d.emergencyContactPhone;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink/60 p-4">
            <div className="my-auto w-full max-w-2xl overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
              <div className="flex items-start justify-between gap-3 bg-brand-700 p-5 text-white">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide">
                      Driver profile
                    </span>
                    {d.status && (
                      <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold">{d.status}</span>
                    )}
                  </div>
                  <h2 className="mt-2 text-xl font-bold">{d.name}</h2>
                  <p className="mt-0.5 text-sm text-white/80">
                    {d.phone}
                    {d.email ? ` · ${d.email}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedDossierDriver(null)}
                  aria-label="Close profile"
                  className="rounded-md p-1 text-2xl leading-none text-white/80 hover:bg-white/10 hover:text-white"
                >
                  ×
                </button>
              </div>

              <div className="max-h-[75vh] space-y-4 overflow-y-auto bg-brand-50/30 p-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-line bg-surface p-3">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">Driving licence</span>
                    <span className="font-semibold text-ink">{d.licenseNumber || 'Not provided'}</span>
                    <span className="mt-0.5 block text-xs text-ink-soft">{d.licenseType || 'Type not recorded'}</span>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-3">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">Licence expiry</span>
                    <span className={`font-semibold ${licenceExpired ? 'text-danger' : 'text-ink'}`}>
                      {licenceExpiry ? licenceExpiry.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not recorded'}
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-soft">
                      {licenceExpiry ? (licenceExpired ? 'Expired — renew before assigning trips' : 'Valid') : 'Add the expiry date to get reminders'}
                    </span>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-3">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">ID number (Aadhaar)</span>
                    <span className="font-semibold text-ink">{maskedAadhaar}</span>
                  </div>
                  <div className="rounded-lg border border-line bg-surface p-3">
                    <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-mute">Police verification</span>
                    <span className="font-semibold text-ink">{d.policeVerificationStatus || 'Not recorded'}</span>
                  </div>
                </div>

                {(d.city || d.hub || d.preferredShift || d.baseSalary || d.hourlyRate || maskedBank) && (
                  <div className="rounded-lg border border-line bg-surface p-3">
                    <div className="text-sm font-bold text-ink">Work and pay</div>
                    <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                      {d.city || d.hub ? <div><span className="text-ink-mute">Base:</span> <strong className="text-ink">{d.hub || d.city}</strong></div> : null}
                      {d.preferredShift ? <div><span className="text-ink-mute">Preferred shift:</span> <strong className="text-ink">{d.preferredShift}</strong></div> : null}
                      {d.baseSalary ? <div><span className="text-ink-mute">Monthly salary:</span> <strong className="text-ink">{inr(d.baseSalary)}</strong></div> : null}
                      {d.hourlyRate ? <div><span className="text-ink-mute">Hourly rate:</span> <strong className="text-ink">{inr(d.hourlyRate)}</strong></div> : null}
                      {maskedBank ? <div><span className="text-ink-mute">Bank account:</span> <strong className="text-ink">{maskedBank}</strong></div> : null}
                      {d.ifscCode ? <div><span className="text-ink-mute">Bank code:</span> <strong className="text-ink">{d.ifscCode}</strong></div> : null}
                    </div>
                  </div>
                )}

                {emergency ? (
                  <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm">
                    <div className="font-bold text-ink">Emergency contact</div>
                    <div className="mt-1 text-ink-soft">
                      {d.emergencyContactName || 'Contact'}{d.emergencyContactPhone ? ` · ${d.emergencyContactPhone}` : ''}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-line bg-surface p-4">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditingDriver(selectedDossierDriver);
                    setSelectedDossierDriver(null);
                    setCreating(true);
                  }}
                >
                  Edit details
                </Button>
                <Button onClick={() => setSelectedDossierDriver(null)}>Close</Button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
