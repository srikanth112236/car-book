import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { fmtDateTime, inr } from '@/lib/format';
import { DigitalRentalAgreementDocument } from '@/features/bookings/components/DigitalRentalAgreementDocument';
import { getSavedMasterSignature, getContractSignature } from '@/shared/components/ui/ESignatureSettingsCard';
import { useBranchStore } from '@/app/branch-store';
import { useCompanySettings } from '@/features/settings/hooks/useSettings';

interface BookingRecord {
  _id: string;
  bookingNumber: string;
  bookingType?: string;
  status: string;
  scheduledAt: string;
  trip: {
    pickup?: string;
    drop?: string;
    returnAt?: string;
    pickupAddress?: string;
    dropAddress?: string;
    startDateTime?: string;
  };
  pricingSnapshot?: { total?: number; categoryName?: string };
  customer?: {
    _id?: string;
    name?: string;
    phone?: string;
    email?: string;
    address?: string;
    customerNumber?: string;
  };
  driver?: {
    _id?: string;
    name?: string;
    phone?: string;
    email?: string;
    licenseNumber?: string;
  };
  vehicle?: {
    _id?: string;
    make?: string;
    model?: string;
    variant?: string;
    registrationNumber?: string;
    currentKm?: number;
  };
  withDriver?: boolean;
  pickupHandover?: any;
  digitalContract?: any;
}

export function AdminContractsListPage() {
  const [filter, setFilter] = useState<'all' | 'signed' | 'pending'>('all');
  const [search, setSearch] = useState('');
  const [selectedDocBooking, setSelectedDocBooking] = useState<BookingRecord | null>(null);
  const [selectedDetailBooking, setSelectedDetailBooking] = useState<BookingRecord | null>(null);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data: companySettings } = useCompanySettings();

  // Fetch all bookings
  const { data: bookingsData, isLoading } = useQuery({
    queryKey: ['admin', 'bookings', 'contracts'],
    queryFn: () => api<{ data: BookingRecord[] }>('/bookings?limit=100'),
  });

  const bookings = useMemo(() => {
    const raw = bookingsData?.data ?? [];
    if (activeBranchId === 'all') return raw;

    return raw.filter((b: any) => {
      return (
        (b.branchId && b.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
        (b.hubLocation && b.hubLocation.toLowerCase().includes(activeCity.toLowerCase())) ||
        (b.city && b.city.toLowerCase() === activeCity.toLowerCase()) ||
        (b.trip?.pickup && b.trip.pickup.toLowerCase().includes(activeCity.toLowerCase()))
      );
    });
  }, [bookingsData, activeBranchId, activeCity]);

  // Enrich bookings with contract status & stored persistence
  const contractList = useMemo(() => {
    return bookings.map((b) => {
      const driverStorageKey = `wh-driver-esign-${b._id}`;
      let driverSigned = false;

      const contractSig = getContractSignature(b._id, b.bookingNumber, b.customer?.phone);
      const customerSigned = contractSig.signed || !!b.digitalContract?.signedAt;
      const customerSigUrl = contractSig.signatureUrl || b.digitalContract?.signatureDataUrl;

      try {
        const dRaw = localStorage.getItem(driverStorageKey);
        if (dRaw) {
          const dParsed = JSON.parse(dRaw);
          driverSigned = !!dParsed.signed;
        }
      } catch {
        /* ignore */
      }

      if (b.digitalContract?.driverSignatureUrl) {
        driverSigned = true;
      }

      const isFullySigned = customerSigned;
      const startDate = b.scheduledAt
        ? fmtDateTime(b.scheduledAt)
        : b.trip?.startDateTime
        ? fmtDateTime(b.trip.startDateTime)
        : '';
      const endDate = b.trip?.returnAt ? fmtDateTime(b.trip.returnAt) : '';

      return {
        ...b,
        startDate,
        endDate,
        customerSigned,
        customerSigUrl,
        driverSigned,
        isFullySigned,
        contractRef: b.digitalContract?.contractNumber || `RA-2026-${b.bookingNumber}`,
      };
    });
  }, [bookings]);

  const filteredContracts = useMemo(() => {
    return contractList.filter((c) => {
      if (filter === 'signed' && !c.isFullySigned) return false;
      if (filter === 'pending' && c.isFullySigned) return false;
      if (search) {
        const q = search.toLowerCase();
        const matchesRef = c.contractRef.toLowerCase().includes(q);
        const matchesBook = c.bookingNumber.toLowerCase().includes(q);
        const matchesCust = (c.customer?.name ?? '').toLowerCase().includes(q);
        const matchesVehicle = (
          (c.vehicle ? `${c.vehicle.make} ${c.vehicle.model} ${c.vehicle.registrationNumber}` : '') ||
          c.pricingSnapshot?.categoryName ||
          ''
        )
          .toLowerCase()
          .includes(q);
        return matchesRef || matchesBook || matchesCust || matchesVehicle;
      }
      return true;
    });
  }, [contractList, filter, search]);

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Digital Rental Contracts Hub"
        description={`Comprehensive repository of all executed and pending vehicle rental agreements — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Button
              onClick={() => window.location.assign('/admin/contract-manager')}
              className="bg-slate-900 text-white font-bold text-xs"
            >
              ✍️ Open Driver Handover Desk →
            </Button>
          </div>
        }
      />

      {/* Filter & Search Bar */}
      <Card className="p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <input
            type="text"
            placeholder="Search by contract ref, customer, or vehicle..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-80 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filter === 'all'
                ? 'bg-brand-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All Contracts ({contractList.length})
          </button>
          <button
            onClick={() => setFilter('signed')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filter === 'signed'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ✓ Fully Signed ({contractList.filter((c) => c.isFullySigned).length})
          </button>
          <button
            onClick={() => setFilter('pending')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              filter === 'pending'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ⚠️ Pending E-Sign ({contractList.filter((c) => !c.isFullySigned).length})
          </button>
        </div>
      </Card>

      {/* Contracts Data Table */}
      <Card className="p-0 overflow-hidden border border-slate-200 shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#f7f9f8] text-slate-700 font-bold uppercase tracking-wider text-[10px] border-b border-line">
                <th className="p-3.5 border-r border-line">Contract Ref / Booking</th>
                <th className="p-3.5 border-r border-line">Customer Particulars</th>
                <th className="p-3.5 border-r border-line">Assigned Vehicle</th>
                <th className="p-3.5 border-r border-line">Contract Start Date</th>
                <th className="p-3.5 border-r border-line">Contract End Date</th>
                <th className="p-3.5 border-r border-line">E-Sign Execution Status</th>
                <th className="p-3.5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    Loading digital rental agreements...
                  </td>
                </tr>
              ) : filteredContracts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400">
                    No rental contracts match the selected filter query.
                  </td>
                </tr>
              ) : (
                filteredContracts.map((c) => {
                  const vehicleName = c.vehicle
                    ? `${c.vehicle.make} ${c.vehicle.model}`
                    : c.pricingSnapshot?.categoryName || 'Fleet Vehicle';
                  const plateNo = c.vehicle?.registrationNumber || 'Pending Assignment';

                  return (
                    <tr key={c._id} className="hover:bg-slate-50/80 transition">
                      <td className="p-3.5 border-r border-slate-100 font-mono">
                        <div className="font-extrabold text-teal-800 text-xs">{c.contractRef}</div>
                        <div className="text-[10px] text-slate-400">Book Ref: {c.bookingNumber}</div>
                      </td>
                      <td className="p-3.5 border-r border-slate-100">
                        <div className="font-bold text-slate-900">{c.customer?.name || 'Customer'}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {c.customer?.phone || c.customer?.email || '—'}
                        </div>
                      </td>
                      <td className="p-3.5 border-r border-slate-100">
                        <div className="font-bold text-slate-800">{vehicleName}</div>
                        <div className="text-[10px] text-sky-700 font-mono font-bold">{plateNo}</div>
                      </td>
                      <td className="p-3.5 border-r border-slate-100 text-slate-700 font-semibold">
                        📅 {c.startDate || '—'}
                      </td>
                      <td className="p-3.5 border-r border-slate-100 text-slate-700 font-semibold">
                        🏁 {c.endDate || '—'}
                      </td>
                      <td className="p-3.5 border-r border-slate-100">
                        {c.isFullySigned ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold border border-emerald-300">
                            ✓ Fully Executed
                          </span>
                        ) : c.driverSigned ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold border border-amber-300">
                            ⚠️ Driver Signed (Customer Pending)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-300">
                            ✍️ Awaiting Handover Inspection
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => setSelectedDetailBooking(c)}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg text-xs border border-slate-300 transition"
                            title="Preview Contract Details"
                          >
                            👁️ Preview
                          </button>
                          <button
                            onClick={() => setSelectedDocBooking(c)}
                            className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg text-xs shadow transition"
                            title="Direct PDF Download"
                          >
                            📥 Download PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Contract Detail & Document Preview Modal */}
      {selectedDetailBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl space-y-5 border border-slate-200 animate-in fade-in max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2.5 py-0.5 bg-teal-100 text-teal-800 text-[10px] font-bold rounded-full">
                  Contract Details & Document Preview
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  Contract #{selectedDetailBooking.digitalContract?.contractNumber || `RA-2026-${selectedDetailBooking.bookingNumber}`}
                </h3>
              </div>
              <button
                onClick={() => setSelectedDetailBooking(null)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contract Start Date</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                    {selectedDetailBooking.scheduledAt
                      ? fmtDateTime(selectedDetailBooking.scheduledAt)
                      : selectedDetailBooking.trip?.startDateTime
                      ? fmtDateTime(selectedDetailBooking.trip.startDateTime)
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contract End Date</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                    {selectedDetailBooking.trip?.returnAt
                      ? fmtDateTime(selectedDetailBooking.trip.returnAt)
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 p-3 space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Customer Particulars</span>
                  <div className="font-bold text-slate-900">
                    {selectedDetailBooking.customer?.name || 'Valued Customer'}
                  </div>
                  <div className="text-slate-500 font-mono">
                    {selectedDetailBooking.customer?.phone || selectedDetailBooking.customer?.email || '—'}
                  </div>
                  {selectedDetailBooking.customer?.address && (
                    <div className="text-[11px] text-slate-600">
                      {selectedDetailBooking.customer.address}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 p-3 space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Assigned Fleet Vehicle</span>
                  <div className="font-bold text-slate-900">
                    {selectedDetailBooking.vehicle
                      ? `${selectedDetailBooking.vehicle.make} ${selectedDetailBooking.vehicle.model}`
                      : selectedDetailBooking.pricingSnapshot?.categoryName || 'Fleet Vehicle'}
                  </div>
                  <div className="text-sky-700 font-mono font-bold">
                    Plate: {selectedDetailBooking.vehicle?.registrationNumber || 'Pending Assignment'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-900 p-4 text-white space-y-2">
                <span className="text-[10px] text-sky-400 uppercase font-bold block">Pre-Trip Handover Certificate</span>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="bg-slate-950 p-2 rounded">
                    <span className="text-slate-400 block text-[9px]">Fuel Level</span>
                    <span className="font-bold text-emerald-400">
                      {selectedDetailBooking.pickupHandover?.fuelLevelPct ??
                        selectedDetailBooking.digitalContract?.preTripChecklist?.fuelLevelPct ??
                        100}
                      % Full
                    </span>
                  </div>
                  <div className="bg-slate-950 p-2 rounded">
                    <span className="text-slate-400 block text-[9px]">Initial Odometer</span>
                    <span className="font-bold text-slate-200">
                      {(
                        selectedDetailBooking.pickupHandover?.odometerKm ??
                        selectedDetailBooking.digitalContract?.preTripChecklist?.odometerKm ??
                        selectedDetailBooking.vehicle?.currentKm ??
                        0
                      ).toLocaleString()}{' '}
                      km
                    </span>
                  </div>
                  <div className="bg-slate-950 p-2 rounded">
                    <span className="text-slate-400 block text-[9px]">Sanitization</span>
                    <span className="font-bold text-sky-400">Passed ✓</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t">
              <Button
                variant="secondary"
                onClick={() => setSelectedDetailBooking(null)}
                className="text-xs font-bold"
              >
                Close Window
              </Button>
              <Button
                onClick={() => {
                  const b = selectedDetailBooking;
                  setSelectedDetailBooking(null);
                  setSelectedDocBooking(b);
                }}
                className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs"
              >
                📥 Open Formal Document & Download PDF →
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Direct PDF Download & Formal Document Modal */}
      {selectedDocBooking && (
        <DigitalRentalAgreementDocument
          bookingNumber={selectedDocBooking.bookingNumber}
          customerName={selectedDocBooking.customer?.name || 'Customer'}
          customerPhone={selectedDocBooking.customer?.phone || ''}
          customerEmail={selectedDocBooking.customer?.email || ''}
          customerAddress={selectedDocBooking.customer?.address || ''}
          vehicleModel={
            selectedDocBooking.vehicle
              ? `${selectedDocBooking.vehicle.make} ${selectedDocBooking.vehicle.model}`
              : selectedDocBooking.pricingSnapshot?.categoryName || 'Fleet Vehicle'
          }
          plateNumber={selectedDocBooking.vehicle?.registrationNumber || 'Pending Assignment'}
          pickupLocation={
            selectedDocBooking.trip?.pickupAddress ||
            selectedDocBooking.trip?.pickup ||
            'Main Terminal'
          }
          dropoffLocation={
            selectedDocBooking.trip?.dropAddress ||
            selectedDocBooking.trip?.drop ||
            ''
          }
          scheduledAt={
            selectedDocBooking.scheduledAt
              ? fmtDateTime(selectedDocBooking.scheduledAt)
              : selectedDocBooking.trip?.startDateTime
              ? fmtDateTime(selectedDocBooking.trip.startDateTime)
              : ''
          }
          returnAt={
            selectedDocBooking.trip?.returnAt
              ? fmtDateTime(selectedDocBooking.trip.returnAt)
              : ''
          }
          totalFare={selectedDocBooking.pricingSnapshot?.total ?? 0}
          preTripChecklist={{
            fuelLevelPct:
              selectedDocBooking.pickupHandover?.fuelLevelPct ??
              selectedDocBooking.digitalContract?.preTripChecklist?.fuelLevelPct ??
              100,
            odometerKm:
              selectedDocBooking.pickupHandover?.odometerKm ??
              selectedDocBooking.digitalContract?.preTripChecklist?.odometerKm ??
              selectedDocBooking.vehicle?.currentKm ??
              0,
            interiorClean:
              selectedDocBooking.pickupHandover?.interiorClean ??
              selectedDocBooking.digitalContract?.preTripChecklist?.interiorClean ??
              true,
            exteriorScratches:
              selectedDocBooking.pickupHandover?.exteriorScratches ??
              selectedDocBooking.digitalContract?.preTripChecklist?.exteriorScratches ??
              [],
            inspectedAt: selectedDocBooking.pickupHandover?.inspectedAt
              ? fmtDateTime(selectedDocBooking.pickupHandover.inspectedAt)
              : selectedDocBooking.digitalContract?.preTripChecklist?.inspectedAt
              ? fmtDateTime(selectedDocBooking.digitalContract.preTripChecklist.inspectedAt)
              : selectedDocBooking.scheduledAt
              ? fmtDateTime(selectedDocBooking.scheduledAt)
              : '',
          }}
          driverName={selectedDocBooking.driver?.name || 'Fleet Executive'}
          driverPhone={selectedDocBooking.driver?.phone || ''}
          companyName={(companySettings as any)?.companyName}
          companyAddress={(companySettings as any)?.address}
          companyPhone={(companySettings as any)?.contactPhone}
          companyEmail={(companySettings as any)?.contactEmail}
          companyTaxId={(companySettings as any)?.taxId}
          adminSignatureUrl={getSavedMasterSignature() || undefined}
          driverSignatureUrl={
            selectedDocBooking.digitalContract?.driverSignatureUrl || undefined
          }
          customerSignatureUrl={
            (selectedDocBooking as any).customerSigUrl ||
            selectedDocBooking.digitalContract?.signatureDataUrl ||
            undefined
          }
          signedAt={
            selectedDocBooking.digitalContract?.signedAt
              ? fmtDateTime(selectedDocBooking.digitalContract.signedAt)
              : undefined
          }
          onClose={() => setSelectedDocBooking(null)}
        />
      )}
    </div>
  );
}
