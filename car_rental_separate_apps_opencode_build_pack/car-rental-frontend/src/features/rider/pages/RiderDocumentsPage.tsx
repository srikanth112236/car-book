import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserRound,
} from 'lucide-react';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderAppApi,
} from '../api/rider-app.api';
import {
  RIDER_DOCUMENT_TYPE_OPTIONS,
  RIDER_VEHICLE_CLASS_OPTIONS,
  documentExpiryLabel,
  documentExpiryTone,
  documentNumberHint,
  documentStatusLabel,
  documentTypeLabel,
  formatRiderDate,
  isRiderDocumentNumberRequired,
  readRiderToken,
  validateDocumentForm,
  validateVehicleCbm,
  validateVehicleForm,
  type RiderDocumentView,
  type RiderMeView,
  type RiderVehicleView,
} from '../lib/rider-app-view';
import { riderBlockerLabel } from '../lib/rider-availability-view';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Could not update rider documents.';
}

const EXPIRY_CLASSES: Record<string, string> = {
  ok: 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]',
  warn: 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]',
  danger: 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]',
  muted: 'border-[#e5e2dc] bg-[#faf9f6] text-[#6c655c]',
};

export function RiderDocumentsPage() {
  const [token] = useState(() => readRiderToken());
  const [me, setMe] = useState<RiderMeView | null>(null);
  const [documents, setDocuments] = useState<RiderDocumentView[]>([]);
  const [vehicles, setVehicles] = useState<RiderVehicleView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // profile form
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');

  // document form
  const [docType, setDocType] = useState<string>('aadhaar');
  const [docNumber, setDocNumber] = useState('');
  const [docRef, setDocRef] = useState('');
  const [docExpiry, setDocExpiry] = useState('');
  const [docVehicleId, setDocVehicleId] = useState('');

  // vehicle form
  const [vehicleClass, setVehicleClass] = useState<string>('2W');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [capacityKg, setCapacityKg] = useState('25');
  const [capacityCbm, setCapacityCbm] = useState('');
  const [make, setMake] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleCbmEdits, setVehicleCbmEdits] = useState<Record<string, string>>({});

  const applyMe = (next: RiderMeView) => {
    setMe(next);
    setFullName((current) => current || next.fullName || '');
    setEmail((current) => current || next.email || '');
    setCity((current) => current || next.city || '');
    setEmergencyName((current) => current || next.emergencyContactName || '');
  };

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [nextMe, nextDocs, nextVehicles] = await Promise.all([
        riderAppApi.getMe(token),
        riderAppApi.listDocuments(token).catch(() => []),
        riderAppApi.listVehicles(token).catch(() => []),
      ]);
      if (nextMe) applyMe(nextMe);
      setDocuments(Array.isArray(nextDocs) ? nextDocs : []);
      setVehicles(Array.isArray(nextVehicles) ? nextVehicles : []);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async () => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, any> = {};
      if (fullName.trim()) body.fullName = fullName.trim();
      if (email.trim()) body.email = email.trim();
      if (city.trim()) body.city = city.trim();
      if (emergencyName.trim() && emergencyPhone.trim()) {
        body.emergencyContact = { name: emergencyName.trim(), phone: emergencyPhone.trim() };
      }
      const nextMe = await riderAppApi.updateMe(token, body);
      applyMe(nextMe);
      setNotice('Profile and emergency contact saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const uploadDocument = async () => {
    if (!token || busy) return;
    const validation = validateDocumentForm({
      type: docType,
      number: docNumber,
      fileReference: docRef,
      expiresAt: docExpiry,
    });
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await riderAppApi.uploadDocument(
        token,
        {
          type: docType,
          ...(docNumber.trim() ? { number: docNumber.trim() } : {}),
          fileReference: docRef.trim(),
          ...(docExpiry.trim() ? { expiresAt: new Date(`${docExpiry.trim()}T00:00:00.000Z`).toISOString() } : {}),
          ...(docVehicleId ? { vehicleId: docVehicleId } : {}),
        },
        newRiderIdempotencyKey('rider-doc-upload'),
      );
      setNotice(`${documentTypeLabel(created.type)} submitted (${documentStatusLabel(created.status)}).`);
      setDocNumber('');
      setDocRef('');
      setDocExpiry('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createVehicle = async () => {
    if (!token || busy) return;
    const validation = validateVehicleForm({
      vehicleClass,
      registrationNumber,
      capacityKg,
      capacityCbm,
    });
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await riderAppApi.createVehicle(
        token,
        {
          vehicleClass,
          registrationNumber: registrationNumber.trim().toUpperCase(),
          capacityKg: Number(capacityKg),
          capacityCbm: Number(capacityCbm),
          ...(make.trim() ? { make: make.trim() } : {}),
          ...(vehicleModel.trim() ? { model: vehicleModel.trim() } : {}),
        },
        newRiderIdempotencyKey('rider-vehicle-create'),
      );
      setNotice(`Vehicle ${created.registrationNumber} registered (${created.status}).`);
      setRegistrationNumber('');
      setCapacityCbm('');
      setMake('');
      setVehicleModel('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveVehicleCbm = async (vehicle: RiderVehicleView) => {
    if (!token || busy) return;
    const raw = vehicleCbmEdits[vehicle.vehicleId] ?? '';
    const validation = validateVehicleCbm(raw);
    if (validation) {
      setError(`${vehicle.registrationNumber}: ${validation}`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await riderAppApi.updateVehicle(
        token,
        vehicle.vehicleId,
        { capacityCbm: Number(raw) },
        newRiderIdempotencyKey('rider-vehicle-cbm'),
      );
      setNotice(`Volume capacity saved for ${updated.registrationNumber}.`);
      setVehicleCbmEdits((current) => {
        const next = { ...current };
        delete next[vehicle.vehicleId];
        return next;
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const blockers = Array.isArray(me?.blockingReasons) ? me!.blockingReasons! : [];

  return (
    <div data-testid="rider-documents-page" className="space-y-4">
      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
              Onboarding
            </p>
            <h1 className="mt-0.5 text-lg font-extrabold">Profile, KYC &amp; vehicles</h1>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e2dc] px-2.5 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden />
            Refresh
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="rider-documents-error"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
          >
            <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            data-testid="rider-documents-notice"
            className="mt-3 flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
          >
            <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </p>
        ) : null}

        <div
          data-testid="rider-onboarding-status"
          data-can-go-online={me?.canGoOnline ? 'true' : 'false'}
          className={`mt-4 rounded-xl border p-3 text-xs ${
            blockers.length === 0 && me?.canGoOnline
              ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
              : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
          }`}
        >
          <p className="font-bold">
            {me?.canGoOnline
              ? 'Activation checklist complete — ready to go online'
              : 'Activation checklist — resolve these before going online'}
          </p>
          {blockers.length > 0 ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {blockers.map((code) => (
                <li key={code}>{riderBlockerLabel(code)}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1">
              KYC: {me?.kycStatus ?? 'pending'} · Documents verified:{' '}
              {me?.documentsVerified ? 'yes' : 'no'}
            </p>
          )}
        </div>
        <p className="mt-2 text-[11px] text-[#837b6f]">
          Payout destination (masked) is captured during onboarding; raw bank/UPI credentials are never
          stored or displayed in the rider app.
        </p>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <UserRound size={15} aria-hidden /> Profile &amp; emergency contact
        </h2>
        <form
          data-testid="rider-profile-form"
          className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void saveProfile();
          }}
        >
          <label className="block text-xs font-semibold text-[#555]">
            Full name
            <input
              aria-label="Rider full name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold text-[#555]">
            Email
            <input
              aria-label="Rider email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold text-[#555]">
            City
            <input
              aria-label="Rider city"
              value={city}
              onChange={(event) => setCity(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold text-[#555]">
            Emergency contact name
            <input
              aria-label="Emergency contact name"
              value={emergencyName}
              onChange={(event) => setEmergencyName(event.target.value)}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-semibold text-[#555]">
            Emergency contact phone
            <input
              aria-label="Emergency contact phone"
              inputMode="numeric"
              value={emergencyPhone}
              onChange={(event) => setEmergencyPhone(event.target.value.replace(/[^\d]/g, '').slice(0, 10))}
              placeholder={me?.emergencyContactPhoneMasked ? `Current: ${me.emergencyContactPhoneMasked}` : '10-digit mobile'}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              data-testid="rider-profile-save"
              disabled={busy}
              className="w-full rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
            >
              Save profile
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <FileText size={15} aria-hidden /> Documents &amp; expiry reminders
        </h2>
        <form
          data-testid="rider-document-form"
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void uploadDocument();
          }}
        >
          <div>
            <p className="text-xs font-semibold text-[#555]">Document type</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {RIDER_DOCUMENT_TYPE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  data-testid={`rider-doc-type-${option}`}
                  aria-pressed={docType === option}
                  onClick={() => setDocType(option)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    docType === option
                      ? 'border-[#1f6b3a] bg-[#eef8f1] text-[#1f6b3a]'
                      : 'border-[#e5e2dc] text-[#555]'
                  }`}
                >
                  {documentTypeLabel(option)}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-[#6c655c]">
            Type the document and vehicle numbers manually with the exact format (for example Aadhaar 12 digits, PAN
            ABCDE1234F, vehicle KA01AB1234 or 22BH1234AA). Format is checked on this device and again on the server;
            live government/registry API verification can be connected later.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#555]">
              Document number {isRiderDocumentNumberRequired(docType) ? '(required, masked)' : '(optional, masked)'}
              <input
                data-testid="rider-doc-number"
                aria-label="Document number"
                value={docNumber}
                onChange={(event) => setDocNumber(event.target.value.toUpperCase())}
                maxLength={60}
                placeholder={documentNumberHint(docType)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
              <span className="mt-1 block text-[10px] font-normal text-[#837b6f]">
                {documentNumberHint(docType)}
              </span>
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Photo/file reference
              <input
                data-testid="rider-doc-ref"
                aria-label="Document file reference"
                value={docRef}
                onChange={(event) => setDocRef(event.target.value)}
                placeholder="upload:rider/doc_1.jpg"
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Expiry date (optional, YYYY-MM-DD)
              <input
                data-testid="rider-doc-expiry"
                aria-label="Document expiry date"
                value={docExpiry}
                onChange={(event) => setDocExpiry(event.target.value)}
                placeholder="2027-12-31"
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            {vehicles.length > 0 ? (
              <div>
                <p className="text-xs font-semibold text-[#555]">Attach to vehicle (optional)</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {vehicles.map((vehicle) => (
                    <button
                      key={vehicle.vehicleId}
                      type="button"
                      aria-pressed={docVehicleId === vehicle.vehicleId}
                      onClick={() =>
                        setDocVehicleId((current) =>
                          current === vehicle.vehicleId ? '' : vehicle.vehicleId,
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        docVehicleId === vehicle.vehicleId
                          ? 'border-[#1f6b3a] bg-[#eef8f1] text-[#1f6b3a]'
                          : 'border-[#e5e2dc] text-[#555]'
                      }`}
                    >
                      {vehicle.registrationNumber}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <button
            type="submit"
            data-testid="rider-doc-submit"
            disabled={busy}
            className="rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Submit document
          </button>
        </form>

        <div className="mt-4 space-y-2">
          {documents.length === 0 ? (
            <p data-testid="rider-docs-empty" className="text-xs text-[#6c655c]">
              No documents submitted yet.
            </p>
          ) : (
            documents.map((doc) => (
              <article
                key={doc.documentId}
                data-testid="rider-doc-item"
                className="rounded-xl border border-[#e5e2dc] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 font-bold">
                    <ShieldCheck size={14} aria-hidden />
                    {documentTypeLabel(doc.type)}
                    {doc.numberMasked ? (
                      <span className="font-normal text-[#6c655c]">({doc.numberMasked})</span>
                    ) : null}
                  </p>
                  <span className="rounded-full border border-[#e5e2dc] px-2 py-0.5 text-[10px] font-bold uppercase">
                    {documentStatusLabel(doc.status)}
                  </span>
                </div>
                <p
                  className={`mt-1.5 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    EXPIRY_CLASSES[documentExpiryTone(doc.expiryState)] ?? EXPIRY_CLASSES.muted
                  }`}
                >
                  {documentExpiryLabel(doc)}
                </p>
                {doc.rejectionReason ? (
                  <p className="mt-1 text-[11px] text-[#8a2f25]">{doc.rejectionReason}</p>
                ) : null}
                {doc.verificationProvider === 'manual-entry-kyc' ? (
                  <p className="mt-1 text-[10px] font-semibold text-[#7a5714]">
                    Manual entry accepted - registry/API verification pending.
                  </p>
                ) : null}
                {doc.uploadedAt ? (
                  <p className="mt-1 text-[10px] text-[#837b6f]">
                    Uploaded {formatRiderDate(doc.uploadedAt)}
                  </p>
                ) : null}
              </article>
            ))
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <Truck size={15} aria-hidden /> Vehicles
        </h2>
        <form
          data-testid="rider-vehicle-form"
          className="mt-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void createVehicle();
          }}
        >
          <div>
            <p className="text-xs font-semibold text-[#555]">Vehicle class</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {RIDER_VEHICLE_CLASS_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  data-testid={`rider-vehicle-class-${option}`}
                  aria-pressed={vehicleClass === option}
                  onClick={() => setVehicleClass(option)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    vehicleClass === option
                      ? 'border-[#1f6b3a] bg-[#eef8f1] text-[#1f6b3a]'
                      : 'border-[#e5e2dc] text-[#555]'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#555]">
              Registration number
              <input
                data-testid="rider-vehicle-registration"
                aria-label="Vehicle registration number"
                value={registrationNumber}
                onChange={(event) => setRegistrationNumber(event.target.value.toUpperCase())}
                placeholder="KA01AB1234"
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
              <span className="mt-1 block text-[10px] font-normal text-[#837b6f]">
                Format: KA01AB1234, MH12DE1433 or BH series 22BH1234AA
              </span>
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Capacity (kg)
              <input
                data-testid="rider-vehicle-capacity"
                aria-label="Vehicle capacity kg"
                inputMode="numeric"
                value={capacityKg}
                onChange={(event) => setCapacityKg(event.target.value.replace(/[^\d.]/g, ''))}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Volume capacity (CBM)
              <input
                data-testid="rider-vehicle-capacity-cbm"
                aria-label="Vehicle volume capacity cbm"
                inputMode="decimal"
                value={capacityCbm}
                onChange={(event) => setCapacityCbm(event.target.value.replace(/[^\d.]/g, ''))}
                placeholder="e.g. 0.12"
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
              <span className="mt-1 block text-[10px] font-normal text-[#837b6f]">
                Required for parcel volume matching (0–100 CBM; e.g. 2W 0.12, 3W 1.5). Must be greater than 0.
              </span>
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Make (optional)
              <input
                aria-label="Vehicle make"
                value={make}
                onChange={(event) => setMake(event.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-semibold text-[#555]">
              Model (optional)
              <input
                aria-label="Vehicle model"
                value={vehicleModel}
                onChange={(event) => setVehicleModel(event.target.value)}
                className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-sm"
              />
            </label>
          </div>
          <button
            type="submit"
            data-testid="rider-vehicle-submit"
            disabled={busy}
            className="rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
          >
            Add vehicle
          </button>
        </form>
        <div className="mt-4 space-y-2">
          {vehicles.length === 0 ? (
            <p data-testid="rider-vehicles-empty" className="text-xs text-[#6c655c]">
              No vehicles registered yet.
            </p>
          ) : (
            vehicles.map((vehicle) => {
              const cbm = Number(vehicle.capacityCbm);
              const missingCbm =
                vehicle.capacityCbm === undefined ||
                vehicle.capacityCbm === null ||
                !Number.isFinite(cbm) ||
                cbm <= 0;
              return (
                <article
                  key={vehicle.vehicleId}
                  data-testid="rider-vehicle-item"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e5e2dc] p-3 text-xs"
                >
                  <div>
                    <p className="font-bold">
                      {vehicle.registrationNumber} · {vehicle.vehicleClass}
                    </p>
                    <p className="text-[11px] text-[#6c655c]">
                      Capacity {vehicle.capacityKg} kg / {missingCbm ? 'volume not set' : `${cbm} cbm`}
                    </p>
                    {missingCbm ? (
                      <div data-testid="rider-vehicle-volume-missing" className="mt-1.5">
                        <p className="text-[11px] font-semibold text-[#8a2f25]">
                          Volume capacity (CBM) missing — dispatch excludes volume parcels.
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <input
                            data-testid={`rider-vehicle-cbm-input-${vehicle.vehicleId}`}
                            aria-label={`Volume capacity CBM for ${vehicle.registrationNumber}`}
                            inputMode="decimal"
                            value={vehicleCbmEdits[vehicle.vehicleId] ?? ''}
                            onChange={(event) =>
                              setVehicleCbmEdits((current) => ({
                                ...current,
                                [vehicle.vehicleId]: event.target.value.replace(/[^\d.]/g, ''),
                              }))
                            }
                            placeholder="e.g. 0.12"
                            className="w-28 rounded-xl border border-[#e5e2dc] px-3 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            data-testid={`rider-vehicle-cbm-save-${vehicle.vehicleId}`}
                            disabled={busy}
                            onClick={() => void saveVehicleCbm(vehicle)}
                            className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-45"
                          >
                            Save CBM
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <span className="rounded-full border border-[#e5e2dc] px-2 py-0.5 text-[10px] font-bold uppercase">
                    {vehicle.status}
                  </span>
                </article>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
