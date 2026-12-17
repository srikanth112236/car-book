import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { fmtDateTime, inr } from '@/lib/format';
import { getContractSignature } from '@/shared/components/ui/ESignatureSettingsCard';
import { DigitalRentalAgreementDocument } from '@/features/bookings/components/DigitalRentalAgreementDocument';
import {
  contractTotal,
  contractVehicleName,
  contractVehiclePlate,
  resolveContractReturnAt,
  resolveContractStartAt,
} from '@/features/customer-portal/contract-view';

const API_ORIGIN = new URL(
  import.meta.env.VITE_API_URL ?? import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000/api/v1',
).origin;

export function PortalContractsPage() {
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const customer = usePortalStore((s) => s.snapshot?.customer);

  const [selectedDocBooking, setSelectedDocBooking] = useState<any | null>(null);
  const [selectedDetailBooking, setSelectedDetailBooking] = useState<any | null>(null);

  // Map bookings with persistent sign state & start/end dates
  const customerContracts = useMemo(() => {
    return bookings.map((b) => {
      const contractSig = getContractSignature(b._id, b.bookingNumber, customer?.phone);
      const serverContract: any = (b as any).digitalContract || {};
      const customerSigned =
        serverContract.customerSigned === true ||
        (serverContract.customerSigned === undefined && serverContract.status === 'Signed') ||
        contractSig.signed;
      const signatureUrl = contractSig.signatureUrl;
      const signedAt = serverContract.signedAt || contractSig.signedAt;
      const archivePath = serverContract.archive?.latest?.downloadUrl || null;
      const archiveUrl = archivePath
        ? (/^https?:\/\//i.test(archivePath) ? archivePath : `${API_ORIGIN}${archivePath}`)
        : null;

      // Dates and vehicle come from the booking (and its joined vehicle) only.
      const startIso = resolveContractStartAt(b);
      const endIso = resolveContractReturnAt(b);
      const startDate = startIso ? fmtDateTime(startIso) : 'Not recorded';
      const endDate = endIso ? fmtDateTime(endIso) : 'Not recorded';

      return {
        ...b,
        startDate,
        endDate,
        startIso,
        endIso,
        vehicleName: contractVehicleName(b),
        vehiclePlate: contractVehiclePlate(b),
        total: contractTotal(b),
        customerSigned,
        signatureUrl,
        signedAt,
        archiveUrl,
        contractRef: `RA-2026-${b.bookingNumber}`,
      };
    });
  }, [bookings, customer?.phone]);

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="rounded-2xl border border-sky-200 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
        <div className="space-y-1">
          <span className="px-3 py-1 bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[11px] font-extrabold uppercase tracking-wider rounded-full">
            Customer Digital Contracts Vault
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1">My Digital Rental Agreements</h1>
          <p className="text-xs text-slate-300">
            View, inspect, e-sign, and download official 3-party rental contracts for all your trips.
          </p>
        </div>
      </div>

      {/* Contracts List / Table */}
      {customerContracts.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <span className="text-3xl">📄</span>
          <h3 className="font-bold text-slate-900">No Rental Contracts Found</h3>
          <p className="text-xs text-slate-500">Book a vehicle to generate your paperless rental agreement.</p>
          <Link to="/customer/quote">
            <Button size="sm" className="bg-teal-700 hover:bg-teal-800 text-white font-bold mt-2">
              Book a Vehicle →
            </Button>
          </Link>
        </Card>
      ) : (
        <div className="space-y-4">
          {customerContracts.map((c) => (
            <Card key={c._id} className="p-5 space-y-4 border-slate-200 hover:border-sky-500 transition-all">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-teal-800 text-sm">{c.contractRef}</span>
                    {c.customerSigned ? (
                      <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full border border-emerald-200">
                        ✓ Customer signed
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 text-[10px] font-bold rounded-full border border-amber-200">
                        ✍️ E-Sign Required
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Booking Reference: <strong className="font-mono text-slate-800">{c.bookingNumber}</strong>
                  </p>
                </div>

                <div className="text-left sm:text-right">
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Total Rental Package</span>
                  <span className="font-extrabold text-slate-900 text-base">
                    {c.total === null ? 'Not priced' : inr(c.total)}
                  </span>
                </div>
              </div>

              {/* Start & End Dates Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Assigned Vehicle</span>
                  <span className="font-bold text-slate-900 block mt-0.5">
                    {c.vehicleName || 'Vehicle not assigned'}
                    {c.vehiclePlate && (
                      <span className="ml-1 font-mono text-[11px] font-semibold text-slate-500">· {c.vehiclePlate}</span>
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contract Start Date</span>
                  <span className="font-bold text-slate-900 block mt-0.5">📅 {c.startDate}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contract End Date</span>
                  <span className="font-bold text-slate-900 block mt-0.5">🏁 {c.endDate}</span>
                </div>
              </div>

              {/* Action Buttons Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedDetailBooking(c)}
                    className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs border border-slate-300 transition"
                  >
                    👁️ Preview Details
                  </button>

                  {c.archiveUrl ? (
                    <a
                      href={c.archiveUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs shadow transition flex items-center gap-1.5"
                    >
                      Download Signed PDF
                    </a>
                  ) : (
                    <button
                      onClick={() => setSelectedDocBooking(c)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs shadow transition flex items-center gap-1.5"
                    >
                      Download Formal PDF
                    </button>
                  )}
                </div>

                {!c.customerSigned ? (
                  <Link to={`/customer/esign/${c._id || c.bookingNumber}`}>
                    <Button className="bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs shadow-md">
                      ✍️ Open & Sign Contract →
                    </Button>
                  </Link>
                ) : (
                  <span className="text-xs text-emerald-700 font-bold flex items-center gap-1">
                    ✓ Contract Executed & Persisted
                  </span>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Contract Detail & Document Preview Modal */}
      {selectedDetailBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl space-y-5 border border-slate-200 animate-in fade-in max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <span className="px-2.5 py-0.5 bg-teal-100 text-teal-800 text-[10px] font-bold rounded-full">
                  Customer Contract Preview
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  Contract #{selectedDetailBooking.contractRef}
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
                    {selectedDetailBooking.startDate}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Contract End Date</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                    {selectedDetailBooking.endDate}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                <span className="text-[10px] text-slate-400 uppercase font-bold block">Assigned Vehicle Particulars</span>
                <div className="font-bold text-slate-900 text-sm">
                  {selectedDetailBooking.vehicleName || 'Vehicle not assigned'}
                </div>
                <div className="text-sky-700 font-mono font-bold">
                  Plate Registration: {selectedDetailBooking.vehiclePlate || 'Not assigned'}
                </div>
                <div className="text-slate-500">
                  Pickup Terminal: {selectedDetailBooking.trip?.pickup || 'Not recorded'}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t">
              <Button
                variant="secondary"
                onClick={() => setSelectedDetailBooking(null)}
                className="text-xs font-bold"
              >
                Close
              </Button>
              <Button
                onClick={() => {
                  const b = selectedDetailBooking;
                  setSelectedDetailBooking(null);
                  setSelectedDocBooking(b);
                }}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
              >
                📥 Open & Download Formal PDF Document →
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* PDF Printable Agreement Document Modal */}
      {selectedDocBooking && (
        <DigitalRentalAgreementDocument
          bookingNumber={selectedDocBooking.bookingNumber}
          customerName={customer?.name || 'Valued Customer'}
          customerPhone={customer?.phone || ''}
          customerEmail={(customer as any)?.email || ''}
          customerAddress={(customer as any)?.address || ''}
          vehicleModel={selectedDocBooking.vehicleName || ''}
          plateNumber={selectedDocBooking.vehiclePlate || ''}
          pickupLocation={selectedDocBooking.trip?.pickupAddress || selectedDocBooking.trip?.pickup || ''}
          scheduledAt={selectedDocBooking.startIso ? selectedDocBooking.startDate : ''}
          returnAt={selectedDocBooking.endIso ? selectedDocBooking.endDate : ''}
          totalFare={selectedDocBooking.total ?? 0}
          customerSignatureUrl={selectedDocBooking.signatureUrl}
          signedAt={selectedDocBooking.signedAt}
          onClose={() => setSelectedDocBooking(null)}
        />
      )}
    </div>
  );
}
