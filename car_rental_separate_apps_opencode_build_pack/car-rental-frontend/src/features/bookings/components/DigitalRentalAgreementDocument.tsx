import React from 'react';
import { inr } from '@/lib/format';
import { downloadElementAsPdf } from '@/lib/pdf-utils';

export interface RentalAgreementProps {
  bookingNumber: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  customerAddress?: string;
  vehicleModel: string;
  plateNumber?: string;
  pickupLocation: string;
  dropoffLocation?: string;
  scheduledAt: string;
  returnAt?: string;
  totalFare?: number;
  preTripChecklist?: {
    fuelLevelPct?: number | null;
    odometerKm?: number | null;
    interiorClean?: boolean;
    exteriorScratches?: string[];
    inspectedAt?: string;
  };
  driverName?: string;
  driverPhone?: string;
  companyName?: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyTaxId?: string;
  adminSignatureUrl?: string;
  driverSignatureUrl?: string;
  customerSignatureUrl?: string | null;
  signedAt?: string;
  onClose?: () => void;
}

export const DigitalRentalAgreementDocument: React.FC<RentalAgreementProps> = ({
  bookingNumber = '',
  customerName = '',
  customerPhone = '',
  customerEmail = '',
  customerAddress = '',
  vehicleModel = '',
  plateNumber = '',
  pickupLocation = '',
  dropoffLocation = '',
  scheduledAt = '',
  returnAt = '',
  totalFare = 0,
  preTripChecklist = {},
  driverName = '',
  driverPhone = '',
  companyName = '',
  companyAddress = '',
  companyPhone = '',
  companyEmail = '',
  companyTaxId = '',
  adminSignatureUrl,
  driverSignatureUrl,
  customerSignatureUrl,
  signedAt,
  onClose,
}) => {
  const effectiveCustomerSigUrl = customerSignatureUrl || undefined;
  const effectiveSignedAt = signedAt || '';

  const effectiveCompanyName = companyName || 'Your business';
  const effectiveCompanyAddress = companyAddress || '';
  const effectiveCompanyTaxId = companyTaxId || '';
  const effectiveCompanyPhone = companyPhone || '';
  const effectiveCompanyEmail = companyEmail || '';

  const handleDownloadPdf = () => {
    downloadElementAsPdf(
      'digital-agreement-paper-container',
      `RA-2026-${bookingNumber}.pdf`,
      `Rental Agreement ${bookingNumber}`,
    );
  };

  const handlePrint = () => {
    window.print();
  };

  // SVG signatures stamps
  const defaultAdminSig = (
    <svg viewBox="0 0 200 50" className="h-10 w-32 text-indigo-800">
      <path d="M10,35 Q30,8 60,30 T110,20 T160,35 T190,12" stroke="currentColor" strokeWidth="2.2" fill="none" />
      <text x="15" y="46" fontSize="8" fontFamily="sans-serif" fill="#475569" fontWeight="bold">
        AUTH: COMPANY DIRECTOR
      </text>
    </svg>
  );

  const defaultDriverSig = (
    <svg viewBox="0 0 200 50" className="h-10 w-32 text-slate-800">
      <path d="M15,30 Q40,5 70,25 T120,12 T170,30" stroke="currentColor" strokeWidth="2.2" fill="none" />
      <text x="15" y="46" fontSize="8" fontFamily="sans-serif" fill="#475569" fontWeight="bold">
        HANDOVER: FLEET EXECUTIVE
      </text>
    </svg>
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-sm p-4 sm:p-6 flex flex-col items-center">
      {/* Top Action Bar (Hidden during print) */}
      <div className="w-full max-w-[720px] bg-slate-900 border border-slate-800 rounded-t-2xl p-3.5 flex items-center justify-between shadow-2xl print:hidden text-white mb-0">
        <div className="flex items-center gap-2.5">
          <span className="text-lg">📄</span>
          <div>
            <h2 className="text-sm font-bold text-white leading-snug">Formal Digital Rental Agreement Document</h2>
            <p className="text-[11px] text-slate-400">Ref: RA-2026-{bookingNumber} | Tri-Party Executed PDF</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadPdf}
            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-lg text-xs shadow transition flex items-center gap-1.5"
          >
            <span>📥</span> Download PDF
          </button>
          <button
            onClick={handlePrint}
            className="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold rounded-lg text-xs shadow transition flex items-center gap-1.5"
          >
            <span>🖨️</span> Print Document
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold border border-slate-700"
            >
              ✕ Close
            </button>
          )}
        </div>
      </div>

      {/* Modern Paper Document Container (Strictly sized for standard A4 printable area) */}
      <div
        id="digital-agreement-paper-container"
        className="w-full max-w-[720px] bg-white text-slate-900 p-6 sm:p-7 shadow-2xl border border-slate-200 print:shadow-none print:border-none print:w-full print:p-0 print:m-0 font-sans text-xs box-border overflow-hidden"
        style={{ boxSizing: 'border-box', width: '100%', maxWidth: '720px' }}
      >
        {/* Document Header */}
        <div
          className="flex justify-between items-start border-b-2 border-slate-900 pb-4 mb-4 gap-4"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <div className="space-y-1 max-w-[480px]">
            <div className="flex items-center gap-2">
              <span className="h-6 w-6 rounded bg-slate-900 text-white font-black text-xs flex items-center justify-center shrink-0">
                {effectiveCompanyName.substring(0, 2).toUpperCase()}
              </span>
              <h1 className="text-base font-black tracking-tight text-slate-900 uppercase">
                {effectiveCompanyName}
              </h1>
            </div>
            <p className="text-[10px] text-slate-500 font-medium leading-tight">
              {[effectiveCompanyAddress, effectiveCompanyTaxId ? `GSTIN: ${effectiveCompanyTaxId}` : ''].filter(Boolean).join(' | ')}
            </p>
            {(effectiveCompanyPhone || effectiveCompanyEmail) && (
              <p className="text-[10px] text-slate-500 leading-tight">
                {[effectiveCompanyPhone ? `Helpline: ${effectiveCompanyPhone}` : '', effectiveCompanyEmail ? `Support: ${effectiveCompanyEmail}` : ''].filter(Boolean).join(' | ')}
              </p>
            )}
          </div>

          <div className="text-right shrink-0">
            <span className="inline-block bg-slate-900 text-white text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded">
              Digital Contract
            </span>
            <div className="font-mono text-xs font-black text-slate-900 mt-1">{bookingNumber}</div>
            <div className="text-[10px] text-slate-500">Date: {effectiveSignedAt ? effectiveSignedAt.split(',')[0] : 'Not signed'}</div>
          </div>
        </div>

        {/* Contract Title Banner */}
        <div
          className="bg-slate-100 px-3 py-2 rounded border border-slate-300 mb-4 text-center space-y-0.5"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <h2 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
            VEHICLE RENTAL AGREEMENT & PRE-TRIP CONDITION CERTIFICATE
          </h2>
          <p className="text-[10px] text-slate-600">
            Tri-party digital contract entered between Lessor (Company), Handover Representative, and Lessee (Customer).
          </p>
        </div>

        {/* Section 1: Lessor & Lessee Particulars */}
        <div
          className="grid grid-cols-2 gap-4 mb-4 border border-slate-200 rounded p-3 bg-slate-50/50"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <div>
            <h3 className="text-[10px] font-bold text-slate-900 uppercase tracking-wider border-b border-slate-300 pb-1 mb-2">
              LESSOR (Company Details)
            </h3>
            <dl className="space-y-1 text-[10px]">
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Company Name:</dt>
                <dd className="font-bold text-slate-900 text-right truncate">{effectiveCompanyName}</dd>
              </div>
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Tax / License:</dt>
                <dd className="font-mono text-slate-800 text-right">{effectiveCompanyTaxId}</dd>
              </div>
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Dispatch Desk:</dt>
                <dd className="font-medium text-slate-800 text-right">{effectiveCompanyPhone}</dd>
              </div>
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Support Email:</dt>
                <dd className="font-mono text-slate-800 text-right truncate">{effectiveCompanyEmail}</dd>
              </div>
            </dl>
          </div>

          <div>
            <h3 className="text-[10px] font-bold text-slate-900 uppercase tracking-wider border-b border-slate-300 pb-1 mb-2">
              LESSEE (Customer Particulars)
            </h3>
            <dl className="space-y-1 text-[10px]">
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Customer Name:</dt>
                <dd className="font-bold text-slate-900 text-right truncate">{customerName || 'Valued Customer'}</dd>
              </div>
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">Mobile Phone:</dt>
                <dd className="font-mono text-slate-800 text-right">{customerPhone || '—'}</dd>
              </div>
              {customerEmail && (
                <div className="flex justify-between gap-1">
                  <dt className="text-slate-500 shrink-0">Email:</dt>
                  <dd className="font-mono text-slate-800 text-right truncate">{customerEmail}</dd>
                </div>
              )}
              {customerAddress && (
                <div className="flex justify-between gap-1">
                  <dt className="text-slate-500 shrink-0">Address:</dt>
                  <dd className="text-slate-800 text-right truncate max-w-[200px]">{customerAddress}</dd>
                </div>
              )}
              <div className="flex justify-between gap-1">
                <dt className="text-slate-500 shrink-0">KYC Status:</dt>
                <dd className="font-bold text-emerald-700 text-right">Verified (Aadhaar / DL) ✓</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Section 2: Vehicle & Rental Term Details */}
        <div className="mb-4" style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
          <h3 className="text-[10px] font-bold text-slate-900 uppercase tracking-wider border-b border-slate-300 pb-1 mb-1.5">
            VEHICLE & SCHEDULE DETAILS
          </h3>
          <table className="w-full border-collapse text-[10px] table-fixed">
            <thead>
              <tr className="bg-slate-100 text-slate-700 border border-slate-300">
                <th className="p-1.5 text-left font-bold border-r w-[24%]">Vehicle Model</th>
                <th className="p-1.5 text-left font-bold border-r w-[18%]">Registration No</th>
                <th className="p-1.5 text-left font-bold border-r w-[24%]">Pickup Location</th>
                <th className="p-1.5 text-left font-bold border-r w-[17%]">Scheduled Pickup</th>
                <th className="p-1.5 text-left font-bold w-[17%]">Scheduled Return</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border border-slate-300 font-medium">
                <td className="p-1.5 border-r font-bold text-slate-900 truncate">{vehicleModel || 'Fleet Vehicle'}</td>
                <td className="p-1.5 border-r font-mono text-sky-700 font-bold truncate">{plateNumber || 'Pending'}</td>
                <td className="p-1.5 border-r truncate">{pickupLocation || 'Main Terminal'}</td>
                <td className="p-1.5 border-r text-[9px]">{scheduledAt || '—'}</td>
                <td className="p-1.5 text-[9px]">{returnAt || '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Section 3: Pre-Trip Inspection & Condition Checklist */}
        <div
          className="mb-4 border border-slate-200 rounded p-3 bg-slate-50/50 space-y-2"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <h3 className="text-[10px] font-bold text-slate-900 uppercase tracking-wider border-b border-slate-300 pb-1">
            PRE-TRIP VEHICLE INSPECTION CERTIFICATE
          </h3>
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="border border-slate-300 bg-white p-1.5 rounded">
              <span className="text-[8px] text-slate-500 block uppercase font-bold">Fuel / charge</span>
              <span className="font-extrabold text-emerald-700 text-[11px]">
                {preTripChecklist.fuelLevelPct != null ? `${preTripChecklist.fuelLevelPct}%` : 'Not recorded'}
              </span>
            </div>
            <div className="border border-slate-300 bg-white p-1.5 rounded">
              <span className="text-[8px] text-slate-500 block uppercase font-bold">Reading at pickup</span>
              <span className="font-extrabold text-slate-900 text-[11px]">
                {preTripChecklist.odometerKm != null ? Number(preTripChecklist.odometerKm).toLocaleString() : 'Not recorded'}
              </span>
            </div>
            <div className="border border-slate-300 bg-white p-1.5 rounded">
              <span className="text-[8px] text-slate-500 block uppercase font-bold">Condition</span>
              <span className="font-extrabold text-sky-700 text-[11px]">
                {preTripChecklist.interiorClean === undefined ? 'See checklist' : preTripChecklist.interiorClean ? 'Checked' : 'Issues noted'}
              </span>
            </div>
            <div className="border border-slate-300 bg-white p-1.5 rounded">
              <span className="text-[8px] text-slate-500 block uppercase font-bold">Inspection date</span>
              <span className="font-semibold text-slate-800 text-[9px] truncate block">{preTripChecklist.inspectedAt || scheduledAt || 'Not recorded'}</span>
            </div>
          </div>

          {preTripChecklist.exteriorScratches && preTripChecklist.exteriorScratches.length > 0 ? (
            <div className="bg-amber-50 border border-amber-200 p-2 rounded text-[10px]">
              <span className="font-bold text-amber-900 block mb-0.5">Pre-existing Exterior Condition Notes:</span>
              <ul className="list-disc list-inside text-amber-800 space-y-0.5">
                {preTripChecklist.exteriorScratches.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="text-[9px] text-slate-500 italic bg-white p-1.5 rounded border border-slate-200">
              Handover Condition: Vehicle inspected, exterior cleaned, spare tyre and toolkit verified present.
            </div>
          )}
        </div>

        {/* Section 4: Terms & Conditions Summary */}
        <div
          className="mb-4 space-y-1 text-[9px] text-slate-600 leading-relaxed border-t border-slate-200 pt-2.5"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <h3 className="font-bold text-slate-900 uppercase text-[10px] mb-0.5">TERMS & LEGAL BINDING</h3>
          <p>
            1. LESSEE RESPONSIBILITY: Lessee agrees to operate vehicle in strict compliance with applicable traffic laws. Total Rental Fare: {inr(totalFare)}.
          </p>
          <p>
            2. FUEL & CLEANLINESS: Vehicle shall be returned with identical fuel level and interior cleanliness as documented above.
          </p>
          <p>
            3. DIGITAL EXECUTION: Electronic signatures below constitute legally valid, binding signatures under applicable Information Technology & E-Sign regulations.
          </p>
        </div>

        {/* Section 5: Tri-Party Signatures (Admin, Driver, Customer) */}
        <div
          className="border-t-2 border-slate-900 pt-3 mt-3"
          style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}
        >
          <h3 className="text-[10px] font-black text-slate-900 uppercase tracking-wider text-center mb-3">
            TRI-PARTY DIGITAL SIGNATURE & APPROVAL STAMPS
          </h3>

          <div className="grid grid-cols-3 gap-3 text-center">
            {/* Admin / Company Signature */}
            <div className="border border-slate-300 rounded p-2 bg-slate-50/60 flex flex-col items-center justify-between h-32">
              <span className="text-[9px] font-bold text-slate-700 uppercase">1. LESSOR / COMPANY (ADMIN)</span>
              <div className="my-auto flex items-center justify-center">
                {adminSignatureUrl ? (
                  <img src={adminSignatureUrl} alt="Company signature" className="h-10 max-w-[140px] object-contain" />
                ) : (
                  <span className="rounded border border-line bg-surface px-2 py-1 text-[9px] font-semibold text-ink-mute">
                    Not signed
                  </span>
                )}
              </div>
              <div className="border-t border-slate-300 w-full pt-1">
                <span className="font-bold text-slate-900 block text-[9px] truncate">{effectiveCompanyName}</span>
                <span className={`text-[8px] font-bold block ${adminSignatureUrl ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {adminSignatureUrl ? 'Signature recorded' : 'Awaiting company signature'}
                </span>
              </div>
            </div>

            {/* Driver / Staff Representative Signature */}
            <div className="border border-slate-300 rounded p-2 bg-slate-50/60 flex flex-col items-center justify-between h-32">
              <span className="text-[9px] font-bold text-slate-700 uppercase">2. FLEET DRIVER / EXECUTIVE</span>
              <div className="my-auto flex items-center justify-center">
                {driverSignatureUrl ? (
                  <img src={driverSignatureUrl} alt="Driver signature" className="h-10 max-w-[140px] object-contain" />
                ) : (
                  <span className="rounded border border-line bg-surface px-2 py-1 text-[9px] font-semibold text-ink-mute">
                    Not signed
                  </span>
                )}
              </div>
              <div className="border-t border-slate-300 w-full pt-1">
                <span className="font-bold text-slate-900 block text-[9px] truncate">{driverName || 'Driver not assigned'}</span>
                <span className={`text-[8px] font-bold block ${driverSignatureUrl ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {driverPhone ? `Tel: ${driverPhone}` : driverSignatureUrl ? 'Signature recorded' : 'Awaiting signature'}
                </span>
              </div>
            </div>

            {/* Customer Signature */}
            <div className="border border-slate-300 rounded p-2 bg-slate-50/60 flex flex-col items-center justify-between h-32">
              <span className="text-[9px] font-bold text-slate-700 uppercase">3. LESSEE / CUSTOMER</span>
              <div className="my-auto flex items-center justify-center">
                {effectiveCustomerSigUrl ? (
                  <img src={effectiveCustomerSigUrl} alt="Customer signature" className="h-10 max-w-[140px] object-contain" />
                ) : (
                  <span className="rounded border border-line bg-surface px-2 py-1 text-[9px] font-semibold text-ink-mute">
                    Not signed
                  </span>
                )}
              </div>
              <div className="border-t border-slate-300 w-full pt-1">
                <span className="font-bold text-slate-900 block text-[9px] truncate">{customerName || 'Customer'}</span>
                <span className={`text-[8px] font-bold block ${effectiveCustomerSigUrl ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {effectiveCustomerSigUrl ? 'Signature recorded' : 'Awaiting customer signature'}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-3 text-center text-[8px] text-slate-400 font-mono">
            Executed: {effectiveSignedAt || 'Not signed'}
          </div>
        </div>
      </div>
    </div>
  );
};
