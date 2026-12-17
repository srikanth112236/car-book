import React, { useRef, useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { fmtDateTime } from '@/lib/format';
import { DigitalRentalAgreementDocument } from '@/features/bookings/components/DigitalRentalAgreementDocument';
import { getSavedMasterSignature, saveContractSignature, getContractSignature } from '@/shared/components/ui/ESignatureSettingsCard';
import { emitHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import {
  contractTotal,
  contractVehicleName,
  contractVehiclePlate,
  resolveContractReturnAt,
} from '@/features/customer-portal/contract-view';

function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) return false;
  }
  return true;
}

export const CustomerESignPage: React.FC = () => {
  const { bookingId } = useParams<{ bookingId: string }>();
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const customer = usePortalStore((s) => s.snapshot?.customer);
  
  const matchedBooking = bookings.find((b) => b._id === bookingId || b.bookingNumber === bookingId);
  // Phase 3: no BK-9921 fallback — unknown booking is an error state, never a fake signed doc.
  const effectiveBookingId = matchedBooking?._id || bookingId || '';
  const storageKey = `wh-esign-${effectiveBookingId}`;
  void storageKey;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [isSigned, setIsSigned] = useState(false);
  const [signedAt, setSignedAt] = useState<string>(new Date().toLocaleString());
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [signedDataUrl, setSignedDataUrl] = useState<string | null>(null);
  const [showDocModal, setShowDocModal] = useState(false);

  // Saved Master Signature integration
  const [savedMasterSig, setSavedMasterSig] = useState<string | null>(null);
  const [sigMode, setSigMode] = useState<'saved' | 'canvas'>('canvas');

  const contractReturnIso = resolveContractReturnAt(matchedBooking);
  const bookingInfo = {
    bookingNumber: matchedBooking?.bookingNumber || bookingId || '',
    customerName: customer?.name || 'Valued Customer',
    customerPhone: customer?.phone || '',
    vehicleModel: contractVehicleName(matchedBooking) || 'Assigned vehicle',
    plateNumber: contractVehiclePlate(matchedBooking),
    rentalPeriod: matchedBooking?.scheduledAt ? `${fmtDateTime(matchedBooking.scheduledAt)}` : '',
    scheduledAt: matchedBooking?.scheduledAt ? fmtDateTime(matchedBooking.scheduledAt) : '',
    returnAt: contractReturnIso ? fmtDateTime(contractReturnIso) : '',
    pickupLocation: matchedBooking?.trip?.pickup || '',
    totalFare: contractTotal(matchedBooking) ?? 0,
    preTripChecklist: {
      fuelLevelPct: (matchedBooking as any)?.pickupHandover?.fuelLevelPct ?? null,
      odometerKm: (matchedBooking as any)?.pickupHandover?.odometerKm ?? null,
      interiorClean: (matchedBooking as any)?.pickupHandover?.interiorClean ?? null,
      exteriorScratches: (matchedBooking as any)?.pickupHandover?.exteriorScratches || [],
      inspectedAt: (matchedBooking as any)?.pickupHandover?.scannedAt
        ? fmtDateTime((matchedBooking as any).pickupHandover.scannedAt)
        : '',
    },
  };

  // Load persistence & saved master signature on mount.
  // Phase 3: signed state comes from the SERVER contract only — localStorage
  // is a preview cache, never proof of signing.
  useEffect(() => {
    // 1. Check saved master signature from settings
    const masterSig = getSavedMasterSignature(customer?.phone);
    if (masterSig) {
      setSavedMasterSig(masterSig);
      setSigMode('saved');
    }

    // 2. Server is the source of truth for signed status.
    if (!effectiveBookingId) return;
    let cancelled = false;
    portalApi.contract(effectiveBookingId)
      .then((contract) => {
        if (cancelled) return;
        const c = (contract as any)?.contract ?? contract;
        if (c?.status === 'Signed') {
          setIsSigned(true);
          setAgreedTerms(true);
          if (c.signedAt) setSignedAt(new Date(c.signedAt).toLocaleString());
          if (c.signatureDataUrl) {
            setSignedDataUrl(c.signatureDataUrl);
          } else {
            const cached = getContractSignature(effectiveBookingId, matchedBooking?.bookingNumber, customer?.phone);
            if (cached.signed && cached.signatureUrl) setSignedDataUrl(cached.signatureUrl);
          }
        }
      })
      .catch(() => { /* leave unsigned on fetch failure */ });
    return () => { cancelled = true; };
  }, [effectiveBookingId, matchedBooking?.bookingNumber, customer?.phone]);

  useEffect(() => {
    if (!isSigned && sigMode === 'canvas') {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
        }
      }
    }
  }, [isSigned, sigMode]);

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    setIsDrawing(true);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.beginPath();
        ctx.moveTo(clientX - rect.left, clientY - rect.top);
      }
    }
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      if (ctx) {
        ctx.lineTo(clientX - rect.left, clientY - rect.top);
        ctx.stroke();
      }
    }
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  };

  const handleCompleteSign = async () => {
    setSignError(null);
    let dataUrl: string | null = null;

    if (sigMode === 'saved' && savedMasterSig) {
      dataUrl = savedMasterSig;
    } else {
      const canvas = canvasRef.current;
      if (!canvas) return;
      // Phase 3: blank-canvas signatures are rejected.
      if (isCanvasBlank(canvas)) {
        setSignError('Signature canvas is blank. Please draw your signature before signing.');
        return;
      }
      dataUrl = canvas.toDataURL('image/png');
    }

    if (!dataUrl) return;
    if (!effectiveBookingId) {
      setSignError('Unknown booking. Cannot sign without a valid booking reference.');
      return;
    }

    setSubmitting(true);
    try {
      // Phase 3: signature is valid only after the server records it.
      await portalApi.signContract(effectiveBookingId, dataUrl);
    } catch (err: any) {
      setSubmitting(false);
      setSignError(err?.message || 'Failed to record signature on server. Please retry.');
      return;
    }

    // Server confirmed — cache locally (cache only, never source of truth).
    const savedRecord = saveContractSignature(
      effectiveBookingId,
      matchedBooking?.bookingNumber,
      customer?.phone,
      dataUrl
    );

    setSignedDataUrl(dataUrl);
    setSignedAt(savedRecord.signedAt || new Date().toLocaleString());

    emitHandoverRealtimeEvent({
      type: 'KYC_SUBMITTED',
      bookingId: effectiveBookingId,
      bookingNumber: bookingInfo.bookingNumber,
      senderRole: 'customer',
      timestamp: new Date().toISOString(),
      payload: { signed: true, signatureUrl: dataUrl },
    });

    setSubmitting(false);
    setIsSigned(true);
    setShowDocModal(true);
  };

  // Phase 3: unknown booking — error state, never a fake prefilled document.
  if (!matchedBooking && !bookingId) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
          <h1 className="text-lg font-bold text-slate-900">Booking not found</h1>
          <p className="text-sm text-slate-500">No booking reference was provided. Please open this page from your booking details.</p>
          <Link to="/customer/bookings" className="text-xs font-bold text-sky-600 hover:underline">← Back to my bookings</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-6 text-ink pb-16">
      {/* Top Navigation */}
      <div className="flex items-center justify-between">
        <Link
          to={`/customer/bookings/${matchedBooking?._id || bookingId}`}
          className="text-xs font-bold text-teal-700 hover:text-teal-800 inline-flex items-center gap-1 bg-white px-3 py-1.5 rounded-lg border border-line shadow-xs transition"
        >
          ← Back to Booking Details
        </Link>
        <span className="text-xs text-ink-mute font-mono">Secure SSL 256-bit Encrypted</span>
      </div>

      {/* Header Card */}
      <div className="bg-gradient-to-r from-teal-50 via-white to-sky-50 border border-teal-200 p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-teal-100 text-teal-800 border border-teal-300 text-[11px] font-extrabold uppercase tracking-wider rounded-full">
              Paperless E-Sign Portal
            </span>
            {isSigned ? (
              <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-bold rounded-full">
                ✓ Signed & Persisted
              </span>
            ) : (
              <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold rounded-full">
                Action Required
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-ink mt-2">Digital Rental Agreement Sign-off</h1>
          <p className="text-ink-soft text-xs mt-1">
            Booking Ref: <strong className="text-teal-700 font-mono">{bookingInfo.bookingNumber}</strong> | Customer: <strong className="text-ink">{bookingInfo.customerName}</strong>
          </p>
        </div>

        {isSigned && (
          <button
            onClick={() => setShowDocModal(true)}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow-xs transition whitespace-nowrap flex items-center gap-2"
          >
            <span>📥</span> Download Formal Agreement PDF
          </button>
        )}
      </div>

      {/* Step Guide Stepper */}
      <div className="grid grid-cols-3 gap-2 text-center text-xs font-semibold">
        <div className="bg-teal-50 border border-teal-300 text-teal-900 p-2.5 rounded-xl flex items-center justify-center gap-2 shadow-xs">
          <span className="w-5 h-5 rounded-full bg-teal-600 text-white font-black text-[10px] flex items-center justify-center">1</span>
          <span className="hidden sm:inline">Pre-Trip Condition</span>
          <span className="sm:hidden">Condition</span>
        </div>
        <div className={`border p-2.5 rounded-xl flex items-center justify-center gap-2 shadow-xs transition ${agreedTerms ? 'bg-teal-50 border-teal-300 text-teal-900' : 'bg-surface border-line text-ink-mute'}`}>
          <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 font-black text-[10px] flex items-center justify-center">2</span>
          <span className="hidden sm:inline">Rental Terms</span>
          <span className="sm:hidden">Terms</span>
        </div>
        <div className={`border p-2.5 rounded-xl flex items-center justify-center gap-2 shadow-xs transition ${isSigned ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-surface border-line text-ink-mute'}`}>
          <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 font-black text-[10px] flex items-center justify-center">3</span>
          <span className="hidden sm:inline">Digital Signature</span>
          <span className="sm:hidden">Signature</span>
        </div>
      </div>

      {/* Main Form Container */}
      <div className="bg-surface border border-line rounded-2xl p-6 space-y-6 shadow-xs">
        {/* Step 1: Vehicle & Rental Overview */}
        <div className="space-y-3">
          <h3 className="text-base font-bold text-ink flex items-center gap-2">
            <span>🚗</span> Step 1: Vehicle & Pre-Trip Inspection Summary
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-[#f8faf9] p-4 rounded-xl border border-line text-xs">
            <div>
              <span className="text-[10px] text-ink-mute uppercase font-bold block">Assigned Vehicle</span>
              <span className="font-bold text-ink text-sm">{bookingInfo.vehicleModel}</span>
              <span className="text-xs text-teal-700 block font-mono mt-0.5">{bookingInfo.plateNumber}</span>
            </div>
            <div>
              <span className="text-[10px] text-ink-mute uppercase font-bold block">Rental Schedule</span>
              <span className="font-semibold text-ink-soft block mt-0.5">{bookingInfo.rentalPeriod}</span>
            </div>
            <div>
              <span className="text-[10px] text-ink-mute uppercase font-bold block">Handover Terminal</span>
              <span className="font-semibold text-ink-soft block mt-0.5">{bookingInfo.pickupLocation}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="bg-[#f8faf9] p-3 rounded-xl border border-line">
              <span className="text-ink-mute block text-[10px] uppercase font-bold">Fuel Level</span>
              <span className="font-bold text-emerald-700 text-sm">{bookingInfo.preTripChecklist.fuelLevelPct ?? '—'}{bookingInfo.preTripChecklist.fuelLevelPct != null ? '% Full' : ''}</span>
            </div>
            <div className="bg-[#f8faf9] p-3 rounded-xl border border-line">
              <span className="text-ink-mute block text-[10px] uppercase font-bold">Initial Odometer</span>
              <span className="font-bold text-ink text-sm">{bookingInfo.preTripChecklist.odometerKm ?? '—'}{bookingInfo.preTripChecklist.odometerKm != null ? ' km' : ''}</span>
            </div>
            <div className="bg-[#f8faf9] p-3 rounded-xl border border-line">
              <span className="text-ink-mute block text-[10px] uppercase font-bold">Interior Sanitization</span>
              <span className="font-bold text-teal-700 text-sm">{bookingInfo.preTripChecklist.interiorClean == null ? '—' : bookingInfo.preTripChecklist.interiorClean ? 'Passed ✓' : 'Pending'}</span>
            </div>
            <div className="bg-[#f8faf9] p-3 rounded-xl border border-line">
              <span className="text-ink-mute block text-[10px] uppercase font-bold">Inspected Date</span>
              <span className="font-bold text-ink-soft text-xs">{bookingInfo.preTripChecklist.inspectedAt || '—'}</span>
            </div>
          </div>

          {bookingInfo.preTripChecklist.exteriorScratches.length > 0 && (
            <div className="bg-amber-950/30 p-3.5 rounded-xl border border-amber-500/30 text-xs">
              <span className="text-amber-400 font-bold block mb-1">🔍 Pre-Existing Vehicle Condition Notes:</span>
              <ul className="list-disc list-inside text-amber-200 space-y-0.5">
                {bookingInfo.preTripChecklist.exteriorScratches.map((note: string, idx: number) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Step 2: Legal Terms Scrollbox */}
        <div className="space-y-3 pt-2 border-t border-line">
          <h3 className="text-base font-bold text-ink flex items-center gap-2">
            <span>📜</span> Step 2: Rental Terms & Legal Agreement
          </h3>
          <div className="bg-[#f8faf9] p-4 rounded-xl border border-line max-h-44 overflow-y-auto text-xs text-ink-soft leading-relaxed space-y-2 font-mono">
            <p>
              1. LESSEE OBLIGATIONS: The Lessee agrees to operate the vehicle responsibly and in compliance with all motor vehicle laws.
            </p>
            <p>
              2. DEPOSIT & INSURANCE: Pre-authorization hold of security deposit applies for incidental charges or traffic citations during rental period.
            </p>
            <p>
              3. FUEL & RETURN CONDITION: Vehicle must be returned with identical fuel level and interior cleanliness as noted in Step 1 report.
            </p>
            <p>
              4. SPEED & GEOPROTECTION: GPS telemetry monitoring enabled for safety and emergency dispatch support.
            </p>
          </div>

          <label className="flex items-center gap-3 pt-1 text-xs sm:text-sm text-ink cursor-pointer bg-[#f8faf9] p-3 rounded-xl border border-line hover:border-teal-400 transition">
            <input
              type="checkbox"
              checked={agreedTerms}
              onChange={(e) => setAgreedTerms(e.target.checked)}
              className="w-5 h-5 rounded bg-white border-line text-teal-600 focus:ring-teal-500"
            />
            <span className="font-medium text-xs sm:text-sm">
              I have inspected the pre-trip vehicle condition report and accept all rental contract terms & conditions.
            </span>
          </label>
        </div>

        {/* Step 3: E-Signature Canvas / Saved Master Signature Option */}
        <div className="space-y-3 pt-2 border-t border-line">
          <h3 className="text-base font-bold text-ink flex items-center justify-between">
            <span className="flex items-center gap-2">
              <span>✍️</span> Step 3: Customer Digital Signature
            </span>
            {!isSigned && sigMode === 'canvas' && (
              <button onClick={clearCanvas} className="text-xs text-teal-700 font-bold hover:underline">
                Clear Canvas
              </button>
            )}
          </h3>

          {!isSigned ? (
            <div className="space-y-4">
              {/* Signature Source Toggle (Saved Master Sig vs Draw New) */}
              {savedMasterSig && (
                <div className="bg-[#f8faf9] p-3 rounded-xl border border-line flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="font-bold text-ink">Choose Signature Source:</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSigMode('saved')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition ${
                        sigMode === 'saved'
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-white text-ink-soft border border-line hover:bg-slate-50'
                      }`}
                    >
                      ✓ Use Saved Signature from Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => setSigMode('canvas')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition ${
                        sigMode === 'canvas'
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-white text-ink-soft border border-line hover:bg-slate-50'
                      }`}
                    >
                      ✏️ Draw New Signature
                    </button>
                  </div>
                </div>
              )}

              {/* View 1: Using Saved Master Signature */}
              {sigMode === 'saved' && savedMasterSig ? (
                <div className="bg-[#f8faf9] rounded-xl border border-teal-200 p-4 space-y-3 flex flex-col items-center">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                    <span>✓ Using Saved Master E-Signature from Profile Settings</span>
                  </div>
                  <div className="bg-white p-3 rounded-lg border border-line shadow-xs">
                    <img src={savedMasterSig} alt="Saved Master Signature" className="h-16 object-contain" />
                  </div>
                  <p className="text-[11px] text-ink-mute text-center">
                    This saved signature will be applied to this contract without touching your master profile settings.
                  </p>
                </div>
              ) : (
                /* View 2: Drawing New Signature Canvas */
                <div className="space-y-2">
                  <div className="bg-white rounded-xl border-2 border-dashed border-teal-200 p-2 flex justify-center shadow-xs">
                    <canvas
                      ref={canvasRef}
                      width={500}
                      height={160}
                      onMouseDown={startDrawing}
                      onMouseMove={draw}
                      onMouseUp={stopDrawing}
                      onMouseLeave={stopDrawing}
                      onTouchStart={startDrawing}
                      onTouchMove={draw}
                      onTouchEnd={stopDrawing}
                      className="w-full max-w-[500px] h-[160px] cursor-crosshair bg-white rounded-lg touch-none"
                    />
                  </div>
                  <p className="text-[11px] text-ink-mute text-center">
                    ✍️ Use your finger (touchscreen) or mouse cursor to sign inside the canvas box above.
                  </p>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <div className="w-full space-y-2">
                {signError && (
                  <p className="text-xs font-bold text-danger bg-danger-50 border border-danger-200 rounded-xl px-3 py-2">{signError}</p>
                )}
                <button
                  onClick={handleCompleteSign}
                  disabled={!agreedTerms || submitting}
                  className="px-6 py-3 bg-teal-600 hover:bg-teal-700 text-white font-extrabold rounded-xl text-sm shadow-md transition disabled:opacity-40 w-full"
                >
                  {submitting ? 'Recording signature on server...' : 'Agree & Complete Sign-off →'}
                </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-emerald-50 border border-emerald-200 p-6 rounded-2xl space-y-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-200/80 pb-4">
                <div>
                  <p className="text-sm font-extrabold text-emerald-900">✓ Digital Contract Successfully Executed & Persisted</p>
                  <p className="text-xs text-emerald-700 font-mono mt-0.5">
                    Encrypted Timestamp: {signedAt} | Reference: {bookingInfo.bookingNumber}
                  </p>
                </div>
                <button
                  onClick={() => setShowDocModal(true)}
                  className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center justify-center gap-1.5"
                >
                  📥 Download / Print Formal PDF
                </button>
              </div>

              {signedDataUrl && (
                <div className="bg-white p-4 rounded-xl border border-emerald-200 inline-block shadow-xs">
                  <span className="text-[10px] text-ink-mute font-bold uppercase tracking-wider block mb-1">
                    CUSTOMER E-SIGNATURE STAMP (PERSISTED)
                  </span>
                  <img src={signedDataUrl} alt="Customer Signature" className="h-16 object-contain" />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modal for PDF Printable Agreement */}
      {showDocModal && (
        <DigitalRentalAgreementDocument
          bookingNumber={bookingInfo.bookingNumber}
          customerName={bookingInfo.customerName}
          customerPhone={bookingInfo.customerPhone}
          vehicleModel={bookingInfo.vehicleModel}
          plateNumber={bookingInfo.plateNumber}
          pickupLocation={bookingInfo.pickupLocation}
          scheduledAt={bookingInfo.scheduledAt}
          returnAt={bookingInfo.returnAt}
          totalFare={bookingInfo.totalFare}
          preTripChecklist={bookingInfo.preTripChecklist}
          customerSignatureUrl={signedDataUrl}
          signedAt={signedAt}
          onClose={() => setShowDocModal(false)}
        />
      )}
    </div>
  );
};
