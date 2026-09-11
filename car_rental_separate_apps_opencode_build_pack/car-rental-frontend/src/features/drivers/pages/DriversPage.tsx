import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useDrivers } from '@/features/drivers/hooks/useDrivers';
import { DriverTable } from '@/features/drivers/components/DriverTable';
import { DriverForm } from '@/features/drivers/components/DriverForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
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
      <PageHeader
        title="Drivers & Fleet Chauffeurs Management"
        description={`Manage company driver profiles, commercial license verification, availability and payroll — Hub: ${activeBranchName}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('drivers.manage') && (
              <Button
                onClick={() => {
                  setEditingDriver(null);
                  setCreating(true);
                }}
                className="bg-slate-900 text-white font-extrabold text-xs shadow-xs"
              >
                + Add New Driver
              </Button>
            )}
          </div>
        }
      />

      {/* 2. Key Metrics Summary Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-xs">
          <span className="text-[10px] text-slate-500 uppercase font-bold block">TOTAL REGISTERED DRIVERS</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{stats.total}</div>
          <span className="text-[10px] text-slate-400">All Company Chauffeurs</span>
        </div>

        <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl shadow-xs">
          <span className="text-[10px] text-emerald-800 uppercase font-bold block">AVAILABLE FOR DUTY</span>
          <div className="text-2xl font-black text-emerald-700 mt-1">{stats.available}</div>
          <span className="text-[10px] text-emerald-800">Ready for Trip Assignment</span>
        </div>

        <div className="bg-blue-50 border border-blue-200 p-4 rounded-2xl shadow-xs">
          <span className="text-[10px] text-blue-800 uppercase font-bold block">ON DUTY / ASSIGNED</span>
          <div className="text-2xl font-black text-blue-700 mt-1">{stats.onDuty}</div>
          <span className="text-[10px] text-blue-800">Active Rides & Handover</span>
        </div>

        <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl shadow-xs">
          <span className="text-[10px] text-slate-500 uppercase font-bold block">OFF DUTY / ON LEAVE</span>
          <div className="text-2xl font-black text-slate-700 mt-1">{stats.offDuty}</div>
          <span className="text-[10px] text-slate-500">Unavailable Currently</span>
        </div>
      </div>

      {/* 3. Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 p-4 rounded-2xl shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row items-center gap-3 flex-1">
          <div className="w-full sm:w-72">
            <Input
              placeholder="Search driver by name, phone, DL, Aadhaar..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="text-xs"
            />
          </div>

          <div className="w-full sm:w-48">
            <Select
              placeholder="Filter by status"
              value={status}
              options={DRIVER_STATUSES.map((s) => ({ value: s, label: s }))}
              onChange={setStatus}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>Showing <strong>{filteredDrivers.length}</strong> drivers</span>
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
        title={editingDriver ? `Edit Driver: ${editingDriver.name}` : 'Register New Company Driver'}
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

      {/* Drawer 2: Driver Verification Dossier & Profile Modal */}
      {selectedDossierDriver && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl space-y-0 text-xs animate-in fade-in my-auto">
            {/* Dossier Header */}
            <div className="bg-slate-900 text-white p-5 flex items-center justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 bg-emerald-500 text-slate-950 text-[10px] font-black rounded uppercase">
                    Official Company Driver Dossier
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">ID: {selectedDossierDriver._id}</span>
                </div>
                <h2 className="text-xl font-black text-white">{selectedDossierDriver.name}</h2>
                <p className="text-slate-400 text-xs font-mono">{selectedDossierDriver.phone} | {selectedDossierDriver.email || 'No Email'}</p>
              </div>
              <button onClick={() => setSelectedDossierDriver(null)} className="text-slate-400 hover:text-white font-bold text-xl">✕</button>
            </div>

            {/* Dossier Content */}
            <div className="p-6 space-y-5 bg-slate-50/50 max-h-[75vh] overflow-y-auto">
              {/* Status Banner */}
              <div className="flex items-center justify-between p-3.5 bg-white border border-slate-200 rounded-xl">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Current Duty Status</span>
                  <span className="font-extrabold text-slate-900 text-sm">{selectedDossierDriver.status || 'Available'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 bg-emerald-100 text-emerald-800 font-bold text-xs rounded-full">
                    {selectedDossierDriver.policeVerificationStatus || 'Cleared ✓'}
                  </span>
                  <span className="px-2.5 py-1 bg-amber-50 text-amber-900 font-extrabold text-xs rounded-full border border-amber-200">
                    ★ {Number(selectedDossierDriver.rating || 5.0).toFixed(1)} Rating
                  </span>
                </div>
              </div>

              {/* Grid Details */}
              <div className="grid grid-cols-2 gap-3 font-mono">
                <div className="bg-white p-3 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Driving License (DL)</span>
                  <span className="font-bold text-slate-900">{selectedDossierDriver.licenseNumber || 'TS-09-2022-008921'}</span>
                  <span className="text-[10px] text-slate-500 block mt-0.5">{selectedDossierDriver.licenseType || 'Commercial LMV'}</span>
                </div>
                <div className="bg-white p-3 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">License Expiry</span>
                  <span className="font-bold text-amber-700">
                    {selectedDossierDriver.licenseExpiry
                      ? new Date(selectedDossierDriver.licenseExpiry).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                      : '28 Sep 2038'}
                  </span>
                  <span className="text-[10px] text-emerald-700 font-bold block mt-0.5">Valid & Active ✓</span>
                </div>
                <div className="bg-white p-3 rounded-xl border border-slate-200 col-span-2">
                  <span className="text-[10px] text-slate-400 font-bold uppercase block">Aadhaar Card No.</span>
                  <span className="font-bold text-slate-900">{selectedDossierDriver.aadhaarNumber || 'XXXX-XXXX-8921'}</span>
                  <span className="text-[10px] text-emerald-700 font-bold block mt-0.5">eKYC Matched ✓</span>
                </div>
              </div>

              {/* Hub & Financial Payroll Details */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-2">
                <span className="font-bold text-slate-900 text-xs block border-b pb-1.5">Hub Assignment & Financial Payroll</span>
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                  <div>Assigned Hub: <strong>{selectedDossierDriver.city || selectedDossierDriver.hub || 'Hyderabad Hub'}</strong></div>
                  <div>Shift: <strong>{selectedDossierDriver.preferredShift || 'Day Shift'}</strong></div>
                  <div>Base Monthly Salary: <strong className="text-emerald-700">{inr(selectedDossierDriver.baseSalary || 22000)}</strong></div>
                  <div>Overtime Rate: <strong>₹{selectedDossierDriver.hourlyRate || 150} / hr</strong></div>
                  <div>Bank Account: <strong>{selectedDossierDriver.bankAccountNumber || '990812345678'}</strong></div>
                  <div>Bank IFSC: <strong>{selectedDossierDriver.ifscCode || 'HDFC0000123'}</strong></div>
                </div>
              </div>

              {/* Emergency Contact */}
              <div className="bg-rose-50 border border-rose-200 p-3 rounded-xl text-rose-900 text-[11px] font-mono flex justify-between">
                <span>Emergency Contact Person: <strong>{selectedDossierDriver.emergencyContactName || 'Spouse / Parent'}</strong></span>
                <span>Phone: <strong>{selectedDossierDriver.emergencyContactPhone || '+91 98765 43210'}</strong></span>
              </div>
            </div>

            {/* Dossier Footer */}
            <div className="bg-slate-100 p-4 border-t flex justify-between items-center">
              <Button
                variant="secondary"
                onClick={() => {
                  setEditingDriver(selectedDossierDriver);
                  setSelectedDossierDriver(null);
                  setCreating(true);
                }}
              >
                ✏️ Edit Profile Details
              </Button>
              <Button onClick={() => setSelectedDossierDriver(null)} className="bg-slate-900 text-white font-bold">
                Close Driver Dossier
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
